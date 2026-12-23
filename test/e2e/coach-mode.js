// Browser walk-through of coach mode (run by hand; needs Playwright).
// Usage: export DATA_DIR=./data-local; node test/seed.js kacey@example.com && node test/seed.js john@example.com
//        ADMIN_EMAILS=john@example.com DEV_USER_EMAIL=john@example.com BASE_PATH=/jh node server/index.js, then: node test/e2e/coach-mode.js [screenshotDir]
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const OUT = process.argv[2] || null; const URL0 = 'http://localhost:8086/jh/';
(async () => {
  const b = await chromium.launch();
  const open = async (email) => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, extraHTTPHeaders: { 'X-Dev-User': email } });
    const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', (e) => { console.log('PAGEERR', e.message); process.exitCode = 1; }); return p;
  };
  const shot = (p, n) => (OUT ? p.screenshot({ path: `${OUT}/${n}.png` }) : null);
  const k = await open('kacey@example.com'); const j = await open('john@example.com');
  await k.goto(`${URL0}settings`); await k.waitForSelector('#name');
  assert.match(await k.innerText('#app'), /your training is private to you and admin/); assert.equal(await k.$('[data-coach]'), null);
  await shot(k, 'kacey-settings');
  await k.goto(URL0); await k.waitForSelector('.ex.open');
  // John opens Kacey's app
  await j.goto(`${URL0}settings`); await j.waitForSelector('[data-coach]'); await j.evaluate(() => document.querySelector('[data-coach]').scrollIntoView({ block: 'center' })); await shot(j, 'john-settings');
  await j.click('[data-coach]'); await j.waitForSelector('.coachbar:not([hidden])'); await j.waitForSelector('.ex.open');
  assert.match(await j.innerText('.coachbar'), /Coaching Kacey/);
  assert.equal(new URL(j.url()).pathname, new URL(k.url()).pathname);
  assert.equal((await j.innerText('#tabs')).includes('New'), false);
  await shot(j, 'coach-today');
  // John changes a weight; Kacey's open app picks it up when they come back to it
  const cell = '.set:has([data-log]) [data-field="w"]';
  const id = await j.getAttribute(cell, 'data-edit');
  await j.click(cell); await j.waitForTimeout(300);
  await j.keyboard.press('Control+A'); await j.keyboard.type('77.5'); await j.keyboard.press('Enter'); await j.waitForTimeout(900);
  await shot(j, 'coach-changed');
  assert.match(await j.innerText(`[data-edit="${id}"][data-field="w"]`), /77\.5/);
  await k.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await k.waitForTimeout(900);
  assert.match(await k.innerText(`[data-edit="${id}"][data-field="w"]`), /77\.5/);
  // a set logged with no signal, sent after leaving coach mode, still lands on Kacey's workout
  await j.click('#wmenu'); await j.waitForSelector('.menu'); assert.doesNotMatch(await j.innerText('.menu'), /Reset workout|End meso/); await j.keyboard.press('Escape');
  await j.context().setOffline(true);
  await j.evaluate(async (sid) => { const m = await import(document.querySelector('script[type=module]').src.replace('app.js', 'ui.js')); await m.api.queued('PUT', `sets/${sid}`, { weight: 80, reps: 9 }); }, id);
  await j.context().setOffline(false);
  await j.click('.coachbar button'); await j.waitForSelector('.ex.open'); await j.waitForTimeout(1200);
  assert.equal(await j.isVisible('.coachbar'), false);
  assert.notEqual(new URL(j.url()).pathname, new URL(k.url()).pathname);
  await k.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await k.waitForTimeout(900);
  assert.match(await k.innerText(`[data-edit="${id}"][data-field="w"]`), /80/);
  // every other screen opens in coach mode; settings and new meso don't
  await j.goto(`${URL0}settings`); await j.click('[data-coach]'); await j.waitForSelector('.ex.open');
  for (const [p, want] of [['meso', 'Current meso'], ['mesos', 'Mesocycles'], ['progress', 'Progress'], ['exercises', 'Exercises']]) {
    await j.goto(URL0 + p); await j.waitForFunction((w) => document.querySelector('#app').innerText.toLowerCase().includes(w.toLowerCase()), want);
    assert.equal(await j.isVisible('main a[href="new"]'), false); await shot(j, `coach-${p}`);
  }
  for (const p of ['settings', 'new']) { await j.goto(URL0 + p); await j.waitForSelector('.ex.open'); assert.match(j.url(), /workout/); }
  // the family Home button ends coach mode; Back to a page of theirs lands on your own workout
  const theirs = j.url();
  await j.route('https://johnjonesfam.com/**', (r) => r.fulfill({ body: 'hub', contentType: 'text/html' }));
  await j.click('.family-bar__home'); await j.waitForURL('https://johnjonesfam.com/'); await j.goto(theirs); await j.waitForSelector('.ex.open');
  assert.equal(await j.isVisible('.coachbar'), false); assert.notEqual(j.url(), theirs);
  console.log('coach mode walk-through passed');
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
