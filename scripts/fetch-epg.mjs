// Hämtar TV-tablån för de kommande dagarna och skriver data/epg.json.
// Körs av GitHub Actions (se .github/workflows/deploy.yml) eller lokalt: node scripts/fetch-epg.mjs
import { writeFile, mkdir, rm } from 'node:fs/promises';

const DAYS_BACK = 1;
const DAYS_AHEAD = 6;
const SOURCE = 'https://www.allente.se/api/epg/refetch-epg-data?Start=';

const stockholmDate = (d) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' }).format(d);

const cleanName = (n = '') =>
  n.replace(/\s*\([A-Z/]+\)\s*$/, '').replace(/\s+HD$/i, '').trim();

// Specialversioner (regionala SVT1, tillgänglighet och testkanaler) hoppas över.
const SKIP = /uppläst|hörselsk|syntolk|test|^SVT1 (?!$)/i;

async function fetchDay(date) {
  const res = await fetch(SOURCE + date, {
    headers: { 'User-Agent': 'Tablakoll/1.0 (+GitHub Actions)', Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`${date}: HTTP ${res.status}`);
  return res.json();
}

const channels = new Map();
const KEYS = new Set(), TAGS = new Map(), SAMPLES = [];
const seen = new Set();
let ok = 0;

for (let i = -DAYS_BACK; i <= DAYS_AHEAD; i++) {
  const date = stockholmDate(new Date(Date.now() + i * 864e5));
  try {
    const json = await fetchDay(date);
    for (const ch of json.channels ?? []) {
      if (SKIP.test(cleanName(ch.name))) continue;
      if (!channels.has(ch.id)) {
        channels.set(ch.id, { id: String(ch.id), name: cleanName(ch.name), programs: [] });
      }
      const target = channels.get(ch.id);
      for (const p of ch.programs ?? []) {
        for (const k of Object.keys(p)) KEYS.add(k);
        for (const t of p.tags ?? []) TAGS.set(JSON.stringify(t), (TAGS.get(JSON.stringify(t)) || 0) + 1);
        if ((p.genres || []).some((g) => /sport|fotboll|hockey/i.test(g)) && SAMPLES.length < 400 && Math.random() < 0.12) SAMPLES.push([cleanName(ch.name), p.eventStart.slice(5,16), p.title, (p.genres||[]).join('/'), (p.shortDescription || '').slice(0, 110)].join(' ¦ '));
        { const hay = p.title + ' ' + (p.shortDescription || ''); for (const w of ['live', 'direkt', 'repris', '(r)', 'höjdpunkter', 'highlights', 'sammandrag']) if (hay.toLowerCase().includes(w)) TAGS.set(w, (TAGS.get(w) || 0) + 1); }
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

// En fil per dag (efter programmets starttid i svensk tid) och ett index.
await rm('data', { recursive: true, force: true });
await mkdir('data', { recursive: true });
const days = {};
for (const c of list) {
  for (const p of c.programs) {
    const key = stockholmDate(new Date(p.s * 1000));
    ((days[key] ??= {})[c.id] ??= []).push(p);
  }
}
const keys = Object.keys(days).sort();
for (const k of keys) await writeFile(`data/day-${k}.json`, JSON.stringify(days[k]));
await writeFile(
  'data/index.json',
  JSON.stringify({
    updated: Math.floor(Date.now() / 1000),
    source: 'allente.se',
    days: keys,
    channels: list.map(({ id, name }) => ({ id, name })),
  })
);
console.log(`Sparade ${list.length} kanaler, ${seen.size} program, ${keys.length} dagar.`);
console.log('Kanaler: ' + list.map((c) => `${c.id}=${c.name}`).join(' | '));

console.log('DEBUGKEYS ' + [...KEYS].join(','));
console.log('DEBUGTAGS ' + [...TAGS].slice(0,60).map(([k,v])=>k+'='+v).join(' | '));
for (const x of SAMPLES) console.log('DEBUGSAMPLE ' + x);
