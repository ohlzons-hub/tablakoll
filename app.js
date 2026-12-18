{
'use strict';

const TZ = 'Europe/Stockholm';
const DATA_URL = 'data/epg.json';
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

const GENRES = [
  { id: 'film', label: 'Film', keys: ['film'] },
  { id: 'sport', label: 'Sport', keys: ['sport', 'fotboll', 'hockey', 'ishockey', 'golf', 'tennis', 'motor', 'handboll', 'skid'] },
  { id: 'serier', label: 'Serier', keys: ['serie', 'drama', 'komedi', 'thriller', 'deckare', 'kriminal'] },
  { id: 'nyheter', label: 'Nyheter', keys: ['nyhet', 'aktualitet'] },
  { id: 'dok', label: 'Dokumentär', keys: ['dokument', 'fakta', 'natur', 'historia'] },
  { id: 'barn', label: 'Barn', keys: ['barn', 'animerat', 'tecknat'] },
];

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
  genre: null,
  q: '',
  day: null,
  channel: store.get('channel', null),
};

// ---------- Hjälpare ----------
const progMatchesGenre = (p, g) => {
  if (!g) return true;
  const def = GENRES.find((x) => x.id === g);
  const hay = ((p.g || []).join(' ') + ' ' + (p.t || '')).toLowerCase();
  return def.keys.some((k) => hay.includes(k));
};
const channels = () => {
  let list = state.data?.channels || [];
  if (state.onlyFav && state.favs.size) list = list.filter((c) => state.favs.has(c.id));
  return list;
};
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
const starSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2.8 5.8 6.2.9-4.5 4.4 1 6.2L12 17.4l-5.5 2.9 1-6.2L3 9.7l6.2-.9z"/></svg>';
const starBtn = (ch) =>
  `<button class="star" data-fav="${esc(ch.id)}" aria-pressed="${state.favs.has(ch.id)}" aria-label="${state.favs.has(ch.id) ? 'Ta bort' : 'Lägg till'} ${esc(ch.name)} som favorit">${starSvg}</button>`;

// Program registreras i en tabell så att klick kan öppna detaljer.
let reg = [];
const pref = (p, ch) => (reg.push([p, ch]), reg.length - 1);

