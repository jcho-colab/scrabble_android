import { ALPHABET, BINGO_BONUS, LETTER_POINTS, RACK_SIZE } from './constants';
import type { BestRackWord, Tile } from './types';

function sortLetters(word: string): string {
  return word.split('').sort().join('');
}

export function normalizeFrenchInput(raw: string): string {
  return raw
    .trim()
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

interface SubsetEntry {
  letters: string;
  points: number;
}

export class FrenchDictionary {
  public readonly words: Set<string>;
  public readonly wordArray: string[];
  public readonly wordMasks: Int32Array;
  private readonly sigMap: Map<string, string>;
  private readonly rackCache = new Map<string, BestRackWord | null>();

  constructor(words: Iterable<string>) {
    this.words = new Set<string>();
    this.sigMap = new Map<string, string>();
    const list: string[] = [];
    for (const w of words) {
      const clean = w.trim().toUpperCase();
      if (clean.length < 2 || clean.length > 15) continue;
      if (this.words.has(clean)) continue;
      this.words.add(clean);
      list.push(clean);
      // Only index words up to RACK_SIZE for the rack-only best-word solver
      if (clean.length <= RACK_SIZE) {
        const sig = sortLetters(clean);
        if (!this.sigMap.has(sig)) {
          this.sigMap.set(sig, clean);
        }
      }
    }
    this.wordArray = list;
    this.wordMasks = new Int32Array(list.length);
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      let mask = 0;
      for (let j = 0; j < w.length; j++) {
        const code = w.charCodeAt(j) - 65;
        if (code >= 0 && code < 26) mask |= 1 << code;
      }
      this.wordMasks[i] = mask;
    }
  }

  static fromText(text: string): FrenchDictionary {
    return new FrenchDictionary(text.split(/\r?\n/));
  }

  has(word: string): boolean {
    return this.words.has(normalizeFrenchInput(word));
  }

  get size(): number {
    return this.words.size;
  }

  /**
   * Finds the highest-scoring valid French word formable using ONLY the given rack tiles
   * (base letter points, ignoring board bonuses; jokers worth 0 pts; +50 if all 7 tiles used).
   */
  findBestRackWord(rack: Tile[]): BestRackWord | null {
    if (rack.length < 2) return null;

    const cacheKey = rack
      .map((t) => t.letter)
      .sort()
      .join('');
    if (this.rackCache.has(cacheKey)) {
      return this.rackCache.get(cacheKey) ?? null;
    }

    const nonJokers = rack.filter((t) => t.letter !== '?');
    const jokerCount = rack.length - nonJokers.length;

    // Generate deduplicated subsets of non-joker tiles
    const subsetMap = new Map<string, SubsetEntry>();
    const totalSubsets = 1 << nonJokers.length;
    for (let mask = 0; mask < totalSubsets; mask++) {
      const chars: string[] = [];
      let pts = 0;
      for (let i = 0; i < nonJokers.length; i++) {
        if (mask & (1 << i)) {
          chars.push(nonJokers[i].letter);
          pts += nonJokers[i].points ?? LETTER_POINTS[nonJokers[i].letter] ?? 0;
        }
      }
      chars.sort();
      const key = chars.join('');
      if (!subsetMap.has(key)) {
        subsetMap.set(key, { letters: key, points: pts });
      }
    }

    const subsets = Array.from(subsetMap.values());
    let best: BestRackWord | null = null;

    const consider = (sig: string, basePoints: number, tileCount: number) => {
      if (tileCount < 2) return;
      const word = this.sigMap.get(sig);
      if (!word) return;
      const usesAllTiles = rack.length === RACK_SIZE && tileCount === RACK_SIZE;
      const score = basePoints + (usesAllTiles ? BINGO_BONUS : 0);
      if (!best || score > best.score || (score === best.score && word.length > best.word.length)) {
        best = { word, score, usesAllTiles };
      }
    };

    // Case 0: 0 jokers used
    for (const sub of subsets) {
      if (sub.letters.length >= 2) {
        consider(sub.letters, sub.points, sub.letters.length);
      }
    }

    // Case 1: 1 joker used (joker contributes 0 points)
    if (jokerCount >= 1) {
      for (const sub of subsets) {
        if (sub.letters.length + 1 < 2) continue;
        for (const ch of ALPHABET) {
          const sig = sortLetters(sub.letters + ch);
          consider(sig, sub.points, sub.letters.length + 1);
        }
      }
    }

    // Case 2: 2 jokers used (both jokers contribute 0 points)
    if (jokerCount >= 2) {
      for (const sub of subsets) {
        for (let i = 0; i < ALPHABET.length; i++) {
          for (let j = i; j < ALPHABET.length; j++) {
            const sig = sortLetters(sub.letters + ALPHABET[i] + ALPHABET[j]);
            consider(sig, sub.points, sub.letters.length + 2);
          }
        }
      }
    }

    this.rackCache.set(cacheKey, best);
    return best;
  }
}
