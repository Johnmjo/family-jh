'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../server/engine');
const LB = E.DEFAULT_SETTINGS.lb; const KG = E.DEFAULT_SETTINGS.kg;
const bar = E.loadModel('Barbell', LB); const barKg = E.loadModel('Barbell', KG);
const db = E.loadModel('Dumbbell', LB); const mach = E.loadModel('Machine', LB);
const sum = (b, plates) => b + 2 * plates.reduce((a, p) => a + p, 0);

test('plates per side add back up to the total, lb and kg', () => {
  for (let w = 45; w <= 600; w += 5) {
    const p = E.platesPerSide(w, bar);
    assert.ok(p, `no plates for ${w}`);
    assert.equal(Math.round(sum(45, p) * 100) / 100, w, `${w} lb -> ${p}`);
  }
  for (let w = 20; w <= 300; w += 2.5) {
    const p = E.platesPerSide(w, barKg);
    assert.ok(p, `no plates for ${w} kg`);
    assert.equal(Math.round(sum(20, p) * 100) / 100, w);
  }
  assert.deepEqual(E.platesPerSide(235, bar), [45, 45, 5]);
  assert.deepEqual(E.platesPerSide(175, bar), [45, 10, 10]);
  assert.deepEqual(E.platesPerSide(200, bar), [45, 25, 5, 2.5]);
  assert.deepEqual(E.platesPerSide(45, bar), []);
  assert.equal(E.platesPerSide(47, bar), null); // can't be built
});
test('limited plate counts', () => {
  const m = { kind: 'plates', bar: 45, plates: [45, 25, 10, 5, 2.5], counts: [1, 1, 2, 1, 1] };
  const p = E.platesPerSide(225, m); // 90 per side: 45+25+10+10
  assert.deepEqual(p, [45, 25, 10, 10]);
  assert.equal(E.platesPerSide(315, m), null);
  assert.equal(E.roundLoad(315, m, 'floor'), 45 + 2 * 97.5);
});
test('rounding to loadable weights', () => {
  assert.equal(E.roundLoad(102.5, bar, 'floor'), 100);
  assert.equal(E.roundLoad(102.5, bar, 'nearest'), 100); // ties go down
  assert.equal(E.roundLoad(103, bar, 'nearest'), 105);
  assert.equal(E.roundLoad(30, bar), 45);
  assert.equal(E.roundLoad(25.6, db, 'floor'), 25);
  assert.equal(E.roundLoad(102.5, mach, 'floor'), 102.5);
  assert.equal(E.roundLoad(94.5, mach, 'nearest'), 95);
  assert.equal(E.roundLoad(61.3, barKg, 'nearest'), 62.5);
});
test('e1rm and weightFor are inverses', () => {
  assert.equal(E.e1rm(100, 1), 100);
  assert.ok(Math.abs(E.e1rm(185, 9) - 240.5) < 1e-9);
  assert.ok(Math.abs(E.weightFor(E.e1rm(185, 9, 2), 9, 2) - 185) < 1e-9);
  assert.equal(E.e1rm(0, 5), null);
});
test('weekly RIR', () => {
  assert.deepEqual(E.rirSchedule(4), [2, 1, 0, 8]);
  assert.deepEqual(E.rirSchedule(6), [3, 2, 2, 1, 0, 8]);
  assert.deepEqual(E.rirSchedule(4, false), [3, 2, 1, 0]);
  for (let w = 4; w <= 8; w++) { const s = E.rirSchedule(w); assert.equal(s.length, w); assert.equal(s[w - 2], 0); }
});
test('progression matches the tests in the old app', () => {
  // machine 100 -> 102.5 -> 105, reps follow what you did
  assert.deepEqual(E.nextTarget({ weight: 100, reps: 12 }, mach).weight, 102.5);
  assert.deepEqual(E.nextTarget({ weight: 100, reps: 12 }, mach).reps, 12);
  assert.equal(E.nextTarget({ weight: 102.5, reps: 11 }, mach).weight, 105);
  // barbell 100: +5 is too big, so +1 rep
  let t = { weight: 100, reps: 10 };
  for (let i = 0; i < 4; i++) { t = E.nextTarget(t, bar); }
  assert.deepEqual([t.weight, t.reps], [100, 14]);
  // 25 lb dumbbell holds, reps +1
  assert.deepEqual(E.nextTarget({ weight: 25, reps: 12 }, db), { weight: 25, reps: 13, why: '+1 rep (next weight step is too big)' });
  // heavy barbell goes up
  assert.equal(E.nextTarget({ weight: 200, reps: 8 }, bar).weight, 205);
  // logged lighter -> progresses from what was actually done (90 -> 92.5, a 2.8% jump)
  assert.deepEqual([E.nextTarget({ weight: 90, reps: 8 }, mach).weight, E.nextTarget({ weight: 90, reps: 8 }, mach).reps], [92.5, 8]);
  // deload: 90%, two thirds reps
  assert.deepEqual(E.deloadTarget({ weight: 105, reps: 14 }, mach), { weight: 95, reps: 9 });
  assert.deepEqual(E.deloadTarget({ weight: 25, reps: 14 }, E.loadModel('Dumbbell', { ...LB, dumbbellStep: 2.5 })), { weight: 22.5, reps: 9 });
  assert.deepEqual(E.targetRange(100, mach), [90, 105]);
});
test('weight or reps, learned from John\'s RP history', () => {
  const cab = E.loadModel('Cable', { ...LB, cableStep: 2.5 });
  const nt = (w, r, m) => { const t = E.nextTarget({ weight: w, reps: r }, m); return [t.weight, t.reps]; };
  // RP week 2 day 1, 11-2026 meso
  assert.deepEqual(nt(185, 6, bar), [190, 6]); // bench
  assert.deepEqual(nt(210, 8, bar), [215, 8]); // squat
  assert.deepEqual(nt(240, 5, bar), [245, 5]); // deadlift
  assert.deepEqual(nt(35, 13, db), [35, 14]); // incline flye
  assert.deepEqual(nt(40, 15, E.loadModel('Cable', LB)), [40, 16]); // cable triceps
  assert.deepEqual(nt(35, 7, db), [35, 8]); // hammer curl
  // barbell goes up from 135 (5 lb is 3.7%), not at 130 (3.8%)
  assert.deepEqual(nt(135, 8, bar), [140, 8]);
  assert.deepEqual(nt(130, 8, bar), [130, 9]);
  // 2.5 lb steps: up from 70, 5 lb from 150 (2.5% rounds to the nearest step, ties up)
  assert.deepEqual(nt(65, 10, cab), [65, 11]);
  assert.deepEqual(nt(70, 10, cab), [72.5, 10]);
  assert.deepEqual(nt(140, 10, mach), [142.5, 10]);
  assert.deepEqual(nt(150, 10, mach), [155, 10]);
  assert.deepEqual(nt(420, 10, mach), [430, 10]);
  assert.deepEqual(nt(75, 10, db), [75, 11]); // dumbbells add reps
  // 4 reps or fewer adds a rep
  assert.deepEqual(nt(225, 4, bar), [225, 5]);
});
test('sets from check-ins (Appendix A)', () => {
  const d = (pump, workload, priority = 'grow', soreness) => E.setsDelta({ pump, workload, priority, soreness }).delta;
  assert.equal(d('low', 'easy'), 1);
  assert.equal(d('low', 'right'), 1);
  // emphasized muscles (learned from John's RP history): good pump + about right adds one, low pump adds two
  assert.equal(d('good', 'right', 'emphasize'), 1);
  assert.equal(d('great', 'right', 'emphasize'), 1);
  assert.equal(d('low', 'right', 'emphasize'), 2);
  assert.equal(d('low', 'easy', 'emphasize'), 2);
  assert.equal(d('good', 'pushed', 'emphasize'), 0);
  assert.equal(d('good', 'right', 'emphasize', 'sore'), 0);
  assert.equal(d('good', 'right'), 0);
  assert.equal(d('great', 'right'), 0);
  assert.equal(d('great', 'easy'), 0);
  assert.equal(d('great', 'pushed'), 0);
  assert.equal(d('good', 'pushed', 'grow'), -1);
  assert.equal(d('good', 'pushed', 'focus'), 0);
  assert.equal(d('low', 'too_much'), -1);
  assert.equal(d('great', 'too_much', 'focus'), -1);
  assert.equal(d('low', 'easy', 'maintain'), 0);
  assert.equal(d('low', 'too_much', 'maintain'), -1);
  assert.equal(d('low', 'easy', 'grow', 'sore'), 0);
  assert.deepEqual(E.applySetsDelta([2, 3], 1), [3, 3]);
  assert.deepEqual(E.applySetsDelta([2, 3], -1), [2, 2]);
  assert.deepEqual(E.applySetsDelta([1], -1), [1]);
  assert.deepEqual(E.applySetsDelta([4, 4], 1, 8), [4, 4]);
  assert.deepEqual(E.applySetsDelta([2, 2], 1), [3, 2]); // ties go to the first exercise
  assert.deepEqual(E.applySetsDelta([2, 2], 2), [3, 3]); // two sets spread one per exercise
  assert.deepEqual(E.applySetsDelta([3, 2], 2), [4, 3]);
  assert.deepEqual(E.applySetsDelta([2], 2), [4]);
  assert.deepEqual(E.applySetsDelta([4, 3], 2, 8), [4, 4]); // stops at the cap
});
test('trend compares weight and reps together', () => {
  assert.equal(E.trend({ weight: 185, reps: 8 }, { weight: 190, reps: 7 }, bar), 'flat'); assert.equal(E.trend({ weight: 185, reps: 8 }, { weight: 185, reps: 6 }, bar), 'down');
  assert.equal(E.trend({ weight: 185, reps: 8 }, { weight: 185, reps: 9 }, bar), 'up');
  assert.equal(E.trend({ weight: 185, reps: 8 }, { weight: 185, reps: 8 }, bar), 'flat');
});
test('suggested starting weights from history', () => {
  const now = Date.UTC(2026, 10, 24);
  const s = [{ date: now - 28 * 864e5, sets: [{ weight: 185, reps: 9, rir: 0 }, { weight: 185, reps: 8, rir: 0 }] }];
  const g = E.suggestFromHistory(s, { reps: 10, rir: 2, now, model: bar });
  // e1rm 240.5 -> 10 reps at 2 RIR = 240.5/1.4 = 171.8 -> floor 170
  assert.equal(g.weight, 170);
  const old = E.suggestFromHistory([{ ...s[0], date: now - 100 * 864e5 }], { reps: 10, rir: 2, now, model: bar });
  assert.equal(old.weight, 150); // 240.5*.9/1.4=154.6 -> 150
  const mid = E.suggestFromHistory([{ ...s[0], date: now - 50 * 864e5 }], { reps: 10, rir: 2, now, model: bar });
  assert.equal(mid.weight, 160); // 163.2 -> 160
  const sim = E.suggestFromSimilar({ e1rm: 240.5 }, 0.85, { reps: 10, rir: 2, model: bar });
  assert.equal(sim.weight, 135); // 240.5*.85*.95/1.4 = 138.7 -> 135
  assert.equal(sim.confidence, 'rough');
});
test('copy meso start', () => {
  assert.deepEqual(E.copyStart({ weight: 45, reps: 11 }, 0, 2, E.loadModel('Cable', LB)), { weight: 45, reps: 10 });
  const b = E.copyStart({ weight: 195, reps: 3 }, 0, 2, bar);
  assert.equal(b.reps, 5);
  assert.ok(b.weight < 195 && (b.weight - 45) % 5 === 0);
});
test('1RM ramp from 235 lb', () => {
  const r = E.ramp(235, bar);
  assert.deepEqual(r.map((x) => x.weight), [95, 140, 175, 200, 215, 235]);
  for (const x of r) assert.equal(Math.round(sum(45, x.plates) * 100) / 100, x.weight);
  assert.equal(r.at(-1).kind, 'attempt');
  for (let i = 1; i < r.length; i++) assert.ok(r[i].weight > r[i - 1].weight);
  // small max: first warm-up is the empty bar, no duplicate steps
  const s = E.ramp(95, bar);
  assert.equal(s[0].weight, 45);
  for (let i = 1; i < s.length; i++) assert.ok(s[i].weight > s[i - 1].weight);
  for (let m = 60; m <= 500; m += 5) {
    const rr = E.ramp(m, bar);
    for (const x of rr) assert.equal(Math.round(sum(45, x.plates) * 100) / 100, x.weight, `${m}: ${x.weight}`);
  }
  for (let m = 40; m <= 250; m += 2.5) {
    const rr = E.ramp(m, barKg);
    for (const x of rr) assert.equal(Math.round(sum(20, x.plates) * 100) / 100, x.weight);
  }
  assert.equal(E.nextAttempt(235, bar, 5), 245); // 240.9 -> ceil 245
  assert.equal(E.nextAttempt(100, bar, 5), 105);
});
test('timer', () => {
  const t = E.restState(1000, 1000 + 134000, 120);
  assert.deepEqual([t.elapsed, t.reached], [134, true]);
  assert.equal(E.clock(134), '2:14');
  assert.equal(E.clock(3725), '1:02:05');
  assert.equal(E.restState(null, 1, 1), null);
});

