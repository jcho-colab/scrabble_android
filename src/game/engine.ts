import {
  BINGO_BONUS,
  BOARD_SIZE,
  BONUS_BOARD,
  FRENCH_TILE_DISTRIBUTION,
  MIN_BAG_FOR_SWAP,
  RACK_SIZE
} from './constants';
import type { FrenchDictionary } from './dictionary';
import type {
  BoardTile,
  GameMode,
  GameState,
  MoveEvaluation,
  PendingPlacement,
  Player,
  Tile,
  WordResult
} from './types';

export function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function reorderRackTiles(
  rack: Tile[],
  draggedId: string,
  targetId: string | null
): Tile[] {
  const oldIdx = rack.findIndex((t) => t.id === draggedId);
  if (oldIdx === -1) return rack;
  if (targetId === draggedId) return rack;

  const targetOrigIdx = targetId ? rack.findIndex((t) => t.id === targetId) : rack.length - 1;
  if (targetOrigIdx === -1) return rack;

  const next = [...rack];
  const [dragged] = next.splice(oldIdx, 1);

  if (!targetId) {
    next.push(dragged);
    return next;
  }

  const targetNewIdx = next.findIndex((t) => t.id === targetId);
  if (targetNewIdx === -1) {
    next.push(dragged);
    return next;
  }

  const insertAt = oldIdx < targetOrigIdx ? targetNewIdx + 1 : targetNewIdx;
  next.splice(insertAt, 0, dragged);
  return next;
}

export function createTileBag(): Tile[] {
  const bag: Tile[] = [];
  let idx = 0;
  for (const entry of FRENCH_TILE_DISTRIBUTION) {
    for (let i = 0; i < entry.count; i++) {
      bag.push({
        id: `t-${idx++}`,
        letter: entry.letter,
        points: entry.points
      });
    }
  }
  return shuffleArray(bag);
}

export function createEmptyBoard(): (BoardTile | null)[][] {
  return Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => null)
  );
}

export function isBoardEmpty(board: (BoardTile | null)[][]): boolean {
  for (let r = 0; r < BOARD_SIZE; r++) {
    for (let c = 0; c < BOARD_SIZE; c++) {
      if (board[r][c] !== null) return false;
    }
  }
  return true;
}

export function createNewGame(params: {
  mode: GameMode;
  playerNames: string[];
  roomCode?: string;
  botSecondPlayer?: boolean;
}): GameState {
  const bag = createTileBag();
  const players: Player[] = params.playerNames.map((name, i) => {
    const rack = bag.splice(0, RACK_SIZE);
    return {
      id: `p-${i + 1}`,
      name: name.trim() || `Joueur ${i + 1}`,
      score: 0,
      rack,
      isBot: Boolean(params.botSecondPlayer && i === 1)
    };
  });

  return {
    version: 1,
    roomCode: params.roomCode,
    mode: params.mode,
    status: 'playing',
    board: createEmptyBoard(),
    bag,
    players,
    currentPlayerIndex: 0,
    consecutiveZeroTurns: 0,
    turnNumber: 1,
    lastMoveCoords: [],
    history: [],
    winnerId: null
  };
}

function getEffectiveLetter(tile: Tile | BoardTile, assignedLetter?: string): string {
  if (tile.letter === '?') {
    return (assignedLetter ?? (tile as BoardTile).assignedLetter ?? '').toUpperCase();
  }
  return tile.letter;
}