// ---------- Vyer ----------
function renderNow() {
  const t = nowSec();
  const cards = channels().map((ch) => {
    const { cur, i } = findCurrent(ch, t);
    const from = i < 0 ? ch.programs.length : cur ? i + 1 : i;
    const upcoming = ch.programs.slice(from, from + 3);
    if (state.genre && !(cur && progMatchesGenre(cur, state.genre)) && !upcoming.some((p) => progMatchesGenre(p, state.genre))) return '';
    const pct = cur ? Math.min(100, Math.max(0, ((t - cur.s) / (cur.e - cur.s)) * 100)) : 0;
    return `<article class="ch">
      <div class="ch-head"><a class="ch-name" href="#tabla-${esc(ch.id)}">${esc(ch.name)}</a>${starBtn(ch)}</div>
      ${cur ? `<button class="cur" data-p="${pref(cur, ch)}"><span class="t">${esc(cur.t)}</span>
        <span class="m">${esc(hm(cur.s))}–${esc(hm(cur.e))} · ${Math.max(1, Math.round((cur.e - t) / 60))} min kvar</span>
        <div class="prog" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100" aria-label="Hur långt programmet har kommit"><i style="width:${pct.toFixed(1)}%"></i></div></button>`
        : `<p class="empty">Inget program just nu</p>`}
      ${upcoming.length ? `<ul class="next">${upcoming.map((p) => `<li><button data-p="${pref(p, ch)}"><time>${esc(hm(p.s))}</time><span>${esc(p.t)}</span></button></li>`).join('')}</ul>` : ''}
    </article>`;
  }).join('');
  return `<h2>Just nu</h2><p class="sub">${esc(cap(fmtLong.format(Date.now())))} · klockan ${esc(hm(t))}</p>
    <div class="grid">${cards || emptyMsg()}</div>`;
}

function availableDays() {
  const keys = new Set();
  for (const ch of state.data.channels) for (const p of ch.programs) keys.add(dayKey(p.s));
  const today = dayKey(nowSec());
  return [...keys].filter((k) => k >= today).sort().slice(0, 8);
}

function renderTabla() {
  const all = channels();
  if (!all.length) return emptyMsg();
  let ch = all.find((c) => c.id === state.channel) || all[0];
  state.channel = ch.id;
  const days = availableDays();
  const today = dayKey(nowSec());
  if (!state.day || !days.includes(state.day)) state.day = today;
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
      <span><span class="t">${esc(p.t)}${live ? '<span class="badge">Nu</span>' : ''}</span>${p.d ? `<span class="d">${esc(p.d)}</span>` : ''}</span>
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
          ${rows || '<p class="status">Ingen tablå för den här dagen.</p>'}
        </section>
      </div>
    </div>`;
}

function renderTonight() {
  const today = dayKey(nowSec());
  const from = stockholmTs(today, 19, 30), to = stockholmTs(today, 23, 30);
  const cards = channels().map((ch) => {
    const progs = ch.programs.filter((p) => p.e > from && p.s < to && progMatchesGenre(p, state.genre));
    if (!progs.length) return '';
    return `<article class="ch"><div class="ch-head"><a class="ch-name" href="#tabla-${esc(ch.id)}">${esc(ch.name)}</a>${starBtn(ch)}</div>
      <ul class="next">${progs.map((p) => `<li><button data-p="${pref(p, ch)}"><time>${esc(hm(p.s))}</time><span>${esc(p.t)}</span></button></li>`).join('')}</ul></article>`;
  }).join('');
  return `<h2>I kväll</h2><p class="sub">Det som går mellan 19.30 och 23.30, ${esc(fmtLong.format(Date.now()))}.</p>
    <div class="tonight">${cards || emptyMsg()}</div>`;
}

function renderSearch() {
  const q = state.q.toLowerCase();
  const t = nowSec();
  const hits = [];
  for (const ch of channels()) for (const p of ch.programs) {
    if (p.e <= t || !progMatchesGenre(p, state.genre)) continue;
    if ((p.t || '').toLowerCase().includes(q) || (p.d || '').toLowerCase().includes(q)) hits.push([p, ch]);
  }
  hits.sort((a, b) => a[0].s - b[0].s);
  const shown = hits.slice(0, 150);
  return `<h2>Sökresultat</h2><p class="sub">${hits.length ? `${hits.length} kommande sändningar för ”${esc(state.q)}”${hits.length > shown.length ? `, visar de ${shown.length} första` : ''}.` : `Inga kommande sändningar för ”${esc(state.q)}”.`}</p>
    ${shown.length ? `<section class="hits">${shown.map(([p, ch]) => {
      const live = p.s <= t;
      return `<button class="row${live ? ' live' : ''}" data-p="${pref(p, ch)}"><time>${esc(hm(p.s))}</time>
        <span><span class="c">${esc(ch.name)} · ${esc(cap(fmtWeek.format(p.s * 1000)))} ${esc(fmtDm.format(p.s * 1000))}</span><span class="t">${esc(p.t)}${live ? '<span class="badge">Nu</span>' : ''}</span>${p.d ? `<span class="d">${esc(p.d)}</span>` : ''}</span>
        <span class="g">${esc((p.g || [])[0] || '')}</span></button>`;
    }).join('')}</section>` : ''}`;
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const emptyMsg = () => `<p class="status">${state.onlyFav && !state.favs.size ? 'Du har inga favoriter än. Tryck på stjärnan vid en kanal.' : 'Inget matchar filtret just nu.'}</p>`;

function renderFilters() {
  $('#filters').innerHTML =
    `<button class="chip" data-filter="fav" aria-pressed="${state.onlyFav}">★ Favoriter</button>` +
    GENRES.map((g) => `<button class="chip" data-genre="${g.id}" aria-pressed="${state.genre === g.id}">${g.label}</button>`).join('');
}

function render({ keepScroll = false } = {}) {
  if (!state.data) return;
  reg = [];
  const y = scrollY;
  document.querySelectorAll('.tabs a').forEach((a) => {
    if (!state.q && a.dataset.view === state.view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const html = state.q ? renderSearch() : state.view === 'tabla' ? renderTabla() : state.view === 'ikvall' ? renderTonight() : renderNow();
  $('#view').innerHTML = html;
  renderFilters();
  if (keepScroll) scrollTo(0, y);
}

// ---------- Detaljer ----------
function openProgram(p, ch) {
  const t = nowSec();
  const live = p.s <= t && p.e > t;
  $('#dlg-body').innerHTML = `${p.i ? `<img class="dlg-img" alt="" src="${esc(p.i)}">` : '<div class="noimg"></div>'}
    <div class="dlg-txt">
      <h3 id="dlg-title">${esc(p.t)}</h3>
      <p class="m">${esc(ch.name)} · ${esc(cap(fmtLong.format(p.s * 1000)))} · ${esc(meta(p))}${live ? ' <span class="badge">Sänds nu</span>' : ''}</p>
      ${p.d ? `<p>${esc(p.d)}</p>` : '<p class="m">Ingen beskrivning finns.</p>'}
      <div class="tags">${(p.g || []).map((g) => `<span>${esc(g)}</span>`).join('')}${p.y ? `<span>${esc(p.y)}</span>` : ''}</div>
    </div>`;
  const img = $('#dlg-body img');
  if (img) img.onerror = () => img.remove();
  $('#dlg').showModal();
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
  if (f) { state.onlyFav = !state.onlyFav; store.set('onlyFav', state.onlyFav); return render(); }
  const g = e.target.closest('[data-genre]');
  if (g) { state.genre = state.genre === g.dataset.genre ? null : g.dataset.genre; return render(); }
});
document.addEventListener('change', (e) => { if (e.target.id === 'chsel') setChannel(e.target.value); });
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
  } else state.view = h === 'ikvall' ? 'ikvall' : 'nu';
  if (state.q) { state.q = ''; $('#q').value = ''; }
  render();
  if (state.view === 'tabla') scrollToLive(); else scrollTo(0, 0);
}
addEventListener('hashchange', route);

// ---------- Data ----------
async function load(first) {
  try {
    const res = await fetch(DATA_URL, { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    if (!data.channels?.length) throw new Error('Tom tablå');
    state.data = data;
    $('#status').textContent = '';
    $('#updated').textContent = `Tablån uppdaterades ${fmtStamp.format(data.updated * 1000)}.`;
    if (first) route(); else render({ keepScroll: true });
  } catch (err) {
    if (!state.data) $('#status').textContent = 'Kunde inte hämta tablån just nu. Försök igen om en stund.';
    console.warn('Tablåkoll:', err);
  }
}

load(true);
setInterval(() => { if (!document.hidden && !$('#dlg').open && !state.q) render({ keepScroll: true }); }, 30000);
setInterval(() => load(false), 30 * 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) render({ keepScroll: true }); });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
}
