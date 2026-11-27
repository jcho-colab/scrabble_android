export interface WordDefinition {
  word: string;
  resolvedTitle: string;
  entries: Array<{
    partOfSpeech: string;
    definitions: string[];
  }>;
  wiktionaryUrl: string;
}

const POS_LABELS: Record<string, string> = {
  nom: 'Nom',
  verbe: 'Verbe',
  adjectif: 'Adjectif',
  adverbe: 'Adverbe',
  pronom: 'Pronom',
  'préposition': 'Préposition',
  conjonction: 'Conjonction',
  interjection: 'Interjection',
  article: 'Article',
  'déterminant': 'Déterminant',
  locution: 'Locution'
};

function cleanWikiText(raw: string): string {
  let s = raw;
  // Replace [[target|label]] -> label, [[word]] -> word
  s = s.replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2');
  s = s.replace(/\[\[([^\]]+)\]\]/g, '$1');
  // Replace common templates cleanly
  s = s.replace(/\{\{lien\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '$1');
  s = s.replace(/\{\{m\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '$1');
  s = s.replace(/\{\{f\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '$1');
  s = s.replace(/\{\{p\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '$1');
  s = s.replace(/\{\{term\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '($1)');
  s = s.replace(/\{\{lexique\|([^|}]+)(?:\|[^}]*)?\}\}/gi, '($1)');
  s = s.replace(/\{\{([^|}]+)\}\}/g, '');
  // Remove remaining nested templates
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\{\{[^{}]*\}\}/g, '');
  }
  s = s.replace(/'''?/g, '');
  s = s.replace(/<[^>]+>/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

function extractFrenchEntries(wikitext: string): Array<{ partOfSpeech: string; definitions: string[] }> {
  const lines = wikitext.split(/\r?\n/);
  let inFrenchSection = false;
  let currentPos = 'Définition';
  const groups = new Map<string, string[]>();

  for (const line of lines) {
    const langMatch = line.match(/^==\s*\{\{langue\|([^}]+)\}\}\s*==/);
    if (langMatch) {
      inFrenchSection = langMatch[1].toLowerCase() === 'fr';
      continue;
    }
    if (!inFrenchSection) continue;

    // Any other language section ends French section
    if (/^==[^=]/.test(line)) break;

    const posMatch = line.match(/^===\s*\{\{S\|([^|}]+)\|fr/i);
    if (posMatch) {
      const rawPos = posMatch[1].toLowerCase();
      currentPos = POS_LABELS[rawPos] ?? rawPos.charAt(0).toUpperCase() + rawPos.slice(1);
      continue;
    }

    // Definition lines start with "# " (not "#*" examples or "##" sub-bullets)
    if (/^#\s+/.test(line)) {
      const cleaned = cleanWikiText(line.replace(/^#\s+/, ''));
      if (cleaned.length > 2) {
        const list = groups.get(currentPos) ?? [];
        if (list.length < 4) {
          list.push(cleaned);
          groups.set(currentPos, list);
        }
      }
    }
  }

  return Array.from(groups.entries()).map(([partOfSpeech, definitions]) => ({
    partOfSpeech,
    definitions
  }));
}

function extractVoirCandidates(wikitext: string): string[] {
  const candidates: string[] = [];
  const voirMatch = wikitext.match(/\{\{voir\|([^}]+)\}\}/i);
  if (voirMatch) {
    for (const part of voirMatch[1].split('|')) {
      const clean = part.trim();
      if (clean && !clean.includes('=')) candidates.push(clean);
    }
  }
  return candidates;
}

const definitionCache = new Map<string, WordDefinition>();

async function fetchWikiPage(title: string): Promise<{ title: string; text: string } | null> {
  const url = `https://fr.wiktionary.org/w/api.php?action=query&titles=${encodeURIComponent(
    title
  )}&prop=revisions&rvprop=content&rvslots=main&format=json&origin=*`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const json = await res.json();
  const pages = Object.values(json?.query?.pages ?? {}) as Array<{
    missing?: string;
    title?: string;
    revisions?: Array<{ slots?: { main?: { '*'?: string } } }>;
  }>;
  const page = pages[0];
  if (!page || page.missing !== undefined) return null;
  const text = page.revisions?.[0]?.slots?.main?.['*'] ?? '';
  return { title: page.title ?? title, text };
}

export async function fetchFrenchWordDefinition(rawWord: string): Promise<WordDefinition> {
  const upper = rawWord.trim().toUpperCase();
  const cached = definitionCache.get(upper);
  if (cached) return cached;

  const lower = upper.toLowerCase();
  const firstPage = await fetchWikiPage(lower);

  if (firstPage) {
    const directEntries = extractFrenchEntries(firstPage.text);
    if (directEntries.length > 0) {
      const result: WordDefinition = {
        word: upper,
        resolvedTitle: firstPage.title,
        entries: directEntries,
        wiktionaryUrl: `https://fr.wiktionary.org/wiki/${encodeURIComponent(firstPage.title)}`
      };
      definitionCache.set(upper, result);
      return result;
    }

    // Try accented variants listed in {{voir|...}} (e.g. cafe -> café)
    const candidates = extractVoirCandidates(firstPage.text);
    for (const cand of candidates.slice(0, 4)) {
      const candPage = await fetchWikiPage(cand.toLowerCase());
      if (candPage) {
        const candEntries = extractFrenchEntries(candPage.text);
        if (candEntries.length > 0) {
          const result: WordDefinition = {
            word: upper,
            resolvedTitle: candPage.title,
            entries: candEntries,
            wiktionaryUrl: `https://fr.wiktionary.org/wiki/${encodeURIComponent(candPage.title)}`
          };
          definitionCache.set(upper, result);
          return result;
        }
      }
    }
  }

  // Fallback: opensearch for accented matches
  const searchUrl = `https://fr.wiktionary.org/w/api.php?action=opensearch&search=${encodeURIComponent(
    lower
  )}&limit=5&format=json&origin=*`;
  const searchRes = await fetch(searchUrl);
  if (searchRes.ok) {
    const searchJson = await searchRes.json();
    const titles: string[] = Array.isArray(searchJson?.[1]) ? searchJson[1] : [];
    const norm = (s: string) =>
      s
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    const matching = titles.filter((t) => norm(t) === lower);
    for (const m of matching.slice(0, 3)) {
      const mPage = await fetchWikiPage(m);
      if (mPage) {
        const mEntries = extractFrenchEntries(mPage.text);
        if (mEntries.length > 0) {
          const result: WordDefinition = {
            word: upper,
            resolvedTitle: mPage.title,
            entries: mEntries,
            wiktionaryUrl: `https://fr.wiktionary.org/wiki/${encodeURIComponent(mPage.title)}`
          };
          definitionCache.set(upper, result);
          return result;
        }
      }
    }
  }

  return {
    word: upper,
    resolvedTitle: lower,
    entries: [],
    wiktionaryUrl: `https://fr.wiktionary.org/wiki/${encodeURIComponent(lower)}`
  };
}
