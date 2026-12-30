'use strict';
// The browser files are never loaded by the other tests, so a typo there could ship unnoticed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const pub = path.join(__dirname, '..', 'public');
const check = (file, type) => {
  const r = spawnSync(process.execPath, ['--check', `--input-type=${type}`, '-'], { input: fs.readFileSync(file), encoding: 'utf8' });
  assert.strictEqual(r.status, 0, `${path.basename(file)} does not parse:\n${r.stderr}`);
};

for (const f of fs.readdirSync(path.join(pub, 'js')).filter((n) => n.endsWith('.js'))) {
  test(`public/js/${f} parses`, () => check(path.join(pub, 'js', f), 'module'));
}
test('public/sw.js parses', () => check(path.join(pub, 'sw.js'), 'commonjs'));
