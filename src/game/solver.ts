import { BINGO_BONUS, BOARD_SIZE, BONUS_BOARD, LETTER_POINTS, RACK_SIZE } from './constants';
import type { FrenchDictionary } from './dictionary';
import { isBoardEmpty } from './engine';
import type { BoardTile, Tile } from './types';

export interface BestBoardMove {
  word: string;
  score: number;
}

const ALL_LETTERS_MASK = (1 << 26) - 1;

function getMultipliers(r: number, c: number): { letterMult: number; wordMult: number } {
  const b = BONUS_BOARD[r][c];
  if (b === 'DL') return { letterMult: 2, wordMult: 1 };
  if (b === 'TL') return { letterMult: 3, wordMult: 1 };
  if (b === 'DW' || b === 'STAR') return { letterMult: 1, wordMult: 2 };
  if (b === 'TW') return { letterMult: 1, wordMult: 3 };
  return { letterMult: 1, wordMult: 1 };
}

function tileChar(tile: BoardTile): string {
  return tile.letter === '?' ? (tile.assignedLetter ?? '?') : tile.letter;
}

function passesMaskWithJokers(wordMask: number, allowedMask: number, jokers: number): boolean {
  const extra = wordMask & ~allowedMask;
  if (extra === 0) return true;
  if (jokers === 0) return false;
  const x1 = extra & (extra - 1);
  if (jokers === 1) return x1 === 0;
  return (x1 & (x1 - 1)) === 0;
}

/**
 * Finds the maximum legal score achievable on the current board with the given rack,
 * including all board bonus squares (LD, LT, MD, MT, ★) and cross-words.
 */
