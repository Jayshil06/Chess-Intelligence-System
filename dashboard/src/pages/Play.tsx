import { Chess } from 'chess.js';
import {
  Check, Copy, Flag, Lightbulb, LoaderCircle, Plus, Repeat, RotateCcw, Shuffle, Undo2, Volume2, VolumeX, X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorText } from '../api.ts';
import type { Color, GameState } from '../api.ts';
import { bestMoveArrow, gameTitle, LEVEL_NAMES, outcome, positionsOf, reasonText, statusText } from '../chess-utils.ts';
import { Board } from '../components/Board.tsx';
import { EvalBar } from '../components/EvalBar.tsx';
import { MoveList, useArrowKeys } from '../components/MoveList.tsx';
import { PlayerBar } from '../components/PlayerBar.tsx';
import { useTitle } from '../Layout.tsx';
import { playMoveSound, setSoundEnabled, soundEnabled } from '../sound.ts';

const START_FEN = new Chess().fen();

export function Play() {
  const { gameId } = useParams();
  return gameId ? <GameView key={gameId} gameId={Number(gameId)} /> : <NewGamePanel />;
}

function NewGamePanel() {
  const navigate = useNavigate();
  const [color, setColor] = useState<Color | 'random'>('white');
  const [level, setLevel] = useState(4);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useTitle('New game');

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const playerColor = color === 'random' ? (Math.random() < 0.5 ? 'white' : 'black') : color;
      const game = await api.createGame({ player_color: playerColor, level });
      navigate(`/play/${game.id}`);
    } catch (e) {
      setError(errorText(e));
      setStarting(false);
    }
  }

  return (
    <div className="game-layout">
      <div className="board-column">
        <Board fen={START_FEN} orientation={color === 'black' ? 'black' : 'white'} legalMoves={[]} />
      </div>

      <section className="panel side">
        <h1>New game</h1>
        <p className="muted">Choose your side and how strong the engine should play.</p>

        <fieldset className="choice-group">
          <legend>Play as</legend>
          {(['white', 'black', 'random'] as const).map((c) => (
            <button key={c} className={`choice ${color === c ? 'selected' : ''}`} aria-pressed={color === c} onClick={() => setColor(c)}>
              {c === 'random' ? <Shuffle size={16} aria-hidden /> : <span className={`swatch ${c}`} aria-hidden />}
              {c[0].toUpperCase() + c.slice(1)}
            </button>
          ))}
        </fieldset>

        <fieldset className="choice-group levels-grid">
          <legend>Engine level</legend>
          {LEVEL_NAMES.map((name, i) => (
            <button
              key={name}
              className={`choice level ${level === i + 1 ? 'selected' : ''}`}
              aria-pressed={level === i + 1}
              onClick={() => setLevel(i + 1)}
            >
              <strong>{i + 1}</strong> {name}
            </button>
          ))}
        </fieldset>

        {error && <p className="error">{error}</p>}
        <button className="primary large" onClick={start} disabled={starting}>
          {starting ? <LoaderCircle className="spin" size={18} aria-hidden /> : <Plus size={18} aria-hidden />}
          Start game
        </button>
      </section>
    </div>
  );
}

