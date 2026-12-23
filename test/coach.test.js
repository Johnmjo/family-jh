'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os'); const fs = require('fs'); const path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-coach-'));
process.env.ADMIN_EMAILS = 'John@example.com';
process.env.DEV_USER_EMAIL = 'john@example.com';
delete process.env.CF_ACCESS_TEAM_DOMAIN; delete process.env.CF_ACCESS_AUD;
const { app } = require('../server/index');
const { db } = require('../server/db');
const S = require('../server/store');
const { ensureMember } = require('../server/auth');

const john = ensureMember('john@example.com'); const kacey = ensureMember('kacey@example.com'); const kid = ensureMember('kid@example.com');
const ex = db.prepare("SELECT id FROM exercises WHERE name='Machine Chest Press'").get().id;
const mk = (u) => S.createMeso(u, { name: `${u.name} meso`, weeks: 4, days: [{ label: 'A', slots: [{ exercise_id: ex, sets: 2, start: { weight: 50, reps: 10 } }] }] });
const km = mk(kacey); const jm = mk(john);
let base; let server;
test.before(() => new Promise((ok) => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}/api/`; ok(); }); }));
test.after(() => server.close());
const call = async (as, method, url, { body, coachFor } = {}) => {
  const res = await fetch(base + url, { method, headers: { 'X-Dev-User': as, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(coachFor !== undefined ? { 'X-Coach-For': String(coachFor) } : {}) }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
};
const J = 'john@example.com'; const K = 'kacey@example.com';
const asCoach = (method, url, body) => call(J, method, url, { body, coachFor: kacey.id });

test('only the admin can coach', async () => {
  const r = await asCoach('GET', 'home');
  assert.equal(r.status, 200); assert.equal(r.data.user.id, kacey.id);
  assert.equal((await call('kid@example.com', 'GET', 'home', { coachFor: kacey.id })).status, 403);
  assert.equal((await call(K, 'GET', 'home', { coachFor: john.id })).data.code, 'coach_off');
  for (const id of ['junk', '', 999, john.id]) assert.equal((await call(J, 'GET', 'home', { coachFor: id })).status, 403);
  const mine = (await call(J, 'GET', 'home')).data.coach;
  assert.deepEqual([mine.admin, mine.adminSees, mine.athletes.map((a) => a.id)], [true, false, [kacey.id, kid.id]]);
  assert.deepEqual((await call(K, 'GET', 'home')).data.coach, { admin: false, adminSees: true, athletes: [] });
});

test('a coach adjusts the athlete\'s workout, not their own', async () => {
  const { nextId } = (await asCoach('GET', `mesos/${km}`)).data;
  const w = (await asCoach('GET', `workouts/${nextId}`)).data;
  const x = w.exercises[0];
  assert.equal((await asCoach('PUT', `sets/${x.sets[0].id}`, { weight: 60 })).status, 200);
  assert.equal((await asCoach('POST', `wex/${x.id}/action`, { action: 'addSet' })).status, 200);
  const seen = (await call(K, 'GET', `workouts/${nextId}`)).data.exercises[0];
  assert.equal(seen.sets[0].weight, 60); assert.equal(seen.sets.length, 3);
  // without coach mode the athlete's workout stays closed, and in it the coach's own is closed
  assert.equal((await call(J, 'GET', `workouts/${nextId}`)).status, 404);
  assert.equal((await asCoach('GET', `mesos/${jm}`)).status, 404);
});

test('private things stay out of reach in coach mode', async () => {
  const next = (await asCoach('GET', `mesos/${km}`)).data.nextId;
  for (const [m, u, b] of [
    ['GET', 'settings'], ['GET', 'export'], ['PUT', 'settings', { theme: 'light' }],
    ['POST', 'delete-my-data', { confirm: 'DELETE' }], ['POST', 'mesos', { name: 'x' }], ['POST', 'import/rp', { data: {} }], ['DELETE', `exercises/${ex}`],
    ['POST', `mesos/${km}/action`, { action: 'delete', confirm: 'delete' }], ['POST', `mesos/${km}/action`, { action: 'end' }], ['POST', `workouts/${next}/action`, { action: 'reset' }],
  ]) assert.equal((await asCoach(m, u, b)).status, 403, `${m} ${u}`);
  assert.equal((await call(K, 'GET', 'mesos')).data.length, 1);
});