export function findBestBoardMove(
  board: (BoardTile | null)[][],
  rack: Tile[],
  dict: FrenchDictionary
): BestBoardMove | null {
  if (rack.length === 0) return null;

  const rackCounts = new Int32Array(26);
  let rackMask = 0;
  let jokers = 0;
  for (const t of rack) {
    if (t.letter === '?') {
      jokers++;
    } else {
      const idx = t.letter.charCodeAt(0) - 65;
      if (idx >= 0 && idx < 26) {
        rackCounts[idx]++;
        rackMask |= 1 << idx;
      }
    }
  }

  const { wordArray, wordMasks } = dict;
  let best: BestBoardMove | null = null;

  // Empty board: place across (7,7) horizontally (symmetric with vertical)
  if (isBoardEmpty(board)) {
    if (rack.length < 2) return null;
    const needed = new Int32Array(26);
    for (let i = 0; i < wordArray.length; i++) {
      const w = wordArray[i];
      if (w.length > rack.length) continue;
      if (!passesMaskWithJokers(wordMasks[i], rackMask, jokers)) continue;

      needed.fill(0);
      let jokersLeft = jokers;
      let ok = true;
      for (let k = 0; k < w.length; k++) {
        const ch = w.charCodeAt(k) - 65;
        needed[ch]++;
        if (needed[ch] > rackCounts[ch]) {
          if (jokersLeft > 0) jokersLeft--;
          else {
            ok = false;
            break;
          }
        }
      }
      if (!ok) continue;

      const minStart = Math.max(0, 7 - w.length + 1);
      const maxStart = Math.min(7, BOARD_SIZE - w.length);
      const bingo = w.length === RACK_SIZE ? BINGO_BONUS : 0;

      for (let startC = minStart; startC <= maxStart; startC++) {
        // Assign jokers greedily to positions with lowest letter multiplier when a letter exceeds rackCounts
        let score = scorePlacementLine(
          w,
          (k) => ({ r: 7, c: startC + k, existing: null }),
          rackCounts
        );
        score += bingo;
        if (!best || score > best.score) {
          best = { word: w, score };
        }
      }
    }
    return best;
  }

  // Precompute cross-checks & anchors
  // dir = 0 (horizontal word): cross-checks look vertically
  // dir = 1 (vertical word): cross-checks look horizontally
  const isOccupied = Array.from({ length: BOARD_SIZE }, (_, r) =>
    Array.from({ length: BOARD_SIZE }, (__, c) => board[r][c] !== null)
  );
  const isAnchor = Array.from({ length: BOARD_SIZE }, () => new Uint8Array(BOARD_SIZE));
  const vMask = Array.from({ length: BOARD_SIZE }, () => new Int32Array(BOARD_SIZE));
  const vBase = Array.from({ length: BOARD_SIZE }, () => new Int32Array(BOARD_SIZE));
  const hMask = Array.from({ length: BOARD_SIZE }, () => new Int32Array(BOARD_SIZE));
  const hBase = Array.from({ length: BOARD_SIZE }, () => new Int32Array(BOARD_SIZE));

  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (isOccupied[r][c]) continue;
      if (
        (r > 0 && isOccupied[r - 1][c]) ||
        (r < BOARD_SIZE - 1 && isOccupied[r + 1][c]) ||
        (c > 0 && isOccupied[r][c - 1]) ||
        (c < BOARD_SIZE - 1 && isOccupied[r][c + 1])
      ) {
        isAnchor[r][c] = 1;
      }

      // Vertical cross-word check at (r, c)
      let top = r - 1;
      let prefix = '';
      let basePts = 0;
      while (top >= 0 && board[top][c]) {
        const t = board[top][c]!;
        prefix = tileChar(t) + prefix;
        basePts += t.points;
        top--;
      }
      let bot = r + 1;
      let suffix = '';
      while (bot < BOARD_SIZE && board[bot][c]) {
        const t = board[bot][c]!;
        suffix += tileChar(t);
        basePts += t.points;
        bot++;
      }
      if (prefix.length === 0 && suffix.length === 0) {
        vMask[r][c] = ALL_LETTERS_MASK;
        vBase[r][c] = -1;
      } else {
        let mask = 0;
        for (let k = 0; k < 26; k++) {
          if (dict.words.has(prefix + String.fromCharCode(65 + k) + suffix)) {
            mask |= 1 << k;
          }
        }
        vMask[r][c] = mask;
        vBase[r][c] = basePts;
      }

      // Horizontal cross-word check at (r, c)
      let left = c - 1;
      let hPrefix = '';
      let hBasePts = 0;
      while (left >= 0 && board[r][left]) {
        const t = board[r][left]!;
        hPrefix = tileChar(t) + hPrefix;
        hBasePts += t.points;
        left--;
      }
      let right = c + 1;
      let hSuffix = '';
      while (right < BOARD_SIZE && board[r][right]) {
        const t = board[r][right]!;
        hSuffix += tileChar(t);
        hBasePts += t.points;
        right++;
      }
      if (hPrefix.length === 0 && hSuffix.length === 0) {
        hMask[r][c] = ALL_LETTERS_MASK;
        hBase[r][c] = -1;
      } else {
        let mask = 0;
        for (let k = 0; k < 26; k++) {
          if (dict.words.has(hPrefix + String.fromCharCode(65 + k) + hSuffix)) {
            mask |= 1 << k;
          }
        }
        hMask[r][c] = mask;
        hBase[r][c] = hBasePts;
      }
    }
  }

  const startTime = Date.now();
  const needed = new Int32Array(26);

  const solveLine = (isHorizontal: boolean, fixedIdx: number) => {
    let lineMask = rackMask;
    let existingCount = 0;
    let hasAnyAnchorOrTile = false;

    for (let pos = 0; pos < BOARD_SIZE; pos++) {
      const r = isHorizontal ? fixedIdx : pos;
      const c = isHorizontal ? pos : fixedIdx;
      const cell = board[r][c];
      if (cell) {
        existingCount++;
        hasAnyAnchorOrTile = true;
        const idx = tileChar(cell).charCodeAt(0) - 65;
        if (idx >= 0 && idx < 26) lineMask |= 1 << idx;
      } else if (isAnchor[r][c]) {
        hasAnyAnchorOrTile = true;
      }
    }

    if (!hasAnyAnchorOrTile) return;
    const maxLen = Math.min(BOARD_SIZE, existingCount + rack.length);

    for (let i = 0; i < wordArray.length; i++) {
      if ((i & 4095) === 0 && Date.now() - startTime > 320) return;

      const w = wordArray[i];
      const len = w.length;
      if (len > maxLen) continue;
      if (!passesMaskWithJokers(wordMasks[i], lineMask, jokers)) continue;

      for (let start = 0; start <= BOARD_SIZE - len; start++) {
        // Must not extend into occupied neighbor before start or after end
        if (start > 0) {
          const br = isHorizontal ? fixedIdx : start - 1;
          const bc = isHorizontal ? start - 1 : fixedIdx;
          if (isOccupied[br][bc]) continue;
        }
        if (start + len < BOARD_SIZE) {
          const ar = isHorizontal ? fixedIdx : start + len;
          const ac = isHorizontal ? start + len : fixedIdx;
          if (isOccupied[ar][ac]) continue;
        }

        let touchesAnchorOrExisting = false;
        let placedCount = 0;
        let possible = true;

        for (let k = 0; k < len; k++) {
          const r = isHorizontal ? fixedIdx : start + k;
          const c = isHorizontal ? start + k : fixedIdx;
          const cell = board[r][c];
          if (cell) {
            if (tileChar(cell) !== w[k]) {
              possible = false;
              break;
            }
            touchesAnchorOrExisting = true;
          } else {
            const crossMask = isHorizontal ? vMask[r][c] : hMask[r][c];
            const chBit = 1 << (w.charCodeAt(k) - 65);
            if ((crossMask & chBit) === 0) {
              possible = false;
              break;
            }
            if (isAnchor[r][c]) touchesAnchorOrExisting = true;
            placedCount++;
          }
        }

        if (!possible || !touchesAnchorOrExisting || placedCount === 0 || placedCount > rack.length) {
          continue;
        }

        // Verify placed letters fit rack + jokers
        needed.fill(0);
        let jokersLeft = jokers;
        let rackOk = true;
        for (let k = 0; k < len; k++) {
          const r = isHorizontal ? fixedIdx : start + k;
          const c = isHorizontal ? start + k : fixedIdx;
          if (isOccupied[r][c]) continue;
          const ch = w.charCodeAt(k) - 65;
          needed[ch]++;
          if (needed[ch] > rackCounts[ch]) {
            if (jokersLeft > 0) jokersLeft--;
            else {
              rackOk = false;
              break;
            }
          }
        }
        if (!rackOk) continue;

        // Score main word + cross-words, putting jokers on lowest-impact squares
        const score = scoreLineWithCrossWords(
          w,
          isHorizontal,
          fixedIdx,
          start,
          board,
          rackCounts,
          isHorizontal ? vBase : hBase,
          placedCount
        );

        if (!best || score > best.score) {
          best = { word: w, score };
        }
      }
    }
  };

  for (let idx = 0; idx < BOARD_SIZE; idx++) {
    if (Date.now() - startTime > 320) break;
    solveLine(true, idx);
    if (Date.now() - startTime > 320) break;
    solveLine(false, idx);
  }

  return best;
}

