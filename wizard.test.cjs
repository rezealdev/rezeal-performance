'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { tmpdir } = require('node:os');
const { test } = require('node:test');
const { guidedBenchmark, readCapture } = require('./wizard.cjs');
const { cli } = require('./runs.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'rezeal-wizard-'));
  t.after(() => {
    for (const name of ['capture.csv', 'capture.json']) fs.rmSync(join(root, 'baseline', name), { force: true });
    for (const name of ['baseline-1.json', 'candidate-1.json', 'manifest.json', 'wizard-evidence.json', 'report.json']) {
      fs.rmSync(join(root, 'output', name), { force: true });
    }
    for (const name of ['baseline', 'output']) {
      if (fs.existsSync(join(root, name))) fs.rmdirSync(join(root, name));
    }
    fs.rmSync(join(root, 'candidate.csv'), { force: true });
    fs.rmdirSync(root);
  });
  return root;
}

function csv(pid, frame) {
  return ['ProcessID,SwapChainAddress,MsBetweenPresents', pid + ',0xAB,0',
    ...Array(3000).fill(pid + ',0xAB,' + frame)].join('\n');
}

test('wizard builds a valid series using local capture metadata and declared CSV settings', async (t) => {
  const root = fixture(t);
  const baseline = join(root, 'baseline');
  const candidate = join(root, 'candidate.csv');
  const out = join(root, 'output');
  fs.mkdirSync(baseline);
  const original = csv(42, 14);
  const metadata = {
    schema: 1, type: 'rezeal-presentmon-capture',
    observed: {
      processId: 42, processEvidence: 'minecraft-main', collectorVersion: '2.4.0',
      csvSha256: createHash('sha256').update(original).digest('hex'),
    },
    requested: { delaySeconds: 30, durationSeconds: 60 },
  };
  fs.writeFileSync(join(baseline, 'capture.csv'), original);
  fs.writeFileSync(join(baseline, 'capture.json'), JSON.stringify(metadata));
  fs.writeFileSync(candidate, csv(43, 13));
  const values = [
    'incorrect', 'synthetic', '1', '1.21.1', '21', '', '', '', '', '', '', '',
    ...['a', 'b', 'c', 'd'].map((char) => char.repeat(64)),
    'Before', 'e'.repeat(64), 'After', 'f'.repeat(64), baseline, '0xAB', candidate, '43', '2.4.0', '0xab',
  ];
  const messages = [];
  assert.equal(await guidedBenchmark({ out, ask: async () => values.shift(), say: (message) => messages.push(message) }), 'rezeal-wizard-session');
  assert.equal(values.length, 0);
  assert.ok(messages.some((message) => /invalid data kind/i.test(message)));
  assert.ok(messages.some((message) => message.includes('0xab (3001 rows)')));
  const evidenceJson = fs.readFileSync(join(out, 'wizard-evidence.json'), 'utf8');
  const [before, after] = JSON.parse(evidenceJson).runs;
  assert.deepEqual(before.recordedByCollector, metadata.observed);
  assert.equal(before.requestedByCollector.delaySeconds, 30);
  assert.equal(before.declared.warmupSeconds, 60);
  assert.equal(after.recordedByCollector, null);
  assert.equal(after.declared.collectorVersion, '2.4.0');
  assert.equal(evidenceJson.includes(root), false);

  assert.equal(cli(['compare-series', '--manifest', join(out, 'manifest.json'), '--format', 'json', '--out', join(out, 'report.json')]), 'rezeal-performance-series');
  assert.equal(JSON.parse(fs.readFileSync(join(out, 'report.json'))).dataKind, 'synthetic');
  fs.appendFileSync(join(baseline, 'capture.csv'), '\n');
  assert.throws(() => readCapture(baseline), /metadata does not match/);
});

test('wizard does not create an output directory when the operator cancels', async (t) => {
  const root = fixture(t);
  const out = join(root, 'output');
  await assert.rejects(guidedBenchmark({ out, ask: async () => { throw Error('cancelled'); } }), /cancelled/);
  assert.equal(fs.existsSync(out), false);
});
