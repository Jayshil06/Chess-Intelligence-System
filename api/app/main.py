"""FastAPI service: play games against the engine and analyse positions.

Run: uvicorn app.main:app --port 8000   (serves the built dashboard too, if dashboard/dist exists)
Games are stored in CHESS_DB (default data/games.sqlite3).
"""
from __future__ import annotations

import asyncio
import os
import time
from collections import deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any, Literal

import chess
import chess.engine
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import Response
from starlette.types import Scope

from .engine import LEVELS, REPO, EngineService, Score, find_engine
from .games import Game, GameStore

DASHBOARD = REPO / "dashboard" / "dist"
# At most two analyses running or queued, so one client cannot make every game wait behind the shared engine
ANALYSIS_SLOTS = asyncio.Semaphore(2)
# New games per client per window: generous for players, but stops a script from filling the game store
CREATE_LIMIT, CREATE_WINDOW = 30, 600.0
recent_creates: dict[str, deque[float]] = {}


class ErrorOut(BaseModel):
    detail: str


Responses = dict[int | str, dict[str, Any]]
NOT_FOUND: Responses = {404: {"model": ErrorOut, "description": "Game not found"}}
CONFLICT: Responses = {409: {"model": ErrorOut, "description": "Not allowed in the game's current state"}}
BAD_REQUEST: Responses = {400: {"model": ErrorOut, "description": "Invalid FEN or illegal move"}}


class MoveOut(BaseModel):
    uci: str = Field(examples=["e2e4"])
    san: str = Field(examples=["e4"])


class GameOut(BaseModel):
    id: int
    created: float
    fen: str
    start_fen: str
    player_color: Literal["white", "black"]
    level: int
    turn: Literal["white", "black"]
    moves: list[MoveOut]
    status: str
    result: str | None
    in_check: bool
    legal_moves: list[str]
    evaluation: Score | None = None


class NewGame(BaseModel):
    player_color: Literal["white", "black"] = "white"
    level: int = Field(default=4, ge=1, le=max(LEVELS), description="Engine strength, 1 (weakest) to 8")
    fen: str | None = Field(default=None, description="Starting position; the standard start when omitted")


class PlayerMove(BaseModel):
    move: str = Field(description="UCI move, e.g. e2e4 or e7e8q", examples=["e2e4"])


class AnalyzeRequest(BaseModel):
    fen: str = Field(examples=[chess.STARTING_FEN])
    depth: int | None = Field(default=None, ge=1, le=20, description="Search depth; capped at 5 s of thinking")
    movetime_ms: int | None = Field(default=None, ge=10, le=5_000,
                                    description="Think time when no depth is given (default 1000)")


class AnalysisOut(BaseModel):
    fen: str
    status: str
    score: Score | None
    best_move: MoveOut | None
    pv: list[MoveOut]
    depth: int
    nodes: int


def color_name(color: chess.Color) -> Literal["white", "black"]:
    return "white" if color == chess.WHITE else "black"


def san_moves(start: chess.Board, moves: list[chess.Move]) -> list[MoveOut]:
    board, out = start.copy(stack=False), []
    for move in moves:
        out.append(MoveOut(uci=move.uci(), san=board.san(move)))
        board.push(move)
    return out


def parse_board(fen: str) -> chess.Board:
    try:
        board = chess.Board(fen)
    except ValueError as exc:
        raise HTTPException(400, f"invalid FEN: {exc}") from exc
    if not board.is_valid():
        raise HTTPException(400, "illegal position")
    return board


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    service = EngineService(find_engine(), os.environ.get("CHESS_EVALFILE"))
    await service.start()
    db = os.environ.get("CHESS_DB") or str(REPO / "data" / "games.sqlite3")
    if db != ":memory:":
        Path(db).parent.mkdir(parents=True, exist_ok=True)
    app.state.engine = service
    app.state.games = GameStore(db)
    yield
    app.state.games.close()
    await service.stop()


app = FastAPI(
    title="Chess Intelligence API",
    version="0.1.0",
    description="Play games against the Chess Intelligence engine and analyse positions. "
    "Moves use UCI notation (e2e4, e7e8q); evaluations are from White's point of view.",
    openapi_tags=[
        {"name": "engine", "description": "Service and engine status"},
        {"name": "games", "description": "Games against the engine, saved across restarts"},
        {"name": "analysis", "description": "Evaluate any position"},
    ],
    lifespan=lifespan,
)
app.add_middleware(GZipMiddleware, minimum_size=1024)


