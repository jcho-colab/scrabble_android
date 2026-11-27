import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const frenchWords = require('an-array-of-french-words');

// Essential French 2-letter ODS words to guarantee complete 2-letter playability.
const ODS_TWO_LETTER_WORDS = [
  'AA', 'AH', 'AI', 'AN', 'AS', 'AU', 'AY', 'BA', 'BE', 'BI', 'BU',
  'CA', 'CE', 'CI', 'DA', 'DE', 'DO', 'DU', 'EH', 'EN', 'ES', 'ET',
  'EU', 'EX', 'FA', 'FI', 'FU', 'GO', 'HA', 'HE', 'HI', 'HO', 'IF',
  'IL', 'IN', 'JE', 'KA', 'LA', 'LE', 'LI', 'LU', 'MA', 'ME', 'MI',
  'MU', 'NA', 'NE', 'NI', 'NO', 'NU', 'OC', 'OH', 'OM', 'ON', 'OR',
  'OS', 'OU', 'PI', 'PU', 'QI', 'RA', 'RE', 'RI', 'RU', 'SA', 'SE',
  'SI', 'SO', 'SU', 'TA', 'TE', 'TI', 'TU', 'UN', 'US', 'UT', 'VA',
  'VE', 'VS', 'VU', 'WU', 'XI', 'YA', 'ZU'
];

function normalizeWord(raw) {
  return raw
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

const wordSet = new Set(ODS_TWO_LETTER_WORDS);

for (const raw of frenchWords) {
  if (typeof raw !== 'string') continue;
  // Reject words containing spaces, hyphens, apostrophes, or digits before normalizing
  if (/[\s\-'.0-9]/.test(raw)) continue;
  const clean = normalizeWord(raw);
  if (/^[A-Z]{2,15}$/.test(clean)) {
    wordSet.add(clean);
  }
}

const sorted = Array.from(wordSet).sort();
const outDir = path.resolve('public');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'dict-fr.txt');
fs.writeFileSync(outPath, sorted.join('\n'), 'utf8');

console.log(`Generated ${sorted.length} French Scrabble words at ${outPath}`);
