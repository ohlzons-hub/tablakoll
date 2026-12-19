// Hämtar TV-tablån för de kommande dagarna och skriver data/epg.json.
// Körs av GitHub Actions (se .github/workflows/deploy.yml) eller lokalt: node scripts/fetch-epg.mjs
import { writeFile, mkdir, rm, readFile, readdir } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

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

// ---- Fler detaljer från EPGShare (XMLTV) ----
// Längre beskrivning, medverkande, regi, typ, avsnittstitel och flaggorna Live/Premiär/tidigare visad.
const norm = (n) => n.toLowerCase().replace(/&amp;/g, '&').replace(/\bhd\b/g, '').replace(/[^a-z0-9åäö+]/g, '');
const ALIAS = { id: 'idinvestigationdiscovery', vsportfotboll: 'vsportfootball', tlc: 'tlcsverige', h2: 'history2', horsecountrytv: 'horsecountry', svtbsvt24: ['svtbarn', 'svt24'], nrksupernrk3: 'nrksupernrk3' };
const unx = (v) => v.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'");
const xmlTime = (v) => Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), +v.slice(8, 10), +v.slice(10, 12)) / 1000 - (v.slice(15, 16) === '-' ? -1 : 1) * (+v.slice(16, 18) * 3600 + +v.slice(18, 20) * 60);
const extra = new Map(); // normaliserat kanalnamn -> program
try {
  const res = await fetch('https://epgshare01.online/epgshare01/epg_ripper_SE1.xml.gz');
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const xml = gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8');
  for (const m of xml.matchAll(/<programme channel="([^"]+)" start="([^"]+)" stop="([^"]+)">([\s\S]*?)<\/programme>/g)) {
    const raw = m[1].replace(/^\[[^\]]*\]\./, '').replace(/\.se$/, '').replace(/\./g, ' ');
    let keys = ALIAS[norm(raw)] ?? norm(raw);
    if (!Array.isArray(keys)) keys = [keys];
    const body = m[4];
    const tag = (t) => { const x = body.match(new RegExp(`<${t}[^>]*>([^<]*)</${t}>`)); return x ? unx(x[1]).trim() : undefined; };
    const all = (t) => [...body.matchAll(new RegExp(`<${t}[^>]*>([^<]*)</${t}>`, 'g'))].map((x) => unx(x[1]).trim());
    const e = {
      s: xmlTime(m[2]), t: tag('title') || '', st: tag('sub-title'), d: tag('desc'),
      ac: all('actor').slice(0, 8), dr: all('director').slice(0, 3), cat: all('category'),
      ep: (body.match(/<episode-num system="onscreen">([^<]+)</) || [])[1],
      prev: body.includes('<previously-shown'), prem: body.includes('<premiere'),
      img: (body.match(/<icon src="([^"]+)"/) || [])[1],
    };
    for (const k of keys) (extra.get(k) ?? extra.set(k, []).get(k)).push(e);
  }
  console.log(`EPGShare: ${extra.size} kanaler`);
} catch (err) {
  console.warn('EPGShare kunde inte hämtas: ' + err.message);
}
const simpleTitle = (t) => t.toLowerCase().replace(/^live:\s*/, '').split(/[:\-–]/)[0].replace(/[^a-z0-9åäö]/g, '');
let matched = 0;
for (const c of list) {
  const pool = extra.get(norm(c.name));
  if (!pool) continue;
  for (const p of c.programs) {
    const cand = pool.filter((e) => Math.abs(e.s - p.s) <= 600);
    const e = cand.find((x) => simpleTitle(x.t) === simpleTitle(p.t)) || (cand.length === 1 ? cand[0] : null);
    if (!e) continue;
    matched++;
    if (e.d && e.d.length > (p.d || '').length + 20) p.ld = e.d;
    if (e.st && !p.t.toLowerCase().includes(e.st.toLowerCase())) p.et = e.st;
    if (e.ac.length) p.ac = e.ac;
    if (e.dr.length) p.dr = e.dr;
    const ty = e.cat.includes('Movie') ? 'Film' : e.cat.includes('Series') ? 'Serie' : e.cat.includes('Sports event') || e.cat.includes('Sports') ? 'Sport' : null;
    if (ty) p.ty = ty;
    if (!p.i && e.img) p.i = e.img.replace(/^http:/, 'https:');
    p._live = /^live:/i.test(e.t);
    p._prev = e.prev;
    p._prem = e.prem;
  }
}
console.log(`Detaljer matchade: ${matched} program`);

