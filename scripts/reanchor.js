'use strict';
// One-off: rebuild the week 1 targets of a meso that was copied before the week 1 anchor existed,
// from the automatic copy of its source meso. Only workouts with nothing logged are touched.
// node scripts/reanchor.js <mesoId> [--write]   (dry run without --write)
const { db } = require('../server/db');
const S = require('../server/store');
const E = require('../server/engine');
const id = Number(process.argv[2]); const write = process.argv.includes('--write');
const m = db.prepare('SELECT * FROM mesos WHERE id=?').get(id);
const src = m && JSON.parse(m.source || '{}').copiedFrom;
if (!m || !src) { console.error('meso not found or not a copy'); process.exit(1); }
const user = db.prepare('SELECT * FROM users WHERE id=?').get(m.user_id);
const s = S.settingsOf(user);
const p = S.copyPreview(user, src);
const days = db.prepare('SELECT * FROM meso_days WHERE meso_id=? ORDER BY pos').all(id);
const run = db.transaction(() => {
  days.forEach((d, i) => {
    const w = db.prepare('SELECT * FROM workouts WHERE meso_id=? AND day_id=? AND week=1').get(id, d.id);
    const pd = p.days[i];
    if (!w || !pd) return;
    const logged = db.prepare('SELECT COUNT(*) n FROM sets s JOIN wex x ON x.id=s.wex_id WHERE x.workout_id=? AND (s.done=1 OR s.skipped=1)').get(w.id).n;
    if (logged || w.started_at || w.status !== 'pending') { console.log(`${d.label}: started, left alone`); return; }
    for (const x of db.prepare('SELECT * FROM wex WHERE workout_id=? AND removed=0 ORDER BY pos').all(w.id)) {
      const sl = pd.slots.find((q) => q.exercise_id === x.exercise_id && q.muscle === x.muscle) || pd.slots.find((q) => q.exercise_id === x.exercise_id);
      if (!sl || !sl.start || !sl.start.reps) continue;
      const e = S.exercise(user, x.exercise_id); const model = E.loadModel(e.equipment, s);
      const old = db.prepare('SELECT * FROM sets WHERE wex_id=? ORDER BY pos').all(x.id);
      const weight = model.kind === 'none' ? null : sl.start.weight;
      const count = Math.max(old.length, sl.sets); // never takes a set away that the copy gave
      const reps = (k) => (k === 0 && sl.start.first ? sl.start.first : sl.start.reps);
      console.log(`${d.label} ${e.name}: ${old.map((t) => `${t.target_weight}x${t.target_reps}`).join(',')} -> ${Array.from({ length: count }, (_, k) => `${weight}x${reps(k)}`).join(',')} [${sl.start.label}]`);
      if (!write) continue;
      const range = weight != null ? E.targetRange(weight, model) : null;
      db.prepare('DELETE FROM sets WHERE wex_id=?').run(x.id);
      const ins = db.prepare("INSERT INTO sets(wex_id,pos,kind,target_weight,target_reps,range_low,range_high) VALUES(?,?,'regular',?,?,?,?)");
      for (let k = 0; k < count; k++) ins.run(x.id, k, weight, reps(k), range ? range[0] : null, range ? range[1] : null);
      db.prepare('UPDATE wex SET suggestion=? WHERE id=?').run(JSON.stringify({ label: sl.start.label, text: sl.start.text, weight, reps: sl.start.reps }), x.id);
      if (sl.start.jointSwap) db.prepare("UPDATE wex SET joint_pain='flagged' WHERE id=?").run(x.id);
    }
  });
  if (write) db.prepare('UPDATE mesos SET source=? WHERE id=?').run(JSON.stringify({ copiedFrom: src, anchor: true, reanchored: Date.now() }), id);
});
run();
console.log(write ? 'WRITTEN' : 'dry run (add --write)');
