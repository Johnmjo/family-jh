'use strict';
// Read-only report: what a copy of a meso gives for week 1, automatic (anchor) vs carry-over from a
// week. Run on a COPY of the database: DATA_DIR=/tmp/copy node scripts/anchor-preview.js <mesoId> [week]
const { db } = require('../server/db');
const S = require('../server/store');
const id = Number(process.argv[2]);
const m = db.prepare('SELECT * FROM mesos WHERE id=?').get(id);
if (!m) { console.error('no meso', id); process.exit(1); }
const user = db.prepare('SELECT * FROM users WHERE id=?').get(m.user_id);
const auto = S.copyPreview(user, id);
const carry = S.copyPreview(user, id, process.argv[3] || auto.suggestedWeek);
const f = (st) => (!st || !st.reps ? '—' : `${st.weight != null ? `${st.weight}x` : ''}${st.first && st.first !== st.reps ? `${st.first}/${st.reps}` : st.reps}`);
console.log(`# ${m.name} -> new week 1 (carry-over from week ${carry.week} vs automatic)`);
auto.days.forEach((d, i) => {
  console.log(`## ${d.label}`);
  d.slots.forEach((sl, k) => {
    const c = carry.days[i].slots[k];
    console.log(`| ${sl.exercise} | ${f(c && c.start)} | ${f(sl.start)} | ${sl.start && sl.start.badge ? sl.start.badge.toUpperCase() : (sl.start ? sl.start.label : 'new')} | ${c ? c.sets : ''}->${sl.sets} | ${sl.start ? sl.start.text : ''} |`);
  });
});
