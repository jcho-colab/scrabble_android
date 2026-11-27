export type BonusType = 'TW' | 'DW' | 'TL' | 'DL' | 'STAR' | null;

export interface Tile {
  id: string;
  letter: string; // 'A'-'Z' or '?' for Joker
  points: number; // 0 for Joker, otherwise French Scrabble value
}

export interface BoardTile extends Tile {
  assignedLetter?: string; // Required when letter === '?'
  placedByPlayerId?: string;
  turnPlaced?: number;
}

export interface PendingPlacement {
  row: number;
  col: number;
  tile: Tile;
  assignedLetter?: string;
}

export interface WordResult {
  word: string;
  score: number;
  coords: Array<{ row: number; col: number }>;
}

export interface MoveEvaluation {
  valid: boolean;
  error?: string;
  invalidWords: string[];
  words: WordResult[];
  totalScore: number;
  baseMoveScore: number; // Letter values + 50pt bonus if 7 tiles, ignoring board square multipliers
  bingoBonus: boolean;
}

export interface BestRackWord {
  word: string;
  score: number; // Base letter values + 50pt bonus if all 7 tiles used
  usesAllTiles: boolean;
}

export interface Player {
  id: string;
  name: string;
  score: number;
  rack: Tile[];
  isBot?: boolean;
}

export type GameMode = 'online' | 'bot' | 'local';
export type GameStatus = 'lobby' | 'playing' | 'finished';

export interface MoveLogEntry {
  id: string;
  turn: number;
  playerId: string;
  playerName: string;
  type: 'play' | 'swap' | 'pass';
  words?: string[];
  score: number;
  timestamp: number;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: number;
}

export interface GameState {
  version: number;
  roomCode?: string;
  mode: GameMode;
  status: GameStatus;
  board: (BoardTile | null)[][];
  bag: Tile[];
  players: Player[];
  currentPlayerIndex: number;
  consecutiveZeroTurns: number;
  turnNumber: number;
  lastMoveCoords: Array<{ row: number; col: number }>;
  history: MoveLogEntry[];
  winnerId: string | null;
  endReason?: string;
}
