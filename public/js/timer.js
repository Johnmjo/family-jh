// The rest timer and the Back button live in one bar pinned under the family bar, outside the page,
// so the timer keeps running on every screen while a workout is in progress.
import { E, icon, chime } from './ui.js';

let T = null; // { workoutId, firstSetAt, lastSetAt, goal }
let onWorkout = null; // id of the workout on screen, if any
let chimedFor = null; let tick = null; let chimeOn = true;
const STALE = 3 * 3600 * 1000; // away from the workout, a timer this old is a forgotten workout: hide it
const bar = () => document.getElementById('subbar');

export function setTimer(t, { chime: c } = {}) {
  T = t && t.lastSetAt ? t : null;
  if (c != null) chimeOn = !!c;
  if (T && !tick) tick = setInterval(draw, 1000);
  if (!T && tick) { clearInterval(tick); tick = null; }
  draw();
}
export const timerWorkout = () => (T ? T.workoutId : null);
// which workout the page shows (null elsewhere); the timer for that workout is never hidden as stale
export function setScreenWorkout(id) { onWorkout = id; draw(); }

// a Back button for this page; cleared on every route change
export function setBack(label, run) {
  const el = document.getElementById('backbar');
  if (!run) { el.innerHTML = ''; el.hidden = true; } else {
    el.innerHTML = `<button class="back-btn" type="button">${icon('back', 18, 2.6)}<span>${label}</span></button>`;
    el.querySelector('button').onclick = run;
    el.hidden = false;
  }
  show();
}

function show() {
  const tEl = document.getElementById('rest-timer');
  const b = document.getElementById('backbar');
  bar().hidden = tEl.hidden && b.hidden;
}
function draw() {
  const el = document.getElementById('rest-timer');
  if (!el) return;
  const now = Date.now();
  const visible = T && (onWorkout === T.workoutId || now - T.lastSetAt < STALE);
  el.hidden = !visible;
  show();
  if (!visible) return;
  const st = E.restState(T.lastSetAt, now, T.goal);
  const total = T.firstSetAt ? E.clock((now - T.firstSetAt) / 1000) : '';
  const away = onWorkout !== T.workoutId;
  el.className = `timer ${st.reached ? 'go' : ''} ${away ? 'away' : ''}`;
  el.innerHTML = `<span style="color:${st.reached ? 'var(--green-t)' : 'var(--amber)'}">${icon('timer', 20, 2.4)}</span><div class="big">${E.clock(st.elapsed)}</div>
    <div class="grow"><div class="lbl">since last set${T.goal ? ` · goal ${E.clock(T.goal)}` : ''}${st.reached ? ' · go when ready' : ''}</div><div class="bar"><i style="width:${Math.round(st.pct * 100)}%"></i></div></div>
    ${away ? `<div class="sub" style="text-align:right;color:var(--amber);font-weight:800">Workout ${icon('right', 14, 2.6)}</div>` : `<div class="sub num" style="text-align:right">total<br>${total}</div>`}`;
  el.onclick = away ? () => import('./app.js').then((m) => m.go(`workout/${T.workoutId}`)) : null;
  const key = `${T.lastSetAt}`;
  if (st.reached && chimedFor !== key && st.elapsed < T.goal + 5) { chimedFor = key; if (chimeOn) chime(); }
  if (!st.reached) chimedFor = null;
}