test('QA v1 fixes: deload always drops, ranges have width', () => {
  const s = E.DEFAULT_SETTINGS.lb; const dbm = E.loadModel('Dumbbell', s);
  assert.equal(E.deloadTarget({ weight: 15, reps: 12 }, dbm).weight, 15);
  for (const w of [25, 75, 125]) assert.ok(E.deloadTarget({ weight: w, reps: 12 }, dbm).weight < w, `deload ${w}`);
  const r = E.targetRange(20, dbm); assert.ok(r[0] < 20 && r[1] > 20);
  const k = E.targetRange(10, E.loadModel('Dumbbell', E.DEFAULT_SETTINGS.kg)); assert.ok(k[0] < 10 && k[1] > 10);
});

test('myo-reps totals do not count toward an estimated max', () => {
  const model = E.loadModel('barbell', E.DEFAULT_SETTINGS.lb);
  const v = E.expected1RM([{ date: 1, rir: 0, sets: [{ weight: 155, reps: 20, kind: 'myo' }, { weight: 205, reps: 6, kind: 'regular' }] }], model, null);
  assert.ok(v < 250, `got ${v}`);
});

test('repsAt rounds to the nearest rep at equal effort', () => {
  const db = E.loadModel('Dumbbell', LB);
  // 35 x 13 at 2 RIR is about 7.2 reps at 40
  assert.equal(E.repsAt({ weight: 35, reps: 13 }, 40, 2, db), 7);
  assert.equal(E.repsAt({ weight: 100, reps: 10 }, 100, 2, bar), 10);
  // 190 x 7 at 1 RIR is 6.03 reps at 195; 185 x 7 at 2 RIR is 5.97 at 190
  assert.equal(E.repsAt({ weight: 190, reps: 7 }, 195, 1, bar), 6);
  assert.equal(E.repsAt({ weight: 185, reps: 7 }, 190, 2, bar), 6);
  // lighter works the same way: 195 x 6 at 1 RIR is 7.03 at 190
  assert.equal(E.repsAt({ weight: 195, reps: 6 }, 190, 1, bar), 7);
});

