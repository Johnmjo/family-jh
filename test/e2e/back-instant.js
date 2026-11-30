// Browser check: Back from an exercise's history to the workout shows the workout at once, where you
// were on it, even when the server is slow; a slow page shows the loading state instead of looking stuck.
// Needs Playwright (not a dependency of the app). Server running as in log-typed-reps.js, then:
//   node test/e2e/back-instant.js
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto('http://localhost:8086/jh/'); await p.waitForSelector('.ex');
  const wurl = p.url();
  // a slow server from here on
  let slow = 0;
  await p.route('**/api/**', async (r) => { if (r.request().method() === 'GET') { slow++; await new Promise((x) => setTimeout(x, 3000)); } return r.continue(); });
  // scroll down to a later exercise and open its history from there
  await p.evaluate(() => { const l = [...document.querySelectorAll('a[href*="tab=history"]')].at(-1); window.scrollTo(0, l.getBoundingClientRect().top + window.scrollY - 400); });
  await p.waitForTimeout(200);
  const y0 = await p.evaluate(() => window.scrollY);
  await p.locator('a[href*="tab=history"]').last().click();
  await p.waitForTimeout(400);
  console.log('waiting state shown while exercise loads:', await p.evaluate(() => document.body.classList.contains('routing')));
  await p.waitForSelector('.back-btn', { timeout: 8000 });
  console.log('loading state cleared on arrival:', !(await p.evaluate(() => document.body.classList.contains('routing'))));
  const t0 = Date.now(); await p.click('.back-btn');
  await p.waitForFunction((u) => location.href === u && document.querySelector('.ex'), wurl);
  console.log('workout shown after Back in', Date.now() - t0, 'ms (server delay 3000ms)');
  await p.waitForTimeout(100);
  console.log('scroll restored:', y0, '->', await p.evaluate(() => window.scrollY));
  console.log('routing class now:', await p.evaluate(() => document.body.classList.contains('routing')));
  await p.waitForTimeout(3500);
  console.log('refresh landed, still on workout:', p.url() === wurl, 'scroll', await p.evaluate(() => window.scrollY));
  // typing right after Back, while the quiet refresh is still on its way, must not be wiped by it
  await p.click('.ex a[href*="tab=history"] >> nth=0'); await p.waitForSelector('.back-btn', { timeout: 8000 });
  await p.click('.back-btn'); await p.waitForSelector('.ex');
  await p.locator('[data-field="r"]').last().click(); await p.keyboard.type('13');
  await p.waitForTimeout(3500);
  console.log('typed reps kept after refresh:', await p.evaluate(() => [document.activeElement.dataset.field, document.activeElement.value].join(' ')));
  // a tab change to a fresh page right after must still go to top
  await p.unroute('**/api/**');
  await p.click('#tabs a[href="progress"]'); await p.waitForTimeout(800);
  console.log('new page starts at top:', await p.evaluate(() => window.scrollY));
  await b.close();
})();
