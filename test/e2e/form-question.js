// Browser walk-through of the form and range of motion question (run by hand; needs Playwright).
// Usage: DATA_DIR=./data-local node test/seed.js && DATA_DIR=./data-local DEV_USER_EMAIL=you@example.com BASE_PATH=/jh node server/index.js
//        then: node test/e2e/form-question.js [workoutId=14] [screenshotDir]
const { chromium } = require('playwright');
const WID = Number(process.argv[2] || 14); const OUT = process.argv[3] || null;
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  p.on('pageerror', (e) => console.log('PAGEERR', e.message));
  await p.goto(`http://localhost:8086/jh/workout/${WID}`); await p.waitForTimeout(1200);
  const api = async () => p.evaluate(async (id) => (await fetch(`/jh/api/workouts/${id}`)).json(), WID);
  const sheet = async () => { const s = await p.$('.sheet'); return s ? (await s.innerText()).replace(/\s+/g, ' ') : null; };
  const settle = async () => {
    await p.waitForTimeout(700);
    for (let i = 0; i < 3; i++) {
      const t = await sheet();
      if (t && !(await p.$('.sheet .fb')) && (await p.$('.sheet [data-sv]'))) { await p.click('.sheet [data-sv]'); await p.waitForTimeout(700); }
      else if (t && (await p.$('.sheet #er'))) { await p.fill('.sheet #er', '10'); const ew = await p.$('.sheet #ew'); if (ew && !(await ew.inputValue())) await p.fill('.sheet #ew', '40'); await p.click('.sheet [data-logit]'); await p.waitForTimeout(900); }
    }
  };
  let w = await api();
  const x = w.exercises[0];
  console.log('exercise:', x.exercise.name, 'sets', x.sets.map((s) => s.id));
  for (const s of x.sets.filter((q) => !q.done && q.kind !== 'warmup')) {
    if (!(await p.$(`[data-log="${s.id}"]`))) { await p.click(`[data-toggle="${x.id}"]`); await p.waitForTimeout(300); }
    await p.click(`[data-log="${s.id}"]`, { timeout: 4000 }); await settle();
  }
  console.log('feedback sheet open:', !!(await p.$('.sheet .fb')));
  console.log('form tiles:', await p.$$eval('.sheet .fb-form button', (e) => e.map((b) => `${b.innerText}${b.classList.contains('on') ? ' [on]' : ''}`)));
  const before = await p.$eval('.sheet [data-fbsave]', (e) => e.disabled);
  // answer everything but form: Save must stay locked until form is picked (nothing starts selected)
  for (const g of await p.$$('.sheet .fb-tiles:not(.fb-form)')) await (await g.$('button:nth-child(1)')).click();
  console.log('form preselected:', await p.$$eval('.sheet .fb-form button.on', (e) => e.length), '| save disabled before / after other answers:', before, await p.$eval('.sheet [data-fbsave]', (e) => e.disabled));
  await p.click(`.sheet .fb-form[data-k="f${x.id}"] [data-v="some"]`);
  console.log('save disabled after form:', await p.$eval('.sheet [data-fbsave]', (e) => e.disabled));
  if (OUT) await p.screenshot({ path: `${OUT}/form-sheet.png` });
  await p.click('.sheet [data-fbsave]'); await p.waitForTimeout(1200);
  w = await api();
  console.log('saved form_answer:', w.exercises[0].form_answer, '| joint:', w.exercises[0].joint_answer);
  const line = await p.$$eval('.fb-done', (e) => e.map((b) => b.innerText.replace(/\s+/g, ' ')));
  console.log('feedback line:', line);
  if (line.length) {
    await p.click('.fb-done'); await p.waitForTimeout(600);
    console.log('edit preselects:', await p.$$eval('.sheet .fb-form button.on', (e) => e.map((b) => b.innerText)));
    await p.click('.sheet [data-fbx]'); await p.waitForTimeout(400);
  }
  await b.close();
})();