export function evaluateMove(
  board: (BoardTile | null)[][],
  placements: PendingPlacement[],
  dict?: FrenchDictionary | null
): MoveEvaluation {
  const fail = (error: string, invalidWords: string[] = []): MoveEvaluation => ({
    valid: false,
    error,
    invalidWords,
    words: [],
    totalScore: 0,
    baseMoveScore: 0,
    bingoBonus: false
  });

  if (placements.length === 0) {
    return fail('Placez au moins une lettre sur le plateau.');
  }

  const placementMap = new Map<string, PendingPlacement>();
  for (const p of placements) {
    if (p.row < 0 || p.row >= BOARD_SIZE || p.col < 0 || p.col >= BOARD_SIZE) {
      return fail('Placement hors du plateau.');
    }
    const key = `${p.row},${p.col}`;
    if (placementMap.has(key)) {
      return fail('Deux tuiles ne peuvent pas occuper la même case.');
    }
    if (board[p.row][p.col] !== null) {
      return fail('Une case choisie est déjà occupée.');
    }
    if (p.tile.letter === '?' && (!p.assignedLetter || !/^[A-Z]$/.test(p.assignedLetter))) {
      return fail('Choisissez une lettre pour votre joker.');
    }
    placementMap.set(key, p);
  }

  const sameRow = placements.every((p) => p.row === placements[0].row);
  const sameCol = placements.every((p) => p.col === placements[0].col);
  if (!sameRow && !sameCol) {
    return fail('Les lettres posées doivent être alignées sur une même ligne ou colonne.');
  }

  const boardEmpty = isBoardEmpty(board);
  if (boardEmpty) {
    if (placements.length < 2) {
      return fail('Le premier mot doit contenir au moins 2 lettres.');
    }
    const coversCenter = placements.some((p) => p.row === 7 && p.col === 7);
    if (!coversCenter) {
      return fail('Le premier mot doit recouvrir l’étoile centrale.');
    }
  } else {
    const dirs = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1]
    ];
    const touchesExisting = placements.some((p) =>
      dirs.some(([dr, dc]) => {
        const nr = p.row + dr;
        const nc = p.col + dc;
        return nr >= 0 && nr < BOARD_SIZE && nc >= 0 && nc < BOARD_SIZE && board[nr][nc] !== null;
      })
    );
    if (!touchesExisting) {
      return fail('Votre mot doit être rattaché à une lettre déjà posée.');
    }
  }

  const getCell = (r: number, c: number): { tile: Tile | BoardTile; isNew: boolean; assignedLetter?: string } | null => {
    const existing = board[r][c];
    if (existing) {
      return { tile: existing, isNew: false, assignedLetter: existing.assignedLetter };
    }
    const pending = placementMap.get(`${r},${c}`);
    if (pending) {
      return { tile: pending.tile, isNew: true, assignedLetter: pending.assignedLetter };
    }
    return null;
  };

  // Verify no gaps along placement line
  if (placements.length > 1) {
    if (sameRow) {
      const r = placements[0].row;
      const minC = Math.min(...placements.map((p) => p.col));
      const maxC = Math.max(...placements.map((p) => p.col));
      for (let c = minC; c <= maxC; c++) {
        if (!getCell(r, c)) {
          return fail('Les lettres du mot ne doivent pas laisser de case vide entre elles.');
        }
      }
    } else {
      const c = placements[0].col;
      const minR = Math.min(...placements.map((p) => p.row));
      const maxR = Math.max(...placements.map((p) => p.row));
      for (let r = minR; r <= maxR; r++) {
        if (!getCell(r, c)) {
          return fail('Les lettres du mot ne doivent pas laisser de case vide entre elles.');
        }
      }
    }
  }

  const extractWord = (startR: number, startC: number, dr: number, dc: number): (WordResult & { baseScore: number }) | null => {
    let r = startR;
    let c = startC;
    while (r - dr >= 0 && r - dr < BOARD_SIZE && c - dc >= 0 && c - dc < BOARD_SIZE && getCell(r - dr, c - dc)) {
      r -= dr;
      c -= dc;
    }

    const letters: string[] = [];
    const coords: Array<{ row: number; col: number }> = [];
    let wordScore = 0;
    let baseScore = 0;
    let wordMultiplier = 1;

    while (r >= 0 && r < BOARD_SIZE && c >= 0 && c < BOARD_SIZE) {
      const cell = getCell(r, c);
      if (!cell) break;
      const ch = getEffectiveLetter(cell.tile, cell.assignedLetter);
      letters.push(ch);
      coords.push({ row: r, col: c });

      const pts = cell.tile.points;
      baseScore += pts;

      let letterMult = 1;
      if (cell.isNew) {
        const bonus = BONUS_BOARD[r][c];
        if (bonus === 'DL') letterMult = 2;
        else if (bonus === 'TL') letterMult = 3;
        else if (bonus === 'DW' || bonus === 'STAR') wordMultiplier *= 2;
        else if (bonus === 'TW') wordMultiplier *= 3;
      }
      wordScore += pts * letterMult;
      r += dr;
      c += dc;
    }

    if (letters.length < 2) return null;
    return {
      word: letters.join(''),
      score: wordScore * wordMultiplier,
      baseScore,
      coords
    };
  };

  const formed: Array<WordResult & { baseScore: number }> = [];
  const seenWordKeys = new Set<string>();

  const pushUnique = (w: (WordResult & { baseScore: number }) | null) => {
    if (!w) return;
    const key = `${w.coords[0].row},${w.coords[0].col}->${w.coords[w.coords.length - 1].row},${w.coords[w.coords.length - 1].col}`;
    if (!seenWordKeys.has(key)) {
      seenWordKeys.add(key);
      formed.push(w);
    }
  };

  if (placements.length === 1) {
    pushUnique(extractWord(placements[0].row, placements[0].col, 0, 1));
    pushUnique(extractWord(placements[0].row, placements[0].col, 1, 0));
  } else if (sameRow) {
    pushUnique(extractWord(placements[0].row, placements[0].col, 0, 1));
    for (const p of placements) {
      pushUnique(extractWord(p.row, p.col, 1, 0));
    }
  } else {
    pushUnique(extractWord(placements[0].row, placements[0].col, 1, 0));
    for (const p of placements) {
      pushUnique(extractWord(p.row, p.col, 0, 1));
    }
  }

  if (formed.length === 0) {
    return fail('Formez un mot d’au moins 2 lettres.');
  }

  const bingoBonus = placements.length === RACK_SIZE;
  const totalScore = formed.reduce((acc, w) => acc + w.score, 0) + (bingoBonus ? BINGO_BONUS : 0);
  const baseMoveScore = formed.reduce((acc, w) => acc + w.baseScore, 0) + (bingoBonus ? BINGO_BONUS : 0);
  const words: WordResult[] = formed.map(({ word, score, coords }) => ({ word, score, coords }));

  const invalidWords: string[] = [];
  if (dict) {
    for (const w of words) {
      if (!dict.has(w.word)) {
        invalidWords.push(w.word);
      }
    }
  }

  if (invalidWords.length > 0) {
    const label = invalidWords.length === 1 ? `Mot non reconnu : ${invalidWords[0]}` : `Mots non reconnus : ${invalidWords.join(', ')}`;
    return {
      valid: false,
      error: label,
      invalidWords,
      words,
      totalScore,
      baseMoveScore,
      bingoBonus
    };
  }

  return {
    valid: true,
    invalidWords: [],
    words,
    totalScore,
    baseMoveScore,
    bingoBonus
  };
}