function scorePlacementLine(
  word: string,
  getCell: (k: number) => { r: number; c: number; existing: BoardTile | null },
  rackCounts: Int32Array
): number {
  const counts = new Int32Array(26);
  for (let k = 0; k < word.length; k++) {
    counts[word.charCodeAt(k) - 65]++;
  }

  // Determine which characters require a joker and pick lowest letterMult positions for jokers
  const isJokerPos = new Uint8Array(word.length);
  for (let ch = 0; ch < 26; ch++) {
    let extra = counts[ch] - rackCounts[ch];
    if (extra > 0) {
      const positions: Array<{ k: number; mult: number }> = [];
      for (let k = 0; k < word.length; k++) {
        if (word.charCodeAt(k) - 65 === ch) {
          const { r, c } = getCell(k);
          positions.push({ k, mult: getMultipliers(r, c).letterMult });
        }
      }
      positions.sort((a, b) => a.mult - b.mult);
      for (let i = 0; i < extra; i++) {
        isJokerPos[positions[i].k] = 1;
      }
    }
  }

  let mainWordPts = 0;
  let wordMult = 1;
  for (let k = 0; k < word.length; k++) {
    const { r, c } = getCell(k);
    const { letterMult, wordMult: wm } = getMultipliers(r, c);
    const pts = isJokerPos[k] ? 0 : LETTER_POINTS[word[k]] ?? 0;
    mainWordPts += pts * letterMult;
    wordMult *= wm;
  }

  return mainWordPts * wordMult;
}

function scoreLineWithCrossWords(
  word: string,
  isHorizontal: boolean,
  fixedIdx: number,
  start: number,
  board: (BoardTile | null)[][],
  rackCounts: Int32Array,
  crossBase: Int32Array[],
  placedCount: number
): number {
  const counts = new Int32Array(26);
  for (let k = 0; k < word.length; k++) {
    const r = isHorizontal ? fixedIdx : start + k;
    const c = isHorizontal ? start + k : fixedIdx;
    if (!board[r][c]) {
      counts[word.charCodeAt(k) - 65]++;
    }
  }

  // Decide joker placement among newly placed positions (minimizing lost letterMult + crossMult points)
  const isJokerPos = new Uint8Array(word.length);
  for (let ch = 0; ch < 26; ch++) {
    const extra = counts[ch] - rackCounts[ch];
    if (extra > 0) {
      const positions: Array<{ k: number; impact: number }> = [];
      for (let k = 0; k < word.length; k++) {
        const r = isHorizontal ? fixedIdx : start + k;
        const c = isHorizontal ? start + k : fixedIdx;
        if (!board[r][c] && word.charCodeAt(k) - 65 === ch) {
          const { letterMult, wordMult } = getMultipliers(r, c);
          const hasCross = crossBase[r][c] >= 0 ? 1 : 0;
          positions.push({ k, impact: letterMult * (wordMult + hasCross * wordMult) });
        }
      }
      positions.sort((a, b) => a.impact - b.impact);
      for (let i = 0; i < extra && i < positions.length; i++) {
        isJokerPos[positions[i].k] = 1;
      }
    }
  }

  let mainScore = 0;
  let mainWordMult = 1;
  let crossTotal = 0;

  for (let k = 0; k < word.length; k++) {
    const r = isHorizontal ? fixedIdx : start + k;
    const c = isHorizontal ? start + k : fixedIdx;
    const existing = board[r][c];
    if (existing) {
      mainScore += existing.points;
    } else {
      const { letterMult, wordMult } = getMultipliers(r, c);
      const pts = isJokerPos[k] ? 0 : LETTER_POINTS[word[k]] ?? 0;
      mainScore += pts * letterMult;
      mainWordMult *= wordMult;

      const cBase = crossBase[r][c];
      if (cBase >= 0) {
        crossTotal += (cBase + pts * letterMult) * wordMult;
      }
    }
  }

  return mainScore * mainWordMult + crossTotal + (placedCount === RACK_SIZE ? BINGO_BONUS : 0);
}
