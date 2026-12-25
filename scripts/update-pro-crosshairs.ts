/**
 * Refresh src/pro-crosshairs.json from csdb.gg's public list of pro crosshair codes.
 *
 *   npx tsx scripts/update-pro-crosshairs.ts            # fetch the live page
 *   npx tsx scripts/update-pro-crosshairs.ts page.html  # parse a saved copy
 *
 * The page is a Next.js app that streams its data as `self.__next_f.push([1,"…"])` chunks; the list
 * is the `"crosshairs":[…]` array inside them. The source publishes old CSGO codes. Each one is converted
 * with the studio's own importer (assuming 1080p, as the editor does) and stored as a CS2 share code;
 * the original goes to scripts/pro-crosshair-sources.json (by slug), which the tests re-convert but the
 * app never loads. Entries that do not convert are dropped and reported.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { decode, encode } from '../src/codec';
import type { ProCrosshairData } from '../src/pro-crosshairs';

const SOURCE = 'https://csdb.gg/crosshair-codes/';
const OUTPUT = new URL('../src/pro-crosshairs.json', import.meta.url);
const SOURCES = new URL('./pro-crosshair-sources.json', import.meta.url);

async function load(path?: string): Promise<string> {
  if (path) return readFile(path, 'utf8');
  const response = await fetch(SOURCE, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; crosshair-studio-data-refresh)' } });
  if (!response.ok) throw Error(`${SOURCE} answered ${response.status}.`);
  return response.text();
}

function crosshairArray(html: string): unknown[] {
  const stream = [...html.matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)]
    .map((match) => JSON.parse(`"${match[1]}"`) as string)
    .join('');
  const key = '"crosshairs":[';
  const at = stream.indexOf(key);
  if (at < 0) throw Error('The page no longer contains a "crosshairs" list. Its layout may have changed.');
  const start = at + key.length - 1;
  let depth = 0;
  let inString = false;
  for (let i = start; i < stream.length; i++) {
    const c = stream[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '[') depth++;
    else if (c === ']' && --depth === 0) return JSON.parse(stream.slice(start, i + 1)) as unknown[];
  }
  throw Error('The "crosshairs" list is not complete.');
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

const rows = crosshairArray(await load(process.argv[2]));
const players: ProCrosshairData['players'] = [];
const dropped: string[] = [];
const seen = new Set<string>();
const codes: Record<string, string> = {};
for (const row of rows) {
  const entry = row as Record<string, unknown>;
  const player = text(entry.player);
  const slug = text(entry.slug) || player.toLowerCase();
  const sourceCode = text(entry.code);
  if (!player || !sourceCode || seen.has(slug)) continue;
  let code: string;
  try {
    const decoded = decode(sourceCode);
    // A fitted value would list a crosshair the player does not use.
    if (decoded.adjusted) throw Error('uses values outside the studio range');
    code = encode(decoded.settings);
  } catch (error) {
    dropped.push(`${player}: ${(error as Error).message}`);
    continue;
  }
  seen.add(slug);
  players.push({ player, slug, team: text(entry.team), role: text(entry.role), code });
  codes[slug] = sourceCode;
}
if (players.length < 50) throw Error(`Only ${players.length} usable entries were found; refusing to overwrite the data.`);

const data: ProCrosshairData = {
  source: SOURCE,
  updated: new Date().toISOString().slice(0, 10),
  players,
};
await writeFile(OUTPUT, JSON.stringify(data, null, 1) + '\n');
await writeFile(SOURCES, JSON.stringify({ source: data.source, updated: data.updated, codes }, null, 1) + '\n');
console.log(`Wrote ${players.length} pro crosshairs.`);
if (dropped.length) console.log(`Dropped ${dropped.length} that do not decode:\n  ${dropped.join('\n  ')}`);
