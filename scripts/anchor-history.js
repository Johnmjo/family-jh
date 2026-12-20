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
const cnt = { dir: {}, move: {}, n: 0 };
const inc = (o, k) => { o[k] = (o[k] || 0) + 1; };
for (const m of mesos) {
  for (const id of exIds(m)) {
    const e = S.exercise(user, id); const model = E.loadModel(e.equipment, s);
    const a = S.anchorDirection(user, m, id, model, null, starts);
    if (!a) continue;
    cnt.n++; inc(cnt.dir, a.dir);
    inc(cnt.move, E.anchorDecision({ dir: a.dir, prevDir: a.prevDir, form: a.peak.form, joint: a.peak.joint, workload: a.peak.workload }).move);
  }
}
console.log(JSON.stringify(cnt));
