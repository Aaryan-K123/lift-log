'use strict';
/* Lift Log — a small offline workout tracker. All data lives in localStorage on the device. */

const KEY = 'liftlog.v1';
const LB = 2.20462;
const DAY = 86400000;

// ---------- state ----------
function defaults() {
  return {
    settings: { unit: 'lb', rest: 90, equipment: [...GYM_PRESETS[DEFAULT_PRESET]], sports: [...DEFAULT_SPORTS] },
    custom: [],      // custom exercises
    templates: [],   // {id, name, exIds[]}
    sessions: [],    // lift: {id,type:'lift',date,end,name,entries[{exId,name,sets[{w(kg),r}]}]}  sport: {id,type:'sport',date,sport,minutes,intensity,notes}
    active: null,    // in-progress lift workout
  };
}
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(KEY));
    if (d) return { ...defaults(), ...d, settings: { ...defaults().settings, ...d.settings } };
  } catch (e) { /* fall through */ }
  return defaults();
}
let S = load();
// make sure the main sport is in older saved sport lists, at the top
if (!S.settings.sports.includes('Water Polo (Goalie)')) S.settings.sports.unshift('Water Polo (Goalie)');
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { alert('Could not save your data: ' + e.message); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

const UI = { tab: 'today', exQ: '', exMuscle: 'All', exMine: true, openSession: null, progEx: null, muscleDays: 7, muscleSel: null };

// ---------- helpers ----------
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = sel => document.querySelector(sel);
const allEx = () => [...EXERCISES, ...S.custom];
const exById = id => allEx().find(e => e.id === id);
const exName = (id, fallback) => exById(id)?.name || fallback || 'Unknown exercise';
const hasEquip = ex => ex.equip.every(q => S.settings.equipment.includes(q));
const unit = () => S.settings.unit;
const round1 = n => Math.round(n * 10) / 10;
const dispW = kg => (kg == null || kg === '' || isNaN(kg)) ? '' : String(round1(unit() === 'lb' ? kg * LB : kg));
const toKg = str => { const n = parseFloat(String(str).replace(',', '.')); return isNaN(n) ? null : (unit() === 'lb' ? n / LB : n); };
const e1rm = (kg, r) => (kg > 0 && r > 0) ? kg * (1 + Math.min(r, 15) / 30) : 0;
const fmtDate = ts => new Date(ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
const fmtShort = ts => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const dayStart = ts => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };
const weekStart = ts => { const d = new Date(dayStart(ts)); const wd = (d.getDay() + 6) % 7; return d.getTime() - wd * DAY; };
const fmtDur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
const fmtClock = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const sortedSessions = () => [...S.sessions].sort((a, b) => b.date - a.date);
const setsText = sets => sets.map(s => (s.w ? `${dispW(s.w)}×${s.r || 0}` : `${s.r || 0} reps`)).join(', ');
const ytLink = name => `https://www.youtube.com/results?search_query=${encodeURIComponent('how to ' + name + ' exercise form')}`;

function lastSetsFor(exId) {
  for (const s of sortedSessions()) {
    if (s.type !== 'lift') continue;
    const en = s.entries.find(e => e.exId === exId);
    if (en && en.sets.length) return en.sets;
  }
  return null;
}
function prefill(exId) {
  const last = lastSetsFor(exId);
  return last ? last.map(s => ({ w: s.w, r: s.r, done: false })) : [{ w: null, r: null, done: false }, { w: null, r: null, done: false }, { w: null, r: null, done: false }];
}

// ---------- icons ----------
const IC = {
  today: '<path d="M6.5 6.5v11M17.5 6.5v11M3 9.5v5M21 9.5v5M6.5 12h11" stroke-linecap="round"/>',
  history: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2" stroke-linecap="round"/>',
  exercises: '<path d="M4 6h16M4 12h16M4 18h10" stroke-linecap="round"/>',
  progress: '<path d="M4 19l5-6 4 3 7-9" stroke-linecap="round" stroke-linejoin="round"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" stroke-linecap="round"/>',
};
const TABS = [['today', 'Workout'], ['history', 'History'], ['exercises', 'Exercises'], ['progress', 'Progress'], ['settings', 'Settings']];

// ---------- render ----------
function render() {
  $('#app').innerHTML = ({ today: viewToday, history: viewHistory, exercises: viewExercises, progress: viewProgress, settings: viewSettings })[UI.tab]();
  $('#nav').innerHTML = TABS.map(([id, label]) =>
    `<button data-act="tab" data-v="${id}" class="${UI.tab === id ? 'on' : ''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">${IC[id]}</svg>${label}</button>`).join('');
  if (UI.tab === 'exercises') renderExList('#exlist', false);
  tickElapsed();
}

// ----- Workout tab -----
function viewToday() {
  if (S.active) return viewActive();
  const now = Date.now(), ws = weekStart(now);
  const week = S.sessions.filter(s => s.date >= ws);
  const lifts = week.filter(s => s.type === 'lift').length;
  const sports = week.filter(s => s.type === 'sport').length;
  const recent = sortedSessions().slice(0, 3);
  return `
    <h1>Workout</h1>
    <div class="stats">
      <div class="stat"><b>${lifts}</b><span>lifts this week</span></div>
      <div class="stat"><b>${sports}</b><span>sport sessions</span></div>
      <div class="stat"><b>${S.sessions.length}</b><span>all-time</span></div>
    </div>
    <div class="stack" style="margin-top:14px">
      <button class="primary block" data-act="start-empty">Start empty workout</button>
      <button class="sport block" data-act="sport-sheet">Log sport / practice</button>
    </div>
    <h2>Templates</h2>
    ${S.templates.length ? S.templates.map(t => `
      <div class="card">
        <div class="row">
          <div class="grow">
            <div class="title">${esc(t.name)}</div>
            <div class="dim small-t">${t.exIds.map(id => esc(exName(id))).join(' · ') || 'No exercises'}</div>
          </div>
          <button class="small" data-act="tpl-edit" data-id="${t.id}">Edit</button>
          <button class="small primary" data-act="tpl-start" data-id="${t.id}">Start</button>
        </div>
      </div>`).join('') : `<div class="card dim small-t">Save a routine (like "Push Day") to start it in one tap. Each start pre-fills the weights and reps you did last time.</div>`}
    <button class="block" data-act="tpl-edit" data-id="">+ New template</button>
    ${recent.length ? `<h2>Recent</h2>${recent.map(sessionCard).join('')}` : ''}
  `;
}

function viewActive() {
  const a = S.active;
  return `
    <div class="row" style="margin:8px 0 12px">
      <input class="grow" data-bind="active-name" value="${esc(a.name)}" style="font-size:20px;font-weight:650;background:transparent;border:0;padding:4px 0">
      <span class="pill" id="elapsed" style="font-variant-numeric:tabular-nums">0:00</span>
    </div>
    ${a.entries.map((en, ei) => {
      const last = lastSetsFor(en.exId);
      return `
      <div class="card">
        <div class="row">
          <div class="grow">
            <div class="title">${esc(exName(en.exId, en.name))}</div>
            ${last ? `<div class="dim small-t">Last: ${esc(setsText(last))} ${unit()}</div>` : ''}
          </div>
          <button class="ghost" data-act="ex-up" data-ei="${ei}" aria-label="Move up">↑</button>
          <button class="ghost danger" data-act="ex-remove" data-ei="${ei}" aria-label="Remove">✕</button>
        </div>
        <table class="sets">
          <tr><th>Set</th><th>${unit()}</th><th>Reps</th><th></th><th></th></tr>
          ${en.sets.map((s, si) => `
          <tr class="${s.done ? 'done' : ''}">
            <td class="n">${si + 1}</td>
            <td><input inputmode="decimal" data-bind="set" data-ei="${ei}" data-si="${si}" data-f="w" value="${dispW(s.w)}" placeholder="–"></td>
            <td><input inputmode="numeric" pattern="[0-9]*" data-bind="set" data-ei="${ei}" data-si="${si}" data-f="r" value="${s.r ?? ''}" placeholder="–"></td>
            <td style="width:44px"><button class="check ${s.done ? 'on' : ''}" data-act="set-done" data-ei="${ei}" data-si="${si}">✓</button></td>
            <td style="width:30px"><button class="x" data-act="set-del" data-ei="${ei}" data-si="${si}">×</button></td>
          </tr>`).join('')}
        </table>
        <button class="small block" style="margin-top:6px" data-act="set-add" data-ei="${ei}">+ Add set</button>
      </div>`;
    }).join('')}
    ${a.entries.length ? '' : '<div class="empty">Add your first exercise.</div>'}
    <div class="stack">
      <button class="block" data-act="pick-active">+ Add exercise</button>
      <button class="primary block" data-act="finish">Finish workout</button>
      <button class="ghost danger block" data-act="discard">Discard workout</button>
    </div>
  `;
}

function sessionSummary(s) {
  if (s.type === 'sport') return `${s.minutes || 0} min · ${esc(s.intensity || '')}`;
  const sets = s.entries.reduce((n, e) => n + e.sets.length, 0);
  const vol = s.entries.reduce((v, e) => v + e.sets.reduce((x, st) => x + (st.w || 0) * (st.r || 0), 0), 0);
  return `${s.entries.length} exercise${s.entries.length === 1 ? '' : 's'} · ${sets} set${sets === 1 ? '' : 's'}${vol ? ` · ${Math.round(unit() === 'lb' ? vol * LB : vol).toLocaleString()} ${unit()} volume` : ''}${s.end ? ` · ${fmtDur(s.end - s.date)}` : ''}`;
}
function sessionCard(s) {
  const open = UI.openSession === s.id;
  const title = s.type === 'sport' ? s.sport : s.name;
  return `
  <div class="card" data-act="toggle-session" data-id="${s.id}">
    <div class="row">
      <div class="grow">
        <div class="row"><span class="pill ${s.type}">${s.type === 'sport' ? 'Sport' : 'Lift'}</span><span class="title">${esc(title)}</span></div>
        <div class="dim small-t" style="margin-top:4px">${fmtDate(s.date)} · ${sessionSummary(s)}</div>
      </div>
    </div>
    ${open ? `
      <div style="margin-top:10px">
        ${s.type === 'lift' ? s.entries.map(e => `<div class="small-t" style="padding:4px 0"><b>${esc(exName(e.exId, e.name))}</b><br><span class="dim">${esc(setsText(e.sets))}</span></div>`).join('')
          : (s.notes ? `<div class="small-t dim" style="white-space:pre-wrap">${esc(s.notes)}</div>` : '')}
        <div class="row" style="margin-top:10px">
          ${s.type === 'lift' ? `<button class="small" data-act="session-to-tpl" data-id="${s.id}">Save as template</button>` : ''}
          <span class="grow"></span>
          <button class="small danger" data-act="session-del" data-id="${s.id}">Delete</button>
        </div>
      </div>` : ''}
  </div>`;
}

// ----- History tab -----
function viewHistory() {
  const list = sortedSessions();
  if (!list.length) return `<h1>History</h1><div class="empty">Nothing logged yet. Finished workouts and sport sessions show up here.</div>`;
  let out = '<h1>History</h1>', curWeek = null;
  for (const s of list) {
    const w = weekStart(s.date);
    if (w !== curWeek) { curWeek = w; out += `<h2>Week of ${fmtShort(w)}</h2>`; }
    out += sessionCard(s);
  }
  return out;
}

// ----- Exercises tab -----
function exFilterControls() {
  return `
    <input type="search" placeholder="Search exercises" data-bind="ex-q" value="${esc(UI.exQ)}">
    <div class="chips" style="margin-top:10px">
      ${['All', ...MUSCLES].map(m => `<button class="chip ${UI.exMuscle === m ? 'on' : ''}" data-act="ex-muscle" data-v="${m}">${m}</button>`).join('')}
    </div>
    <div class="seg" style="margin-top:8px">
      <button class="${UI.exMine ? 'on' : ''}" data-act="ex-mine" data-v="1">My equipment</button>
      <button class="${UI.exMine ? '' : 'on'}" data-act="ex-mine" data-v="0">All equipment</button>
    </div>`;
}
function viewExercises() {
  return `<h1>Exercises</h1>${exFilterControls()}<div id="exlist"></div>
    <button class="block" style="margin-top:12px" data-act="custom-sheet">+ Add custom exercise</button>`;
}
function renderExList(sel, pickMode) {
  const q = UI.exQ.trim().toLowerCase();
  const list = allEx().filter(e =>
    (UI.exMuscle === 'All' || e.muscle === UI.exMuscle) &&
    (!UI.exMine || hasEquip(e)) &&
    (!q || e.name.toLowerCase().includes(q) || e.muscle.toLowerCase().includes(q)));
  const groups = MUSCLES.map(m => [m, list.filter(e => e.muscle === m).sort((a, b) => a.name.localeCompare(b.name))]).filter(g => g[1].length);
  const item = e => `
    <div class="list-item" ${pickMode ? `data-act="pick" data-id="${e.id}"` : ''}>
      <div class="grow">
        <div>${esc(e.name)}${e.custom ? ' <span class="pill">custom</span>' : ''}</div>
        <div class="dim small-t">${esc(e.muscle)} · ${e.equip.length ? esc(e.equip.join(', ')) : 'Bodyweight'}</div>
      </div>
      ${pickMode ? '<button class="small primary">Add</button>'
        : `<a class="small-t" href="${ytLink(e.name)}" target="_blank" rel="noopener">How to</a>
           ${e.custom ? `<button class="ghost danger" data-act="custom-del" data-id="${e.id}">✕</button>` : ''}`}
    </div>`;
  $(sel).innerHTML = `<div class="dim small-t" style="margin:10px 0 0">${list.length} exercise${list.length === 1 ? '' : 's'}${UI.exMine ? ' with your equipment' : ''}</div>` +
    (groups.length ? groups.map(([m, items]) => `<h2>${m}</h2><div class="card" style="padding:0 14px">${items.map(item).join('')}</div>`).join('')
      : `<div class="empty">No matches.${UI.exMine ? ' Try "All equipment" or update your equipment in Settings.' : ''}</div>`);
}

// ----- Progress tab -----
function viewProgress() {
  const lifts = sortedSessions().filter(s => s.type === 'lift');
  const used = [];
  for (const s of lifts) for (const e of s.entries) if (!used.includes(e.exId)) used.push(e.exId);
  if (!UI.progEx || !used.includes(UI.progEx)) UI.progEx = used[0] || null;

  let exBlock = '<div class="card dim small-t">Finish a workout to see charts for each exercise.</div>';
  if (UI.progEx) {
    const pts = [];
    let bestW = 0, bestWr = 0, best1 = 0, bestReps = 0;
    for (const s of [...lifts].reverse()) {
      const en = s.entries.find(e => e.exId === UI.progEx);
      if (!en) continue;
      let top1 = 0, topR = 0;
      for (const st of en.sets) {
        top1 = Math.max(top1, e1rm(st.w, st.r)); topR = Math.max(topR, st.r || 0);
        if ((st.w || 0) > bestW || ((st.w || 0) === bestW && (st.r || 0) > bestWr)) { bestW = st.w || 0; bestWr = st.r || 0; }
      }
      best1 = Math.max(best1, top1); bestReps = Math.max(bestReps, topR);
      pts.push({ t: s.date, e1: top1, reps: topR, sets: en.sets });
    }
    const useWeight = best1 > 0;
    const series = pts.map(p => ({ t: p.t, v: useWeight ? round1(unit() === 'lb' ? p.e1 * LB : p.e1) : p.reps }));
    exBlock = `
      <select data-bind="prog-ex">${used.map(id => `<option value="${id}" ${id === UI.progEx ? 'selected' : ''}>${esc(exName(id))}</option>`).join('')}</select>
      <div class="card" style="margin-top:10px">
        <div class="dim small-t">${useWeight ? `Estimated 1-rep max (${unit()})` : 'Best reps in a set'}</div>
        ${lineChart(series)}
      </div>
      <div class="stats">
        <div class="stat"><b>${useWeight ? dispW(bestW) : bestReps}</b><span>${useWeight ? `heaviest (${unit()}) ×${bestWr}` : 'most reps'}</span></div>
        <div class="stat"><b>${useWeight ? dispW(best1) : '–'}</b><span>best est. 1RM</span></div>
        <div class="stat"><b>${pts.length}</b><span>sessions</span></div>
      </div>
      <h2>Recent sets</h2>
      <div class="card" style="padding:0 14px">${pts.slice(-6).reverse().map(p => `<div class="list-item small-t"><span class="dim" style="width:64px">${fmtShort(p.t)}</span><span class="grow">${esc(setsText(p.sets))}</span></div>`).join('')}</div>`;
  }

  // sports, last 30 days
  const since = Date.now() - 30 * DAY;
  const bySport = {};
  for (const s of S.sessions) if (s.type === 'sport' && s.date >= since) {
    bySport[s.sport] = bySport[s.sport] || { n: 0, min: 0 };
    bySport[s.sport].n++; bySport[s.sport].min += +s.minutes || 0;
  }
  const sportRows = Object.entries(bySport).sort((a, b) => b[1].min - a[1].min);

  return `
    <h1>Progress</h1>
    <h2>Muscles worked</h2>
    ${muscleMapBlock()}
    <h2>Activity · last 16 weeks</h2>
    <div class="card">${activityGrid()}
      <div class="row small-t dim" style="margin-top:8px;gap:14px">
        <span><span class="pill lift">■</span> Lift</span><span><span class="pill sport">■</span> Sport</span>
      </div>
    </div>
    <h2>Exercise</h2>
    ${exBlock}
    <h2>Sports · last 30 days</h2>
    ${sportRows.length ? `<div class="card" style="padding:0 14px">${sportRows.map(([n, v]) => `<div class="list-item"><span class="grow">${esc(n)}</span><span class="dim small-t">${v.n} session${v.n > 1 ? 's' : ''} · ${fmtDur(v.min * 60000)}</span></div>`).join('')}</div>`
      : '<div class="card dim small-t">No sport sessions in the last 30 days.</div>'}
  `;
}

// ----- body muscle map -----
// Full Body exercises count toward these groups.
const FULL_BODY_SPREAD = ['Quads', 'Back', 'Shoulders', 'Core', 'Glutes', 'Hamstrings'];
function muscleStats(days) {
  const since = days ? Date.now() - days * DAY : 0;
  const stats = {};
  MUSCLES.forEach(m => { stats[m] = { sets: 0, lift: 0, sport: 0, last: 0 }; });
  for (const s of S.sessions) {
    if (s.type === 'sport') {
      const load = SPORT_LOAD[s.sport]; if (!load) continue;
      const k = ((+s.minutes || 0) / 60) * (INTENSITY_MULT[s.intensity] || 1);
      for (const [g, v] of Object.entries(load)) {
        stats[g].last = Math.max(stats[g].last, s.date);
        if (s.date >= since) stats[g].sport += v * k;
      }
      continue;
    }
    for (const e of s.entries) {
      const ex = exById(e.exId); if (!ex) continue;
      const groups = ex.muscle === 'Full Body' ? FULL_BODY_SPREAD : [ex.muscle];
      for (const g of groups) {
        stats[g].last = Math.max(stats[g].last, s.date);
        if (s.date >= since) stats[g].lift += e.sets.length;
      }
    }
  }
  for (const m of MUSCLES) { stats[m].sport = Math.round(stats[m].sport); stats[m].sets = stats[m].lift + stats[m].sport; }
  return stats;
}
const HEAT = ['#262b35', '#1d5236', '#2c8a52', '#4ade80'];
const heatLevel = n => n === 0 ? 0 : n <= 3 ? 1 : n <= 8 ? 2 : 3;

function bodySvg(stats) {
  const NEUTRAL = 'fill="#1a1e26" stroke="#2a2f3a" stroke-width="1"';
  const M = (tag, attrs, muscle) => {
    const sel = UI.muscleSel === muscle;
    return `<${tag} ${attrs} data-act="muscle-tap" data-v="${muscle}" fill="${HEAT[heatLevel(stats[muscle].sets)]}"
      stroke="${sel ? '#ffffff' : '#0f1115'}" stroke-width="${sel ? 2.5 : 1.5}" style="cursor:pointer"/>`;
  };
  const N = (tag, attrs) => `<${tag} ${attrs} ${NEUTRAL}/>`;
  const mirror = inner => `${inner}<g transform="translate(200 0) scale(-1 1)">${inner}</g>`;
  const shared = side => N('circle', 'cx="100" cy="34" r="18"') + N('rect', 'x="93" y="50" width="14" height="16"') +
    N('rect', 'x="70" y="66" width="60" height="118" rx="18"') +
    N('path', 'd="M78,180 L122,180 Q124,198 116,206 L84,206 Q76,198 78,180Z"') +
    mirror(N('ellipse', 'cx="49" cy="170" rx="8.5" ry="25" transform="rotate(8 49 170)"') + N('circle', 'cx="44" cy="203" r="7"') +
      N('circle', 'cx="86" cy="301" r="8"') + N('ellipse', 'cx="84" cy="377" rx="10" ry="6"')) + side;

  const front = shared(
    mirror(
      M('ellipse', 'cx="66" cy="84" rx="15" ry="13"', 'Shoulders') +
      M('path', 'd="M98,72 L98,112 Q83,116 73,106 Q66,92 72,78 Q84,70 98,72Z"', 'Chest') +
      M('ellipse', 'cx="56" cy="122" rx="10" ry="22" transform="rotate(8 56 122)"', 'Biceps') +
      M('path', 'd="M80,118 Q72,140 76,176 L81,178 L81,118Z"', 'Core') +
      M('ellipse', 'cx="86" cy="250" rx="15" ry="44"', 'Quads') +
      M('ellipse', 'cx="86" cy="338" rx="10" ry="30"', 'Calves')) +
    M('rect', 'x="83" y="116" width="34" height="64" rx="10"', 'Core') +
    '<path d="M100,118 V178 M85,138 H115 M85,158 H115" stroke="#0f1115" stroke-width="1.5" pointer-events="none"/>');

  const back = shared(
    M('path', 'd="M100,56 L120,70 L112,100 L100,108 L88,100 L80,70Z"', 'Back') +
    M('rect', 'x="84" y="158" width="32" height="24" rx="6"', 'Back') +
    mirror(
      M('ellipse', 'cx="66" cy="84" rx="15" ry="13"', 'Shoulders') +
      M('path', 'd="M98,106 L88,102 L77,84 Q68,106 76,140 Q86,154 98,156Z"', 'Back') +
      M('ellipse', 'cx="56" cy="122" rx="10" ry="22" transform="rotate(8 56 122)"', 'Triceps') +
      M('ellipse', 'cx="88" cy="200" rx="14" ry="17"', 'Glutes') +
      M('ellipse', 'cx="86" cy="258" rx="14" ry="38"', 'Hamstrings') +
      M('ellipse', 'cx="86" cy="335" rx="12" ry="30"', 'Calves')));

  return `<svg class="chart" viewBox="0 0 420 410" style="max-width:420px;margin:0 auto">
    <g>${front}</g><g transform="translate(220 0)">${back}</g>
    <text x="100" y="404" fill="#8b93a3" font-size="13" text-anchor="middle">Front</text>
    <text x="320" y="404" fill="#8b93a3" font-size="13" text-anchor="middle">Back</text>
  </svg>`;
}

function muscleMapBlock() {
  const days = UI.muscleDays;
  const stats = muscleStats(days);
  const m = UI.muscleSel;
  const ago = ts => { if (!ts) return 'never'; const d = Math.round((dayStart(Date.now()) - dayStart(ts)) / DAY); return d === 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`; };
  const untrained = MUSCLES.filter(x => x !== 'Full Body' && stats[x].sets === 0);
  return `
    <div class="seg">${[[7, '7 days'], [30, '30 days'], [0, 'All time']].map(([d, l]) => `<button class="${days === d ? 'on' : ''}" data-act="muscle-days" data-v="${d}">${l}</button>`).join('')}</div>
    <div class="card" style="margin-top:10px">
      ${bodySvg(stats)}
      <div class="row small-t dim" style="justify-content:center;gap:10px;margin-top:6px;flex-wrap:wrap">
        ${['0', '1–3', '4–8', '9+'].map((l, i) => `<span class="row" style="gap:4px"><span style="width:12px;height:12px;border-radius:3px;background:${HEAT[i]};display:inline-block"></span>${l} sets</span>`).join('')}
      </div>
      ${m && m !== 'Full Body' ? `
        <div class="row" style="margin-top:12px;border-top:1px solid var(--line);padding-top:12px">
          <div class="grow"><div class="title">${m}</div>
            <div class="dim small-t">${stats[m].lift} lifting set${stats[m].lift === 1 ? '' : 's'}${stats[m].sport ? ` + ~${stats[m].sport} from sport` : ''} ${days ? `in ${days} days` : 'total'} · last trained ${ago(stats[m].last)}</div></div>
          <button class="small primary" data-act="muscle-find" data-v="${m}">Exercises</button>
        </div>` : `<div class="dim small-t" style="text-align:center;margin-top:10px">Tap a muscle for details</div>`}
    </div>
    ${untrained.length && untrained.length < MUSCLES.length - 1 ? `<div class="dim small-t" style="margin:-2px 0 4px">Not trained ${days ? `in ${days} days` : 'yet'}: ${untrained.join(', ')}</div>` : ''}`;
}

function lineChart(series) {
  if (series.length < 2) return `<div class="empty small-t">${series.length ? `One session so far: <b>${series[0].v}</b>. Log another to see a trend.` : 'No data yet.'}</div>`;
  const W = 340, H = 170, pl = 36, pr = 10, pt = 12, pb = 24;
  const vals = series.map(p => p.v);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const x = i => pl + (i / (series.length - 1)) * (W - pl - pr);
  const y = v => pt + (1 - (v - lo) / (hi - lo)) * (H - pt - pb);
  const ticks = [lo + pad, (lo + hi) / 2, hi - pad];
  const path = series.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">
    ${ticks.map(t => `<line x1="${pl}" x2="${W - pr}" y1="${y(t)}" y2="${y(t)}" stroke="#2a2f3a"/><text x="${pl - 6}" y="${y(t) + 4}" fill="#8b93a3" font-size="11" text-anchor="end">${Math.round(t)}</text>`).join('')}
    <path d="${path}" fill="none" stroke="#4ade80" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${series.map((p, i) => `<circle cx="${x(i)}" cy="${y(p.v)}" r="3.5" fill="#4ade80"/>`).join('')}
    <text x="${pl}" y="${H - 6}" fill="#8b93a3" font-size="11">${fmtShort(series[0].t)}</text>
    <text x="${W - pr}" y="${H - 6}" fill="#8b93a3" font-size="11" text-anchor="end">${fmtShort(series[series.length - 1].t)}</text>
  </svg>`;
}

function activityGrid() {
  const weeks = 16, cell = 17, gap = 3;
  const start = weekStart(Date.now()) - (weeks - 1) * 7 * DAY;
  const days = {};
  for (const s of S.sessions) {
    const k = dayStart(s.date);
    days[k] = days[k] || new Set(); days[k].add(s.type);
  }
  const today = dayStart(Date.now());
  let rects = '';
  for (let w = 0; w < weeks; w++) for (let d = 0; d < 7; d++) {
    const t = dayStart(start + (w * 7 + d) * DAY + DAY / 2); // +12h guards against DST shifts
    if (t > today) continue;
    const set = days[t];
    const fill = !set ? '#20242d' : set.has('lift') && set.has('sport') ? 'url(#both)' : set.has('lift') ? '#4ade80' : '#60a5fa';
    rects += `<rect x="${w * (cell + gap)}" y="${d * (cell + gap)}" width="${cell}" height="${cell}" rx="4" fill="${fill}"/>`;
  }
  const Wd = weeks * (cell + gap) - gap, Ht = 7 * (cell + gap) - gap;
  return `<svg class="chart" viewBox="0 0 ${Wd} ${Ht}"><defs><linearGradient id="both" x1="0" y1="0" x2="1" y2="1"><stop offset="50%" stop-color="#4ade80"/><stop offset="50%" stop-color="#60a5fa"/></linearGradient></defs>${rects}</svg>`;
}

// ----- Settings tab -----
function viewSettings() {
  const st = S.settings;
  return `
    <h1>Settings</h1>
    <h2>Weight unit</h2>
    <div class="seg">
      <button class="${st.unit === 'lb' ? 'on' : ''}" data-act="unit" data-v="lb">lbs</button>
      <button class="${st.unit === 'kg' ? 'on' : ''}" data-act="unit" data-v="kg">kg</button>
    </div>
    <div class="dim small-t" style="margin-top:6px">Switching converts everything you've logged.</div>
    <h2>Rest timer</h2>
    <div class="seg">
      ${[0, 60, 90, 120, 180].map(s => `<button class="${st.rest === s ? 'on' : ''}" data-act="rest-default" data-v="${s}">${s ? fmtClock(s) : 'Off'}</button>`).join('')}
    </div>
    <div class="dim small-t" style="margin-top:6px">Starts when you tick off a set.</div>
    <h2>Equipment I have</h2>
    <div class="row" style="flex-wrap:wrap;margin-bottom:8px">
      ${Object.keys(GYM_PRESETS).map(p => {
        const on = GYM_PRESETS[p].length === st.equipment.length && GYM_PRESETS[p].every(q => st.equipment.includes(q));
        return `<button class="chip ${on ? 'on' : ''}" data-act="preset" data-v="${esc(p)}">${esc(p)}</button>`;
      }).join('')}
    </div>
    <div class="checkgrid">
      ${EQUIPMENT.map(q => `<label><input type="checkbox" data-bind="equip" value="${esc(q)}" ${st.equipment.includes(q) ? 'checked' : ''}>${esc(q)}</label>`).join('')}
    </div>
    <div class="dim small-t" style="margin-top:6px">Bodyweight exercises always show. The Exercises tab uses this to filter.</div>
    <h2>My sports</h2>
    <div class="chips" style="flex-wrap:wrap;margin:0;padding:0">
      ${st.sports.map((s, i) => `<button class="chip" data-act="sport-remove" data-i="${i}">${esc(s)} ✕</button>`).join('')}
    </div>
    <div class="row" style="margin-top:8px">
      <input class="grow" id="new-sport" placeholder="Add a sport">
      <button data-act="sport-add">Add</button>
    </div>
    <h2>Data</h2>
    <div class="card dim small-t">Everything is saved on this phone only. No account, no cloud.</div>
    <button class="block danger" data-act="erase">Erase all data</button>
  `;
}

// ---------- sheets ----------
function openSheet(html) { $('#sheet').innerHTML = html; document.body.classList.add('sheet-open'); $('#sheet').scrollTop = 0; }
function closeSheet() { document.body.classList.remove('sheet-open'); $('#sheet').innerHTML = ''; pickCb = null; }
const sheetHead = title => `<div class="sheet-head"><h3>${title}</h3><button class="ghost" data-act="close-sheet">Close</button></div>`;

let pickCb = null;
function openPicker(cb) {
  pickCb = cb;
  openSheet(`${sheetHead('Add exercise')}${exFilterControls()}<div id="picklist"></div>`);
  renderExList('#picklist', true);
}

let tplDraft = null;
function openTemplate(id) {
  const t = S.templates.find(x => x.id === id);
  tplDraft = t ? { ...t, exIds: [...t.exIds] } : { id: null, name: '', exIds: [] };
  showTemplate();
}
function showTemplate() {
  const t = tplDraft;
  openSheet(`${sheetHead(t.id ? 'Edit template' : 'New template')}
    <input data-bind="tpl-name" placeholder="Template name, e.g. Push Day" value="${esc(t.name)}">
    <div class="card" style="padding:0 14px;margin-top:10px">
      ${t.exIds.length ? t.exIds.map((id, i) => `<div class="list-item"><span class="grow">${esc(exName(id))}</span>
        <button class="ghost" data-act="tpl-up" data-i="${i}">↑</button><button class="ghost danger" data-act="tpl-rm" data-i="${i}">✕</button></div>`).join('')
        : '<div class="empty small-t">No exercises yet</div>'}
    </div>
    <div class="stack">
      <button class="block" data-act="tpl-add">+ Add exercise</button>
      <button class="primary block" data-act="tpl-save">Save template</button>
      ${t.id ? '<button class="ghost danger block" data-act="tpl-del">Delete template</button>' : ''}
    </div>`);
}

const sportDraft = { intensity: 'Moderate' };
function sportLoadText(sport) {
  const load = SPORT_LOAD[sport];
  if (!load) return 'Not counted on the body map (no muscle profile for this sport).';
  const top = Object.entries(load).sort((a, b) => b[1] - a[1]).map(([m]) => m);
  return `Body map: works ${top.slice(0, 4).join(', ')}${top.length > 4 ? ` + ${top.length - 4} more` : ''}. Longer and harder sessions count more.`;
}
function openSport() {
  const st = S.settings;
  const today = new Date(); const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  openSheet(`${sheetHead('Log sport / practice')}
    <div class="stack">
      <select id="sp-sport">${st.sports.map(s => `<option>${esc(s)}</option>`).join('')}<option value="__other">Other…</option></select>
      <input id="sp-other" placeholder="Sport name" style="display:none">
      <div class="dim small-t" id="sp-load">${sportLoadText(st.sports[0])}</div>
      <div class="row"><label class="grow small-t dim">Date<input type="date" id="sp-date" value="${iso}"></label>
        <label class="grow small-t dim">Minutes<input id="sp-min" inputmode="numeric" pattern="[0-9]*" placeholder="60"></label></div>
      <div class="small-t dim">Intensity</div>
      <div class="seg">${['Easy', 'Moderate', 'Hard'].map(x => `<button class="${sportDraft.intensity === x ? 'on' : ''}" data-act="sp-int" data-v="${x}">${x}</button>`).join('')}</div>
      <textarea id="sp-notes" rows="3" placeholder="Notes (drills, how it went…)"></textarea>
      <button class="sport block" data-act="sp-save">Save session</button>
    </div>`);
}

function openCustom() {
  openSheet(`${sheetHead('Custom exercise')}
    <div class="stack">
      <input id="cx-name" placeholder="Exercise name">
      <select id="cx-muscle">${MUSCLES.map(m => `<option>${m}</option>`).join('')}</select>
      <div class="small-t dim">Equipment needed (leave empty for bodyweight)</div>
      <div class="checkgrid">${EQUIPMENT.map(q => `<label><input type="checkbox" class="cx-eq" value="${esc(q)}">${esc(q)}</label>`).join('')}</div>
      <button class="primary block" data-act="custom-save">Save exercise</button>
    </div>`);
}

// ---------- rest timer ----------
const rest = { end: 0, total: 0, iv: null, hide: null };
let audioCtx = null;
function unlockAudio() {
  try { if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)(); if (audioCtx.state === 'suspended') audioCtx.resume(); } catch (e) { /* no audio */ }
}
function beep() {
  if (!audioCtx) return;
  [0, 0.25, 0.5].forEach(t => {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
    const s = audioCtx.currentTime + t;
    g.gain.setValueAtTime(0.0001, s); g.gain.exponentialRampToValueAtTime(0.3, s + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, s + 0.18);
    o.start(s); o.stop(s + 0.2);
  });
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
}
function startRest(sec) {
  if (!sec) return;
  unlockAudio();
  clearTimeout(rest.hide); clearInterval(rest.iv);
  rest.total = sec; rest.end = Date.now() + sec * 1000;
  $('#rest').classList.add('show'); $('#rest').classList.remove('done');
  rest.iv = setInterval(tickRest, 250); tickRest();
}
function tickRest() {
  const left = Math.max(0, Math.ceil((rest.end - Date.now()) / 1000));
  $('#rest-t').textContent = fmtClock(left);
  $('#rest-bar').style.width = (100 * (1 - left / rest.total)) + '%';
  if (left <= 0) {
    clearInterval(rest.iv); $('#rest').classList.add('done'); beep();
    rest.hide = setTimeout(stopRest, 4000);
  }
}
function stopRest() { clearInterval(rest.iv); clearTimeout(rest.hide); $('#rest').classList.remove('show', 'done'); }

function fmtElapsed(ms) {
  const t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const pad = n => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
function tickElapsed() { const el = $('#elapsed'); if (el && S.active) el.textContent = fmtElapsed(Date.now() - S.active.start); }
setInterval(tickElapsed, 1000);

// ---------- actions ----------
function startWorkout(name, exIds, templateId) {
  S.active = { start: Date.now(), name, templateId: templateId || null, entries: exIds.map(id => ({ exId: id, name: exName(id), sets: prefill(id) })) };
  save(); UI.tab = 'today'; render(); window.scrollTo(0, 0);
}

const A = {
  tab: el => { UI.tab = el.dataset.v; render(); window.scrollTo(0, 0); },
  'close-sheet': () => closeSheet(),

  // workout
  'start-empty': () => startWorkout(`Workout · ${fmtShort(Date.now())}`, []),
  'tpl-start': el => { const t = S.templates.find(x => x.id === el.dataset.id); if (t) startWorkout(t.name, t.exIds, t.id); },
  'pick-active': () => openPicker(id => {
    S.active.entries.push({ exId: id, name: exName(id), sets: prefill(id) });
    save(); closeSheet(); render();
    setTimeout(() => window.scrollTo(0, document.body.scrollHeight), 0);
  }),
  'ex-remove': el => { if (confirm('Remove this exercise from the workout?')) { S.active.entries.splice(+el.dataset.ei, 1); save(); render(); } },
  'ex-up': el => { const i = +el.dataset.ei, e = S.active.entries; if (i > 0) { [e[i - 1], e[i]] = [e[i], e[i - 1]]; save(); render(); } },
  'set-add': el => {
    const en = S.active.entries[+el.dataset.ei], last = en.sets[en.sets.length - 1];
    en.sets.push({ w: last ? last.w : null, r: last ? last.r : null, done: false }); save(); render();
  },
  'set-del': el => { S.active.entries[+el.dataset.ei].sets.splice(+el.dataset.si, 1); save(); render(); },
  'set-done': el => {
    const s = S.active.entries[+el.dataset.ei].sets[+el.dataset.si];
    s.done = !s.done; save(); render();
    if (s.done) startRest(S.settings.rest);
  },
  finish: () => {
    const a = S.active;
    const entries = a.entries.map(e => ({ exId: e.exId, name: e.name, sets: e.sets.filter(s => s.done || s.r > 0).map(s => ({ w: s.w || 0, r: s.r || 0 })) })).filter(e => e.sets.length);
    if (!entries.length) { alert('No sets logged yet. Enter reps (or tick sets off) before finishing, or discard the workout.'); return; }
    const sess = { id: uid(), type: 'lift', date: a.start, end: Date.now(), name: a.name || 'Workout', entries };
    S.sessions.push(sess); S.active = null; stopRest(); save();
    if (!a.templateId && confirm('Workout saved! Save it as a template for next time?')) {
      S.templates.push({ id: uid(), name: sess.name, exIds: entries.map(e => e.exId) }); save();
    }
    render(); window.scrollTo(0, 0);
  },
  discard: () => { if (confirm('Discard this workout? Nothing will be saved.')) { S.active = null; stopRest(); save(); render(); } },

  // history
  'toggle-session': el => { UI.openSession = UI.openSession === el.dataset.id ? null : el.dataset.id; render(); },
  'session-del': el => {
    if (!confirm('Delete this session? This cannot be undone.')) return;
    S.sessions = S.sessions.filter(s => s.id !== el.dataset.id); save(); render();
  },
  'session-to-tpl': el => {
    const s = S.sessions.find(x => x.id === el.dataset.id);
    const name = prompt('Template name', s.name); if (!name) return;
    S.templates.push({ id: uid(), name, exIds: s.entries.map(e => e.exId) }); save(); alert('Template saved.');
  },

  // templates
  'tpl-edit': el => openTemplate(el.dataset.id),
  'tpl-add': () => openPicker(id => { tplDraft.exIds.push(id); showTemplate(); }),
  'tpl-rm': el => { tplDraft.exIds.splice(+el.dataset.i, 1); showTemplate(); },
  'tpl-up': el => { const i = +el.dataset.i, e = tplDraft.exIds; if (i > 0) { [e[i - 1], e[i]] = [e[i], e[i - 1]]; showTemplate(); } },
  'tpl-save': () => {
    const t = tplDraft; t.name = t.name.trim();
    if (!t.name) { alert('Give the template a name.'); return; }
    if (t.id) S.templates = S.templates.map(x => x.id === t.id ? t : x);
    else S.templates.push({ ...t, id: uid() });
    save(); closeSheet(); render();
  },
  'tpl-del': () => { if (confirm('Delete this template?')) { S.templates = S.templates.filter(x => x.id !== tplDraft.id); save(); closeSheet(); render(); } },

  // exercise picker / directory
  pick: el => pickCb && pickCb(el.dataset.id),
  'ex-muscle': el => { UI.exMuscle = el.dataset.v; refreshExFilters(); },
  'ex-mine': el => { UI.exMine = el.dataset.v === '1'; refreshExFilters(); },
  'custom-sheet': () => openCustom(),
  'custom-save': () => {
    const name = $('#cx-name').value.trim();
    if (!name) { alert('Enter a name.'); return; }
    S.custom.push({ id: 'c-' + uid(), name, muscle: $('#cx-muscle').value, equip: [...document.querySelectorAll('.cx-eq:checked')].map(i => i.value), custom: true });
    save(); closeSheet(); render();
  },
  'custom-del': el => { if (confirm('Delete this custom exercise? Past logs keep its name.')) { S.custom = S.custom.filter(e => e.id !== el.dataset.id); save(); render(); } },

  // sports
  'sport-sheet': () => openSport(),
  'sp-int': el => { sportDraft.intensity = el.dataset.v; el.parentNode.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); },
  'sp-save': () => {
    let sport = $('#sp-sport').value;
    if (sport === '__other') sport = $('#sp-other').value.trim();
    if (!sport) { alert('Enter the sport name.'); return; }
    if (!S.settings.sports.includes(sport)) S.settings.sports.push(sport);
    const dv = $('#sp-date').value;
    let date = Date.now();
    if (dv) { const [y, m, d] = dv.split('-').map(Number); const picked = new Date(y, m - 1, d, 12).getTime(); if (dayStart(picked) !== dayStart(date)) date = picked; }
    S.sessions.push({ id: uid(), type: 'sport', date, sport, minutes: parseInt($('#sp-min').value) || 0, intensity: sportDraft.intensity, notes: $('#sp-notes').value.trim() });
    save(); closeSheet(); render();
  },

  // settings
  unit: el => { S.settings.unit = el.dataset.v; save(); render(); },
  preset: el => { S.settings.equipment = [...GYM_PRESETS[el.dataset.v]]; save(); render(); },
  'rest-default': el => { S.settings.rest = +el.dataset.v; save(); render(); },
  'sport-remove': el => { S.settings.sports.splice(+el.dataset.i, 1); save(); render(); },
  'sport-add': () => { const v = $('#new-sport').value.trim(); if (v && !S.settings.sports.includes(v)) { S.settings.sports.push(v); save(); render(); } },
  erase: () => {
    if (!confirm('Erase ALL workouts, sports, templates and settings? This cannot be undone.')) return;
    if (!confirm('Are you sure? Everything will be gone.')) return;
    S = defaults(); save(); render();
  },

  // body map
  'muscle-tap': el => { UI.muscleSel = UI.muscleSel === el.dataset.v ? null : el.dataset.v; render(); },
  'muscle-days': el => { UI.muscleDays = +el.dataset.v; render(); },
  'muscle-find': el => { UI.exMuscle = el.dataset.v; UI.exQ = ''; UI.tab = 'exercises'; render(); window.scrollTo(0, 0); },

  // rest timer
  'rest-adj': el => { rest.end += (+el.dataset.v) * 1000; rest.total = Math.max(rest.total, Math.ceil((rest.end - Date.now()) / 1000)); if (rest.end <= Date.now()) stopRest(); },
  'rest-stop': () => stopRest(),
};

function refreshExFilters() {
  // re-render filter chips + list in place (tab or picker), keeping the search box focus
  const inSheet = document.body.classList.contains('sheet-open');
  const root = inSheet ? $('#sheet') : $('#app');
  root.querySelectorAll('[data-act="ex-muscle"]').forEach(b => b.classList.toggle('on', b.dataset.v === UI.exMuscle));
  root.querySelectorAll('[data-act="ex-mine"]').forEach(b => b.classList.toggle('on', (b.dataset.v === '1') === UI.exMine));
  renderExList(inSheet ? '#picklist' : '#exlist', inSheet);
}

const BIND = {
  'active-name': el => { S.active.name = el.value; save(); },
  set: el => {
    const s = S.active.entries[+el.dataset.ei].sets[+el.dataset.si];
    if (el.dataset.f === 'w') s.w = toKg(el.value);
    else { const n = parseInt(el.value); s.r = isNaN(n) ? null : n; }
    save();
  },
  'ex-q': el => { UI.exQ = el.value; refreshExFilters(); },
  'tpl-name': el => { tplDraft.name = el.value; },
  'prog-ex': el => { UI.progEx = el.value; render(); },
  equip: el => {
    const eq = S.settings.equipment, v = el.value;
    S.settings.equipment = el.checked ? [...new Set([...eq, v])] : eq.filter(x => x !== v); save(); render();
  },
};

document.addEventListener('click', e => {
  if (e.target.closest('a')) return;
  const el = e.target.closest('[data-act]');
  if (el && A[el.dataset.act]) { unlockAudio(); A[el.dataset.act](el, e); }
});
const onBind = e => { const el = e.target.closest('[data-bind]'); if (el && BIND[el.dataset.bind]) BIND[el.dataset.bind](el, e); };
// text fields bind on input; selects/checkboxes bind on change only (some browsers fire both)
document.addEventListener('input', e => { if (!e.target.matches('select, input[type=checkbox]')) onBind(e); });
document.addEventListener('change', e => {
  if (e.target.id === 'sp-sport') {
    $('#sp-other').style.display = e.target.value === '__other' ? 'block' : 'none';
    $('#sp-load').textContent = e.target.value === '__other' ? '' : sportLoadText(e.target.value);
  }
  if (e.target.matches('select, input[type=checkbox]')) onBind(e);
});
// select all text in number fields on focus for quick editing
document.addEventListener('focusin', e => { if (e.target.matches('.sets input')) setTimeout(() => e.target.select(), 0); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});

render();
