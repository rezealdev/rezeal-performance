'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const packageMetadata = require('../package.json');
const expected = [
  'LICENSE', 'README.md', 'api.cjs', 'capture.cjs', 'gate.cjs', 'index.d.cts',
  'laboratory.cjs', 'package.json', 'reports.cjs', 'runs.cjs', 'series.cjs', 'telemetry.cjs', 'wizard.cjs',
  'studio/app.js', 'studio/demo.cjs', 'studio/index.html', 'studio/server.cjs', 'studio/storage.cjs', 'studio/style.css',
];
if (!process.env.npm_execpath) throw Error('Run with npm run verify-package');
const [result] = JSON.parse(execFileSync(process.execPath, [
  process.env.npm_execpath, 'pack', '--dry-run', '--json', '--ignore-scripts',
], { encoding: 'utf8' }));
assert.deepEqual(result.files.map(({ path }) => path).sort(), expected.sort());
assert.deepEqual(result.bundled, []);
assert.deepEqual(Object.keys(packageMetadata.dependencies ?? {}), []);
assert.equal(packageMetadata.private, true);
console.log('Package allowlist verified (' + result.entryCount + ' files, no runtime dependencies).');