function GameView({ gameId }: { gameId: number }) {
  const navigate = useNavigate();
  const [game, setGame] = useState<GameState | null>(null);
  // The player's move, shown before the engine's reply arrives
  const [pending, setPending] = useState<{ fen: string; uci: string } | null>(null);
  const [busy, setBusy] = useState<'engine' | 'hint' | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewPly, setViewPly] = useState<number | null>(null); // null: the live position
  const [resultOpen, setResultOpen] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [sound, setSound] = useState(soundEnabled);
  const heard = useRef<number | null>(null); // Moves already announced by a sound
  useTitle(game ? gameTitle(game) : 'Play');

  useEffect(() => {
    let ignore = false;
    api.getGame(gameId).then(
      (g) => !ignore && setGame(g),
      (e) => !ignore && setError(errorText(e)),
    );
    return () => {
      ignore = true;
    };
  }, [gameId]);

  // Sound for the engine's reply; the player's own move sounds as it is made
  useEffect(() => {
    if (!game) return;
    const n = game.moves.length;
    if (heard.current !== null && n > heard.current) playMoveSound(game.moves[n - 1].san);
    heard.current = n;
  }, [game]);

  const positions = useMemo(() => (game ? positionsOf(game.start_fen, game.moves) : []), [game]);
  const moveCount = game?.moves.length ?? 0;
  useArrowKeys((delta) =>
    setViewPly((p) => {
      const next = Math.max(0, (p ?? moveCount) + delta);
      return next >= moveCount ? null : next;
    }),
  );

  if (!game) {
    return (
      <section className="panel narrow">
        {error ? (
          <>
            <p className="error">Could not load this game: {error}</p>
            <Link to="/play" className="button primary">Start a new game</Link>
          </>
        ) : (
          <p className="muted">Loading game…</p>
        )}
      </section>
    );
  }

  const current = game;
  const active = current.status === 'active';
  const live = viewPly === null;
  const yourTurn = live && active && current.turn === current.player_color && !busy;
  const orientation: Color = (current.player_color === 'white') !== flipped ? 'white' : 'black';
  const shown = live ? { fen: pending?.fen ?? current.fen, inCheck: !pending && current.in_check } : positions[viewPly];
  const lastMove = live ? (pending?.uci ?? current.moves.at(-1)?.uci ?? null) : (current.moves[viewPly - 1]?.uci ?? null);

  async function run(action: () => Promise<GameState>) {
    setBusy('engine');
    setError(null);
    setHint(null);
    setConfirmResign(false);
    setViewPly(null);
    try {
      const next = await action();
      // Open on the move that ends the game; close on anything else (e.g. undo after mate)
      setResultOpen(current.status === 'active' && next.status !== 'active');
      setGame(next);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
      setPending(null);
    }
  }

  function playMove(uci: string) {
    const local = new Chess(current.fen);
    playMoveSound(local.move(uci).san);
    heard.current = current.moves.length + 1;
    setPending({ fen: local.fen(), uci });
    void run(() => api.move(current.id, uci));
  }

  async function showHint() {
    setBusy('hint');
    try {
      setHint((await api.analyze(current.fen, 500)).best_move?.uci ?? null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  async function copyPgn() {
    try {
      await navigator.clipboard.writeText(await api.pgn(current.id));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (e) {
      setError(`Could not copy PGN: ${errorText(e)}`);
    }
  }

  function toggleSound() {
    setSoundEnabled(!sound);
    setSound(!sound);
  }

  let turnText: ReactNode;
  if (!active) turnText = <strong>{statusText(current.status, current.result, current.player_color)}</strong>;
  else if (busy) {
    turnText = (
      <>
        <LoaderCircle className="spin" size={16} aria-hidden /> {busy === 'hint' ? 'Finding a hint…' : 'Engine is thinking…'}
      </>
    );
  } else if (current.turn === current.player_color) turnText = current.in_check ? 'Your move — you are in check!' : 'Your move';
  else turnText = 'Waiting for the engine';

  return (
    <div className="game-layout">
      <div className="board-area">
        <PlayerBar game={current} color={orientation === 'white' ? 'black' : 'white'} fen={shown.fen} />
        <div className="board-column">
          <EvalBar score={current.evaluation} orientation={orientation} />
          <Board
            fen={shown.fen}
            orientation={orientation}
            legalMoves={yourTurn ? current.legal_moves : []}
            onMove={playMove}
            lastMove={lastMove}
            inCheck={shown.inCheck}
            arrows={hint && live ? [bestMoveArrow(hint)] : []}
          />
          {resultOpen && <ResultDialog game={current} onClose={() => setResultOpen(false)} />}
        </div>
        <PlayerBar game={current} color={orientation} fen={shown.fen} />
      </div>

      <aside className="panel side">
        <div className="game-meta">
          <h1>{gameTitle(current)}</h1>
          <span className="badge">
            You play {current.player_color} · Level {current.level} ({LEVEL_NAMES[current.level - 1]})
          </span>
        </div>

        <p className="turn" aria-live="polite">{turnText}</p>
        {error && <p className="error">{error}</p>}

        <MoveList
          moves={current.moves}
          startFen={current.start_fen}
          activePly={viewPly ?? current.moves.length}
          onSelectPly={(ply) => setViewPly(ply >= current.moves.length ? null : ply)}
        />
        {!live && (
          <button className="link" onClick={() => setViewPly(null)}>
            Viewing move {viewPly} of {current.moves.length} — back to the game
          </button>
        )}

        <div className="button-row">
          <button onClick={() => run(() => api.undo(current.id))} disabled={!!busy} title="Take back your last move">
            <Undo2 size={16} aria-hidden /> Undo
          </button>
          <button onClick={showHint} disabled={!yourTurn} title="Show the engine's suggestion">
            <Lightbulb size={16} aria-hidden /> Hint
          </button>
          <button onClick={() => setFlipped(!flipped)} title="Flip the board">
            <Repeat size={16} aria-hidden /> Flip
          </button>
          <button onClick={copyPgn} title="Copy the game as PGN">
            {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />} {copied ? 'Copied' : 'PGN'}
          </button>
          <button onClick={toggleSound} aria-pressed={sound} title={sound ? 'Mute move sounds' : 'Turn on move sounds'}>
            {sound ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />} Sound
          </button>
          <button
            className={`danger ${confirmResign ? 'confirm' : ''}`}
            onClick={() => (confirmResign ? run(() => api.resign(current.id)) : setConfirmResign(true))}
            onBlur={() => setConfirmResign(false)}
            disabled={!active || !!busy}
          >
            <Flag size={16} aria-hidden /> {confirmResign ? 'Confirm resign' : 'Resign'}
          </button>
        </div>

        <div className="button-row">
          <button className="primary" onClick={() => navigate('/play')}>
            <Plus size={16} aria-hidden /> New game
          </button>
          <Link className="button" to={`/analysis?fen=${encodeURIComponent(shown.fen)}`}>
            Analyse position
          </Link>
        </div>
      </aside>
    </div>
  );
}

const RESULT_TITLES = { win: 'You won!', loss: 'Engine won', draw: 'Draw' };

function ResultDialog({ game, onClose }: { game: GameState; onClose: () => void }) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const o = outcome(game.result, game.player_color) ?? 'draw';

  async function rematch() {
    try {
      const next = await api.createGame({ player_color: game.player_color, level: game.level, fen: game.start_fen });
      navigate(`/play/${next.id}`);
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <div
      className={`result-dialog ${o}`}
      role="dialog"
      aria-labelledby="result-title"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="result-card">
        <button className="icon close" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
        <h2 id="result-title">{RESULT_TITLES[o]}</h2>
        <p className="muted">
          {reasonText(game.status)} · {game.result}
        </p>
        {error && <p className="error">{error}</p>}
        <div className="button-row">
          <button className="primary" onClick={rematch} autoFocus>
            <RotateCcw size={16} aria-hidden /> Rematch
          </button>
          <button onClick={() => navigate('/play')}>
            <Plus size={16} aria-hidden /> New game
          </button>
          <Link className="button" to={`/games/${game.id}`}>
            Review
          </Link>
        </div>
      </div>
    </div>
  );
}