test('effortReps: nearest rep, but still beats the same day last week', () => {
  const at = (reps, last) => E.effortReps({ weight: 190, reps }, 195, 1, bar, null, { feedback: true, last: { weight: 190, reps: last } });
  assert.deepEqual([at(7, 6), at(6, 5), at(6, 5)], [6, 5, 5]); // John's Monday bench, 12/26
  assert.equal(at(6, 6), 6, 'the plan only repeats last week: 195 x 5 would be weaker than 190 x 6');
});

test('exercise trend averages the logged sets against the same set numbers', () => {
  assert.equal(E.exerciseTrend([], bar), null);
  const up = E.exerciseTrend([[{ weight: 185, reps: 8 }, { weight: 185, reps: 9 }], [{ weight: 185, reps: 7 }, { weight: 185, reps: 7 }]], bar);
  assert.equal(up.dir, 'up'); assert.equal(up.sets, 2); assert.ok(up.pct >= 1);
  const down = E.exerciseTrend([[{ weight: 185, reps: 8 }, { weight: 185, reps: 6 }]], bar);
  assert.equal(down.dir, 'down'); assert.ok(down.pct < 0);
  assert.equal(E.exerciseTrend([[{ weight: 185, reps: 8 }, { weight: 185, reps: 8 }]], bar).dir, 'flat');
});

