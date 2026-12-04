import { Bot, User } from 'lucide-react';
import { defaultPieces } from 'react-chessboard';
import type { Color, GameState } from '../api.ts';
import { LEVEL_NAMES, material } from '../chess-utils.ts';

const NAMES: Record<string, string> = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

/** Name, captured pieces and material lead for one side of the board. */
export function PlayerBar({ game, color, fen }: { game: GameState; color: Color; fen: string }) {
  const { captured, whiteLead } = material(game.start_fen, fen);
  const lead = color === 'white' ? whiteLead : -whiteLead;
  const pieces = captured[color];
  const isEngine = color !== game.player_color;
  const toMove = game.status === 'active' && fen.split(' ')[1] === color[0];
  const Icon = isEngine ? Bot : User;
  return (
    <div className={`player-bar ${toMove ? 'to-move' : ''}`}>
      <span className={`avatar ${color}`} aria-hidden>
        <Icon size={18} />
      </span>
      <span className="player-name">
        {isEngine ? 'Engine' : 'You'}
        <span className="muted"> · {isEngine ? `Level ${game.level} (${LEVEL_NAMES[game.level - 1]})` : color}</span>
      </span>
      <span
        className="captured"
        aria-label={pieces.length ? `Captured ${pieces.map((p) => NAMES[p.toLowerCase()]).join(', ')}` : 'No captures'}
      >
        {pieces.map((p, i) => (
          <span key={i} className={`piece ${p === pieces[i - 1] ? 'same' : ''}`}>
            {defaultPieces[(p === p.toUpperCase() ? 'w' : 'b') + p.toUpperCase()]()}
          </span>
        ))}
        {lead > 0 && <span className="lead"> +{lead}</span>}
      </span>
    </div>
  );
}
