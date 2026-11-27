import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findBotMove } from './bot';
import { BINGO_BONUS } from './constants';
import { FrenchDictionary } from './dictionary';
import {
  applyPassMove,
  applyPlayMove,
  applySwapMove,
  createEmptyBoard,
  createNewGame,
  createTileBag,
  endGameManually,
  evaluateMove,
  reorderRackTiles
} from './engine';
import { getNextOngoingPartyId, getOngoingParties, isPartyMyTurn, type PartyRecord } from './partyStore';
import { findBestBoardMove } from './solver';
import type { Tile } from './types';

const dictText = fs.readFileSync(path.resolve('public/dict-fr.txt'), 'utf8');
const dict = FrenchDictionary.fromText(dictText);

function makeTile(id: string, letter: string, points: number): Tile {
  return { id, letter, points };
}

describe('French Scrabble Engine', () => {
  it('creates an official 102-tile French bag', () => {
    const bag = createTileBag();
    expect(bag).toHaveLength(102);
    const jokers = bag.filter((t) => t.letter === '?');
    expect(jokers).toHaveLength(2);
    expect(jokers.every((j) => j.points === 0)).toBe(true);
    const eTiles = bag.filter((t) => t.letter === 'E');
    expect(eTiles).toHaveLength(15);
  });

  it('loads over 300k French words and validates strict dictionary rules', () => {
    expect(dict.size).toBeGreaterThan(300000);
    expect(dict.has('MAISON')).toBe(true);
    expect(dict.has('CHAT')).toBe(true);
    expect(dict.has('AA')).toBe(true);
    expect(dict.has('XQZ')).toBe(false);
  });

  it('requires first move to cover center star and have >= 2 tiles', () => {
    const board = createEmptyBoard();
    const res1 = evaluateMove(board, [{ row: 7, col: 7, tile: makeTile('1', 'A', 1) }], dict);
    expect(res1.valid).toBe(false);

    const resOffCenter = evaluateMove(
      board,
      [
        { row: 0, col: 0, tile: makeTile('1', 'L', 1) },
        { row: 0, col: 1, tile: makeTile('2', 'A', 1) }
      ],
      dict
    );
    expect(resOffCenter.valid).toBe(false);

    const resValid = evaluateMove(
      board,
      [
        { row: 7, col: 7, tile: makeTile('1', 'C', 3) },
        { row: 7, col: 8, tile: makeTile('2', 'H', 4) },
        { row: 7, col: 9, tile: makeTile('3', 'A', 1) },
        { row: 7, col: 10, tile: makeTile('4', 'T', 1) }
      ],
      dict
    );
    expect(resValid.valid).toBe(true);
    // C(3) + H(4) + A(1) + T(1) = 9, center STAR = x2 => 18, baseMoveScore = 9
    expect(resValid.totalScore).toBe(18);
    expect(resValid.baseMoveScore).toBe(9);
  });

  it('scores jokers as 0 points and awards 50pt bingo bonus for 7 tiles', () => {
    const board = createEmptyBoard();
    // Play MAISON? -> MAISONS across (7,4)..(7,10) with ? at (7,10) on DL (doesn't matter since 0pt)
    const placements = [
      { row: 7, col: 4, tile: makeTile('1', 'M', 2) },
      { row: 7, col: 5, tile: makeTile('2', 'A', 1) },
      { row: 7, col: 6, tile: makeTile('3', 'I', 1) },
      { row: 7, col: 7, tile: makeTile('4', 'S', 1) }, // STAR x2
      { row: 7, col: 8, tile: makeTile('5', 'O', 1) },
      { row: 7, col: 9, tile: makeTile('6', 'N', 1) },
      { row: 7, col: 10, tile: makeTile('7', '?', 0), assignedLetter: 'S' }
    ];
    const ev = evaluateMove(board, placements, dict);
    expect(ev.valid).toBe(true);
    expect(ev.bingoBonus).toBe(true);
    // Base letter points = 2+1+1+1+1+1+0 = 7; STAR x2 => 14 + 50 = 64
    expect(ev.totalScore).toBe(14 + BINGO_BONUS);
    expect(ev.baseMoveScore).toBe(7 + BINGO_BONUS);
  });

  it('computes best rack word ignoring board bonuses with jokers', () => {
    const rack: Tile[] = [
      makeTile('1', 'C', 3),
      makeTile('2', 'H', 4),
      makeTile('3', 'A', 1),
      makeTile('4', 'T', 1),
      makeTile('5', 'S', 1),
      makeTile('6', 'E', 1),
      makeTile('7', '?', 0)
    ];
    const best = dict.findBestRackWord(rack);
    expect(best).not.toBeNull();
    expect(best!.score).toBeGreaterThanOrEqual(11);
    expect(dict.has(best!.word)).toBe(true);
  });

  it('handles swaps, passes, and bot moves cleanly', () => {
    const game = createNewGame({
      mode: 'bot',
      playerNames: ['Alice', 'Robot'],
      botSecondPlayer: true
    });
    const swapIds = [game.players[0].rack[0].id, game.players[0].rack[1].id];
    const swapRes = applySwapMove(game, swapIds);
    expect(swapRes.ok).toBe(true);
    if (!swapRes.ok) return;
    expect(swapRes.state.currentPlayerIndex).toBe(1);

    const botMove = findBotMove(swapRes.state.board, swapRes.state.players[1].rack, dict);
    if (botMove) {
      const playRes = applyPlayMove(swapRes.state, botMove, dict);
      expect(playRes.ok).toBe(true);
    } else {
      const passRes = applyPassMove(swapRes.state);
      expect(passRes.ok).toBe(true);
    }
  });

  it('supports manual party termination and cycling across multiple ongoing parties', () => {
    const g1 = createNewGame({ mode: 'bot', playerNames: ['Jean', 'Robot'], botSecondPlayer: true });
    g1.players[0].score = 45;
    g1.players[1].score = 30;
    const g2 = createNewGame({ mode: 'online', playerNames: ['Jean', 'Ami'], roomCode: 'ABC123' });
    g2.currentPlayerIndex = 1; // Opponent's turn

    const parties: PartyRecord[] = [
      { id: 'p1', myPlayerIndex: 0, onlineRole: null, game: g1, updatedAt: 1 },
      { id: 'p2', myPlayerIndex: 0, onlineRole: 'host', roomCode: 'ABC123', game: g2, updatedAt: 2 }
    ];

    expect(getOngoingParties(parties)).toHaveLength(2);
    expect(isPartyMyTurn(parties[0])).toBe(true);
    expect(isPartyMyTurn(parties[1])).toBe(false);
    expect(getNextOngoingPartyId(parties, 'p1')).toBe('p2');
    expect(getNextOngoingPartyId(parties, 'p2')).toBe('p1');

    const ended = endGameManually(g1, 'Jean');
    expect(ended.status).toBe('finished');
    expect(ended.winnerId).toBe(g1.players[0].id);
    expect(ended.endReason).toContain('Jean');
  });

  it('finds optimal board move including bonus squares and cross-words', () => {
    const board = createEmptyBoard();
    const rack: Tile[] = [
      makeTile('1', 'Z', 10),
      makeTile('2', 'E', 1),
      makeTile('3', 'N', 1),
      makeTile('4', 'A', 1),
      makeTile('5', 'I', 1),
      makeTile('6', 'S', 1),
      makeTile('7', '?', 0)
    ];

    // On empty board, placing Z(10) on DL (7,3) or (7,11) with STAR (7,7) gives much higher score than base rack word
    const t0 = Date.now();
    const bestEmpty = findBestBoardMove(board, rack, dict);
    const elapsed = Date.now() - t0;
    expect(bestEmpty).not.toBeNull();
    expect(bestEmpty!.score).toBeGreaterThanOrEqual(70); // 7-letter bingo + STAR + DL
    expect(elapsed).toBeLessThan(1000);

    // Place CHAT at center, then check best move hooking onto it with bonuses
    const play1 = evaluateMove(
      board,
      [
        { row: 7, col: 7, tile: makeTile('c1', 'C', 3) },
        { row: 7, col: 8, tile: makeTile('c2', 'H', 4) },
        { row: 7, col: 9, tile: makeTile('c3', 'A', 1) },
        { row: 7, col: 10, tile: makeTile('c4', 'T', 1) }
      ],
      dict
    );
    expect(play1.valid).toBe(true);
    board[7][7] = { ...makeTile('c1', 'C', 3) };
    board[7][8] = { ...makeTile('c2', 'H', 4) };
    board[7][9] = { ...makeTile('c3', 'A', 1) };
    board[7][10] = { ...makeTile('c4', 'T', 1) };

    const bestOccupied = findBestBoardMove(board, rack, dict);
    expect(bestOccupied).not.toBeNull();
    expect(bestOccupied!.score).toBeGreaterThan(20);
  });

  it('reorders tiles manually on the rack in both directions', () => {
    const rack: Tile[] = [
      makeTile('1', 'A', 1),
      makeTile('2', 'B', 3),
      makeTile('3', 'C', 3),
      makeTile('4', 'D', 2)
    ];
    expect(reorderRackTiles(rack, '4', '1').map((t) => t.id)).toEqual(['4', '1', '2', '3']);
    expect(reorderRackTiles(rack, '1', '3').map((t) => t.id)).toEqual(['2', '3', '1', '4']);
    expect(reorderRackTiles(rack, '2', null).map((t) => t.id)).toEqual(['1', '3', '4', '2']);
  });
});
