import { Chess } from 'chess.js';
import type { Arrow } from 'react-chessboard';
import type { Color, MoveInfo, Score } from './api.ts';

export const LEVEL_NAMES = ['Beginner', 'Novice', 'Casual', 'Club', 'Strong club', 'Expert', 'Master', 'Maximum'];

/** Display name for a game; ids are long random numbers, so they stay in URLs only. */
export const gameTitle = (game: { level: number }) => `Game vs ${LEVEL_NAMES[game.level - 1] ?? 'engine'}`;

/** Board arrow for a suggested UCI move. */
export function bestMoveArrow(uci: string): Arrow {
  return { startSquare: uci.slice(0, 2), endSquare: uci.slice(2, 4), color: 'rgba(64, 156, 255, 0.85)' };
}

/** Destination squares of the legal moves that start on `from`. */
export function legalTargets(legalMoves: string[], from: string): string[] {
  return [...new Set(legalMoves.filter((m) => m.startsWith(from)).map((m) => m.slice(2, 4)))];
}

/** The UCI move for a from/to pair, "promotion" when a piece must be chosen, or null if illegal. */
export function resolveMove(legalMoves: string[], from: string, to: string): string | 'promotion' | null {
  const matches = legalMoves.filter((m) => m.slice(0, 4) === from + to);
  if (matches.length === 0) return null;
  return matches.length > 1 || matches[0].length === 5 ? 'promotion' : matches[0];
}

export function formatScore(score: Score | null): string {
  if (!score) return '—';
  if (score.mate !== null) return score.mate > 0 ? `M${score.mate}` : `-M${-score.mate}`;
  const pawns = (score.cp ?? 0) / 100;
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(2)}`;
}

/** Compact evaluation-bar label: pawns to one decimal or moves to mate, without a sign. */
export function evalLabel(score: Score | null): string {
  if (!score) return '—';
  if (score.mate !== null) return `M${Math.abs(score.mate)}`;
  return (Math.abs(score.cp ?? 0) / 100).toFixed(1);
}

/** White's share of the evaluation bar, 0-100, using the same logistic scale as the engine. */
export function whiteShare(score: Score | null): number {
  if (!score) return 50;
  if (score.mate !== null) return score.mate > 0 ? 100 : 0;
  return 100 / (1 + Math.exp(-(score.cp ?? 0) / 400));
}

const RESULT_TEXT: Record<string, string> = {
  checkmate: 'Checkmate',
  stalemate: 'Stalemate',
  insufficient_material: 'Draw by insufficient material',
  threefold_repetition: 'Draw by threefold repetition',
  fivefold_repetition: 'Draw by fivefold repetition',
  fifty_moves: 'Draw by the fifty-move rule',
  seventyfive_moves: 'Draw by the seventy-five-move rule',
  resigned: 'You resigned',
};

export const reasonText = (status: string) => RESULT_TEXT[status] ?? status.replaceAll('_', ' ');

/** The finished game's result for the player, or null while it is in progress. */
export function outcome(result: string | null, player: Color): 'win' | 'loss' | 'draw' | null {
  if (!result || result === '*') return null;
  if (result === '1/2-1/2') return 'draw';
  return (result === '1-0') === (player === 'white') ? 'win' : 'loss';
}

/** A sentence for the game status from the player's point of view. */
export function statusText(status: string, result: string | null, player: Color): string {
  if (status === 'active') return '';
  const o = outcome(result, player);
  if (!o || o === 'draw' || status === 'resigned') return reasonText(status);
  return `${reasonText(status)} — ${o === 'win' ? 'you win!' : 'the engine wins'}`;
}

const VALUES: Record<string, number> = { q: 9, r: 5, b: 3, n: 3, p: 1 };

function pieceCounts(fen: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const ch of fen.split(' ')[0]) if (/[a-z]/i.test(ch)) counts[ch] = (counts[ch] ?? 0) + 1;
  return counts;
}

/**
 * Pieces each side has captured since `startFen` (White's are Black's lowercase letters and vice versa),
 * and White's material lead in pawns.
 */
export function material(startFen: string, fen: string) {
  const start = pieceCounts(startFen);
  const now = pieceCounts(fen);
  const captured: Record<Color, string[]> = { white: [], black: [] };
  let whiteLead = 0;
  for (const piece of Object.keys(VALUES)) {
    const upper = piece.toUpperCase();
    whiteLead += VALUES[piece] * ((now[upper] ?? 0) - (now[piece] ?? 0));
    // Promotions can leave more pieces than at the start; those count as nothing captured
    captured.white.push(...Array<string>(Math.max(0, (start[piece] ?? 0) - (now[piece] ?? 0))).fill(piece));
    captured.black.push(...Array<string>(Math.max(0, (start[upper] ?? 0) - (now[upper] ?? 0))).fill(upper));
  }
  return { captured, whiteLead };
}

/** The position before any move and after each one. */
export function positionsOf(startFen: string, moves: MoveInfo[]): { fen: string; inCheck: boolean }[] {
  const chess = new Chess(startFen);
  const positions = [{ fen: chess.fen(), inCheck: chess.inCheck() }];
  for (const move of moves) {
    chess.move(move.uci);
    positions.push({ fen: chess.fen(), inCheck: chess.inCheck() });
  }
  return positions;
}

/** Move list rows: [move number, white SAN, black SAN]. Handles games that start with Black to move. */
export function movePairs(moves: MoveInfo[], startFen: string): [number, string, string][] {
  const fields = startFen.split(' ');
  const blackFirst = fields[1] === 'b';
  let number = Number(fields[5] ?? 1) || 1;
  const sans = moves.map((m) => m.san);
  if (blackFirst) sans.unshift('…');
  const rows: [number, string, string][] = [];
  for (let i = 0; i < sans.length; i += 2) rows.push([number++, sans[i], sans[i + 1] ?? '']);
  return rows;
}

/** Square of the given king, read from the FEN placement field. */
export function kingSquare(fen: string, color: Color): string | null {
  const king = color === 'white' ? 'K' : 'k';
  const ranks = fen.split(' ')[0].split('/');
  for (let r = 0; r < 8; r++) {
    let file = 0;
    for (const ch of ranks[r] ?? '') {
      if (ch >= '1' && ch <= '8') file += Number(ch);
      else if (ch === king) return 'abcdefgh'[file] + String(8 - r);
      else file++;
    }
  }
  return null;
}

/** Squares that hold a piece, read from the FEN placement field. */
export function occupiedSquares(fen: string): Set<string> {
  const squares = new Set<string>();
  fen.split(' ')[0].split('/').forEach((rank, r) => {
    let file = 0;
    for (const ch of rank) {
      if (ch >= '1' && ch <= '8') file += Number(ch);
      else squares.add('abcdefgh'[file++] + String(8 - r));
    }
  });
  return squares;
}
