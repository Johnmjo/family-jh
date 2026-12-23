'use strict';
// Coach mode: the admin (ADMIN_EMAILS) opens JH as another family member to see and adjust their training.
// Settings tells everyone else their training is "private to you and admin". The browser sends X-Coach-For: <athlete id>; everything after this runs as the athlete.
const { db } = require('./db');

const ADMINS = (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const isAdmin = (user) => ADMINS.includes(user.email.toLowerCase());

// Everything a coach can reach. Anything not listed (settings, export, import, deleting data, building mesos) stays private.
const READ = [/^\/home$/, /^\/exercises(\/\d+(\/(similar|suggest|max|ramp))?)?$/, /^\/mesos(\/\d+(\/summary)?)?$/, /^\/workouts\/\d+$/, /^\/progress$/];
const WRITE = [/^\/workouts\/\d+\/(action|exercises|checkin)$/, /^\/checkins\/\d+\/soreness$/, /^\/sets\/\d+(\/action)?$/, /^\/wex\/\d+\/action$/,
  /^\/exercises$/, /^\/exercises\/\d+\/notes$/, /^\/notes\/\d+$/, /^\/mesos\/\d+\/action$/];
const MESO_ACTIONS = ['rename', 'priorities', 'note', 'addWeek', 'removeWeek'];
const hits = (list, p) => list.some((re) => re.test(p));
function permitted(method, path, body) {
  if (method === 'GET' || method === 'HEAD') return hits(READ, path);
  if (method === 'DELETE') return /^\/notes\/\d+$/.test(path);
  if (!hits(WRITE, path)) return false;
  const action = body && body.action;
  if (path.startsWith('/mesos/')) return MESO_ACTIONS.includes(action);
  if (path.startsWith('/workouts/') && action === 'reset') return false; // clears what they logged
  return true;
}

// Mounted on /api after sign-in and body parsing
function coachMode(req, res, next) {
  const id = req.get('X-Coach-For');
  if (id === undefined) return next();
  const athlete = isAdmin(req.member) && db.prepare('SELECT * FROM users WHERE id=? AND id<>?').get(Number(id) || 0, req.member.id);
  if (!athlete) return res.status(403).json({ error: 'Coach mode is not available for this person', code: 'coach_off' });
  if (!permitted(req.method, req.path, req.body)) return res.status(403).json({ error: 'Not available in coach mode' });
  req.coach = req.member;
  req.member = athlete;
  next();
}

// What the app needs to know: am I the admin, who can I coach, and can an admin see my training
function coachInfo(user) {
  const admin = isAdmin(user);
  return {
    admin, adminSees: ADMINS.some((a) => a !== user.email.toLowerCase()),
    athletes: admin ? db.prepare('SELECT id, name, color FROM users WHERE id<>? ORDER BY name').all(user.id) : [],
  };
}

module.exports = { coachMode, coachInfo };
