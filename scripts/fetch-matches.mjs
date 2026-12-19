// Hämtar spelschema med TV-kanaler från TVmatchen och skriver data/matches.json.
import { writeFile, mkdir } from 'node:fs/promises';

const LEAGUES = [
  ['fotboll', 'allsvenskan'],
  ['fotboll', 'svenska-cupen'],
  ['fotboll', 'premier-league'],
  ['fotboll', 'champions-league'],
  ['fotboll', 'europa-league'],
  ['fotboll', 'la-liga'],
  ['fotboll', 'serie-a'],
  ['fotboll', 'bundesliga'],
  ['ishockey', 'shl'],
  ['ishockey', 'hockeyallsvenskan'],
  ['ishockey', 'nhl'],
];
const SKIP_CH = /^(dbet|allente)$/i; // spelbolag och operatör, inte kanaler

// Next.js lägger sidans data i self.__next_f.push([1,"..."]): plocka ut ett JSON-värde efter en nyckel.
function flightOf(html) {
  let flight = '';
  for (const m of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) flight += JSON.parse(m[1]);
  return flight;
}
function extract(flight, key) {
  const start = flight.indexOf(`"${key}":`);
  if (start < 0) return null;
  const from = start + key.length + 3;
  let i = from, depth = 0, inStr = false;
  for (; i < flight.length; i++) {
    const c = flight[i];
    if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { if (--depth === 0) break; }
  }
  try { return JSON.parse(flight.slice(from, i + 1)); } catch { return null; }
}

const now = Date.now() / 1000;
const out = new Map();
const tables = {};
let ok = 0;
for (const [sport, league] of LEAGUES) {
  try {
    const res = await fetch(`https://www.tvmatchen.nu/${sport}/${league}/`, { headers: { 'User-Agent': 'Mozilla/5.0 (Tablakoll)' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const flight = flightOf(await res.text());
    const list = extract(flight, 'fixtures') || [];
    const st = extract(flight, 'standingsData');
    const groups = (st?.groups || [])
      .map((g) => ({ g: g.group || '', t: (g.teams || []).map((x) => [x.position, x.team_name, +x.games_played, +x.points, x.goals_diff]) }))
      .filter((g) => g.t.length);
    if (groups.length && list[0]?.league) tables[list[0].league] = groups;
    let n = 0;
    for (const f of list) {
      const t = Date.parse(f.date) / 1000;
      if (!(t > now - 4 * 3600 && t < now + 35 * 86400)) continue;
      out.set(f.fixture_id, {
        id: f.fixture_id,
        url: `${f.fixture_slug}-${f.fixture_id}`,
        lg: f.league,
        sp: f.sport,
        t,
        h: f.home_team,
        a: f.visiting_team,
        v: f.venue || undefined,
        st: f.status,
        sc: f.home_team_score != null ? `${f.home_team_score}–${f.visiting_team_score}` : undefined,
        ch: (f.channels || []).filter((c) => !SKIP_CH.test(c.shortname || c.name)).map((c) => ({ n: c.name, s: c.is_streaming ? 1 : 0 })),
      });
      n++;
    }
    ok++;
    console.log(`✓ ${league}: ${n} matcher`);
  } catch (err) {
    console.warn(`✗ ${league}: ${err.message}`);
  }
}
if (!ok) { console.error('Inga ligor kunde hämtas.'); process.exit(1); }
const matches = [...out.values()].sort((a, b) => a.t - b.t);
await mkdir('data', { recursive: true });
await writeFile('data/matches.json', JSON.stringify({ updated: Math.floor(now), source: 'tvmatchen.nu', matches, tables }));
console.log(`Sparade ${matches.length} matcher, tabeller för ${Object.keys(tables).join(', ')}.`);