function finalizeGameScores(players: Player[], finisherIndex: number | null): { players: Player[]; winnerId: string | null } {
  const updated = players.map((p) => ({ ...p, rack: [...p.rack] }));
  const rackSum = (rack: Tile[]) => rack.reduce((s, t) => s + t.points, 0);

  if (finisherIndex !== null) {
    let bonus = 0;
    for (let i = 0; i < updated.length; i++) {
      if (i !== finisherIndex) {
        const rem = rackSum(updated[i].rack);
        updated[i].score -= rem;
        bonus += rem;
      }
    }
    updated[finisherIndex].score += bonus;
  } else {
    for (const p of updated) {
      p.score -= rackSum(p.rack);
    }
  }

  let bestScore = -Infinity;
  let winnerId: string | null = null;
  let tie = false;
  for (const p of updated) {
    if (p.score > bestScore) {
      bestScore = p.score;
      winnerId = p.id;
      tie = false;
    } else if (p.score === bestScore) {
      tie = true;
    }
  }
  return { players: updated, winnerId: tie ? null : winnerId };
}

export function applyPlayMove(
  state: GameState,
  placements: PendingPlacement[],
  dict: FrenchDictionary
): { ok: true; state: GameState; evalResult: MoveEvaluation } | { ok: false; error: string; evalResult: MoveEvaluation } {
  if (state.status !== 'playing') {
    const errEval = evaluateMove(state.board, [], dict);
    return { ok: false, error: 'La partie est terminée.', evalResult: errEval };
  }

  const player = state.players[state.currentPlayerIndex];
  const rackIds = new Set(player.rack.map((t) => t.id));
  for (const p of placements) {
    if (!rackIds.has(p.tile.id)) {
      const errEval = evaluateMove(state.board, [], dict);
      return { ok: false, error: 'Tuile absente de votre chevalet.', evalResult: errEval };
    }
  }

  const evalResult = evaluateMove(state.board, placements, dict);
  if (!evalResult.valid) {
    return { ok: false, error: evalResult.error ?? 'Coup invalide.', evalResult };
  }

  const nextBoard = state.board.map((row) => [...row]);
  const playedIds = new Set<string>();
  const lastMoveCoords: Array<{ row: number; col: number }> = [];

  for (const p of placements) {
    playedIds.add(p.tile.id);
    lastMoveCoords.push({ row: p.row, col: p.col });
    nextBoard[p.row][p.col] = {
      ...p.tile,
      assignedLetter: p.tile.letter === '?' ? p.assignedLetter : undefined,
      placedByPlayerId: player.id,
      turnPlaced: state.turnNumber
    };
  }

  const nextBag = [...state.bag];
  const remainingRack = player.rack.filter((t) => !playedIds.has(t.id));
  const needed = Math.min(RACK_SIZE - remainingRack.length, nextBag.length);
  const drawn = nextBag.splice(0, needed);
  const nextRack = [...remainingRack, ...drawn];

  let nextPlayers = state.players.map((p, idx) =>
    idx === state.currentPlayerIndex
      ? { ...p, score: p.score + evalResult.totalScore, rack: nextRack }
      : p
  );

  const nextHistory = [
    {
      id: `m-${state.turnNumber}-${Date.now()}`,
      turn: state.turnNumber,
      playerId: player.id,
      playerName: player.name,
      type: 'play' as const,
      words: evalResult.words.map((w) => w.word),
      score: evalResult.totalScore,
      timestamp: Date.now()
    },
    ...state.history
  ];

  // Game ends immediately if bag is empty and current player used their last tile
  if (nextBag.length === 0 && nextRack.length === 0) {
    const finalized = finalizeGameScores(nextPlayers, state.currentPlayerIndex);
    return {
      ok: true,
      evalResult,
      state: {
        ...state,
        version: state.version + 1,
        status: 'finished',
        board: nextBoard,
        bag: nextBag,
        players: finalized.players,
        consecutiveZeroTurns: 0,
        lastMoveCoords,
        history: nextHistory,
        winnerId: finalized.winnerId,
        endReason: `${player.name} a posé toutes ses lettres.`
      }
    };
  }

  return {
    ok: true,
    evalResult,
    state: {
      ...state,
      version: state.version + 1,
      board: nextBoard,
      bag: nextBag,
      players: nextPlayers,
      currentPlayerIndex: (state.currentPlayerIndex + 1) % nextPlayers.length,
      consecutiveZeroTurns: 0,
      turnNumber: state.turnNumber + 1,
      lastMoveCoords,
      history: nextHistory
    }
  };
}

