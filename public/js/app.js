import { api, icon, esc, toast, closeSheets, flush, coach, setCoach, leaveCoach } from './ui.js';
import { setTimer, setBack, setScreenWorkout } from './timer.js';

// ---------- shared state ----------
export const ctx = { home: null, shared: false, settings: null, muscles: [], equipment: [], families: [], exercises: null };
export async function loadHome() {
  const h = await api.get('home');
  if (coach) h.settings.chime = false; // their rest timer shows, but doesn't ring on your phone
  ctx.shared = !!coach || h.coach.adminSees;
  ctx.home = h; ctx.settings = h.settings; ctx.muscles = h.muscles; ctx.equipment = h.equipment; ctx.families = h.families;
  document.documentElement.dataset.theme = h.settings.theme || 'dark';
  setTimer(h.timer, { chime: h.settings.chime });
  return h;
}
export async function exercises(force = false) {
  if (!ctx.exercises || force) ctx.exercises = await api.get('exercises');
  return ctx.exercises;
}

// ---------- router ----------
const base = new URL(document.baseURI).pathname; // e.g. /jh/
const routes = [
  [/^$/, () => import('./today.js').then((m) => m.today())],
  [/^workout\/(\d+)$/, (id) => import('./today.js').then((m) => m.workout(Number(id)))],
  [/^meso$/, () => import('./meso.js').then((m) => m.meso())],
  [/^meso\/(\d+)$/, (id) => import('./meso.js').then((m) => m.meso(Number(id)))],
  [/^mesos$/, () => import('./meso.js').then((m) => m.mesos())],
  [/^summary\/(\d+)$/, (id) => import('./meso.js').then((m) => m.summary(Number(id)))],
  [/^new$/, () => import('./newmeso.js').then((m) => m.start())],
  [/^new\/copy(?:\/(\d+))?$/, (id) => import('./newmeso.js').then((m) => m.copy(id ? Number(id) : null))],
  [/^new\/template$/, () => import('./newmeso.js').then((m) => m.templates())],
  [/^new\/build$/, () => import('./newmeso.js').then((m) => m.build())],
  [/^progress$/, () => import('./progress.js').then((m) => m.progress())],
  [/^exercises$/, () => import('./exercises.js').then((m) => m.library())],
  [/^exercise\/(\d+)$/, (id) => import('./exercises.js').then((m) => m.detail(Number(id)))],
  [/^settings$/, () => import('./settings.js').then((m) => m.settings())],
];
export function path() {
  let p = location.pathname;
  if (p.startsWith(base)) p = p.slice(base.length); else p = p.replace(/^\//, '');
  return p.replace(/\/$/, '');
}
export function go(to, { replace = false } = {}) {
  const url = base + to.replace(/^\//, '');
  if (replace) history.replaceState({}, '', url); else { rememberScroll(); history.pushState({}, '', url); }
  render();
}
// where you were on a page, so Back puts you back there
function rememberScroll() { try { history.replaceState({ ...(history.state || {}), scroll: window.scrollY }, ''); } catch { /* ignore */ } }
// also after you stop scrolling, so Back/Forward and a reload come back to the latest spot
let scrollT = null;
window.addEventListener('scroll', () => { clearTimeout(scrollT); scrollT = setTimeout(rememberScroll, 400); }, { passive: true });
export const query = () => new URLSearchParams(location.search);
let renderSeq = 0;
export const seq = () => renderSeq;
// A page that takes more than a moment to load fades and shows a loading bar, so a tap never looks ignored.
let waitTimer = null; let lastPath = null;
function waiting(on) {
  clearTimeout(waitTimer);
  if (on) waitTimer = setTimeout(() => document.body.classList.add('routing'), 120);
  else document.body.classList.remove('routing');
}
export async function render({ restore = null } = {}) {
  const my = ++renderSeq;
  waiting(true);
  closeSheets();
  setBack(null); setScreenWorkout(null);
  const p = path();
  if (coach && /^(new|settings)(\/|$)/.test(p)) { go('', { replace: true }); return; } // theirs alone
  tabs(p);
  document.getElementById('bar-actions').innerHTML = `<a class="bar-btn" href="meso" data-link aria-label="Meso calendar">${icon('calendar', 20)}</a>${coach ? '' : `<a class="bar-btn" href="settings" data-link aria-label="Profile and settings">${icon('user', 20)}</a>`}`;
  for (const [re, fn] of routes) {
    const m = p.match(re);
    if (m) {
      try { await fn(...m.slice(1)); } catch (e) {
        if (my !== renderSeq) return;
        if (e.status === 404 && p) { go('', { replace: true }); return; } // deleted, or (Back after coach mode) someone else's
        console.error(e);
        document.getElementById('app').innerHTML = `<div class="card" style="margin-top:20px"><div class="h2">Couldn't load this</div><p class="muted">${esc(e.message)}</p><button class="btn primary" onclick="location.reload()">Try again</button></div>`;
      }
      if (my !== renderSeq) return;
      waiting(false);
      // keeping the spot is for a redraw of the same page, never for a different page
      window.scrollTo(0, window.__jhKeepScroll && p === lastPath ? window.scrollY : restore ?? 0);
      lastPath = p;
      window.__jhKeepScroll = false;
      return;
    }
  }
  go('', { replace: true });
}
function tabs(p) {
  const on = (k) => (k === 'today' ? p === '' || p.startsWith('workout') : k === 'meso' ? p.startsWith('meso') || p.startsWith('summary') : p.startsWith(k));
  const t = [['today', '', 'dumbbell', 'Today'], ['meso', 'meso', 'calendar', 'Meso'], ['new', 'new', 'plus', 'New'], ['progress', 'progress', 'chart', 'Progress'], ['exercise', 'exercises', 'book', 'Exercises']].filter(([k]) => !(coach && k === 'new'));
  document.getElementById('tabs').innerHTML = t.map(([k, href, ic, label]) => `<a href="${href || './'}" data-link class="${on(k) ? 'on' : ''}">${icon(ic, 22)}${label}</a>`).join('');
}
// in-app links
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-link]');
  if (!a || e.metaKey || e.ctrlKey) return;
  e.preventDefault();
  const href = a.getAttribute('href');
  go(href === './' ? '' : href);
});
window.addEventListener('popstate', (e) => render({ restore: e.state && e.state.scroll != null ? e.state.scroll : null }));
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

// coach mode: a bar in their color on every screen says whose training this is
if (coach) {
  document.body.classList.add('coaching');
  const el = document.getElementById('coachbar');
  el.style.setProperty('--coach', coach.color);
  el.innerHTML = `${icon('user', 18, 2.4)}<span class="grow ell">Coaching <b>${esc(coach.name)}</b></span><button type="button">Exit</button>`;
  el.querySelector('button').onclick = () => setCoach(null);
  el.hidden = false;
  // leaving for the family home page ends coach mode, so coming back opens your own training
  document.querySelector('.family-bar__home').addEventListener('click', () => leaveCoach());
}

(async function boot() {
  try { await loadHome(); } catch (e) {
    document.getElementById('app').innerHTML = `<div class="card" style="margin-top:20px"><div class="h2">Couldn't reach Jones Hypertrophy</div><p class="muted">${esc(e.message)}</p><button class="btn primary" onclick="location.reload()">Try again</button></div>`;
    return;
  }
  flush();
  render({ restore: history.state && history.state.scroll != null ? history.state.scroll : null });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
export { toast };