@app.exception_handler(chess.engine.EngineError)
@app.exception_handler(TimeoutError)
async def engine_failed(_request: Request, _exc: Exception) -> JSONResponse:
    """The engine crashed or hung; EngineService has already started a fresh one, so a retry will work."""
    return JSONResponse({"detail": "the engine failed and was restarted; please try again"}, status_code=503)


def engine(request: Request) -> EngineService:
    return request.app.state.engine


def get_game(request: Request, game_id: int) -> Game:
    game = request.app.state.games.get(game_id)
    if game is None:
        raise HTTPException(404, "game not found")
    return game


def game_out(game: Game) -> GameOut:
    status, result = game.status()
    return GameOut(
        id=game.id,
        created=game.created,
        fen=game.board.fen(),
        start_fen=game.start_fen,
        player_color=color_name(game.player_color),
        level=game.level,
        turn=color_name(game.board.turn),
        moves=san_moves(game.board.root(), game.board.move_stack),
        status=status,
        result=result,
        in_check=game.board.is_check(),
        legal_moves=[] if status != "active" else [m.uci() for m in game.board.legal_moves],
        evaluation=game.evaluation,
    )


async def engine_reply(request: Request, game: Game) -> None:
    """Play the engine's answer to the player's move. If the engine fails, the player's move is taken back,
    so the game is the player's turn again instead of waiting forever for a reply that never comes."""
    try:
        if game.engine_to_move:
            move, game.evaluation = await engine(request).best_move(game.board, game.level)
            game.board.push(move)
    except Exception:
        game.board.pop()
        raise
    finally:  # Memory and disk always agree
        request.app.state.games.save(game)


def check_create_rate(request: Request) -> None:
    """429 once a client has created CREATE_LIMIT games within CREATE_WINDOW seconds."""
    now = time.monotonic()
    if len(recent_creates) > 10_000:  # Forget clients that have been quiet for a whole window
        for host in [h for h, s in recent_creates.items() if now - s[-1] > CREATE_WINDOW]:
            del recent_creates[host]
    # The real client address: uvicorn runs with --proxy-headers behind Caddy
    stamps = recent_creates.setdefault(request.client.host if request.client else "unknown", deque())
    while stamps and now - stamps[0] > CREATE_WINDOW:
        stamps.popleft()
    if len(stamps) >= CREATE_LIMIT:
        raise HTTPException(429, "too many new games from this address; try again in a few minutes")
    stamps.append(now)


def describe_limit(limit: chess.engine.Limit) -> str:
    return f"depth {limit.depth}" if limit.depth else f"{limit.time:g} s per move"


@app.get("/api/health", tags=["engine"], responses={503: {"model": ErrorOut, "description": "Engine not responding"}})
async def health(request: Request) -> dict[str, str]:
    """Liveness check that also pings the engine process."""
    try:
        await asyncio.wait_for(engine(request).ping(), 15)  # Waits behind searches of up to 5 s
    except (RuntimeError, chess.engine.EngineError, TimeoutError) as exc:
        raise HTTPException(503, "engine not responding") from exc
    return {"status": "ok", "engine": engine(request).name}


@app.get("/api/engine", tags=["engine"])
async def engine_info(request: Request) -> dict[str, object]:
    """Engine name, evaluation type, and the search limit of each strength level."""
    service = engine(request)
    return {
        "name": service.name,
        "evaluation": "nnue" if service.eval_file else "classical",
        "eval_file": service.eval_file,
        "levels": {level: describe_limit(limit) for level, limit in LEVELS.items()},
    }


@app.post("/api/games", status_code=201, tags=["games"],
          responses={**BAD_REQUEST, 429: {"model": ErrorOut, "description": "Too many new games from this client"}})
async def create_game(request: Request, body: NewGame) -> GameOut:
    """Start a game. If the engine has the first move, it is already played in the response."""
    board = parse_board(body.fen) if body.fen is not None else chess.Board()
    check_create_rate(request)
    color = chess.WHITE if body.player_color == "white" else chess.BLACK
    evaluation = None
    if board.turn != color and board.outcome() is None:  # Before storing, so a failure leaves no stuck game
        move, evaluation = await engine(request).best_move(board, body.level)
        board.push(move)
    return game_out(request.app.state.games.create(color, body.level, board, evaluation))


