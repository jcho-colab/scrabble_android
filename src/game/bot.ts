import { ALPHABET, BOARD_SIZE } from './constants';
import type { FrenchDictionary } from './dictionary';
import { evaluateMove, isBoardEmpty } from './engine';
import type { BoardTile, PendingPlacement, Tile } from './types';

/**
 * Finds a solid, legal French Scrabble move for the offline AI opponent within ~200ms.
 */
export function findBotMove(
  board: (BoardTile | null)[][],
  rack: Tile[],
  dict: FrenchDictionary
): PendingPlacement[] | null {
  if (rack.length === 0) return null;

  // Opening move on empty board
  if (isBoardEmpty(board)) {
    const best = dict.findBestRackWord(rack);
    if (!best) return null;
    const available = [...rack];
    const placements: PendingPlacement[] = [];
    const startCol = Math.max(0, 7 - Math.floor(best.word.length / 2));

    for (let i = 0; i < best.word.length; i++) {
      const ch = best.word[i];
      let idx = available.findIndex((t) => t.letter === ch);
      let assigned: string | undefined;
      if (idx === -1) {
        idx = available.findIndex((t) => t.letter === '?');
        if (idx === -1) return null;
        assigned = ch;
      }
      const [tile] = available.splice(idx, 1);
      placements.push({
        row: 7,
        col: startCol + i,
        tile,
        assignedLetter: assigned
      });
    }
    return placements;
  }

  // Collect occupied cells that have open orthogonal space to hook a word through
  const anchors: Array<{ r: number; c: number; ch: string }> = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      const cell = board[r][c];
      if (!cell) continue;
      const ch = cell.letter === '?' ? cell.assignedLetter ?? '' : cell.letter;
      if (!ch) continue;
      anchors.push({ r, c, ch });
    }
  }

  // Build quick rack frequency filter
  const rackCounts: Record<string, number> = {};
  let jokers = 0;
  for (const t of rack) {
    if (t.letter === '?') jokers++;
    else rackCounts[t.letter] = (rackCounts[t.letter] ?? 0) + 1;
  }

  // Gather candidate words of length 2..8 formable from rack + 1 anchor letter
  const anchorLetters = new Set(anchors.map((a) => a.ch));
  const candidatesByAnchor = new Map<string, string[]>();
  for (const ch of anchorLetters) {
    candidatesByAnchor.set(ch, []);
  }

  const startTime = Date.now();
  for (const word of dict.words) {
    if (word.length < 2 || word.length > 8) continue;
    // Check if word can be formed from rack + 1 extra letter
    const needed: Record<string, number> = {};
    let deficit = 0;
    let missingChar = '';
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      needed[ch] = (needed[ch] ?? 0) + 1;
      if (needed[ch] > (rackCounts[ch] ?? 0)) {
        deficit++;
        missingChar = ch;
        if (deficit > jokers + 1) break;
      }
    }
    if (deficit > jokers + 1) continue;

    if (deficit <= jokers) {
      // Can be formed with any letter present in word as anchor
      for (const ch of anchorLetters) {
        if (word.includes(ch)) {
          const list = candidatesByAnchor.get(ch)!;
          if (list.length < 180) list.push(word);
        }
      }
    } else if (deficit === jokers + 1 && anchorLetters.has(missingChar)) {
      const list = candidatesByAnchor.get(missingChar)!;
      if (list.length < 180) list.push(word);
    }

    if (Date.now() - startTime > 120) break;
  }

  let bestMove: PendingPlacement[] | null = null;
  let bestScore = -1;

  for (const anchor of anchors) {
    if (Date.now() - startTime > 260) break;
    const words = candidatesByAnchor.get(anchor.ch) ?? [];

    for (const word of words) {
      if (Date.now() - startTime > 260) break;
      for (let idx = 0; idx < word.length; idx++) {
        if (word[idx] !== anchor.ch) continue;

        for (const isHoriz of [true, false]) {
          const startR = isHoriz ? anchor.r : anchor.r - idx;
          const startC = isHoriz ? anchor.c - idx : anchor.c;
          const endR = isHoriz ? startR : startR + word.length - 1;
          const endC = isHoriz ? startC + word.length - 1 : startC;

          if (startR < 0 || startC < 0 || endR >= BOARD_SIZE || endC >= BOARD_SIZE) continue;

          // Ensure cells immediately before and after are empty so word doesn't accidentally extend
          const beforeR = isHoriz ? startR : startR - 1;
          const beforeC = isHoriz ? startC - 1 : startC;
          if (beforeR >= 0 && beforeC >= 0 && board[beforeR][beforeC] !== null) continue;

          const afterR = isHoriz ? endR : endR + 1;
          const afterC = isHoriz ? endC + 1 : endC;
          if (afterR < BOARD_SIZE && afterC < BOARD_SIZE && board[afterR][afterC] !== null) continue;

          // Check all intermediate cells don't conflict with existing tiles
          let conflict = false;
          for (let k = 0; k < word.length; k++) {
            const rr = isHoriz ? startR : startR + k;
            const cc = isHoriz ? startC + k : startC;
            const existing = board[rr][cc];
            if (existing) {
              const exCh = existing.letter === '?' ? existing.assignedLetter : existing.letter;
              if (exCh !== word[k]) {
                conflict = true;
                break;
              }
            }
          }
          if (conflict) continue;

          // Match rack tiles to empty positions
          const available = [...rack];
          const placements: PendingPlacement[] = [];
          let possible = true;

          for (let k = 0; k < word.length; k++) {
            const rr = isHoriz ? startR : startR + k;
            const cc = isHoriz ? startC + k : startC;
            if (board[rr][cc] !== null) continue;

            const ch = word[k];
            let tIdx = available.findIndex((t) => t.letter === ch);
            let assigned: string | undefined;
            if (tIdx === -1) {
              tIdx = available.findIndex((t) => t.letter === '?');
              if (tIdx === -1) {
                possible = false;
                break;
              }
              assigned = ch;
            }
            const [tile] = available.splice(tIdx, 1);
            placements.push({ row: rr, col: cc, tile, assignedLetter: assigned });
          }

          if (!possible || placements.length === 0) continue;

          const ev = evaluateMove(board, placements, dict);
          if (ev.valid && ev.totalScore > bestScore) {
            bestScore = ev.totalScore;
            bestMove = placements;
          }
        }
      }
    }
  }

  // Fallback: try simple 2-letter extension with rack letters + jokers if nothing found
  if (!bestMove) {
    for (const anchor of anchors) {
      if (Date.now() - startTime > 320) break;
      for (const [dr, dc] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
        const nr = anchor.r + dr;
        const nc = anchor.c + dc;
        if (nr < 0 || nr >= BOARD_SIZE || nc < 0 || nc >= BOARD_SIZE || board[nr][nc] !== null) continue;
        for (const tile of rack) {
          const lettersToTry = tile.letter === '?' ? ALPHABET.slice(0, 6) : [tile.letter];
          for (const ch of lettersToTry) {
            const placements: PendingPlacement[] = [
              { row: nr, col: nc, tile, assignedLetter: tile.letter === '?' ? ch : undefined }
            ];
            const ev = evaluateMove(board, placements, dict);
            if (ev.valid && ev.totalScore > bestScore) {
              bestScore = ev.totalScore;
              bestMove = placements;
            }
          }
        }
      }
    }
  }

  return bestMove;
}

// End of bot move finder