// ---------- feedback progression (12/6) ----------
const cable = E.loadModel('Cable', LB);
const gainOf = (a, b) => E.e1rm(b.weight, b.reps) / E.e1rm(a.weight, a.reps);
test('feedback load moves: A, B, C and the rep range', () => {
  assert.deepEqual(E.loadMove({ weight: 190, reps: 6 }, bar, { range: [5, 10] }), { weight: 195, reps: 6, move: 'A' });
  // dumbbells: 15 -> 20 is a 33% step, so +1 rep inside the range...
  assert.deepEqual(E.loadMove({ weight: 15, reps: 14 }, db, { range: [10, 20] }), { weight: 15, reps: 15, move: 'C' });
  // ...and at the top of the range the weight goes up, reps refit so the max still rises
  const top = E.loadMove({ weight: 15, reps: 20 }, db, { range: [10, 20] });
  assert.equal(top.weight, 20); assert.ok(top.reps < 20 && gainOf({ weight: 15, reps: 20 }, top) > 1);
  // B: a 4-6% step with one rep fewer, only when the max still rises
  const b = E.loadMove({ weight: 100, reps: 12 }, cable, { range: [8, 15] }); // 105 is a 5% step
  assert.deepEqual(b, { weight: 105, reps: 11, move: 'B' });
  // bigger takes two steps; smallest takes the least gain
  assert.deepEqual(E.loadMove({ weight: 190, reps: 6 }, bar, { range: [5, 10], size: 'bigger' }), { weight: 195, reps: 7, move: 'A' });
  assert.equal(E.loadMove({ weight: 55, reps: 13 }, cable, { range: [10, 20], size: 'smallest' }).move, 'C');
  // bodyweight only: reps
  assert.deepEqual(E.loadMove({ weight: null, reps: 10 }, E.loadModel('Bodyweight only', LB), {}), { weight: null, reps: 11, move: 'C' });
});
test('feedback: every load move beats the set it came from', () => {
  for (const [m, range] of [[bar, [5, 10]], [db, [10, 20]], [cable, [8, 15]], [mach, [8, 15]]]) {
    for (let w = 10; w <= 300; w += 7.5) for (let r = 3; r <= 22; r++) for (const size of ['normal', 'bigger', 'smallest']) {
      const did = { weight: E.roundLoad(w, m), reps: r };
      const t = E.loadMove(did, m, { range, size });
      assert.ok(gainOf(did, t) > 1, `${JSON.stringify(did)} ${size} -> ${JSON.stringify(t)}`);
    }
  }
});
test('feedback: which move per exercise', () => {
  const F = (o) => E.feedbackMove({ priority: 'grow', pump: 'good', workload: 'right', ...o });
  assert.equal(F({ joint: 'severe' }).load, 'F'); assert.equal(F({ joint: 'severe' }).sets, -1);
  assert.equal(F({ joint: 'moderate' }).load, 'hold'); assert.equal(F({ joint: 'moderate' }).swap, false);
  assert.equal(F({ joint: 'moderate', jointPrev: 'moderate' }).swap, true);
  assert.equal(F({ workload: 'too_much' }).load, 'E');
  assert.deepEqual([F({ missed: 2 }).load, F({ missed: 2 }).sets], ['E', -1]);
  assert.deepEqual([F({ missed: 2, priority: 'emphasize' }).load, F({ missed: 2, priority: 'emphasize' }).sets], ['E', 0]);
  assert.equal(F({ workload: 'pushed' }).load, 'E');
  assert.equal(F({ workload: 'pushed', priority: 'emphasize' }).load, 'smallest');
  assert.equal(F({ workload: 'easy' }).load, 'normal');
  assert.equal(F({ workload: 'easy', priority: 'emphasize' }).load, 'bigger');
  assert.equal(F({ beat: 2, priority: 'emphasize' }).load, 'bigger');
  assert.equal(F({}).load, 'normal');
});
test('feedback: sets per muscle', () => {
  const D = (o) => E.feedbackSetsDelta({ priority: 'grow', pump: 'good', workload: 'right', ...o }).delta;
  assert.equal(D({ pump: 'low' }), 1);
  assert.equal(D({ pump: 'low', priority: 'emphasize' }), 2);
  assert.equal(D({ priority: 'emphasize' }), 1);
  assert.equal(D({ priority: 'emphasize', strength: 'down' }), 0);
  assert.equal(D({ pump: 'low', strength: 'down' }), 0);
  assert.equal(D({}), 0);
  assert.equal(D({ workload: 'pushed' }), -1);
  assert.equal(D({ workload: 'pushed', pump: 'great' }), 0);
  assert.equal(D({ workload: 'pushed', priority: 'emphasize' }), 0);
  assert.equal(D({ workload: 'too_much' }), -1);
  assert.equal(D({ workload: 'too_much', priority: 'emphasize' }), 0);
  assert.equal(D({ pump: 'low', priority: 'maintain' }), 0);
  assert.equal(D({ pump: 'low', soreness: 'sore' }), 0);
});
test('feedback: E, hold and back off', () => {
  const dids = [{ weight: 190, reps: 6 }, { weight: 190, reps: 6 }, null];
  assert.deepEqual(E.applyMove('E', dids, bar).map((t) => t && [t.weight, t.reps]), [[190, 7], [190, 6], null]);
  assert.deepEqual(E.applyMove('hold', dids, bar).map((t) => t && [t.weight, t.reps]), [[190, 6], [190, 6], null]);
  const f = E.applyMove('F', dids, bar)[0];
  assert.ok(f.weight <= 171 && f.weight >= 165, `F -> ${f.weight}`);
});
test('feedback: changing the weight keeps the effort and still beats last week', () => {
  // classic rules unchanged
  assert.equal(E.effortReps({ weight: 195, reps: 6 }, 185, 1, bar, null), E.repsAt({ weight: 195, reps: 6 }, 185, 1, bar));
  // must beat last week's 185 x 9
  assert.equal(E.effortReps({ weight: 195, reps: 6 }, 185, 1, bar, null, { feedback: true, last: { weight: 185, reps: 9 } }), 10);
  // a big drop blends Epley with Brzycki (fewer reps than Epley alone at high reps)
  const ep = E.repsAt({ weight: 195, reps: 6 }, 135, 1, bar);
  const bl = E.effortReps({ weight: 195, reps: 6 }, 135, 1, bar, null, { feedback: true });
  assert.ok(bl < ep && bl >= 15, `${bl} vs ${ep}`);
  assert.equal(E.weightForReps({ weight: 195, reps: 6 }, 6, 1, bar), 195);
});
test('feedback: back off is about 10%, to the nearest loadable weight below', () => {
  const ez = E.applyMove('F', [{ weight: 60, reps: 10 }], bar)[0];
  assert.equal(ez.weight, 55);
});