@app.get("/api/games", tags=["games"])
async def list_games(request: Request, ids: Annotated[list[int] | None, Query(max_length=200)] = None) -> list[GameOut]:
    """The requested games (the browser keeps the ids of its own games), newest first; unknown ids are skipped."""
    games = [g for g in map(request.app.state.games.get, set(ids or [])) if g is not None]
    return [game_out(game) for game in sorted(games, key=lambda g: g.created, reverse=True)]


@app.get("/api/games/{game_id}", tags=["games"], responses=NOT_FOUND)
async def read_game(request: Request, game_id: int) -> GameOut:
    """One game with its moves, status, and legal moves."""
    return game_out(get_game(request, game_id))


@app.post("/api/games/{game_id}/moves", tags=["games"], responses={**BAD_REQUEST, **NOT_FOUND, **CONFLICT})
async def play_move(request: Request, game_id: int, body: PlayerMove) -> GameOut:
    """Play the player's move; the response includes the engine's reply."""
    game = get_game(request, game_id)
    async with game.lock:
        if game.is_over:
            raise HTTPException(409, "game is over")
        if game.board.turn != game.player_color:
            raise HTTPException(409, "not your turn")
        try:
            move = game.board.parse_uci(body.move)
        except ValueError as exc:
            raise HTTPException(400, f"illegal move: {body.move}") from exc
        if not move:  # parse_uci accepts the null move "0000"
            raise HTTPException(400, f"illegal move: {body.move}")
        game.board.push(move)
        await engine_reply(request, game)
    return game_out(game)


@app.post("/api/games/{game_id}/undo", tags=["games"], responses={**NOT_FOUND, **CONFLICT})
async def undo_move(request: Request, game_id: int) -> GameOut:
    """Take back the player's last move and the engine's reply. Also reopens a resigned game."""
    game = get_game(request, game_id)
    async with game.lock:
        try:
            game.undo()
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        request.app.state.games.save(game)
    return game_out(game)


@app.post("/api/games/{game_id}/resign", tags=["games"], responses={**NOT_FOUND, **CONFLICT})
async def resign(request: Request, game_id: int) -> GameOut:
    """Resign the game; the engine wins."""
    game = get_game(request, game_id)
    async with game.lock:
        if game.is_over:
            raise HTTPException(409, "game is over")
        game.resigned = True
        request.app.state.games.save(game)
    return game_out(game)


@app.get("/api/games/{game_id}/pgn", response_class=PlainTextResponse, tags=["games"], responses=NOT_FOUND)
async def game_pgn(request: Request, game_id: int) -> str:
    """The game in PGN format."""
    return get_game(request, game_id).pgn(engine(request).name)


@app.post("/api/analyze", tags=["analysis"],
          responses={**BAD_REQUEST, 429: {"model": ErrorOut, "description": "Engine busy with other analyses"}})
async def analyze(request: Request, body: AnalyzeRequest) -> AnalysisOut:
    """Evaluation, best move, and principal variation for a position."""
    board = parse_board(body.fen)
    outcome = board.outcome(claim_draw=False)
    if outcome is not None:
        return AnalysisOut(fen=board.fen(), status=outcome.termination.name.lower(), score=None,
                           best_move=None, pv=[], depth=0, nodes=0)
    if body.depth is not None:
        limit = chess.engine.Limit(depth=body.depth, time=5)  # Deep searches can take minutes; the engine is shared
    else:  # Time-bounded by default: deep fixed-depth searches can take minutes
        limit = chess.engine.Limit(time=(body.movetime_ms or 1000) / 1000)
    if ANALYSIS_SLOTS.locked():
        raise HTTPException(429, "engine is busy with other analyses; try again in a few seconds")
    async with ANALYSIS_SLOTS:
        result = await engine(request).analyse(board, limit)
    pv = san_moves(board, result.pv)
    return AnalysisOut(fen=board.fen(), status="active", score=result.score,
                       best_move=pv[0] if pv else None, pv=pv, depth=result.depth, nodes=result.nodes)


class SpaStaticFiles(StaticFiles):
    """Serve index.html for client-side routes such as /play."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code != 404 or path.startswith("api"):
                raise
            return FileResponse(Path(str(self.directory)) / "index.html")


if DASHBOARD.exists():
    app.mount("/", SpaStaticFiles(directory=DASHBOARD, html=True), name="dashboard")
