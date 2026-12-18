// Hämtar TV-tablån för de kommande dagarna och skriver data/epg.json.
// Körs av GitHub Actions (se .github/workflows/deploy.yml) eller lokalt: node scripts/fetch-epg.mjs
import { writeFile, mkdir } from 'node:fs/promises';

const DAYS_BACK = 1;
const DAYS_AHEAD = 6;
const SOURCE = 'https://www.allente.se/api/epg/refetch-epg-data?Start=';

const stockholmDate = (d) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(d);

const cleanName = (n = '') =>
  n.replace(/\s*\((S|N|D|F)\)\s*$/i, '').replace(/\s+HD$/i, '').trim();

async function fetchDay(date) {
  const res = await fetch(SOURCE + date, {
    headers: { 'User-Agent': 'Tablakoll/1.0 (+GitHub Actions)', Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`${date}: HTTP ${res.status}`);
  return res.json();
}

const channels = new Map();
const seen = new Set();
let ok = 0;

for (let i = -DAYS_BACK; i <= DAYS_AHEAD; i++) {
  const date = stockholmDate(new Date(Date.now() + i * 864e5));
  try {
    const json = await fetchDay(date);
    for (const ch of json.channels ?? []) {
      if (!channels.has(ch.id)) {
        channels.set(ch.id, { id: String(ch.id), name: cleanName(ch.name), programs: [] });
      }
      const target = channels.get(ch.id);
      for (const p of ch.programs ?? []) {
        if (!p.eventStart || !p.eventEnd || seen.has(p.id)) continue;
        seen.add(p.id);
        const prog = {
          t: p.title,
          s: Date.parse(p.eventStart) / 1000,
          e: Date.parse(p.eventEnd) / 1000,
        };
        if (p.shortDescription) prog.d = p.shortDescription;
        if (p.genres?.length) prog.g = p.genres;
        if (p.splashImageUri) prog.i = p.splashImageUri;
        if (p.seasonNumber) prog.sn = p.seasonNumber;
        if (p.episodeNumber) prog.ep = p.episodeNumber;
        if (p.releaseYear) prog.y = p.releaseYear;
        target.programs.push(prog);
      }
    }
    ok++;
    console.log(`✓ ${date}`);
  } catch (err) {
    console.warn(`✗ ${err.message}`);
  }
}

if (!ok) {
  console.error('Ingen dag kunde hämtas, behåller tidigare data.');
  process.exit(1);
}

const list = [...channels.values()]
  .filter((c) => c.programs.length)
  .map((c) => ({ ...c, programs: c.programs.sort((a, b) => a.s - b.s) }));

await mkdir('data', { recursive: true });
await writeFile(
  'data/epg.json',
  JSON.stringify({ updated: Math.floor(Date.now() / 1000), source: 'allente.se', channels: list })
);
console.log(`Sparade ${list.length} kanaler, ${seen.size} program.`);
console.log('Kanaler: ' + list.map((c) => `${c.id}=${c.name}`).join(' | '));
