import type { ChatMessage, GameState } from './types';

export interface PartyRecord {
  id: string;
  myPlayerIndex: number;
  onlineRole: 'host' | 'guest' | null;
  roomCode?: string;
  game: GameState;
  chatMessages?: ChatMessage[];
  hasUnreadChat?: boolean;
  updatedAt: number;
}

const PARTIES_STORAGE_KEY = 'scrabble_fr_parties_v2';
const LEGACY_GAME_KEY = 'scrabble_fr_saved_game';

export function createPartyId(): string {
  return `party-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function loadParties(): PartyRecord[] {
  try {
    const raw = localStorage.getItem(PARTIES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((p) => p && p.id && p.game && Array.isArray(p.game.players));
      }
    }
    // Migrate v1 single saved game if present
    const legacyRaw = localStorage.getItem(LEGACY_GAME_KEY);
    if (legacyRaw) {
      const legacyGame = JSON.parse(legacyRaw) as GameState;
      if (legacyGame && Array.isArray(legacyGame.players)) {
        const migrated: PartyRecord = {
          id: createPartyId(),
          myPlayerIndex: 0,
          onlineRole: null,
          game: legacyGame,
          updatedAt: Date.now()
        };
        saveParties([migrated]);
        localStorage.removeItem(LEGACY_GAME_KEY);
        return [migrated];
      }
    }
  } catch {
    // Ignore corrupt localStorage
  }
  return [];
}

export function saveParties(parties: PartyRecord[]): void {
  try {
    localStorage.setItem(PARTIES_STORAGE_KEY, JSON.stringify(parties));
  } catch {
    // Ignore quota errors
  }
}

export function isPartyMyTurn(party: PartyRecord): boolean {
  if (party.game.status !== 'playing') return false;
  if (party.game.mode === 'local') return true;
  return party.game.currentPlayerIndex === party.myPlayerIndex;
}

export function getOngoingParties(parties: PartyRecord[]): PartyRecord[] {
  return parties.filter((p) => p.game.status === 'playing');
}

export function getNextOngoingPartyId(parties: PartyRecord[], currentPartyId: string | null): string | null {
  const ongoing = getOngoingParties(parties);
  if (ongoing.length === 0) return null;
  if (ongoing.length === 1) {
    return ongoing[0].id === currentPartyId ? null : ongoing[0].id;
  }
  const idx = ongoing.findIndex((p) => p.id === currentPartyId);
  if (idx === -1) return ongoing[0].id;
  return ongoing[(idx + 1) % ongoing.length].id;
}