// ---------- form and range of motion (12/9) ----------
test('form: sloppy sets count one rep fewer, short or sloppy reps count as 0 RIR', () => {
  assert.equal(E.creditedReps(8, 'sloppy'), 7);
  assert.equal(E.creditedReps(1, 'sloppy'), 1);
  assert.equal(E.creditedReps(8, 'some'), 8);
  assert.equal(E.creditedReps(8, null), 8);
  assert.equal(E.formRir(2, 'clean'), 2); assert.equal(E.formRir(2, 'some'), 0); assert.equal(E.formRir(2, 'sloppy'), 0); assert.equal(E.formRir(2, null), 2);
});
test('form: arrows count sloppy reps one fewer and break ties by form', () => {
  const bar = E.loadModel('Barbell');
  // John's example: 185 x 8 sloppy last meso, 185 x 8 clean now = up (sloppy side counts as 7)
  assert.equal(E.trend({ weight: 185, reps: 8, form: 'sloppy' }, { weight: 185, reps: 8, form: 'clean' }, bar), 'up');
  // some short reps last time: numbers tie, form breaks it
  assert.equal(E.trend({ weight: 185, reps: 8, form: 'some' }, { weight: 185, reps: 8, form: 'clean' }, bar), 'up');
  assert.equal(E.trend({ weight: 185, reps: 8, form: 'clean' }, { weight: 185, reps: 8, form: 'some' }, bar), 'down');
  // no answer on one side (old or imported history): no tie-break
  assert.equal(E.trend({ weight: 185, reps: 8 }, { weight: 185, reps: 8, form: 'clean' }, bar), 'flat');
  assert.equal(E.trend({ weight: 185, reps: 8, form: 'clean' }, { weight: 185, reps: 8, form: 'clean' }, bar), 'flat');
  // bigger changes still decide on their own: 2 more reps but sloppier is still up
  assert.equal(E.trend({ weight: 185, reps: 6, form: 'clean' }, { weight: 185, reps: 8, form: 'some' }, bar), 'up');
  const t = E.exerciseTrend([[{ weight: 185, reps: 8, form: 'some' }, { weight: 185, reps: 8, form: 'clean' }]], bar);
  assert.equal(t.dir, 'up'); assert.equal(t.form, true);
  const t2 = E.exerciseTrend([[{ weight: 185, reps: 6, form: 'some' }, { weight: 185, reps: 8, form: 'clean' }]], bar);
  assert.equal(t2.dir, 'up'); assert.equal(t2.form, false);
});
test('form: feedback moves (clean unchanged, some or sloppy = clean-up week, sloppy twice = back off)', () => {
  const base = { priority: 'emphasize', pump: 'good', workload: 'right' };
  assert.equal(E.feedbackMove({ ...base, form: 'clean' }).load, E.feedbackMove(base).load);
  const some = E.feedbackMove({ ...base, beat: 3, form: 'some' });
  assert.equal(some.load, 'repeat'); assert.ok(some.noAdd); assert.match(some.why, /Clean-up week: some reps short/);
  assert.equal(E.feedbackMove({ ...base, missed: 2, form: 'some' }).load, 'repeat', 'repeat even after a miss');
  assert.equal(E.feedbackMove({ priority: 'grow', pump: 'good', workload: 'right', missed: 2, form: 'some' }).sets, -1, 'keeps a set cut');
  for (const [f, fp] of [['some', 'some'], ['some', 'sloppy'], ['sloppy', 'some']]) assert.equal(E.feedbackMove({ ...base, form: f, formPrev: fp }).load, 'back', `${fp} then ${f}: back off`);
  assert.equal(E.feedbackMove({ ...base, form: 'some', formPrev: 'clean' }).load, 'repeat');
  assert.deepEqual(E.applyMove('back', [{ weight: 45, reps: 10 }], E.loadModel('Barbell')), [{ weight: 45, reps: 9, move: 'back' }], 'empty bar: a rep comes off');
  assert.equal(E.feedbackMove({ ...base, form: 'clean', formPrev: 'sloppy' }).load, E.feedbackMove(base).load, 'clean after slipping progresses as usual');
  const sl = E.feedbackMove({ ...base, form: 'sloppy' });
  assert.equal(sl.load, 'repeat'); assert.ok(sl.noAdd); assert.match(sl.why, /Clean-up week/);
  const back = E.feedbackMove({ ...base, form: 'sloppy', formPrev: 'sloppy' });
  assert.equal(back.load, 'back'); assert.ok(back.formSwap); assert.ok(!back.swap, 'not a joint flag');
  // joint pain still wins
  assert.equal(E.feedbackMove({ ...base, joint: 'severe', form: 'sloppy' }).load, 'F');
  assert.equal(E.feedbackMove({ ...base, joint: 'moderate', form: 'some' }).load, 'hold');
  const bar = E.loadModel('Barbell'); const db = E.loadModel('Dumbbell');
  assert.deepEqual(E.applyMove('repeat', [{ weight: 185, reps: 8 }, null], bar), [{ weight: 185, reps: 8, move: 'repeat' }, null]);
  assert.deepEqual(E.applyMove('C', [{ weight: 185, reps: 8 }], bar), [{ weight: 185, reps: 9, move: 'C' }]);
  assert.deepEqual(E.applyMove('back', [{ weight: 185, reps: 8 }], bar), [{ weight: 180, reps: 8, move: 'back' }]);
  assert.deepEqual(E.applyMove('back', [{ weight: 50, reps: 10 }], db), [{ weight: 45, reps: 10, move: 'back' }]);
  assert.deepEqual(E.applyMove('back', [{ weight: null, reps: 10 }], E.loadModel('Bodyweight only')), [{ weight: null, reps: 9, move: 'back' }]);
});
test('form: history estimates count sloppy reps one fewer at 0 RIR', () => {
  const m = E.loadModel('Machine');
  const clean = E.historyMax([{ date: 1, sets: [{ weight: 100, reps: 10, rir: 2, form: 'clean' }] }], m).e1rm;
  const sloppy = E.historyMax([{ date: 1, sets: [{ weight: 100, reps: 10, rir: 2, form: 'sloppy' }] }], m).e1rm;
  assert.ok(Math.abs(clean - E.e1rm(100, 12)) < 1e-9);
  assert.ok(Math.abs(sloppy - E.e1rm(100, 9)) < 1e-9);
});
test('form: sloppy keeps a set cut for too much work', () => {
  assert.equal(E.feedbackMove({ priority: 'grow', pump: 'good', workload: 'right', missed: 2, form: 'sloppy' }).sets, -1);
  assert.equal(E.feedbackMove({ priority: 'grow', pump: 'low', workload: 'right', form: 'sloppy' }).sets, 0);
});

