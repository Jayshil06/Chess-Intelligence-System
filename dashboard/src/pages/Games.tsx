import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Download, Play } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, errorText } from '../api.ts';
import type { GameState } from '../api.ts';
import { gameTitle, LEVEL_NAMES, outcome, positionsOf, statusText } from '../chess-utils.ts';
import { Board } from '../components/Board.tsx';
import { MoveList, useArrowKeys } from '../components/MoveList.tsx';
import { PlayerBar } from '../components/PlayerBar.tsx';
import { useTitle } from '../Layout.tsx';

const OUTCOME_TEXT = { win: 'Won', loss: 'Lost', draw: 'Draw' };

export function Games() {
  const { gameId } = useParams();
  const navigate = useNavigate();
  const [games, setGames] = useState<GameState[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useTitle(gameId ? 'Game replay' : 'Games');

  useEffect(() => {
    api.listGames().then(setGames, (e) => setError(errorText(e)));
  }, []);

  const selected = games?.find((g) => g.id === Number(gameId)) ?? null;

  return (
    <div className="games-layout">
      <section className="panel">
        <h1>Games</h1>
        <p className="muted">Every game played against the engine.</p>
        {error && <p className="error">{error}</p>}
        {games?.length === 0 && (
          <p>
            No games yet. <Link to="/play">Play one</Link>.
          </p>
        )}
        <ul className="game-list">
          {games?.map((g) => {
            const o = outcome(g.result, g.player_color);
            return (
              <li key={g.id}>
                <button className={g.id === selected?.id ? 'selected' : ''} onClick={() => navigate(`/games/${g.id}`)}>
                  <span className="game-title">{gameTitle(g)}</span>
                  <span className="muted">
                    {new Date(g.created * 1000).toLocaleString()} · you played {g.player_color} · level {g.level}
                  </span>
                  <span className={`result ${o ?? 'live'}`}>
                    {o ? `${OUTCOME_TEXT[o]} ${g.result}` : 'In progress'} · {g.moves.length} plies
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      {selected ? <Replay key={selected.id} game={selected} /> : games && games.length > 0 && (
        <section className="panel muted">Select a game to replay it.</section>
      )}
    </div>
  );
}

function Replay({ game }: { game: GameState }) {
  const last = game.moves.length;
  const [ply, setPly] = useState(last);

  // Every position of the game, computed once instead of replaying moves on each step
  const positions = useMemo(() => positionsOf(game.start_fen, game.moves), [game]);
  useArrowKeys((delta) => setPly((p) => Math.min(last, Math.max(0, p + delta))));

  const { fen, inCheck } = positions[ply];
  const top = game.player_color === 'white' ? 'black' : 'white';

  return (
    <div className="game-layout">
      <div className="board-area">
        <PlayerBar game={game} color={top} fen={fen} />
        <div className="board-column">
          <Board
            fen={fen}
            orientation={game.player_color}
            legalMoves={[]}
            lastMove={ply > 0 ? game.moves[ply - 1].uci : null}
            inCheck={inCheck}
          />
        </div>
        <PlayerBar game={game} color={game.player_color} fen={fen} />
      </div>
      <aside className="panel side">
        <h2>{gameTitle(game)}</h2>
        <p className="muted">
          You played {game.player_color} against level {game.level} ({LEVEL_NAMES[game.level - 1]})
        </p>
        <p>
          <strong>{game.status === 'active' ? 'In progress' : statusText(game.status, game.result, game.player_color)}</strong>
        </p>
        <div className="button-row replay-controls" role="group" aria-label="Replay controls">
          <button onClick={() => setPly(0)} disabled={ply === 0} aria-label="First move"><ChevronsLeft size={18} /></button>
          <button onClick={() => setPly(ply - 1)} disabled={ply === 0} aria-label="Previous move"><ChevronLeft size={18} /></button>
          <span className="ply-counter">{ply} / {last}</span>
          <button onClick={() => setPly(ply + 1)} disabled={ply === last} aria-label="Next move"><ChevronRight size={18} /></button>
          <button onClick={() => setPly(last)} disabled={ply === last} aria-label="Last move"><ChevronsRight size={18} /></button>
        </div>
        <MoveList moves={game.moves} startFen={game.start_fen} activePly={ply} onSelectPly={setPly} />
        <div className="button-row">
          <a className="button" href={api.pgnUrl(game.id)} download={`game-${game.id}.pgn`}>
            <Download size={16} aria-hidden /> Download PGN
          </a>
          {game.status === 'active' && (
            <Link className="button primary" to={`/play/${game.id}`}>
              <Play size={16} aria-hidden /> Continue
            </Link>
          )}
          <Link className="button" to={`/analysis?fen=${encodeURIComponent(fen)}`}>Analyse this position</Link>
        </div>
      </aside>
    </div>
  );
}