export function applySwapMove(
  state: GameState,
  tileIds: string[]
): { ok: true; state: GameState } | { ok: false; error: string } {
  if (state.status !== 'playing') {
    return { ok: false, error: 'La partie est terminée.' };
  }
  if (state.bag.length < MIN_BAG_FOR_SWAP) {
    return { ok: false, error: `Échange impossible : il reste moins de ${MIN_BAG_FOR_SWAP} lettres dans le sac.` };
  }
  const player = state.players[state.currentPlayerIndex];
  const swapSet = new Set(tileIds);
  if (swapSet.size === 0 || swapSet.size > player.rack.length) {
    return { ok: false, error: 'Sélectionnez entre 1 et 7 lettres à échanger.' };
  }

  const toReturn = player.rack.filter((t) => swapSet.has(t.id));
  if (toReturn.length !== swapSet.size) {
    return { ok: false, error: 'Certaines tuiles sélectionnées ne sont plus dans votre chevalet.' };
  }

  const nextBag = [...state.bag];
  const drawn = nextBag.splice(0, toReturn.length);
  const replenishedBag = shuffleArray([...nextBag, ...toReturn]);
  const nextRack = [...player.rack.filter((t) => !swapSet.has(t.id)), ...drawn];

  const nextPlayers = state.players.map((p, idx) =>
    idx === state.currentPlayerIndex ? { ...p, rack: nextRack } : p
  );

  const nextZeroTurns = state.consecutiveZeroTurns + 1;
  const nextHistory = [
    {
      id: `m-${state.turnNumber}-${Date.now()}`,
      turn: state.turnNumber,
      playerId: player.id,
      playerName: player.name,
      type: 'swap' as const,
      score: 0,
      timestamp: Date.now()
    },
    ...state.history
  ];

  if (nextZeroTurns >= 6) {
    const finalized = finalizeGameScores(nextPlayers, null);
    return {
      ok: true,
      state: {
        ...state,
        version: state.version + 1,
        status: 'finished',
        bag: replenishedBag,
        players: finalized.players,
        consecutiveZeroTurns: nextZeroTurns,
        history: nextHistory,
        winnerId: finalized.winnerId,
        endReason: '6 tours consécutifs sans marquer de points.'
      }
    };
  }

  return {
    ok: true,
    state: {
      ...state,
      version: state.version + 1,
      bag: replenishedBag,
      players: nextPlayers,
      currentPlayerIndex: (state.currentPlayerIndex + 1) % nextPlayers.length,
      consecutiveZeroTurns: nextZeroTurns,
      turnNumber: state.turnNumber + 1,
      lastMoveCoords: [],
      history: nextHistory
    }
  };
}

