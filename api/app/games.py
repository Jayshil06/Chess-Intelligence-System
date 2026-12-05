"""Game store for games against the engine, persisted to SQLite."""
from __future__ import annotations

import asyncio
import secrets
import sqlite3
import time
from dataclasses import dataclass, field

import chess
import chess.pgn

from .engine import Score

COLUMNS = "id, player_color, level, start_fen, moves, created, resigned, cp, mate"
UNPLAYED_TTL = 24 * 3600  # Seconds before a game without a single player move is deleted


@dataclass
class Game:
    id: int
    player_color: chess.Color
    level: int
    board: chess.Board
    created: float = field(default_factory=time.time)
    resigned: bool = False
    evaluation: Score | None = None  # From the engine's last move
    # Serializes changes, so an undo or resign cannot interleave with the engine's reply
    lock: asyncio.Lock = field(default_factory=asyncio.Lock, repr=False, compare=False)

    @property
    def start_fen(self) -> str:
        return self.board.root().fen()

    def status(self) -> tuple[str, str | None]:
        """("active", None) or a finished status with its PGN result."""
        if self.resigned:
            return "resigned", "0-1" if self.player_color == chess.WHITE else "1-0"
        # Automatic endings only, plus a threefold or fifty-move draw once it has happened.
        # claim_draw=True would also end the game when the next move *could* repeat a position.
        outcome = self.board.outcome()
        if outcome is not None:
            return outcome.termination.name.lower(), outcome.result()
        if self.board.is_repetition(3):
            return "threefold_repetition", "1/2-1/2"
        if self.board.is_fifty_moves():
            return "fifty_moves", "1/2-1/2"
        return "active", None

    @property
    def is_over(self) -> bool:
        return self.status()[0] != "active"

    @property
    def engine_to_move(self) -> bool:
        return not self.is_over and self.board.turn != self.player_color

    def undo(self) -> None:
        """Take back the player's last move and any engine reply, so it is the player's turn again."""
        plies = 2 if self.board.turn == self.player_color else 1
        if len(self.board.move_stack) < plies:
            raise ValueError("no player move to take back")
        for _ in range(plies):
            self.board.pop()
        self.resigned = False
        self.evaluation = None

    def pgn(self, engine_name: str) -> str:
        game = chess.pgn.Game.from_board(self.board)
        game.headers["Event"] = "Chess Intelligence web game"
        game.headers["White"] = "Player" if self.player_color == chess.WHITE else engine_name
        game.headers["Black"] = engine_name if self.player_color == chess.WHITE else "Player"
        game.headers["Result"] = self.status()[1] or "*"
        return str(game)


class GameStore:
    """Games kept in memory and written through to SQLite on every change, so they survive restarts."""

    # shortcut: loads every game at startup; query per request instead if the table grows large
    def __init__(self, path: str = ":memory:") -> None:
        self._db = sqlite3.connect(path)
        self._db.execute(f"CREATE TABLE IF NOT EXISTS games ({COLUMNS}, PRIMARY KEY (id))")
        # Abandoned or scripted games (at most the engine's first move, so no space in `moves`) would otherwise
        # pile up forever; every game the player actually played in is kept
        with self._db:
            self._db.execute("DELETE FROM games WHERE created < ? AND instr(trim(moves), ' ') = 0",
                             (time.time() - UNPLAYED_TTL,))
        self._games: dict[int, Game] = {}
        for game_id, color, level, start_fen, moves, created, resigned, cp, mate in self._db.execute(
                f"SELECT {COLUMNS} FROM games"):
            board = chess.Board(start_fen)
            for uci in moves.split():
                board.push_uci(uci)
            evaluation = None if cp is None and mate is None else Score(cp, mate)
            self._games[game_id] = Game(game_id, bool(color), level, board, created, bool(resigned), evaluation)

    def create(self, player_color: chess.Color, level: int, board: chess.Board,
               evaluation: Score | None = None) -> Game:
        # Random ids, so nobody can guess (and resign) other players' games; 53 bits stay exact in JavaScript
        game_id = secrets.randbits(53)
        while game_id in self._games or game_id == 0:
            game_id = secrets.randbits(53)
        game = Game(game_id, player_color, level, board, evaluation=evaluation)
        self._games[game.id] = game
        self.save(game)
        return game

    def save(self, game: Game) -> None:
        ev = game.evaluation
        moves = " ".join(move.uci() for move in game.board.move_stack)
        with self._db:
            self._db.execute(f"INSERT OR REPLACE INTO games ({COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                             (game.id, game.player_color, game.level, game.start_fen, moves, game.created,
                              game.resigned, ev.cp if ev else None, ev.mate if ev else None))

    def close(self) -> None:
        self._db.close()

    def get(self, game_id: int) -> Game | None:
        return self._games.get(game_id)