// ---- Vilka lag möts? ----
// 1) beskrivningen: "... där Atalanta ställs mot Genoa i ..."  2) avsnittstitel "A - B"  3) spelschemat från TVmatchen.
let fixtures = [];
try { fixtures = JSON.parse(await readFile('data/matches.json', 'utf8')).matches || []; } catch {}

// Streamingtjänster utan vanlig tablå (t.ex. Disney+ med La Liga) blir egna kanaler byggda av spelschemat.
const STREAM_CH = [
  ['stream-disney', 'Disney+', /disney/i],
  ['stream-prime', 'Prime Video', /prime video/i],
  ['stream-max', 'HBO Max', /^(hbo )?max\b/i],
];
for (const [id, name, re] of STREAM_CH) {
  const progs = fixtures.filter((f) => f.ch.some((c) => re.test(c.n))).map((f) => ({
    t: f.lg, mt: `${f.h} – ${f.a}`, s: f.t, e: f.t + (/hockey/i.test(f.sp) ? 9000 : 7200),
    d: `${f.lg}: ${f.h} möter ${f.a}${f.v ? ' på ' + f.v : ''}. Sluttiden är beräknad.`, g: ['Sport', f.sp], lv: 1,
  }));
  if (progs.length) { list.push({ id, name, programs: progs.sort((a, b) => a.s - b.s) }); console.log(`${name}: ${progs.length} matcher`); }
}
let teams = 0;
for (const c of list) {
  const ck = norm(c.name);
  for (const p of c.programs) {
    if (!(p.g || []).some((g) => /sport|fotboll|hockey|handboll|tennis|basket|bandy/i.test(g))) continue;
    let m = (p.d || '').match(/där (.+?) (?:ställs|möter|tar emot|gästar)(?: mot)? (.+?)(?: i | på |\.|,|$)/);
    let mt = m ? `${m[1].trim()} – ${m[2].trim()}` : null;
    if (!mt && p.et && /\s[-–]\s|\svs\.?\s/i.test(p.et)) mt = p.et.replace(/\s(?:-|vs\.?)\s/i, ' – ');
    if (!mt && /:\s*.+\s[-–]\s.+/.test(p.t)) mt = null; // titeln har redan lagen
    else if (!mt && fixtures.length) {
      const f = fixtures.find((x) => x.ch.some((h) => norm(h.n) === ck) && x.t >= p.s - 600 && x.t <= p.e - 1800);
      if (f) mt = `${f.h} – ${f.a}`;
    }
    if (mt && !p.t.includes(mt.split(' – ')[0])) { p.mt = mt; teams++; }
  }
}
console.log(`Lag hittade för ${teams} sändningar`);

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
  if (p._live) { p.lv = 1; continue; }
  if (p._prem && !p._prev) p.pr = 1;
  if (!isSportEvent(p)) {
    const year = +stockholmDate(new Date(p.s * 1000)).slice(0, 4);
    const film = (p.g || []).some((g) => /film/i.test(g));
    if (earlier || p._prev) p.rp = 1;
    else if (p.pr) continue;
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
  } else if (earlier || p._prev) p.rp = 1;
  else if (p.pr) continue;
  else if (/direktsänd|direkt från|live från|sänds live/i.test(p.d || '') || (h >= 11 && LIVE_CH.test(p.ch))) p.lv = 1;
}
for (const p of allProgs) { delete p.ch; delete p._live; delete p._prev; delete p._prem; if (p.lv) delete p.pr; }
const nLive = allProgs.filter((p) => p.lv).length, nRep = allProgs.filter((p) => p.rp).length;
console.log(`Direkt: ${nLive}, repriser: ${nRep}, premiärer: ${allProgs.filter((p) => p.pr).length}`);

// En fil per dag (efter programmets starttid i svensk tid) och ett index.
// Ta bort gamla tablåfiler men behåll matches.json.
for (const f of await readdir('data').catch(() => [])) if (/^day-|^index\.json$/.test(f)) await rm('data/' + f);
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

