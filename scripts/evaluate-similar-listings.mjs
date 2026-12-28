// Measures how well name similarity finds duplicate listings, to set SIMILAR_LISTING_THRESHOLD.
// Reads only scripts/data/similar-listing-pairs.json. Run: node scripts/evaluate-similar-listings.mjs [threshold for the second table]
import { readFileSync } from 'node:fs';
import { chooseThreshold, evaluateThresholds, listingSimilarity } from './lib/listing-similarity.mjs';

const { rule, labelledBy, limits, pairs } = JSON.parse(readFileSync(new URL('./data/similar-listing-pairs.json', import.meta.url), 'utf8'));
const rows = evaluateThresholds(pairs);
const percent = (value) => `${(value * 100).toFixed(1)}%`;

console.log(`${pairs.length} pairs, ${pairs.filter((pair) => pair.label === 'duplicate').length} duplicates\nRule: ${rule}\nLabels: ${labelledBy}\nLimits: ${limits}\n`);
console.table(rows.map((row) => ({ threshold: row.threshold.toFixed(2), found: row.found, missed: row.missed, 'wrongly flagged': row.wronglyFlagged, 'of these, closest names': row.closestFlagged, precision: percent(row.precision), recall: percent(row.recall) })));

const chosen = chooseThreshold(rows);
console.log(chosen === null ? 'No threshold reaches 80% precision on these pairs, so they support no change of the threshold.' : `Highest recall with precision of at least 80%: ${chosen.toFixed(2)}`);

const shown = Number(process.argv[2] ?? chosen ?? 0.6);
const groups = Map.groupBy(pairs, (pair) => `${pair.label}: ${pair.group}`);
console.log(`\nFlagged at ${shown.toFixed(2)}`);
console.table([...groups].map(([group, members]) => ({ group, pairs: members.length, flagged: members.filter((pair) => listingSimilarity(pair.a, pair.b) >= shown).length })));
