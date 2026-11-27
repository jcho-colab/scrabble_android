import type { BonusType } from './types';

export const BOARD_SIZE = 15;
export const RACK_SIZE = 7;
export const BINGO_BONUS = 50;
export const MIN_BAG_FOR_SWAP = 7;

export interface LetterDistributionEntry {
  letter: string;
  count: number;
  points: number;
}

/**
 * Official French Scrabble distribution (102 tiles).
 */
export const FRENCH_TILE_DISTRIBUTION: LetterDistributionEntry[] = [
  { letter: 'A', count: 9, points: 1 },
  { letter: 'B', count: 2, points: 3 },
  { letter: 'C', count: 2, points: 3 },
  { letter: 'D', count: 3, points: 2 },
  { letter: 'E', count: 15, points: 1 },
  { letter: 'F', count: 2, points: 4 },
  { letter: 'G', count: 2, points: 2 },
  { letter: 'H', count: 2, points: 4 },
  { letter: 'I', count: 8, points: 1 },
  { letter: 'J', count: 1, points: 8 },
  { letter: 'K', count: 1, points: 10 },
  { letter: 'L', count: 5, points: 1 },
  { letter: 'M', count: 3, points: 2 },
  { letter: 'N', count: 6, points: 1 },
  { letter: 'O', count: 6, points: 1 },
  { letter: 'P', count: 2, points: 3 },
  { letter: 'Q', count: 1, points: 8 },
  { letter: 'R', count: 6, points: 1 },
  { letter: 'S', count: 6, points: 1 },
  { letter: 'T', count: 6, points: 1 },
  { letter: 'U', count: 6, points: 1 },
  { letter: 'V', count: 2, points: 4 },
  { letter: 'W', count: 1, points: 10 },
  { letter: 'X', count: 1, points: 10 },
  { letter: 'Y', count: 1, points: 10 },
  { letter: 'Z', count: 1, points: 10 },
  { letter: '?', count: 2, points: 0 }
];

export const LETTER_POINTS: Record<string, number> = Object.fromEntries(
  FRENCH_TILE_DISTRIBUTION.map((entry) => [entry.letter, entry.points])
);

export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

const TW_COORDS = [
  [0, 0], [0, 7], [0, 14],
  [7, 0], [7, 14],
  [14, 0], [14, 7], [14, 14]
];

const DW_COORDS = [
  [1, 1], [2, 2], [3, 3], [4, 4],
  [1, 13], [2, 12], [3, 11], [4, 10],
  [13, 1], [12, 2], [11, 3], [10, 4],
  [13, 13], [12, 12], [11, 11], [10, 10]
];

const TL_COORDS = [
  [1, 5], [1, 9],
  [5, 1], [5, 5], [5, 9], [5, 13],
  [9, 1], [9, 5], [9, 9], [9, 13],
  [13, 5], [13, 9]
];

const DL_COORDS = [
  [0, 3], [0, 11],
  [2, 6], [2, 8],
  [3, 0], [3, 7], [3, 14],
  [6, 2], [6, 6], [6, 8], [6, 12],
  [7, 3], [7, 11],
  [8, 2], [8, 6], [8, 8], [8, 12],
  [11, 0], [11, 7], [11, 14],
  [12, 6], [12, 8],
  [14, 3], [14, 11]
];

export const BONUS_BOARD: BonusType[][] = (() => {
  const grid: BonusType[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => null)
  );
  for (const [r, c] of TW_COORDS) grid[r][c] = 'TW';
  for (const [r, c] of DW_COORDS) grid[r][c] = 'DW';
  for (const [r, c] of TL_COORDS) grid[r][c] = 'TL';
  for (const [r, c] of DL_COORDS) grid[r][c] = 'DL';
  grid[7][7] = 'STAR';
  return grid;
})();
