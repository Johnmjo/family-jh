'use strict';
// All of JH's training math lives here as small pure functions, so it can be tested on its own
// (test/engine.test.js) and shared with the browser (served as /engine.js).
// Weights are in the person's own unit (lb or kg). Internally we work in hundredths to avoid
// floating point drift (102.5 stays 102.5).

(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.JHEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const H = 100; // hundredths
  const toH = (w) => Math.round(Number(w) * H);
  const fromH = (h) => Math.round(h) / H;
  const EPS = 1e-9;

  // ---------- defaults ----------
  const DEFAULT_SETTINGS = {
    lb: {
      units: 'lb', barWeight: 45, smithBar: 0, plates: [45, 35, 25, 10, 5, 2.5], plateCounts: null,
      dumbbellStep: 5, cableStep: 5, machineStep: 2.5, addedStep: 5, assistStep: 5, minJump: 5,
    },
    kg: {
      units: 'kg', barWeight: 20, smithBar: 0, plates: [25, 20, 15, 10, 5, 2.5, 1.25], plateCounts: null,
      dumbbellStep: 2, cableStep: 2.5, machineStep: 1.25, addedStep: 2.5, assistStep: 2.5, minJump: 2.5,
    },
  };
  const DEFAULT_RAMP = [
    { pct: 40, reps: 5, rest: 60 },
    { pct: 60, reps: 3, rest: 90 },
    { pct: 75, reps: 2, rest: 120 },
    { pct: 85, reps: 1, rest: 150 },
    { pct: 92, reps: 1, rest: 180, optional: true },
  ];

  // ---------- loading models ----------
  // How a weight can actually be put together for each equipment type.
  function loadModel(equipment, s) {
    s = s || DEFAULT_SETTINGS.lb;
    switch (equipment) {
      case 'Barbell': return { kind: 'plates', bar: Number(s.barWeight), plates: s.plates, counts: s.plateCounts };
      case 'Smith machine': return { kind: 'plates', bar: Number(s.smithBar || 0), plates: s.plates, counts: s.plateCounts };
      case 'Dumbbell': return { kind: 'step', step: Number(s.dumbbellStep), min: Number(s.dumbbellStep) };
      case 'Cable': case 'Freemotion': return { kind: 'step', step: Number(s.cableStep), min: Number(s.cableStep) };
      case 'Machine': return { kind: 'step', step: Number(s.machineStep), min: 0 };
      case 'Bodyweight + added weight': return { kind: 'step', step: Number(s.addedStep), min: 0, bodyweight: 'plus' };
      case 'Machine assisted': return { kind: 'step', step: Number(s.assistStep), min: 0, bodyweight: 'assist' };
      case 'Bodyweight only': return { kind: 'none', bodyweight: 'only' };
      default: return { kind: 'step', step: Number(s.machineStep) || 2.5, min: 0 };
    }
  }

  // Every per-side plate total you can build (in hundredths), for a plate set. Unlimited plates
  // of each size unless counts are given (counts are per side).
  const sideCache = new Map();
  function perSideTable(plates, counts, maxSide) {
    const key = JSON.stringify([plates, counts, maxSide]);
    if (sideCache.has(key)) return sideCache.get(key);
    const ps = plates.map((p, i) => ({ w: toH(p), n: counts && counts[i] != null ? Number(counts[i]) : Infinity }))
      .filter((p) => p.w > 0).sort((a, b) => b.w - a.w);
    // Work on a grid of the greatest common divisor so arrays stay small
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    const g = ps.reduce((acc, p) => gcd(acc, p.w), 0) || 1;
    const size = Math.ceil(toH(maxSide) / g) + 1;
    // best[i] = fewest plates making i*g per side (prefers bigger plates on ties), -1 if impossible
    const best = new Int32Array(size).fill(-1);
    const pick = new Array(size); // plate list per total
    best[0] = 0; pick[0] = [];
    if (ps.every((p) => p.n === Infinity)) {
      for (let i = 1; i < size; i++) {
        for (const p of ps) {
          const u = p.w / g;
          if (u <= i && best[i - u] >= 0 && (best[i] < 0 || best[i - u] + 1 < best[i])) {
            best[i] = best[i - u] + 1; pick[i] = [p.w, ...pick[i - u]];
          }
        }
      }
    } else {
      // bounded: expand into individual plates (0/1 knapsack, fewest plates)
      const items = [];
      for (const p of ps) for (let k = 0; k < Math.min(p.n, 40); k++) items.push(p.w / g);
      for (const u of items) {
        for (let i = size - 1; i >= u; i--) {
          if (best[i - u] >= 0 && (best[i] < 0 || best[i - u] + 1 < best[i])) { best[i] = best[i - u] + 1; pick[i] = [...pick[i - u], u * g]; }
        }
      }
      for (let i = 0; i < size; i++) if (pick[i]) pick[i] = pick[i].slice().sort((a, b) => b - a);
    }
    const out = { g, best, pick, size };
    sideCache.set(key, out);
    return out;
  }

  // Round a weight to one you can actually load. mode: 'nearest' | 'floor' | 'ceil'.
  function roundLoad(w, model, mode = 'nearest') {
    if (w == null || !isFinite(w)) return null;
    if (model.kind === 'none') return null;
    if (model.kind === 'step') {
      const st = toH(model.step) || 1;
      const x = toH(w) / st;
      let n = mode === 'floor' ? Math.floor(x + EPS) : mode === 'ceil' ? Math.ceil(x - EPS) : Math.round(x);
      let h = n * st;
      if (h < toH(model.min || 0)) h = toH(model.min || 0);
      return fromH(h);
    }
    // plates
    const bar = toH(model.bar);
    if (toH(w) <= bar) return fromH(bar);
    const side = (toH(w) - bar) / 2;
    const t = perSideTable(model.plates, model.counts, Math.max(fromH(side) * 1.5 + 50, 100));
    const at = (i) => i >= 0 && i < t.size && t.best[i] >= 0;
    const x = side / t.g;
    let lo = Math.floor(x + EPS); while (lo > 0 && !at(lo)) lo--;
    let hi = Math.ceil(x - EPS); while (hi < t.size && !at(hi)) hi++;
    if (hi >= t.size) hi = null;
    let i;
    if (mode === 'floor') i = lo;
    else if (mode === 'ceil') i = hi ?? lo;
    else i = hi == null ? lo : (x - lo <= hi - x ? lo : hi); // ties go down (safer)
    return fromH(bar + 2 * i * t.g);
  }

  // Plates for ONE side of the bar for a total weight, biggest first. null if it can't be built.
  function platesPerSide(total, model) {
    if (model.kind !== 'plates') return null;
    const bar = toH(model.bar);
    const side2 = toH(total) - bar;
    if (side2 < 0 || side2 % 2 !== 0) return side2 === 0 ? [] : null;
    const side = side2 / 2;
    if (side === 0) return [];
    const t = perSideTable(model.plates, model.counts, Math.max(fromH(side) * 1.5 + 50, 100));
    if (side % t.g !== 0) return null;
    const i = side / t.g;
    if (i >= t.size || t.best[i] < 0) return null;
    return t.pick[i].map(fromH);
  }
  const platesText = (list) => (list == null ? '' : list.length ? list.join(' + ') : 'empty bar');

  // ---------- strength estimates ----------
  // Estimated 1-rep max (Epley), counting reps left in reserve as reps you could have done.
  const isMyo = (st) => !!st && (st.kind === 'myo' || st.kind === 'myomatch');
  function e1rm(weight, reps, rir = 0) {
    const n = Number(reps) + Number(rir || 0);
    if (!(weight > 0) || !(n > 0)) return null;
    if (n <= 1) return Number(weight);
    return Number(weight) * (1 + Math.min(n, 30) / 30);
  }
  // ---------- form and range of motion (12/9) ----------
  // Asked per exercise next to joint pain: clean | some (some reps short or slipping) | sloppy (many
  // reps short or sloppy). Clean reps mean the week's RIR guess holds; short or sloppy reps mean you
  // were at failure, so they count as 0 RIR, and sloppy sets count one rep fewer (half reps aren't
  // full-strength reps). No answer (old or imported history) counts as clean.
  const FORM_ANSWERS = ['clean', 'some', 'sloppy'];
  const FORM_RANK = { clean: 0, some: 1, sloppy: 2 };
  const formRank = (f) => (Object.hasOwn(FORM_RANK, f || '') ? FORM_RANK[f] : null);
  function creditedReps(reps, form) {
    const r = Number(reps);
    if (!(r > 0)) return r;
    return form === 'sloppy' ? Math.max(1, r - 1) : r;
  }
  const formRir = (rir, form) => (form === 'some' || form === 'sloppy' ? 0 : rir);

  // The heaviest weight for a number of reps at a given RIR, from an estimated max.
  function weightFor(max, reps, rir = 0) {
    const n = Number(reps) + Number(rir || 0);
    if (!(max > 0) || !(n > 0)) return null;
    if (n <= 1) return max;
    return max / (1 + Math.min(n, 30) / 30);
  }
  // Reps that keep the same effort (the week's RIR) when you pick a different weight than planned.
  // target: { weight, reps } as planned. Same estimated max, solved for reps at the new weight.
  function repsAt(target, weight, rir, model, bodyweight) {
    if (!target || !(target.reps > 0) || target.weight == null || weight == null) return null;
    if (!model || model.kind === 'none') return null;
    const r = Math.max(0, Math.min(Number(rir) || 0, 5)); // deload (8) aims at the same easy effort, capped
    const effT = effectiveLoad(target.weight, model, bodyweight);
    const effW = effectiveLoad(weight, model, bodyweight);
    if (!(effT > 0) || !(effW > 0)) return null;
    if (Math.abs(effT - effW) < 1e-9) return Number(target.reps);
    const max = e1rm(effT, target.reps, r);
    const n = 30 * (max / effW - 1); // reps + rir at the new weight
    // nearest whole rep to equal effort (John 12/26). Rounding up hid the drop: near 190 lb, 5 lb more
    // costs just under one rep, so the target never moved.
    return Math.max(1, Math.min(50, Math.round(n - r + 1e-6)));
  }
  // Effective load for bodyweight movements
  function effectiveLoad(weight, model, bodyweight) {
    const bw = Number(bodyweight) || 0;
    if (model.bodyweight === 'only') return bw || null;
    if (model.bodyweight === 'plus') return bw + (Number(weight) || 0);
    if (model.bodyweight === 'assist') return bw ? Math.max(bw - (Number(weight) || 0), 1) : null;
    return weight == null ? null : Number(weight);
  }

  // ---------- weekly effort (reps in reserve) ----------
  const RIR_TABLE = { 1: [2], 2: [1, 0], 3: [2, 1, 0], 4: [3, 2, 1, 0], 5: [3, 2, 2, 1, 0], 6: [3, 3, 2, 2, 1, 0], 7: [3, 3, 2, 2, 1, 1, 0], 8: [3, 3, 2, 2, 2, 1, 1, 0] };
  function rirSchedule(weeks, deload = true) {
    const hard = deload ? weeks - 1 : weeks;
    const list = (RIR_TABLE[Math.max(1, Math.min(8, hard))] || [2, 1, 0]).slice();
    if (deload) list.push(8); // deload shows as 8 RIR (very easy)
    return list;
  }

  // ---------- progression ----------
  // Next week's target for one set, from what was actually done on it (rules learned from John's
  // RP history, 11/29): aim about 2.5% heavier, rounded to the nearest weight you can load (ties go
  // up, at least one step). Take that jump only when it's no more than 3.75% of the weight;
  // otherwise, or at 4 reps or fewer, the weight holds and the target is one more rep.
  const MAX_JUMP = 0.0375;
  function nextTarget(prev, model) {
    if (!prev || !(prev.reps > 0)) return null;
    const W = prev.weight == null ? null : Number(prev.weight);
    const R = Number(prev.reps);
    if (model.kind === 'none' || model.bodyweight === 'assist' || W == null || !(W > 0)) {
      return { weight: W, reps: R + 1, why: '+1 rep' };
    }
    if (R <= 4) return { weight: W, reps: R + 1, why: '+1 rep (4 reps or fewer)' };
    const goal = W * 1.025;
    const lo = roundLoad(goal, model, 'floor');
    const hi = roundLoad(goal, model, 'ceil');
    let up = hi != null && (lo == null || toH(hi) - toH(goal) <= toH(goal) - toH(lo)) ? hi : lo;
    if (up == null || toH(up) <= toH(W)) up = roundLoad(W + 0.01, model, 'ceil');
    if (up != null && toH(up) > toH(W) && (toH(up) - toH(W)) <= toH(W) * MAX_JUMP + EPS) {
      return { weight: up, reps: R, why: `+${fromH(toH(up) - toH(W))} (about ${Math.round((up / W - 1) * 1000) / 10}%)` };
    }
    return { weight: W, reps: R + 1, why: '+1 rep (next weight step is too big)' };
  }
  function deloadTarget(prev, model) {
    if (!prev || !(prev.reps > 0)) return null;
    const reps = Math.max(1, Math.round(Number(prev.reps) * 2 / 3));
    if (model.kind === 'none' || prev.weight == null || model.bodyweight === 'assist') return { weight: prev.weight ?? null, reps };
    const w = Number(prev.weight);
    let d = roundLoad(w * 0.9, model, 'nearest');
    if (d != null && d >= w) d = roundLoad(w * 0.9, model, 'floor'); // a deload always drops when it can
    if (d != null && d < w * 0.8) d = roundLoad(w, model, 'nearest'); // step too big: keep the weight, the cut reps and sets do the deload
    return { weight: d, reps };
  }
  // Suggested range around a target, so you can adjust to the day (about 10% under to 5% over)
  function targetRange(weight, model) {
    if (weight == null || model.kind === 'none') return null;
    let lo = roundLoad(weight * 0.9, model, 'nearest');
    let hi = roundLoad(weight * 1.05, model, 'nearest');
    // at least one loadable step each side, so light weights still get a range
    if (lo != null && lo >= weight) lo = roundLoad(weight - 0.01, model, 'floor');
    if (hi != null && hi <= weight) hi = roundLoad(weight + 0.01, model, 'ceil') ?? hi;
    if (lo != null && lo > weight) lo = weight;
    return [lo, hi];
  }

  // Sets for next week from the check-in after a muscle (rules learned from John's RP history, 11/29).
  // pump: low|good|great  workload: easy|right|pushed|too_much  soreness: never|early|on_time|sore
  // Emphasized muscles grow faster: good pump and about right adds a set, low pump adds two.
  function setsDelta({ pump, workload, priority, soreness } = {}) {
    const emph = priority === 'emphasize' || priority === 'focus';
    const light = workload === 'easy' || workload === 'right';
    let d = 0; let why = '';
    if (workload === 'too_much') { d = -1; why = 'workload was too much'; }
    else if (workload === 'pushed') {
      if (pump === 'great' || emph) { d = 0; why = 'pushed hard, holding steady'; }
      else { d = -1; why = 'pushed hard without a great pump'; }
    } else if (emph && pump === 'low' && light) { d = 2; why = `low pump, ${workload === 'easy' ? 'workload easy' : 'workload about right'}, emphasized muscle`; }
    else if (emph && pump && light) { d = 1; why = `${pump} pump, ${workload === 'easy' ? 'workload easy' : 'workload about right'}, emphasized muscle`; }
    else if (pump === 'low' && light) { d = 1; why = `low pump, ${workload === 'easy' ? 'workload easy' : 'workload about right'}`; }
    else if (pump === 'good' && workload === 'easy') { d = 1; why = 'good pump but workload easy'; }
    else if (pump || workload) { d = 0; why = 'workload about right'; }
    if (soreness === 'sore' && d > 0) { d = 0; why = 'still sore from last time'; }
    if (priority === 'maintain' && d > 0) { d = 0; why = 'maintain muscle, sets stay low'; }
    if (!why) why = 'no check-in';
    return { delta: d, why: (d > 0 ? `+${d} set${d > 1 ? 's' : ''}: ` : d < 0 ? '-1 set: ' : 'Same sets: ') + why };
  }
  // Spread a muscle's set change over its exercises in one workout. counts: sets per exercise.
  // Adds to the exercise with the fewest sets, removes from the one with the most; never below 1,
  // and never over the per-session cap for the muscle.
  function applySetsDelta(counts, delta, cap = 8) {
    const out = counts.slice();
    if (!out.length) return out;
    const total = () => out.reduce((a, b) => a + b, 0);
    for (let n = 0; n < delta && total() < cap; n++) { // one at a time, each on the exercise with the fewest
      let i = 0; for (let k = 1; k < out.length; k++) if (out[k] < out[i]) i = k;
      out[i] += 1;
    }
    for (let n = 0; n < -delta; n++) {
      let i = -1; for (let k = 0; k < out.length; k++) if (out[k] > 1 && (i < 0 || out[k] >= out[i])) i = k;
      if (i >= 0) out[i] -= 1;
    }
    return out;
  }

  // ---------- feedback progression (12/6, John's plan "Feedback drives every change") ----------
  // An opt-in second rule set (Settings > Progression rules). Each week every exercise gets a move
  // picked from last week's feedback, and every hard week is a net increase in estimated max:
  //   A more weight, same reps · B more weight, fewer reps (only if the max still rises) ·
  //   C same weight, +1 rep · D add a set · E smallest increase (+1 rep on the first set) ·
  //   hold (moderate joint pain only) · F back off (joint pain "a lot" only).
  // Focused (emphasized) muscles respond boldly; non-focused muscles take one move at most.
  const REP_RANGES = { heavy: [5, 10], compound: [8, 15], isolation: [10, 20] };
  function repRange(equipment, compound) {
    if (!compound) return REP_RANGES.isolation.slice();
    return ['Barbell', 'Smith machine'].includes(equipment) ? REP_RANGES.heavy.slice() : REP_RANGES.compound.slice();
  }
  // Brzycki, the usual second opinion to Epley; the two agree near 10 reps and drift apart far from it
  function brzycki(weight, n) {
    if (!(weight > 0) || !(n > 0)) return null;
    return Number(weight) * 36 / (37 - Math.min(n, 30));
  }
  // The fewest reps at a load whose estimated max beats a set you did (strictly, by Epley). null if none fits.
  function repsToBeat(load, prevLoad, prevReps) {
    const p = e1rm(prevLoad, prevReps);
    if (!(load > 0) || !p) return null;
    for (let k = 1; k <= 50; k++) if (e1rm(load, k) > p * (1 + 1e-9)) return k;
    return null;
  }
  // Rep target at a weight you picked instead of the plan's, at the same effort as the plan.
  // Feedback rules add: a big change (over 15%) averages Epley and Brzycki, and the result must still
  // beat last week's actual set (last = { weight, reps }), so a weight change never makes the week flat.
  function effortReps(target, weight, rir, model, bodyweight, { last = null, feedback = false } = {}) {
    const base = repsAt(target, weight, rir, model, bodyweight);
    if (!feedback || base == null) return base;
    const r = Math.max(0, Math.min(Number(rir) || 0, 5));
    const effT = effectiveLoad(target.weight, model, bodyweight);
    const effW = effectiveLoad(weight, model, bodyweight);
    let reps = base;
    if (Math.abs(effW / effT - 1) > 0.15) {
      const n0 = Number(target.reps) + r;
      const goal = (e1rm(effT, n0) + brzycki(effT, n0)) / 2;
      const est = (k) => (e1rm(effW, k) + brzycki(effW, k)) / 2;
      let n = 1; while (n < 50 && est(n) < goal - 1e-9) n++;
      if (n > 1 && goal - est(n - 1) < est(n) - goal) n--; // the nearer of the two
      reps = Math.max(1, n - r);
    }
    if (last && last.reps > 0 && last.weight != null) {
      const effL = effectiveLoad(last.weight, model, bodyweight);
      const k = effL ? repsToBeat(effW, effL, last.reps) : null;
      if (k != null && k > reps) reps = k;
    }
    return Math.max(1, Math.min(50, reps));
  }
  // The loadable weight that gives a rep count at the plan's effort (for "stay in your rep range")
  function weightForReps(target, reps, rir, model, bodyweight) {
    if (!target || !(target.reps > 0) || target.weight == null || model.kind === 'none') return null;
    const r = Math.max(0, Math.min(Number(rir) || 0, 5));
    const effT = effectiveLoad(target.weight, model, bodyweight);
    if (!(effT > 0)) return null;
    const max = e1rm(effT, target.reps, r);
    const eff = weightFor(max, reps, r);
    const bw = Number(bodyweight) || 0;
    if (model.bodyweight === 'plus') return eff - bw <= 0 ? 0 : roundLoad(eff - bw, model, 'nearest');
    if (model.bodyweight === 'assist') return bw ? roundLoad(Math.max(bw - eff, 0), model, 'nearest') : null;
    return roundLoad(eff, model, 'nearest');
  }

  // The weight one step up: about 2.5% heavier, rounded to a loadable weight, at least one step.
  function stepUp(W, model) {
    const goal = W * 1.025;
    const lo = roundLoad(goal, model, 'floor');
    const hi = roundLoad(goal, model, 'ceil');
    let up = hi != null && (lo == null || toH(hi) - toH(goal) <= toH(goal) - toH(lo)) ? hi : lo;
    if (up == null || toH(up) <= toH(W)) up = roundLoad(W + 0.01, model, 'ceil');
    return up != null && toH(up) > toH(W) ? up : null;
  }
  const B_MAX_JUMP = 0.06;
  // One set's next target under a load move. size: normal | bigger | smallest. range: [lo, hi] reps.
  function loadMove(did, model, { size = 'normal', range = [5, 30], bodyweight = null } = {}) {
    if (!did || !(did.reps > 0)) return null;
    const W = did.weight == null ? null : Number(did.weight);
    const R = Number(did.reps);
    const [lo, hi] = range;
    const C = { weight: W, reps: R + 1, move: 'C' };
    const C2 = { weight: W, reps: R + 2, move: 'C' };
    const noLoad = model.kind === 'none' || model.bodyweight === 'assist' || W == null || !(W > 0);
    if (noLoad) return size === 'bigger' ? C2 : C;
    const up = stepUp(W, model);
    if (up == null) return size === 'bigger' ? C2 : C;
    const effW = effectiveLoad(W, model, bodyweight); const effU = effectiveLoad(up, model, bodyweight);
    const jump = (up - W) / W;
    const k = repsToBeat(effU, effW, R); // fewest reps at the heavier weight that still beat this set
    const A = k != null && k <= R ? { weight: up, reps: R, move: 'A' } : null;
    const B = k != null && k < R ? { weight: up, reps: k, move: 'B' } : null; // usually R - 1
    const okA = A && jump <= MAX_JUMP + EPS;
    const okB = B && jump <= B_MAX_JUMP + EPS && B.reps >= lo;
    const atTop = R >= hi;
    const gain = (m) => e1rm(effectiveLoad(m.weight, model, bodyweight), m.reps) / e1rm(effW, R);
    if (size === 'smallest') {
      const opts = [okA && A, okB && B, (!atTop || !(A || B)) && C].filter(Boolean);
      if (!opts.length) opts.push(B || A);
      return opts.reduce((a, b) => (gain(b) < gain(a) ? b : a));
    }
    let pick;
    if (R <= 4 && !atTop) pick = C;
    else if (atTop) pick = okA ? A : B || C; // top of the range: the weight goes up, reps refit to still beat this set
    else if (okA) pick = A;
    else if (okB) pick = B;
    else pick = C;
    if (size !== 'bigger') return pick;
    // bigger: a weight move plus a rep, or the heavier weight even if the step is large
    if (pick.move !== 'C') return pick.reps + 1 <= hi ? { ...pick, reps: pick.reps + 1 } : pick;
    if (B && B.reps >= lo) return B;
    if (A && R + 1 > hi) return A;
    return C2;
  }

  // Next week's sets for a muscle under the feedback rules.
  // strength: 'up' | 'down' | null (most of the muscle's exercises vs the week before, RIR-adjusted)
  function feedbackSetsDelta({ pump, workload, priority, soreness, strength = null } = {}) {
    const focused = priority === 'emphasize' || priority === 'focus';
    const light = workload === 'easy' || workload === 'right';
    let d = 0; let why = '';
    if (!pump && !workload) return { delta: 0, why: 'Same sets: no check-in' };
    if (workload === 'too_much') { d = focused ? 0 : -1; why = 'workload was too much'; }
    else if (workload === 'pushed') {
      if (focused || pump === 'great') { d = 0; why = 'pushed hard, holding steady'; }
      else { d = -1; why = 'pushed hard without a great pump'; }
    } else if (light && pump === 'low') { d = focused ? 2 : 1; why = `low pump, ${workload === 'easy' ? 'workload easy' : 'workload about right'}${focused ? ', focused muscle' : ''}`; }
    else if (light && focused && strength !== 'down') { d = 1; why = `${pump || 'good'} pump, ${workload === 'easy' ? 'workload easy' : 'workload about right'}${strength === 'up' ? ', getting stronger' : ''}, focused muscle`; }
    else { d = 0; why = 'workload about right'; }
    if (d > 0 && strength === 'down') { d = 0; why = 'most exercises got weaker last week'; }
    if (d > 0 && soreness === 'sore') { d = 0; why = 'still sore from last time'; }
    if (d > 0 && priority === 'maintain') { d = 0; why = 'maintain muscle, sets stay low'; }
    return { delta: d, why: (d > 0 ? `+${d} set${d > 1 ? 's' : ''}: ` : d < 0 ? '-1 set: ' : 'Same sets: ') + why };
  }
  // Which move an exercise gets next week. joint/jointPrev: none|low|moderate|severe for this
  // exercise last week and the week before. missed/beat: reps short of / over target (worst / best set).
  // form/formPrev: clean|some|sloppy for this exercise last week and the week before (12/9). Joint pain
  // still wins; then short or sloppy reps repeat the same weight and reps to clean them up, and two
  // weeks running of either (in any mix) back off a weight step. Neither takes an added set.
  function feedbackMove({ priority, pump, workload, joint, jointPrev, missed = 0, beat = 0, form = null, formPrev = null } = {}) {
    const focused = priority === 'emphasize' || priority === 'focus';
    const sore = (j) => j === 'moderate' || j === 'severe';
    if (joint === 'severe') return { load: 'F', sets: -1, swap: true, why: 'F back off: joint pain was a lot, about 10% lighter' };
    if (joint === 'moderate') return { load: 'hold', sets: 0, swap: sore(jointPrev), why: `Holding steady: moderate joint pain${sore(jointPrev) ? ' two weeks running, consider a swap' : ''}` };
    // 12/28 (John): some short reps also repeat the same weight and reps; the same numbers with clean
    // reps is progress (the arrows already count it). A set cut for too much work still happens.
    const slipped = form === 'sloppy' || form === 'some';
    const cut = slipped ? Math.min(0, feedbackMove({ priority, pump, workload, joint, jointPrev, missed, beat }).sets) : 0;
    // two weeks running of short or sloppy reps, in any mix, back off a weight step (John, 12/28)
    if (slipped && (formPrev === 'sloppy' || formPrev === 'some')) return { load: 'back', sets: cut, noAdd: true, formSwap: true, why: 'Back off one step: form slipped two weeks running, consider a swap' };
    if (form === 'sloppy') return { load: 'repeat', sets: cut, noAdd: true, why: 'Clean-up week: many reps short or sloppy, same weight and reps, aim for all clean' };
    if (form === 'some') return { load: 'repeat', sets: cut, noAdd: true, why: 'Clean-up week: some reps short or slipping, same weight and reps, aim for all clean' };
    if (workload === 'too_much' || missed >= 2) {
      const r = workload === 'too_much' ? 'workload was too much' : `missed the target by ${missed} reps`;
      return { load: 'E', sets: !focused && missed >= 2 && workload !== 'too_much' ? -1 : 0, why: `E smallest increase: ${r}` };
    }
    if (workload === 'pushed') return focused ? { load: 'smallest', sets: 0, why: 'Smallest load move: pushed hard' } : { load: 'E', sets: 0, why: 'E smallest increase: pushed hard' };
    if (beat >= 2 || workload === 'easy') {
      const r = beat >= 2 ? `beat the target by ${beat}` : 'workload was easy';
      return focused ? { load: 'bigger', sets: 0, why: `Bigger load move: ${r}` } : { load: 'normal', sets: 0, why: `Load move: ${r}` };
    }
    return { load: 'normal', sets: 0, why: 'Load move' };
  }
  // Apply an exercise's move to its sets. dids: last week's actual sets ({weight, reps} or null when
  // not done), in order. Returns targets in the same order (null = keep the old target).
  function applyMove(load, dids, model, { range, bodyweight } = {}) {
    const firstDone = dids.findIndex((d) => d && d.reps > 0);
    return dids.map((d, i) => {
      if (!d || !(d.reps > 0)) return null;
      if (load === 'hold') return { weight: d.weight, reps: d.reps, move: 'hold' };
      if (load === 'repeat') return { weight: d.weight, reps: d.reps, move: 'repeat' };
      if (load === 'C') return { weight: d.weight, reps: d.reps + 1, move: 'C' };
      if (load === 'back') {
        if (d.weight == null || !(d.weight > 0) || model.kind === 'none' || model.bodyweight === 'assist') return { weight: d.weight, reps: Math.max(1, d.reps - 1), move: 'back' };
        let w = roundLoad(Number(d.weight) * 0.975, model, 'floor');
        if (w == null || w >= d.weight) w = roundLoad(Number(d.weight) - 0.01, model, 'floor');
        // already at the lightest weight you can load: a rep comes off instead
        if (w == null || w >= d.weight) return { weight: d.weight, reps: Math.max(1, d.reps - 1), move: 'back' };
        return { weight: w, reps: d.reps, move: 'back' };
      }
      if (load === 'E') return i === firstDone ? { weight: d.weight, reps: d.reps + 1, move: 'E' } : { weight: d.weight, reps: d.reps, move: 'E' };
      if (load === 'F') {
        if (d.weight == null || model.kind === 'none' || model.bodyweight === 'assist') return { weight: d.weight, reps: Math.max(1, d.reps - 2), move: 'F' };
        let w = roundLoad(Number(d.weight) * 0.9, model, 'nearest');
        if (w != null && w >= d.weight) w = roundLoad(Number(d.weight) - 0.01, model, 'floor');
        return { weight: w, reps: d.reps, move: 'F' };
      }
      return loadMove(d, model, { size: load, range, bodyweight });
    });
  }
  // Muscle-level strength vs the week before: each exercise's best set, RIR-adjusted.
  // pairs: [[{weight,reps,rir} before, {weight,reps,rir} after], ...]
  function strengthDirection(pairs, model, bodyweight) {
    let up = 0; let down = 0; let n = 0;
    for (const [a, b] of pairs) {
      if (!a || !b) continue;
      const ea = e1rm(effectiveLoad(a.weight, a.model || model || { kind: 'step' }, bodyweight) || a.reps, a.reps, a.rir);
      const eb = e1rm(effectiveLoad(b.weight, b.model || model || { kind: 'step' }, bodyweight) || b.reps, b.reps, b.rir);
      if (!ea || !eb) continue;
      n++; if (eb > ea * 1.005) up++; else if (eb < ea * 0.995) down++;
    }
    if (!n) return null;
    if (up * 2 > n) return 'up';
    if (down * 2 > n) return 'down';
    return 'flat';
  }

  // ---------- trend badge ----------
  // how much stronger cur is than prev, as a ratio of estimated maxes (of reps when there's no load)
  // Sets may carry form (clean|some|sloppy): sloppy sets count one rep fewer.
  function trendRatio(prev, cur, model, bodyweight) {
    if (!prev || !cur || !(prev.reps > 0) || !(cur.reps > 0)) return null;
    const rp = creditedReps(prev.reps, prev.form); const rc = creditedReps(cur.reps, cur.form);
    const lp = effectiveLoad(prev.weight, model || { kind: 'step' }, bodyweight);
    const lc = effectiveLoad(cur.weight, model || { kind: 'step' }, bodyweight);
    if (!lp || !lc) return rc / rp;
    return e1rm(lc, rc) / e1rm(lp, rp);
  }
  const trendOf = (r) => (r == null ? null : r > 1.005 ? 'up' : r < 0.995 ? 'down' : 'flat');
  // A flat result is broken by form when both sides have an answer: cleaner than last time is up.
  function formTie(prevForm, curForm) {
    const a = formRank(prevForm); const b = formRank(curForm);
    if (a == null || b == null || a === b) return null;
    return b < a ? 'up' : 'down';
  }
  function trend(prev, cur, model, bodyweight) {
    const d = trendOf(trendRatio(prev, cur, model, bodyweight));
    if (d === 'flat' && prev && cur) return formTie(prev.form, cur.form) || d;
    return d;
  }
  // one arrow for a whole exercise: the average change of the sets logged so far, each against the
  // same set number last time. null when none of them has anything to compare with.
  // form: true when the numbers were flat and form decided the arrow.
  function exerciseTrend(pairs, model, bodyweight) {
    const ok = pairs.map(([p, c]) => [p, c, trendRatio(p, c, model, bodyweight)]).filter(([, , r]) => r != null && Number.isFinite(r));
    if (!ok.length) return null;
    const r = ok.reduce((a, [, , x]) => a + x, 0) / ok.length;
    let dir = trendOf(r); let form = false;
    if (dir === 'flat') { const t = formTie(ok[0][0].form, ok[0][1].form); if (t) { dir = t; form = true; } }
    return { dir, pct: Math.round((r - 1) * 100), sets: ok.length, form };
  }

  // ---------- starting weights from history ----------
  // sessions: newest first, [{ date: ms, sets: [{ weight, reps, rir }] }] (working sets only)
  function historyMax(sessions, model, bodyweight) {
    const use = (sessions || []).filter((s) => s.sets && s.sets.length).slice(0, 3);
    if (!use.length) return null;
    const weights = [3, 2, 1];
    let sum = 0; let wsum = 0; const per = [];
    use.forEach((s, i) => {
      let best = null; let top = null;
      for (const st of s.sets) {
        if (isMyo(st)) continue; // a myo total isn't one straight set, so it can't estimate a max
        const load = effectiveLoad(st.weight, model, bodyweight);
        const e = e1rm(load, creditedReps(st.reps, st.form), formRir(st.rir || 0, st.form));
        if (e && (best == null || e > best)) { best = e; top = st; }
      }
      if (best) { sum += best * weights[i]; wsum += weights[i]; per.push({ date: s.date, e1rm: best, top }); }
    });
    if (!wsum) return null;
    return { e1rm: sum / wsum, sessions: per };
  }
  const DAY = 86400000;
  function ageFactor(lastDate, now) {
    const days = (now - lastDate) / DAY;
    if (days >= 90) return { factor: 0.9, note: 'about 10% lighter after 3 months off' };
    if (days >= 42) return { factor: 0.95, note: 'about 5% lighter after 6 weeks off' };
    return { factor: 1, note: '' };
  }
  // Fit an estimated max to a target of reps at an RIR, as a loadable weight (rounded down, to start safe)
  // mode: 'floor' (never heavier than the estimate) or 'nearest' (John 12/20: a new meso's 184.5 is 185)
  function fitWeight(max, reps, rir, model, bodyweight, mode = 'floor') {
    const eff = weightFor(max, reps, rir);
    if (eff == null) return null;
    if (model.kind === 'none') return null;
    const bw = Number(bodyweight) || 0;
    if (model.bodyweight === 'plus') return eff - bw <= 0 ? 0 : roundLoad(eff - bw, model, mode);
    if (model.bodyweight === 'assist') return bw ? roundLoad(Math.max(bw - eff, 0), model, mode === 'floor' ? 'ceil' : mode) : null;
    return roundLoad(eff, model, mode);
  }
  function suggestFromHistory(sessions, { reps, rir = 2, now = Date.now(), model, bodyweight } = {}) {
    const hm = historyMax(sessions, model, bodyweight);
    if (!hm) return null;
    const last = hm.sessions[0];
    const age = ageFactor(last.date, now);
    const r = reps || Math.max(5, Math.min(30, Number(last.top.reps) || 10));
    const max = hm.e1rm * age.factor;
    const weight = fitWeight(max, r, rir, model, bodyweight);
    return { weight, reps: r, rir, e1rm: max, basis: { weight: last.top.weight, reps: last.top.reps, date: last.date }, ageNote: age.note, confidence: 'history' };
  }
  // From a similar exercise: scale the source's max by the ratio between them and take 5% off.
  function suggestFromSimilar(source, ratio, { reps = 10, rir = 2, model, bodyweight, personal = false, crossEquipment = false } = {}) {
    if (!source || !(source.e1rm > 0) || !(ratio > 0)) return null;
    const max = source.e1rm * ratio * 0.95;
    return {
      weight: fitWeight(max, reps, rir, model, bodyweight), reps, rir, e1rm: max, ratio,
      confidence: crossEquipment ? 'hint' : personal ? 'personal' : 'rough',
    };
  }

  // ---------- copy a meso: week 1 from a source week ----------
  // Same weight with one rep fewer for the easier first week. If that leaves under 5 reps, drop the
  // weight so 5 reps fit at the new effort.
  function copyStart(top, srcRir, newRir, model, bodyweight) {
    if (!top || !(top.reps > 0)) return null;
    let reps = Math.max(1, Number(top.reps) - 1);
    let weight = top.weight == null ? null : Number(top.weight);
    if (reps < 5 && weight > 0 && model.kind !== 'none') {
      const load = effectiveLoad(weight, model, bodyweight);
      const max = e1rm(load, top.reps, srcRir || 0);
      reps = 5;
      const w = fitWeight(max, 5, newRir, model, bodyweight, 'nearest');
      if (w != null) weight = w;
    }
    return { weight, reps };
  }

  // ---------- new meso week 1 anchor (John's plan, OK'd 12/20) ----------
  // A new meso's week 1 starts from the last meso's week 1, moved by how that meso went: dir is the
  // exercise's strength from week 1 to the hardest week (RIR-adjusted e1RM, 0.5% band): up|flat|down.
  // prevDir is the same for the meso before. Hardest-week feedback only makes it more cautious.
  const sore = (j) => j === 'moderate' || j === 'severe';
  // Workload answers are about the number of sets, so they never change week 1 weight or reps (John 12/20).
  function anchorDecision({ dir, prevDir = null, form = null, joint = null, jointPrev = null } = {}) {
    if (joint === 'severe') return { move: 'lighter', swap: true, why: 'joint pain was a lot' };
    if (joint === 'moderate') return { move: 'hold', swap: sore(jointPrev), why: sore(jointPrev) ? 'moderate joint pain two mesos running, consider a swap' : 'moderate joint pain' };
    if (form === 'sloppy') return { move: 'hold', why: 'many reps short or sloppy in the hardest week' };
    const noGain = (d) => d === 'flat' || d === 'down';
    if (noGain(dir) && noGain(prevDir)) return { move: 'stalled', swap: true, why: 'no gain two mesos running, consider a swap' };
    if (dir === 'up') {
      if (form === 'some') return { move: 'small', why: 'stronger, but some reps short or slipping' };
      return { move: 'up', why: 'stronger last meso' };
    }
    if (dir === 'flat') return { move: 'small', why: 'no gain last meso' };
    return { move: 'hold', why: 'weaker last meso' };
  }
  // The week 1 target from last meso's week 1 best set (base) and a move. peakE: the hardest week's
  // RIR-adjusted estimated max (a ceiling for UP, and the down/hold limit). first: reps for set 1 when
  // it differs from the rest (the smallest increase is +1 rep on one set).
  function anchorTarget(move, base, { peakE = null, model, bodyweight = null, rir = 2, range = [5, 30] } = {}) {
    if (!base || !(base.reps > 0)) return null;
    const W = base.weight == null ? null : Number(base.weight);
    const R = Number(base.reps);
    const loaded = model && model.kind !== 'none' && W != null && W > 0 && model.bodyweight !== 'assist';
    const small = { weight: W, reps: R, first: R + 1, step: 'small' };
    const est = (t) => e1rm(effectiveLoad(t.weight, model, bodyweight) || t.reps, t.reps, rir);
    const fits = (t) => !peakE || !loaded || est(t) <= peakE + 1e-6;
    if (move === 'up') {
      const m = loadMove({ weight: W, reps: R }, model, { size: 'normal', range, bodyweight });
      if (m && fits(m)) return { weight: m.weight, reps: m.reps, step: m.move };
      const c = { weight: W, reps: R + 1, step: 'C' };
      if (fits(c)) return c;
      return small;
    }
    if (move === 'small') return small;
    if (move === 'lighter') { const b = applyMove('back', [{ weight: W, reps: R }], model, { range, bodyweight })[0]; return { weight: b.weight, reps: b.reps, step: 'lighter' }; }
    // hold / stalled: last week 1, or lower if the hardest week only supports less at this effort
    if (move === 'hold' && peakE && loaded) {
      const fw = fitWeight(peakE, R, rir, model, bodyweight, 'nearest');
      if (fw != null && fw < W) return { weight: fw, reps: R, step: 'hold' };
    }
    return { weight: W, reps: R, step: move };
  }

  // ---------- Test 1RM ramp ----------
  function expected1RM(sessions, model, bodyweight) {
    const hm = historyMax(sessions, model, bodyweight);
    if (!hm) return null;
    const best = Math.max(...hm.sessions.map((s) => s.e1rm));
    if (model.bodyweight) return null; // 1RM tests are for loaded lifts
    return roundLoad(best, model, 'nearest');
  }
  function ramp(expected, model, steps = DEFAULT_RAMP, { includeOptional = true } = {}) {
    const attempt = roundLoad(Number(expected), model, 'nearest');
    if (!attempt) return null;
    const rows = [];
    let prev = 0;
    for (const st of steps) {
      if (st.optional && !includeOptional) continue;
      let w = roundLoad(attempt * st.pct / 100, model, 'nearest');
      if (model.kind === 'plates' && w < model.bar) w = model.bar;
      if (rows.length === 0 && model.kind === 'plates') w = Math.max(w, model.bar);
      if (!(w > prev) || !(w < attempt)) continue; // drop steps that would repeat or reach the attempt
      rows.push({ kind: 'warmup', pct: st.pct, weight: w, reps: st.reps, rest: st.rest, optional: !!st.optional, plates: platesPerSide(w, model) });
      prev = w;
    }
    rows.push({ kind: 'attempt', pct: 100, weight: attempt, reps: 1, rest: 240, plates: platesPerSide(attempt, model) });
    return rows;
  }
  // After a made attempt: about +2.5%, at least the minimum jump, rounded up to a loadable weight
  function nextAttempt(w, model, minJump = 5) {
    const goal = Math.max(Number(w) * 1.025, Number(w) + Number(minJump));
    return roundLoad(goal, model, 'ceil');
  }

  // ---------- set timer ----------
  function restState(lastAt, now, goalSec) {
    if (!lastAt) return null;
    const elapsed = Math.max(0, Math.floor((now - lastAt) / 1000));
    const goal = Number(goalSec) || 0;
    return { elapsed, goal, reached: goal > 0 && elapsed >= goal, pct: goal ? Math.min(1, elapsed / goal) : 0 };
  }
  const clock = (sec) => {
    sec = Math.max(0, Math.floor(sec));
    const h = Math.floor(sec / 3600); const m = Math.floor((sec % 3600) / 60); const s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  };

  return {
    DEFAULT_SETTINGS, DEFAULT_RAMP, isMyo, loadModel, roundLoad, platesPerSide, platesText, e1rm, weightFor, effectiveLoad,
    rirSchedule, repsAt, nextTarget, deloadTarget, targetRange, setsDelta, applySetsDelta, trend, trendRatio, exerciseTrend, historyMax, ageFactor,
    fitWeight, suggestFromHistory, REP_RANGES, repRange, brzycki, repsToBeat, effortReps, weightForReps, stepUp, loadMove,
    feedbackSetsDelta, feedbackMove, applyMove, strengthDirection, FORM_ANSWERS, formRank, creditedReps, formRir, formTie, suggestFromSimilar, copyStart, anchorDecision, anchorTarget, expected1RM, ramp, nextAttempt, restState, clock,
  };
});
