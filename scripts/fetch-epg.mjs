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

// ---- Direkt eller repris? ----
// Tablån har ingen egen live-flagga, så det avgörs utifrån texten:
//  * Viaplay skriver matchdatum i beskrivningen, t.ex. "(18/12-26)", Eurosport i titeln, t.ex. "2026-12-06".
//    Samma dag som sändningen (eller natten efter) = direkt, tidigare = repris.
//  * Ett program med samma titel och beskrivning som redan har sänts är en repris.
//  * En sportsändning utan datum som sänds för första gången dagtid/kväll på en kanal som normalt
//    sänder direkt (LIVE_CH) räknas som direkt.
const LIVE_CH = /sport live|^TV4 Hockey$|^V sport live|^ATG Live$|^SVT|^TV(3|4|6|10|12)$|^Kanal 5$|^Sjuan$|^NRK|^DR|^Yle|^TV 2$/i;
const hourSthlm = (sec) => +new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', hourCycle: 'h23' }).format(sec * 1000);
const dayNum = (y, m, d) => Date.UTC(y < 100 ? 2000 + y : y, m - 1, d) / 864e5;
function eventDay(p) {
  const txt = `${p.t} ${p.d || ''}`;
  let m = txt.match(/\((?:\d{1,2}-)?(\d{1,2})\/(\d{1,2})(?:-|\s)(\d{2,4})\)/);
  if (m) return dayNum(+m[3], +m[2], +m[1]);
  m = p.t.match(/(20\d\d)-(\d\d)-(\d\d)\s*$/);
  if (m) return dayNum(+m[1], +m[2], +m[3]);
  m = p.t.match(/\b(\d{1,2})\.(\d{1,2})\.(20\d\d)\b/);
  if (m) return dayNum(+m[3], +m[2], +m[1]);
  return null;
}
const NOT_MATCH = /highlights|höjdpunkter|sammandrag|sammanfattning|magasin|magazine|studio|preview|stories|confidential|fast zone|filler|tröjor|on the fly|tiki-taka|ur spår|redbull tv/i;
const isSportEvent = (p) =>
  (p.g || []).some((g) => /^sport$|ishockey|fotboll|handboll|tennis|golf|motor|längd|alpint|skid|hästsport|cykl|snooker|backhopp/i.test(g)) &&
  !(p.g || []).some((g) => /sportsmagasin|sportnyheter|sportfiske/i.test(g)) && !NOT_MATCH.test(p.t);

const firstSeen = new Map();
const allProgs = list.flatMap((c) => c.programs.map((p) => [p, c.name])).sort((a, b) => a[0].s - b[0].s).map(([p, name]) => ((p.ch = name), p));
for (const p of allProgs) {
  const key = (p.d || '').length > 50 ? p.t + '|' + p.d : null;
  const earlier = key && firstSeen.has(key) && p.s - firstSeen.get(key) > 3 * 3600;
  if (key && !firstSeen.has(key)) firstSeen.set(key, p.s);
  if (/\brepris\b|\(r\)/i.test(p.t + ' ' + (p.d || ''))) { p.rp = 1; continue; }
  if (!isSportEvent(p)) {
    const year = +stockholmDate(new Date(p.s * 1000)).slice(0, 4);
    const film = (p.g || []).some((g) => /film/i.test(g));
    if (earlier) p.rp = 1;
    else if (p.y && p.y < year && !film) p.rp = 1; // produktionsår före i år
    else if (/direktsän|sänds direkt|direkt från|live från|sänds live/i.test(p.d || '')) p.lv = 1;
    else if (LIVE_CH.test(p.ch) && /^(Rapport|Aktuellt|Nyheterna|TV4Nyheterna|Nyhetsmorgon|Morgonstudion|Sportnytt|Kulturnyheterna|Lokala nyheter|Nyheter)\b/i.test(p.t)) p.lv = 1;
    continue;
  }
  const ev = eventDay(p);
  const bd = dayNum(...stockholmDate(new Date(p.s * 1000)).split('-').map(Number));
  const h = hourSthlm(p.s);
  if (ev != null) {
    if (ev === bd || (ev === bd - 1 && h < 9)) p.lv = 1;
    else if (ev < bd) p.rp = 1;
  } else if (earlier) p.rp = 1;
  else if (/direktsänd|direkt från|live från|sänds live/i.test(p.d || '') || (h >= 11 && LIVE_CH.test(p.ch))) p.lv = 1;
}
for (const p of allProgs) delete p.ch;
const nLive = allProgs.filter((p) => p.lv).length, nRep = allProgs.filter((p) => p.rp).length;
console.log(`Direkt: ${nLive}, repriser: ${nRep}`);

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