test('copy meso: 5-rep refit rounds to the nearest step (John 12/20)', () => {
  // 195x5 at 0 RIR -> e1RM 227.5 -> 5 reps at 2 RIR = 184.5 -> 185 (was floored to 180)
  assert.deepEqual(E.copyStart({ weight: 195, reps: 5 }, 0, 2, bar), { weight: 185, reps: 5 });
});
test('new meso week 1 anchor: decisions', () => {
  const d = (o) => E.anchorDecision(o).move;
  assert.equal(d({ dir: 'up' }), 'up');
  assert.equal(d({ dir: 'flat' }), 'small');
  assert.equal(d({ dir: 'down' }), 'hold');
  assert.equal(d({ dir: 'flat', prevDir: 'down' }), 'stalled');
  assert.equal(d({ dir: 'down', prevDir: 'flat' }), 'stalled');
  assert.equal(d({ dir: 'up', prevDir: 'flat' }), 'up');
  assert.equal(d({ dir: 'flat', prevDir: 'up' }), 'small');
  assert.equal(d({ dir: 'up', form: 'some' }), 'small');
  assert.equal(d({ dir: 'up', workload: 'pushed' }), 'up'); // workload only affects sets
  assert.equal(d({ dir: 'up', workload: 'too_much' }), 'up');
  assert.equal(d({ dir: 'up', form: 'sloppy' }), 'hold');
  assert.equal(d({ dir: 'up', joint: 'moderate' }), 'hold');
  assert.equal(E.anchorDecision({ dir: 'up', joint: 'moderate' }).swap, false);
  assert.equal(E.anchorDecision({ dir: 'up', joint: 'moderate', jointPrev: 'severe' }).swap, true);
  assert.equal(d({ dir: 'up', joint: 'severe' }), 'lighter');
});
test('new meso week 1 anchor: targets', () => {
  const peak = E.e1rm(195, 6, 0); // 234
  // up: 185x6 -> one weight step, same reps, if the peak supports it at 2 RIR (190x6@2 = 240.7 > 234: no)
  assert.deepEqual(E.anchorTarget('up', { weight: 185, reps: 6 }, { peakE: peak, model: bar, rir: 2 }), { weight: 185, reps: 6, first: 7, step: 'small' });
  const high = E.e1rm(205, 6, 0); // 246
  assert.deepEqual(E.anchorTarget('up', { weight: 185, reps: 6 }, { peakE: high, model: bar, rir: 2 }), { weight: 190, reps: 6, step: 'A' });
  assert.deepEqual(E.anchorTarget('small', { weight: 185, reps: 6 }, { model: bar }), { weight: 185, reps: 6, first: 7, step: 'small' });
  // hold: the lower of week 1 and what the peak supports (195x5@0 = 227.5 -> 6 reps @2 = 179.6 -> 180)
  assert.deepEqual(E.anchorTarget('hold', { weight: 185, reps: 6 }, { peakE: E.e1rm(195, 5, 0), model: bar, rir: 2 }), { weight: 180, reps: 6, step: 'hold' });
  assert.deepEqual(E.anchorTarget('stalled', { weight: 185, reps: 6 }, { peakE: E.e1rm(195, 5, 0), model: bar, rir: 2 }), { weight: 185, reps: 6, step: 'stalled' });
  const l = E.anchorTarget('lighter', { weight: 185, reps: 6 }, { model: bar });
  assert.ok(l.weight < 185 && l.reps === 6);
  // no load: reps only
  assert.deepEqual(E.anchorTarget('up', { weight: null, reps: 10 }, { model: E.loadModel('Bodyweight only', LB) }), { weight: null, reps: 11, step: 'C' });
});
