'use strict';
// Read-only: how often each "did it progress" signal says up/flat/down across a user's mesos.
// DATA_DIR=/tmp/copy node scripts/anchor-history.js <mesoId> (that meso's owner)
const { db } = require('../server/db');
const S = require('../server/store');
const E = require('../server/engine');
const user = db.prepare('SELECT u.* FROM users u JOIN mesos m ON m.user_id=u.id WHERE m.id=?').get(Number(process.argv[2]));
const s = S.settingsOf(user);
const starts = S.mesoStarts(user);
const mesos = db.prepare('SELECT * FROM mesos WHERE user_id=?').all(user.id).sort((a, b) => (starts.get(a.id) ?? a.created_at) - (starts.get(b.id) ?? b.created_at));
const exIds = (m) => db.prepare('SELECT DISTINCT x.exercise_id id FROM wex x JOIN workouts w ON w.id=x.workout_id WHERE w.meso_id=?').all(m.id).map((r) => r.id);
const dirOf = (a, b) => (b > a * 1.005 ? 'up' : b < a * 0.995 ? 'down' : 'flat');
const cnt = { rir: {}, raw: {}, mm: {}, stalledRir: 0, stalledMm: 0, n: 0, nmm: 0 };
const last = new Map(); // exercise -> previous meso's {peakE0, dirRir, dirMm}
const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
for (const m of mesos) {
  for (const id of exIds(m)) {
    const e = S.exercise(user, id); const model = E.loadModel(e.equipment, s);
    const st = S.mesoStrength(user, m, id, model, null);
    if (!st) continue;
    cnt.n++;
    const rirs = JSON.parse(m.rirs);
    const raw = dirOf(E.e1rm(E.effectiveLoad(st.start.weight, model, null) || st.start.reps, st.start.reps), E.e1rm(E.effectiveLoad(st.peak.weight, model, null) || st.peak.reps, st.peak.reps));
    inc(cnt.rir, st.dir); inc(cnt.raw, raw);
    const p = last.get(id);
    let mm = null;
    if (p) { mm = dirOf(p.peakE, st.peak.e); inc(cnt.mm, mm); cnt.nmm++; }
    const ng = (d) => d === 'flat' || d === 'down';
    if (p && ng(st.dir) && ng(p.dir)) cnt.stalledRir++;
    if (p && mm && p.mm && ng(mm) && ng(p.mm)) cnt.stalledMm++;
    last.set(id, { peakE: st.peak.e, dir: st.dir, mm });
    void rirs;
  }
}
console.log(JSON.stringify(cnt));
