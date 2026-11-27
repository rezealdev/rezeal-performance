'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { test } = require('node:test');
const { compare, importPresentMon, qualifyCore, validate } = require('rezeal-performance');

const runCli = (...args) => spawnSync(process.execPath, [join(__dirname, 'runs.cjs'), ...args], {
  encoding: 'utf8',
});

test('package entry point exposes report operations and enforces the input size ceiling', () => {
  for (const operation of [compare, importPresentMon, qualifyCore, validate]) {
    assert.equal(typeof operation, 'function');
  }
  assert.throws(() => importPresentMon(Buffer.alloc(32 * 1024 * 1024 + 1), {}), /32 MiB/);
});

test('selected intervals reject hexadecimal and underflow input instead of treating it as a sample or anchor', () => {
  for (const invalid of ['0x10', '1e-999']) {
    const input = Buffer.from(`ProcessID,SwapChainAddress,MsBetweenPresents\n42,0xabc,${invalid}\n42,0xabc,10`);
    assert.throws(() => importPresentMon(input, {
      processId: 42, swapchain: '0xabc', collectorVersion: '2.4.0',
    }), /Invalid selected interval/);
  }
});

test('CLI help succeeds and missing options fail with guidance before reading files', () => {
  const help = runCli('--help');
  assert.equal(help.status, 0);
  assert.match(help.stdout, /import-presentmon/);
  const missing = runCli('compare', '--a', 'unused.json');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Missing required option: --b/);
});