export function applyPassMove(
  state: GameState
): { ok: true; state: GameState } | { ok: false; error: string } {
  if (state.status !== 'playing') {
    return { ok: false, error: 'La partie est terminée.' };
  }
  const player = state.players[state.currentPlayerIndex];
  const nextZeroTurns = state.consecutiveZeroTurns + 1;
  const nextHistory = [
    {
      id: `m-${state.turnNumber}-${Date.now()}`,
      turn: state.turnNumber,
      playerId: player.id,
      playerName: player.name,
      type: 'pass' as const,
      score: 0,
      timestamp: Date.now()
    },
    ...state.history
  ];

  if (nextZeroTurns >= 6) {
    const finalized = finalizeGameScores(state.players, null);
    return {
      ok: true,
      state: {
        ...state,
        version: state.version + 1,
        status: 'finished',
        players: finalized.players,
        consecutiveZeroTurns: nextZeroTurns,
        history: nextHistory,
        winnerId: finalized.winnerId,
        endReason: '6 tours consécutifs sans marquer de points.'
      }
    };
  }

  return {
    ok: true,
    state: {
      ...state,
      version: state.version + 1,
      currentPlayerIndex: (state.currentPlayerIndex + 1) % state.players.length,
      consecutiveZeroTurns: nextZeroTurns,
      turnNumber: state.turnNumber + 1,
      lastMoveCoords: [],
      history: nextHistory
    }
  };
}

export function endGameManually(state: GameState, endedByName?: string): GameState {
  if (state.status === 'finished') return state;
  let bestScore = -Infinity;
  let winnerId: string | null = null;
  let tie = false;
  for (const p of state.players) {
    if (p.score > bestScore) {
      bestScore = p.score;
      winnerId = p.id;
      tie = false;
    } else if (p.score === bestScore) {
      tie = true;
    }
  }
  return {
    ...state,
    version: state.version + 1,
    status: 'finished',
    winnerId: tie ? null : winnerId,
    endReason: endedByName ? `Partie terminée par ${endedByName}.` : 'Partie terminée manuellement.'
  };
}
