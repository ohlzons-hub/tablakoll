{
'use strict';

const TZ = 'Europe/Stockholm';
const DATA = 'data/';
// Kanaler som visas när man väljer "Populära" (Allentes id).
const POPULAR = ['stream-disney','20001','20002','20003','20004','20005','20064','20007','20008','20009','20060','20011','20012','20010','20013','20114','20023','20017','20022'];
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const fmtDay = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ });
const fmtTime = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const fmtWeek = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, weekday: 'short' });
const fmtDm = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, day: 'numeric', month: 'short' });
const fmtLong = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
const fmtStamp = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, weekday: 'short', hour: '2-digit', minute: '2-digit' });

const dayKey = (sec) => fmtDay.format(sec * 1000);
const hm = (sec) => fmtTime.format(sec * 1000);
const nowSec = () => Date.now() / 1000;

// Tidpunkt (sekunder) för ett klockslag en viss dag i svensk tid.
function stockholmTs(key, h, m = 0) {
  const guess = Date.parse(`${key}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
  const local = new Date(guess).toLocaleString('en-US', { timeZone: TZ });
  const utc = new Date(guess).toLocaleString('en-US', { timeZone: 'UTC' });
  return (guess - (Date.parse(local) - Date.parse(utc))) / 1000;
}

// Tablån har ingen genre som heter "Film" eller "Serie", bara t.ex. "Drama", "Thriller" och "Komedi".
// Film eller serie avgörs därför av typen från EPGShare (ty), avsnittsnummer och längd.
const FICTION = /drama|komedi|sitcom|thriller|deckare|kriminal|mord|mysterium|action|äventyr|fantasy|skräck|sci-?fi|science fiction|romanti|western|krig|fiktion/i;
const FAMILY = /animation|familj|biografi|biopic/i;
const NOT_FICTION = /dokument|nyhet|sport|konsert|reality|talk|lekprogram/i;
const FILM_MIN = 75 * 60, FILM_MAX = 5 * 3600;
// "Underhållning komedi" är humorprogram som Bäst i test, inte fiktion.
const genreText = (p) => (p.g || []).join(' ').replace(/underhållning komedi/gi, 'Underhållning');
function isFilm(p) {
  const g = genreText(p);
  if (p.sn || p.ep || /konsert/i.test(g)) return false;
  if (p.ty) return p.ty === 'Film';
  if (/\b(lång|spel)?film\b/i.test(g)) return true;
  const len = p.e - p.s;
  return len >= FILM_MIN && len <= FILM_MAX && (FICTION.test(g) || FAMILY.test(g)) && !NOT_FICTION.test(g);
}
function isSeries(p) {
  const g = genreText(p);
  if (isFilm(p) || NOT_FICTION.test(g)) return false;
  return FICTION.test(g) || /\bserie/i.test(g) || (!g && p.ty === 'Serie');
}
const GENRES = [
  { id: 'live', label: '● Direktsänd sport', test: (p) => p.lv === 1 && (p.ty === 'Sport' || hasKey(p, SPORT)) },
  { id: 'film', label: 'Film', test: isFilm },
  { id: 'sport', label: 'Sport', test: (p) => p.ty === 'Sport' || hasKey(p, SPORT) },
  { id: 'serier', label: 'Serier', test: isSeries },
  { id: 'nyheter', label: 'Nyheter', keys: ['nyhet', 'aktualitet'] },
  { id: 'dok', label: 'Dokumentär', keys: ['dokument', 'fakta', 'natur', 'historia', 'djur', 'upptäckt'] },
  { id: 'barn', label: 'Barn', keys: ['barn', 'tecknat'] },
  { id: 'nojen', label: 'Underhållning', keys: ['underhållning', 'lekprogram', 'frågesport', 'humor', 'musik', 'talk', 'reality', 'docusåpa', 'show'] },
];
const SPORT = ['sport', 'fotboll', 'hockey', 'golf', 'tennis', 'motor', 'handboll', 'skid', 'basket', 'bandy', 'cykl', 'snooker', 'alpint', 'backhopp'];
// Titeln används bara när genre saknas, annars hamnar t.ex. fotbollens "Serie A" under fel kategori.
const hasKey = (p, keys) => { const hay = (genreText(p) || p.t || '').toLowerCase(); return keys.some((k) => hay.includes(k)); };

// ---------- Lagring ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('tk:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('tk:' + k, JSON.stringify(v)); } catch {} },
};

const state = {
  data: null,
  view: 'nu',
  favs: new Set(store.get('favs', [])),
  onlyFav: store.get('onlyFav', false),
  visible: store.get('visible', store.get('allCh', false) ? 'all' : null),
  sort: store.get('sort', 'kanal'),
  at: null,
  loaded: new Set(),
  genre: null,
  q: '',
  day: null,
  channel: store.get('channel', null),
};

// ---------- Hjälpare ----------
const progMatchesGenre = (p, g) => {
  if (!g) return true;
  const def = GENRES.find((x) => x.id === g);
  return def.test ? def.test(p) : hasKey(p, def.keys);
};
const genreName = () => GENRES.find((x) => x.id === state.genre)?.label.replace('● ', '');
// Direktsänd sport letar i alla kanaler, övriga kategorier i de valda.
const channels = ({ mine = false } = {}) => {
  let list = state.data?.channels || [];
  if (state.onlyFav) return list.filter((c) => state.favs.has(c.id));
  if (state.genre === 'live' && !mine) return list;
  const vis = visibleSet();
  return vis ? list.filter((c) => vis.has(c.id)) : list;
};
// Vilka kanaler som syns: 'all', en lista med id:n, eller null = populära.
function visibleSet() {
  if (state.visible === 'all') return null;
  return new Set(Array.isArray(state.visible) ? state.visible : POPULAR);
}
const visibleCount = () => { const v = visibleSet(); return v ? (state.data?.channels || []).filter((c) => v.has(c.id)).length : (state.data?.channels || []).length; };

// ---------- Kanalväljare ----------
const CH_GROUPS = [
  ['Svenska huvudkanaler', (c) => POPULAR.includes(c.id)],
  ['Streaming (matcher)', (c) => c.id.startsWith('stream-')],
  ['Sport', (c) => /sport|eurosport|atg|hockey|fotboll|tennis|motor|golf|horse/i.test(c.name)],
  ['Film och serier', (c) => /film|series|classics|crime|skyshowtime|hits|stars|sf-kanalen/i.test(c.name)],
  ['Nyheter', (c) => /news|cnn|cnbc|bloomberg|jazeera|^dw|cgtn|svt24|freedom/i.test(c.name)],
  ['Fakta och dokumentär', (c) => /discovery|geographic|history|explore|nature|axess|tlc|investigation|fakta|kunskap|köket/i.test(c.name)],
  ['Barn', (c) => /barn|nick|cartoon|moonbug|super|ramasjang/i.test(c.name)],
  ['Nordiska', (c) => /^nrk|^dr|^yle|^tv 2$|norge/i.test(c.name)],
  ['Övriga', () => true],
];
function renderPicker() {
  const q = ($('#chq')?.value || '').trim().toLowerCase();
  const vis = visibleSet();
  const left = [...(state.data?.channels || [])];
  const groups = CH_GROUPS.map(([name, test]) => {
    const inGroup = left.filter(test);
    for (const c of inGroup) left.splice(left.indexOf(c), 1);
    return [name, inGroup.filter((c) => !q || c.name.toLowerCase().includes(q)).sort((a, b) => abc(a.name, b.name))];
  }).filter(([, list]) => list.length);
  $('#chlist').innerHTML = groups.map(([name, list]) => `<div class="grp"><div class="lg">${esc(name)}
      <button type="button" class="mini" data-grp="${esc(name)}">${list.every((c) => !vis || vis.has(c.id)) ? 'Avmarkera' : 'Markera'} alla</button></div>
      ${list.map((c) => `<label class="pick"><input type="checkbox" value="${esc(c.id)}"${!vis || vis.has(c.id) ? ' checked' : ''}><span>${esc(c.name)}</span></label>`).join('')}
    </div>`).join('') || '<p class="status">Ingen kanal matchar.</p>';
  $('#chcount').textContent = `${visibleCount()} av ${state.data.channels.length} kanaler visas`;
}
function setVisible(ids) {
  const all = state.data.channels.map((c) => c.id);
  state.visible = ids === 'all' || ids.length === all.length ? 'all' : ids;
  store.set('visible', state.visible);
  renderPicker();
  render({ keepScroll: true });
}
function openPicker() {
  $('#chq').value = '';
  renderPicker();
  showDlg('#chdlg');
}
$('#chdlg').addEventListener('change', (e) => {
  if (e.target.type !== 'checkbox') return;
  const vis = visibleSet() || new Set(state.data.channels.map((c) => c.id));
  e.target.checked ? vis.add(e.target.value) : vis.delete(e.target.value);
  setVisible(state.data.channels.map((c) => c.id).filter((id) => vis.has(id)));
});
$('#chdlg').addEventListener('click', (e) => {
  if (e.target === $('#chdlg')) return $('#chdlg').close();
  const a = e.target.closest('[data-set]');
  if (a) {
    const v = a.dataset.set;
    if (v === 'all') setVisible('all');
    else if (v === 'none') setVisible([]);
    else { state.visible = null; store.set('visible', null); renderPicker(); render({ keepScroll: true }); }
    return;
  }
  const g = e.target.closest('[data-grp]');
  if (g) {
    const boxes = [...g.closest('.grp').querySelectorAll('input')];
    const on = boxes.some((b) => !b.checked);
    const vis = visibleSet() || new Set(state.data.channels.map((c) => c.id));
    for (const b of boxes) on ? vis.add(b.value) : vis.delete(b.value);
    setVisible(state.data.channels.map((c) => c.id).filter((id) => vis.has(id)));
  }
});
$('#chq').addEventListener('input', renderPicker);
const findCurrent = (ch, t) => {
  const i = ch.programs.findIndex((p) => p.e > t);
  return i < 0 ? { cur: null, i } : { cur: ch.programs[i].s <= t ? ch.programs[i] : null, i };
};
const meta = (p) => {
  const bits = [`${hm(p.s)}–${hm(p.e)}`];
  const min = Math.round((p.e - p.s) / 60);
  bits.push(min >= 60 ? `${Math.floor(min / 60)} h ${min % 60 ? (min % 60) + ' min' : ''}`.trim() : `${min} min`);
  if (p.sn || p.ep) bits.push([p.sn && `S${p.sn}`, p.ep && `A${p.ep}`].filter(Boolean).join(' '));
  return bits.join(' · ');
};
// Titel med lagen när det är en match, t.ex. "Serie A: Atalanta – Genoa".
const abc = (a, b) => String(a).localeCompare(String(b), 'sv');
const ttl = (p) => (p.mt ? `${p.t}: ${p.mt}` : p.t);
// Märkning för direktsändning och repris (bedöms när tablån hämtas).
const flag = (p) => (p.lv ? '<span class="flag lv">Direkt</span>' : p.rp ? '<span class="flag rp">Repris</span>' : p.pr ? '<span class="flag pr">Premiär</span>' : '');
const starSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4l-5.5 2.9 1-6.2L3 9.7l6.2-.9z"/></svg>';
const starBtn = (ch) =>
  `<button class="star" data-fav="${esc(ch.id)}" aria-pressed="${state.favs.has(ch.id)}" aria-label="${state.favs.has(ch.id) ? 'Ta bort' : 'Lägg till'} ${esc(ch.name)} som favorit">${starSvg}</button>`;

// Program registreras i en tabell så att klick kan öppna detaljer.
let reg = [];
const pref = (p, ch) => (reg.push([p, ch]), reg.length - 1);

// ---------- Vyer ----------
const HOURS = [18, 19, 20, 21, 22, 23];
function dayLabel(k) {
  const t = nowSec();
  if (k === dayKey(t)) return 'Idag';
  if (k === dayKey(t + 86400)) return 'Imorgon';
  const ts = stockholmTs(k, 12) * 1000;
  return cap(fmtWeek.format(ts)) + ' ' + fmtDm.format(ts);
}

// Kort för alla kanaler i listan. Med en kategori vald kommer kanaler med träffar först och
// de utan träffar efter, så att hela den valda kanallistan alltid syns.
function genreCards(list, card, when) {
  const hits = [], empty = [];
  for (const ch of list) {
    const html = card(ch);
    if (html) hits.push(html);
    else if (state.genre && state.genre !== 'live') empty.push(`<article class="ch none"><div class="ch-head"><a class="ch-name" href="#tabla-${esc(ch.id)}">${esc(ch.name)}</a>${starBtn(ch)}</div>
      <p class="empty">Inget i kategorin ${esc(genreName())} ${when}</p></article>`);
  }
  return hits.concat(empty).join('');
}

function renderNow() {
  const at = null;
  const t = nowSec();
  const controls = '<p class="sub"><a href="#klockslag">Välj ett annat klockslag eller se vad som börjar en viss tid →</a></p>';
  const title = 'Just nu';
  const sub = `${esc(cap(fmtLong.format(Date.now())))} · klockan ${esc(hm(t))}`;

  const cards = genreCards(channels(), (ch) => {
    let { cur, i } = findCurrent(ch, t);
    const from = i < 0 ? ch.programs.length : cur ? i + 1 : i;
    let upcoming = ch.programs.slice(from);
    if (state.genre) {
      // Med en kategori vald visas bara det som passar, ett dygn framåt.
      if (cur && !progMatchesGenre(cur, state.genre)) cur = null;
      upcoming = upcoming.filter((p) => p.s < t + 86400 && progMatchesGenre(p, state.genre));
      if (!cur && !upcoming.length) return '';
    }
    upcoming = upcoming.slice(0, 3);
    const pct = cur ? Math.min(100, Math.max(0, ((t - cur.s) / (cur.e - cur.s)) * 100)) : 0;
    return `<article class="ch">
      <div class="ch-head"><a class="ch-name" href="#tabla-${esc(ch.id)}">${esc(ch.name)}</a>${starBtn(ch)}</div>
      ${cur ? `<button class="cur" data-p="${pref(cur, ch)}"><span class="t">${esc(ttl(cur))}${flag(cur)}</span>
        <span class="m">${esc(hm(cur.s))}–${esc(hm(cur.e))} · ${Math.max(1, Math.round((cur.e - t) / 60))} min kvar${at ? ' då' : ''}</span>
        <div class="prog" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100" aria-label="Hur långt programmet har kommit"><i style="width:${pct.toFixed(1)}%"></i></div></button>`
        : `<p class="empty">${state.genre ? 'Inget i kategorin just nu, men senare:' : `Inget program ${at ? 'då' : 'just nu'}`}</p>`}
      ${upcoming.length ? `<ul class="next">${upcoming.map((p) => `<li><button data-p="${pref(p, ch)}"><time>${esc(hm(p.s))}</time><span>${esc(ttl(p))}${flag(p)}</span></button></li>`).join('')}</ul>` : ''}
    </article>`;
  }, 'det närmaste dygnet');
  return `<h2>${title}</h2><p class="sub">${sub}</p>${controls}
    <div class="grid">${cards || emptyMsg()}</div>`;
}

// ---------- Klockslag ----------
// Alla kanaler i en lista, sorterad efter starttid: det som startar från eller pågår vid ett valt klockslag.
const clk = { mode: store.get('clkMode', 'from'), ch: '' };
function renderClock() {
  const now = nowSec();
  const at = state.at || { day: dayKey(now), h: +hm(now).slice(0, 2), m: +hm(now).slice(3, 5), isNow: true };
  const t = stockholmTs(at.day, at.h, at.m);
  const need = [dayKey(t - 86400), dayKey(t), dayKey(t + 86400)];
  if (need.some((k) => state.data.days.includes(k) && !state.loaded.has(k))) ensureDays(need);
  const hhmm = `${String(at.h).padStart(2, '0')}:${String(at.m).padStart(2, '0')}`;
  const all = state.data.channels;
  const fav = all.filter((c) => state.favs.has(c.id));
  const chans = clk.ch === '*' ? all : clk.ch === 'fav' ? fav : clk.ch ? all.filter((c) => c.id === clk.ch) : channels({ mine: true });
  const rows = [];
  for (const ch of chans) for (const p of ch.programs) {
    const hit = clk.mode === 'at' ? p.s <= t && p.e > t : p.s >= t && p.s < t + 6 * 3600;
    if (hit && progMatchesGenre(p, state.genre)) rows.push([p, ch]);
  }
  rows.sort((a, b) => a[0].s - b[0].s || a[1].name.localeCompare(b[1].name, 'sv'));
  const shown = rows.slice(0, 250);
  const opt = (v, l, cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`;
  const controls = `<div class="when">
      <div class="chips light" role="group" aria-label="Klockslag">
        <button class="chip" data-at="nu" aria-pressed="${!state.at}">Nu</button>
        ${HOURS.map((h) => `<button class="chip" data-at="${h}" aria-pressed="${!!state.at && at.h === h && at.m === 0}">${h}:00</button>`).join('')}
      </div>
      <div class="selrow">
        <label>Visa<select id="clkmode">${opt('from', 'Startar från kl.', clk.mode)}${opt('at', 'Pågår kl.', clk.mode)}</select></label>
        <label>Tid<span class="timewrap"><input id="attime" type="time" step="300" value="${state.at ? hhmm : ''}" aria-label="Välj tid (tomt = nu)"><button type="button" class="mini" data-at="nu">Rensa</button></span></label>
        <label>Dag<select id="atday">${availableDays().map((k) => opt(k, dayLabel(k), at.day)).join('')}</select></label>
        <label>Kanal<select id="clkch">${opt('', 'Mina valda kanaler', clk.ch)}${opt('*', 'Alla kanaler', clk.ch)}${fav.length ? opt('fav', 'Mina favoriter', clk.ch) : ''}${[...all].sort((a, b) => abc(a.name, b.name)).map((c) => opt(c.id, c.name, clk.ch)).join('')}</select></label>
        <label>Programtyp<select id="clktyp">${opt('', 'Alla programtyper', state.genre || '')}${genreOptions()}</select></label>
      </div>
    </div>`;
  const sub = `${esc(dayLabel(at.day))}, ${esc(fmtLong.format(t * 1000))}. ${clk.mode === 'at' ? 'Det som pågår då.' : 'Det som börjar då och sex timmar framåt.'}`;
  const list = shown.length ? `<section class="hits">${shown.map(([p, ch]) => {
      const live = p.s <= now && p.e > now;
      return `<button class="row${live ? ' live' : ''}" data-p="${pref(p, ch)}"><time>${esc(hm(p.s))}</time>
        <span><span class="t">${esc(ttl(p))}${flag(p)}${live ? '<span class="badge">Nu</span>' : ''}</span>${p.et ? `<span class="d">${esc(p.et)}</span>` : ''}<span class="c">${esc(ch.name)}</span></span>
        <span class="g">${esc(p.ty || (p.g || [])[0] || '')}</span></button>`;
    }).join('')}</section>${rows.length > shown.length ? `<p class="sub">Visar de ${shown.length} första av ${rows.length}.</p>` : ''}`
    : '<p class="status">Inga program matchar ditt val.</p>';
  return `<h2>${at.isNow ? 'Klockslag' : 'Klockan ' + hhmm}</h2><p class="sub">${sub}</p>${controls}${list}`;
}

function availableDays() {
  const today = dayKey(nowSec());
  return state.data.days.filter((k) => k >= today).slice(0, 8);
}

function renderTabla() {
  const all = [...channels()].sort((a, b) => abc(a.name, b.name));
  if (!all.length) return emptyMsg();
  let ch = all.find((c) => c.id === state.channel) || all[0];
  state.channel = ch.id;
  const days = availableDays();
  const today = dayKey(nowSec());
  if (!state.day || !days.includes(state.day)) state.day = today;
  if (!state.loaded.has(state.day)) { ensureDays([state.day]); return '<h2>Tablå</h2><p class="status">Hämtar tablån …</p>'; }
  const t = nowSec();
  const progs = ch.programs.filter((p) => dayKey(p.s) === state.day && progMatchesGenre(p, state.genre));
  const dayBtns = days.map((k, n) => {
    const ts = stockholmTs(k, 12);
    const label = n === 0 && k === today ? 'Idag' : k === dayKey(t + 86400) ? 'Imorgon' : cap(fmtWeek.format(ts * 1000));
    return `<button class="day" data-day="${k}" aria-pressed="${k === state.day}"><b>${esc(label)}</b><small>${esc(fmtDm.format(ts * 1000))}</small></button>`;
  }).join('');
  const rows = progs.map((p) => {
    const live = p.s <= t && p.e > t, past = p.e <= t;
    return `<button class="row${live ? ' live' : past ? ' past' : ''}" data-p="${pref(p, ch)}"${live ? ' id="live"' : ''}>
      <time>${esc(hm(p.s))}</time>
      <span><span class="t">${esc(ttl(p))}${flag(p)}${live ? '<span class="badge">Nu</span>' : ''}</span>${p.d ? `<span class="d">${esc(p.d)}</span>` : ''}</span>
      <span class="g">${esc((p.g || [])[0] || '')}</span></button>`;
  }).join('');
  return `<h2>Tablå</h2><p class="sub">Välj kanal och dag. Pågående program är markerat.</p>
    <div class="days" role="group" aria-label="Dag">${dayBtns}</div>
    <div class="layout">
      <nav class="chlist" aria-label="Kanaler">${all.map((c) => `<button data-ch="${esc(c.id)}" aria-current="${c.id === ch.id}">${esc(c.name)}${state.favs.has(c.id) ? '<span class="fav">★</span>' : ''}</button>`).join('')}</nav>
      <div>
        <label class="sr" for="chsel">Kanal</label>
        <select id="chsel" class="chsel">${all.map((c) => `<option value="${esc(c.id)}"${c.id === ch.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
        <section class="sched">
          <div class="sched-head"><h3>${esc(ch.name)}</h3>${starBtn(ch)}</div>
          ${rows || `<p class="status">${state.genre ? `Inget i kategorin ${esc(genreName())} på ${esc(ch.name)} den här dagen.` : 'Ingen tablå för den här dagen.'}</p>`}
        </section>
      </div>
    </div>`;
}

function renderTonight() {
  const today = dayKey(nowSec());
  const from = stockholmTs(today, 19, 30), to = stockholmTs(today, 23, 30);
  const cards = genreCards(channels(), (ch) => {
    const progs = ch.programs.filter((p) => p.e > from && p.s < to && progMatchesGenre(p, state.genre));
    if (!progs.length) return '';
    return `<article class="ch"><div class="ch-head"><a class="ch-name" href="#tabla-${esc(ch.id)}">${esc(ch.name)}</a>${starBtn(ch)}</div>
      <ul class="next">${progs.map((p) => `<li><button data-p="${pref(p, ch)}"><time>${esc(hm(p.s))}</time><span>${esc(ttl(p))}${flag(p)}</span></button></li>`).join('')}</ul></article>`;
  }, 'i kväll');
  return `<h2>I kväll</h2><p class="sub">Det som går mellan 19.30 och 23.30, ${esc(fmtLong.format(Date.now()))}.</p>
    <div class="tonight">${cards || emptyMsg()}</div>`;
}

function renderSearch() {
  const missing = state.data.days.filter((k) => k >= dayKey(nowSec()) && !state.loaded.has(k));
  if (missing.length) { ensureDays(missing); return '<h2>Sökresultat</h2><p class="status">Söker i hela veckans tablå …</p>'; }
  const q = state.q.toLowerCase();
  const t = nowSec();
  const hits = [];
  for (const ch of channels()) for (const p of ch.programs) {
    if (p.e <= t || !progMatchesGenre(p, state.genre)) continue;
    if ((ttl(p) || '').toLowerCase().includes(q) || (p.d || '').toLowerCase().includes(q)) hits.push([p, ch]);
  }
  hits.sort((a, b) => a[0].s - b[0].s);
  const shown = hits.slice(0, 150);
  return `<h2>Sökresultat</h2><p class="sub">${hits.length ? `${hits.length} kommande sändningar för ”${esc(state.q)}”${hits.length > shown.length ? `, visar de ${shown.length} första` : ''}.` : `Inga kommande sändningar för ”${esc(state.q)}”.`}</p>
    ${shown.length ? `<section class="hits">${shown.map(([p, ch]) => {
      const live = p.s <= t;
      return `<button class="row${live ? ' live' : ''}" data-p="${pref(p, ch)}"><time>${esc(hm(p.s))}</time>
        <span><span class="c">${esc(ch.name)} · ${esc(cap(fmtWeek.format(p.s * 1000)))} ${esc(fmtDm.format(p.s * 1000))}</span><span class="t">${esc(ttl(p))}${flag(p)}${live ? '<span class="badge">Nu</span>' : ''}</span>${p.d ? `<span class="d">${esc(p.d)}</span>` : ''}</span>
        <span class="g">${esc((p.g || [])[0] || '')}</span></button>`;
    }).join('')}</section>` : ''}`;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const emptyMsg = () => `<p class="status">${state.onlyFav && !state.favs.size ? 'Du har inga favoriter än. Tryck på stjärnan vid en kanal.' : 'Inget matchar filtret just nu.'}</p>`;

const genreOptions = () => [...GENRES].map((g) => [g.id, g.label.replace('● ', '')]).sort((a, b) => abc(a[1], b[1]))
  .map(([id, l]) => `<option value="${id}"${state.genre === id ? ' selected' : ''}>${l}</option>`).join('');
function renderFilters() {
  $('#filters').innerHTML =
    `<button class="chip" data-filter="pick" aria-haspopup="dialog">Kanaler · ${visibleCount()}</button>` +
    `<button class="chip" data-filter="fav" aria-pressed="${state.onlyFav}">★ Favoriter</button>` +
    `<label class="sr" for="genresel">Kategori</label><select id="genresel" class="genresel${state.genre ? ' on' : ''}">` +
    `<option value="">Kategori</option>` +
    genreOptions() +
    `</select>`;
}

function updateSavedTab() {
  const n = saved().filter((x) => x.e > nowSec()).length;
  const a = document.querySelector('.tabs a[data-view=sparat]');
  if (a) a.textContent = n ? `Sparat · ${n}` : 'Sparat';
}
function render({ keepScroll = false } = {}) {
  if (!state.data) return;
  reg = [];
  const y = scrollY;
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (!state.q && a.dataset.view === state.view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const html = state.q ? renderSearch() : state.view === 'tabla' ? renderTabla() : state.view === 'ikvall' ? renderTonight() : state.view === 'matcher' ? renderMatches() : state.view === 'sparat' ? renderSaved() : state.view === 'klockslag' ? renderClock() : renderNow();
  $('#view').innerHTML = html;
  renderFilters();
  updateSavedTab();
  fitHeader();
  if (keepScroll) scrollTo(0, y);
}

// På smala skärmar scrollar loggan, sökfältet och filtren bort och bara flikarna ligger kvar.
// Den valda fliken rullas fram om flikraden ändå är för bred.
function fitHeader() {
  const top = $('.top'), tabs = $('.tabs');
  const small = matchMedia('(max-width:560px)').matches;
  top.style.setProperty('--top-hide', small ? `${-(tabs.offsetTop - parseFloat(getComputedStyle(top).paddingTop))}px` : '0px');
  const cur = tabs.querySelector('[aria-current]');
  if (cur && tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft = cur.offsetLeft - (tabs.clientWidth - cur.offsetWidth) / 2;
}
addEventListener('resize', fitHeader);
document.fonts?.ready.then(fitHeader);

// Öppnar en ruta mitt på skärmen där man är, med innehållet scrollat till början.
function showDlg(sel = '#dlg') {
  const d = $(sel);
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}

// ---------- Matcher ----------
// data/matches.json kommer från TVmatchen (se scripts/fetch-matches.mjs).
const mstate = { data: null, loading: false, league: store.get('mLeague', ''), mine: store.get('mMine', false) };
const myTeams = () => store.get('teams', ['Hammarby', 'Arsenal']);
const isMine = (team) => myTeams().some((t) => team.toLowerCase().includes(t.toLowerCase()));
function loadMatches() {
  if (mstate.data || mstate.loading) return;
  mstate.loading = true;
  fetchJson('matches.json').then((d) => { mstate.data = d; }, () => { mstate.data = { matches: [], failed: true }; })
    .finally(() => { mstate.loading = false; render({ keepScroll: true }); });
}
const matchLen = (m) => (/hockey/i.test(m.sp) ? 2.5 : 2) * 3600;
const matchLive = (m) => m.st === 'inprogress' || (m.t <= nowSec() && nowSec() < m.t + matchLen(m) && m.st !== 'finished');

function renderMatches() {
  loadMatches();
  const head = '<h2>Matcher</h2><p class="sub">Spelschema med TV-kanaler och streaming. Tryck på en match för detaljer och kalender.</p>';
  if (!mstate.data) return head + '<p class="status">Hämtar matcher …</p>';
  const all = mstate.data.matches.filter((m) => m.t + matchLen(m) > nowSec());
  const leagues = [...new Set(all.map((m) => m.lg))].sort(abc);
  let list = all;
  if (mstate.league) list = list.filter((m) => m.lg === mstate.league);
  if (mstate.mine) list = list.filter((m) => isMine(m.h) || isMine(m.a));
  if (state.genre === 'live') list = list.filter(matchLive);
  const teams = myTeams();
  const controls = `<div class="when">
      <div class="chips light" role="group" aria-label="Tävling">
        <button class="chip" data-lg="" aria-pressed="${!mstate.league}">Alla</button>
        ${leagues.map((l) => `<button class="chip" data-lg="${esc(l)}" aria-pressed="${mstate.league === l}">${esc(l)}</button>`).join('')}
      </div>
      <div class="chips light" role="group" aria-label="Mina lag">
        <button class="chip" data-mine aria-pressed="${mstate.mine}">★ Mina lag</button>
        ${teams.map((t) => `<span class="team">${esc(t)}<button data-rmteam="${esc(t)}" aria-label="Ta bort ${esc(t)}">×</button></span>`).join('')}
        <form id="addteam" class="addteam"><label class="sr" for="teamq">Lägg till lag</label><input id="teamq" list="teamlist" placeholder="Lägg till lag" autocomplete="off"><button class="mini">Lägg till</button></form>
        <datalist id="teamlist">${[...new Set(mstate.data.matches.flatMap((m) => [m.h, m.a]))].sort().map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
      </div>
    </div>`;
  if (!list.length) return head + controls + `<p class="status">${mstate.data.failed ? 'Kunde inte hämta matcherna just nu.' : 'Inga kommande matcher för ditt val.'}</p>`;
  let html = '', lastDay = '';
  list.slice(0, 300).forEach((m) => {
    const k = dayKey(m.t);
    if (k !== lastDay) { html += `${lastDay ? '</section>' : ''}<h3 class="mday">${esc(cap(fmtLong.format(m.t * 1000)))}</h3><section class="hits">`; lastDay = k; }
    const live = matchLive(m);
    const team = (n) => isMine(n) ? `<b class="mine">★ ${esc(n)}</b>` : esc(n);
    html += `<button class="row mrow${live ? ' live' : ''}" data-m="${m.id}"><time>${esc(hm(m.t))}</time>
      <span><span class="c">${esc(m.lg)}</span><span class="t">${team(m.h)} – ${team(m.a)}${live ? `<span class="flag lv">Live${m.sc ? ' ' + esc(m.sc) : ''}</span>` : ''}</span>
      <span class="chs">${m.ch.length ? m.ch.map((c) => `<span class="chp${c.s ? ' str' : ''}">${esc(c.n)}</span>`).join('') : '<span class="d">Kanal ej klar</span>'}</span></span></button>`;
  });
  return head + controls + html + '</section>' + `<p class="sub src">Spelschema från <a href="https://www.tvmatchen.nu/" target="_blank" rel="noopener">TVmatchen</a>. Kontrollera tider hos sändaren.</p>`;
}

function openMatch(m) {
  const chs = m.ch.map((c) => c.n).join(', ') || 'Kanal ej klar';
  const p = { t: `${m.h} – ${m.a}`, s: m.t, e: m.t + matchLen(m), d: `${m.lg}${m.v ? ', ' + m.v : ''}. Sänds på ${chs}.` };
  const t = nowSec();
  $('#dlg-body').innerHTML = `<div class="noimg"></div><div class="dlg-txt">
      <h3 id="dlg-title">${esc(ttl(p))}</h3>
      <p class="flagline">${matchLive(m) ? `<span class="flag lv">Pågår${m.sc ? ' · ' + esc(m.sc) : ''}</span>` : `<span class="flag nk">${esc(m.lg)}</span>`}</p>
      <p class="m">${esc(cap(fmtLong.format(m.t * 1000)))} · ${esc(hm(m.t))}${m.v ? ' · ' + esc(m.v) : ''}</p>
      <p><b>Visas på</b></p>
      <div class="tags">${m.ch.length ? m.ch.map((c) => `<span>${esc(c.n)}${c.s ? ' (stream)' : ''}</span>`).join('') : '<span>Kanal ej klar</span>'}</div>
      ${tableBlock(m)}
      <div class="acts">${saveBtn(matchItem(m))}<a class="btn2" href="https://www.tvmatchen.nu/match/${encodeURIComponent(m.url)}" target="_blank" rel="noopener">Matchsida hos TVmatchen ↗</a></div>
      ${p.e > t ? calBlock() : ''}
    </div>`;
  if (p.e > t) wireCal(p, { name: m.ch[0]?.n || m.lg });
  showDlg();
}

document.addEventListener('submit', (e) => {
  if (e.target.id !== 'addteam') return;
  e.preventDefault();
  const v = $('#teamq').value.trim();
  if (v && !myTeams().some((t) => t.toLowerCase() === v.toLowerCase())) store.set('teams', [...myTeams(), v]);
  render({ keepScroll: true });
});

// ---------- Detaljer ----------
function openProgram(p, ch) {
  const t = nowSec();
  const live = p.s <= t && p.e > t;
  $('#dlg-body').innerHTML = `${p.i ? `<img class="dlg-img" alt="" src="${esc(p.i)}">` : '<div class="noimg"></div>'}
    <div class="dlg-txt">
      <h3 id="dlg-title">${esc(ttl(p))}</h3>${p.et ? `<p class="ept">${esc(p.et)}</p>` : ''}
      <p class="flagline">${p.lv ? '<span class="flag lv">Direktsändning</span>' : p.rp ? '<span class="flag rp">Repris</span>' : p.pr ? '<span class="flag pr">Premiär</span>' : '<span class="flag nk">Ingen uppgift om direkt eller repris</span>'}</p>
      <p class="m">${esc(ch.name)} · ${esc(cap(fmtLong.format(p.s * 1000)))} · ${esc(meta(p))}${live ? ' <span class="badge">Sänds nu</span>' : ''}</p>
      ${p.ld || p.d ? `<p>${esc(p.ld || p.d)}</p>` : '<p class="m">Ingen beskrivning finns.</p>'}
      ${[p.ty, p.y, p.sn || p.ep ? [p.sn && `Säsong ${p.sn}`, p.ep && `avsnitt ${p.ep}`].filter(Boolean).join(', ') : ''].filter(Boolean).length ? `<p class="facts">${esc([p.ty, p.y, p.sn || p.ep ? [p.sn && `Säsong ${p.sn}`, p.ep && `avsnitt ${p.ep}`].filter(Boolean).join(', ') : ''].filter(Boolean).join(' · '))}</p>` : ''}
      ${p.ac?.length ? `<p class="who"><b>I rollerna</b> ${esc(p.ac.join(', '))}</p>` : ''}
      ${p.dr?.length ? `<p class="who"><b>Regi</b> ${esc(p.dr.join(', '))}</p>` : ''}
      <div class="tags">${(p.g || []).map((g) => `<span>${esc(g)}</span>`).join('')}</div>
      <div class="acts">${saveBtn(progItem(p, ch))}${playLink(p, ch)}</div>
      ${p.e > t ? calBlock() : ''}
    </div>`;
  if (p.e > t) wireCal(p, ch);
  const img = $('#dlg-body img');
  if (img) img.onerror = () => img.remove();
  showDlg();
}

// ---------- Play-länkar ----------
// Sök på kanalens playtjänst. Titeln kortas till seriens namn (före kolon).
const PLAY = [
  [/^SVT|^Kunskapskanalen$/i, 'SVT Play', (q) => 'https://www.svtplay.se/sok?q=' + encodeURIComponent(q)],
  [/^TV4|^Sjuan$|^TV12$/i, 'TV4 Play', (q) => 'https://www.tv4play.se/sok?q=' + encodeURIComponent(q)],
];
function playLink(p, ch) {
  const hit = PLAY.find(([re]) => re.test(ch.name));
  if (!hit) return '';
  const q = (p.t || '').split(/:\s/)[0].trim();
  return `<a class="btn2" href="${esc(hit[2](q))}" target="_blank" rel="noopener">Se på ${hit[1]} ↗</a>`;
}

// ---------- Tabelläge ----------
function tableBlock(m) {
  const groups = mstate.data?.tables?.[m.lg];
  if (!groups) return '';
  const g = groups.find((x) => x.t.some((r) => r[1] === m.h || r[1] === m.a)) || groups[0];
  const rows = g.t.filter((r) => r[1] === m.h || r[1] === m.a);
  if (!rows.length) return '';
  const tr = (r) => `<tr${r[1] === m.h || r[1] === m.a ? ' class="hl"' : ''}><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td><td>${esc(r[4])}</td><td><b>${esc(r[3])}</b></td></tr>`;
  const head = '<thead><tr><th>#</th><th>Lag</th><th>S</th><th>+/-</th><th>P</th></tr></thead>';
  return `<table class="stand"><caption>Tabelläge${g.g ? ' · ' + esc(g.g) : ''}</caption>${head}<tbody>${rows.map(tr).join('')}</tbody></table>
    <details class="fulltab"><summary>Visa hela tabellen</summary><table class="stand">${head}<tbody>${g.t.map(tr).join('')}</tbody></table></details>`;
}

// ---------- Sparat ----------
// Sparade sändningar ligger i webbläsaren. Program och matcher sparas med det som behövs för att visa dem igen.
const saved = () => store.get('saved', []);
const progItem = (p, ch) => ({ k: `p-${ch.id || ch.name}-${p.s}`, kind: 'p', t: p.t, s: p.s, e: p.e, ch: ch.name, d: p.ld || p.d, lv: p.lv, rp: p.rp, pr: p.pr, i: p.i, et: p.et });
const matchItem = (m) => ({ k: `m-${m.id}`, kind: 'm', mid: m.id, t: `${m.h} – ${m.a}`, s: m.t, e: m.t + matchLen(m), ch: m.ch.map((c) => c.n).join(', '), d: m.lg });
const isSaved = (k) => saved().some((x) => x.k === k);
function saveBtn(item) {
  const on = isSaved(item.k);
  return `<button class="btn2 save" data-save='${esc(JSON.stringify(item))}' aria-pressed="${on}">${on ? '★ Sparad' : '☆ Spara sändning'}</button>`;
}
function toggleSave(item) {
  const list = saved();
  store.set('saved', isSaved(item.k) ? list.filter((x) => x.k !== item.k) : [...list, item].sort((a, b) => a.s - b.s));
}
function renderSaved() {
  const t = nowSec();
  const list = saved().filter((x) => x.e > t - 3600);
  if (list.some((x) => x.kind === 'm')) loadMatches();
  if (list.length !== saved().length) store.set('saved', list);
  const head = '<h2>Sparat</h2><p class="sub">Program och matcher du har sparat. De försvinner av sig själva när de har sänts.</p>';
  if (!list.length) return head + '<p class="status">Inget sparat än. Öppna ett program eller en match och tryck på Spara sändning.</p>';
  let html = '', last = '';
  list.forEach((x, n) => {
    const k = dayKey(x.s);
    if (k !== last) { html += `${last ? '</section>' : ''}<h3 class="mday">${esc(cap(fmtLong.format(x.s * 1000)))}</h3><section class="hits">`; last = k; }
    const live = x.s <= t && x.e > t;
    html += `<button class="row${live ? ' live' : ''}" data-saved="${n}"><time>${esc(hm(x.s))}</time>
      <span><span class="c">${esc(x.ch)}${x.kind === 'm' ? ' · ' + esc(x.d) : ''}</span><span class="t">${esc(x.t)}${flag(x)}${live ? '<span class="badge">Nu</span>' : ''}</span></span>
      <span class="g">${x.kind === 'm' ? 'Match' : ''}</span></button>`;
  });
  return head + html + '</section>';
}
function openSaved(x) {
  if (x.kind === 'm') {
    const m = mstate.data?.matches.find((y) => y.id === x.mid);
    if (m) return openMatch(m);
  }
  openProgram({ t: x.t, s: x.s, e: x.e, d: x.d, lv: x.lv, rp: x.rp, pr: x.pr, i: x.i, et: x.et }, { name: x.ch });
}

// ---------- Kalender ----------
const REMIND = [[0, 'Ingen påminnelse'], [5, '5 min innan'], [15, '15 min innan'], [30, '30 min innan'], [60, '1 timme innan']];
const utcStamp = (sec) => new Date(sec * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const icsText = (v) => String(v ?? '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');

function calBlock() {
  const r = store.get('remind', 15);
  return `<div class="cal">
    <label for="remind">Påminnelse</label>
    <select id="remind">${REMIND.map(([m, l]) => `<option value="${m}"${m === r ? ' selected' : ''}>${l}</option>`).join('')}</select>
    <div class="cal-btns">
      <a id="cal-google" class="btn" target="_blank" rel="noopener">Google Kalender</a>
      <a id="cal-ics" class="btn">iPhone / Mac</a>
      <a id="cal-outlook" class="btn" target="_blank" rel="noopener">Outlook</a>
    </div>
    <p class="hint">Påminnelsen följer med till iPhone/Mac. Google och Outlook använder kalenderns egen påminnelse.</p>
  </div>`;
}

function wireCal(p, ch) {
  const title = `${ttl(p)} (${ch.name})`;
  const desc = [p.d, `${ch.name}, ${fmtLong.format(p.s * 1000)} kl. ${hm(p.s)}–${hm(p.e)}.`, 'Från Tablåkoll.'].filter(Boolean).join('\n\n');
  const update = () => {
    const mins = +$('#remind').value;
    store.set('remind', mins);
    const ics = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tablakoll//SV', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${ch.id}-${p.s}@tablakoll`,
      `DTSTAMP:${utcStamp(nowSec())}`,
      `DTSTART:${utcStamp(p.s)}`,
      `DTEND:${utcStamp(p.e)}`,
      `SUMMARY:${icsText(title)}`,
      `DESCRIPTION:${icsText(desc)}`,
      `LOCATION:${icsText(ch.name)}`,
      ...(mins ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(title)}`, `TRIGGER:-PT${mins}M`, 'END:VALARM'] : []),
      'END:VEVENT', 'END:VCALENDAR',
    ].join('\r\n');
    const a = $('#cal-ics');
    a.href = 'data:text/calendar;charset=utf-8,' + encodeURIComponent(ics);
    a.download = (p.t || 'program').replace(/[^\wåäöÅÄÖ -]+/g, '').trim().slice(0, 60) + '.ics';
    $('#cal-google').href = 'https://calendar.google.com/calendar/render?' + new URLSearchParams({
      action: 'TEMPLATE', text: title, dates: `${utcStamp(p.s)}/${utcStamp(p.e)}`, details: desc, location: ch.name, ctz: TZ,
    });
    $('#cal-outlook').href = 'https://outlook.live.com/calendar/0/deeplink/compose?' + new URLSearchParams({
      path: '/calendar/action/compose', rru: 'addevent', subject: title, body: desc, location: ch.name,
      startdt: new Date(p.s * 1000).toISOString(), enddt: new Date(p.e * 1000).toISOString(),
    });
  };
  $('#remind').addEventListener('change', update);
  update();
}

// ---------- Händelser ----------
document.addEventListener('click', (e) => {
  const fav = e.target.closest('[data-fav]');
  if (fav) {
    const id = fav.dataset.fav;
    state.favs.has(id) ? state.favs.delete(id) : state.favs.add(id);
    store.set('favs', [...state.favs]);
    return render({ keepScroll: true });
  }
  const pr = e.target.closest('[data-p]');
  if (pr) { const [p, ch] = reg[+pr.dataset.p]; return openProgram(p, ch); }
  const day = e.target.closest('[data-day]');
  if (day) { state.day = day.dataset.day; return render({ keepScroll: true }); }
  const chb = e.target.closest('[data-ch]');
  if (chb) { setChannel(chb.dataset.ch); return; }
  const f = e.target.closest('[data-filter]');
  if (f) {
    if (f.dataset.filter === 'fav') state.onlyFav = !state.onlyFav;
    else return openPicker();
    store.set('onlyFav', state.onlyFav);
    return render();
  }
  const sv = e.target.closest('[data-save]');
  if (sv) {
    toggleSave(JSON.parse(sv.dataset.save));
    const on = isSaved(JSON.parse(sv.dataset.save).k);
    sv.setAttribute('aria-pressed', on); sv.textContent = on ? '★ Sparad' : '☆ Spara sändning';
    updateSavedTab();
    if (state.view === 'sparat') render({ keepScroll: true });
    return;
  }
  const sd = e.target.closest('[data-saved]');
  if (sd) { const x = saved().filter((y) => y.e > nowSec() - 3600)[+sd.dataset.saved]; if (x) openSaved(x); return; }
  const mb = e.target.closest('[data-m]');
  if (mb) { const m = mstate.data.matches.find((x) => String(x.id) === mb.dataset.m); if (m) openMatch(m); return; }
  const lg = e.target.closest('[data-lg]');
  if (lg) { mstate.league = lg.dataset.lg; store.set('mLeague', mstate.league); return render({ keepScroll: true }); }
  if (e.target.closest('[data-mine]')) { mstate.mine = !mstate.mine; store.set('mMine', mstate.mine); return render({ keepScroll: true }); }
  const rt = e.target.closest('[data-rmteam]');
  if (rt) { store.set('teams', myTeams().filter((t) => t !== rt.dataset.rmteam)); return render({ keepScroll: true }); }
  const atb = e.target.closest('[data-at]');
  if (atb) {
    const v = atb.dataset.at;
    state.at = v === 'nu' ? null : { day: state.at?.day || dayKey(nowSec()), h: +v, m: 0 };
    return render();
  }
  const so = e.target.closest('[data-sort]');
  if (so) { state.sort = so.dataset.sort; store.set('sort', state.sort); return render({ keepScroll: true }); }
  const g = e.target.closest('[data-genre]');
  if (g) { state.genre = state.genre === g.dataset.genre ? null : g.dataset.genre; return render(); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'genresel') { state.genre = e.target.value || null; render(); return; }
  if (e.target.id === 'chsel') setChannel(e.target.value);
  if (e.target.id === 'attime' && !e.target.value) { state.at = null; render(); }
  if (e.target.id === 'attime' && e.target.value) {
    const [h, m] = e.target.value.split(':').map(Number);
    state.at = { day: state.at?.day || dayKey(nowSec()), h, m };
    render();
  }
  if (e.target.id === 'clkmode') { clk.mode = e.target.value; store.set('clkMode', clk.mode); render(); }
  if (e.target.id === 'clkch') { clk.ch = e.target.value; render(); }
  if (e.target.id === 'clktyp') { state.genre = e.target.value || null; render(); }
  if (e.target.id === 'atday') {
    state.at = { day: e.target.value, h: state.at?.h ?? 20, m: state.at?.m ?? 0 };
    render();
  }
});
$('#dlg').addEventListener('click', (e) => { if (e.target === $('#dlg')) $('#dlg').close(); });

function setChannel(id) {
  state.channel = id;
  store.set('channel', id);
  if (location.hash !== '#tabla-' + id) history.replaceState(null, '', '#tabla-' + id);
  render();
  scrollToLive();
}
function scrollToLive() {
  requestAnimationFrame(() => {
    const el = document.getElementById('live');
    if (el && state.day === dayKey(nowSec())) el.scrollIntoView({ block: 'center' });
  });
}

let qTimer;
$('#q').addEventListener('input', (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { state.q = e.target.value.trim(); render(); }, 150);
});

function route() {
  const h = location.hash.slice(1);
  if (h.startsWith('tabla')) {
    state.view = 'tabla';
    const id = h.split('-')[1];
    if (id) { state.channel = id; store.set('channel', id); }
  } else state.view = h === 'ikvall' ? 'ikvall' : h === 'matcher' ? 'matcher' : h === 'sparat' ? 'sparat' : h === 'klockslag' ? 'klockslag' : 'nu';
  if (state.q) { state.q = ''; $('#q').value = ''; }
  render();
  if (state.view === 'tabla') scrollToLive(); else scrollTo(0, 0);
}
addEventListener('hashchange', route);

// Loggan tar alltid tillbaka till startläget: Just nu, utan sökning, tid eller filter.
$('.logo').addEventListener('click', (e) => {
  e.preventDefault();
  state.at = null; state.genre = null; state.onlyFav = false; store.set('onlyFav', false);
  if (location.hash !== '#nu') history.pushState(null, '', '#nu');
  route();
});

// ---------- Data ----------
// index.json listar kanaler och dagar, varje dag ligger i en egen fil som hämtas vid behov.
const pending = new Map();
async function fetchJson(path) {
  const res = await fetch(DATA + path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(path + ': HTTP ' + res.status);
  return res.json();
}
function mergeDay(key, day) {
  for (const ch of state.data.channels) {
    const add = day[ch.id];
    if (!add) continue;
    ch.programs = ch.programs.filter((p) => dayKey(p.s) !== key).concat(add).sort((a, b) => a.s - b.s);
  }
  state.loaded.add(key);
}
function ensureDays(keys) {
  const todo = keys.filter((k) => state.data.days.includes(k) && !state.loaded.has(k));
  if (!todo.length) return Promise.resolve();
  const jobs = todo.map((k) => {
    if (!pending.has(k)) pending.set(k, fetchJson(`day-${k}.json`).then((d) => mergeDay(k, d), () => state.loaded.add(k)).finally(() => pending.delete(k)));
    return pending.get(k);
  });
  return Promise.allSettled(jobs).then(() => render({ keepScroll: true }));
}
function baseDays() {
  const t = nowSec();
  return [dayKey(t - 86400), dayKey(t), dayKey(t + 86400)];
}

async function load(first) {
  try {
    const idx = await fetchJson('index.json');
    if (!idx.channels?.length) throw new Error('Tom tablå');
    const old = state.data;
    state.data = { ...idx, channels: idx.channels.map((c) => ({ ...c, programs: [] })) };
    state.loaded = new Set();
    await ensureDays(baseDays());
    if (old && !state.loaded.size) throw new Error('Kunde inte ladda dagarna');
    $('#status').textContent = '';
    $('#updated').textContent = `Tablån uppdaterades ${fmtStamp.format(idx.updated * 1000)}. ${idx.channels.length} kanaler.`;
    if (first) route(); else render({ keepScroll: true });
  } catch (err) {
    if (!state.data) $('#status').textContent = 'Kunde inte hämta tablån just nu. Försök igen om en stund.';
    console.warn('Tablåkoll:', err);
  }
}

load(true);
setInterval(() => { if (!document.hidden && !$('#dlg').open && !state.q && !/^(at|clk)/.test(document.activeElement?.id || '')) render({ keepScroll: true }); }, 30000);
setInterval(() => load(false), 30 * 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) render({ keepScroll: true }); });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => {
    // Leta efter en ny version varje gång appen öppnas igen.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) r.update().catch(() => {}); });
  }).catch(() => {});
  // När en ny version tar över laddas sidan om en gång, så att nya flikar och funktioner syns direkt.
  let reloaded = !navigator.serviceWorker.controller; // första besöket: ingen omladdning
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
}
