'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { test } = require('node:test');
const { evaluateGate } = require('./gate.cjs');
const { importPresentMon } = require('./api.cjs');
const common = require('./examples/conditions.example.json');

function run(side, index, interval) {
  const pid = 100 + side * 10 + index;
  const text = 'ProcessID,SwapChainAddress,MsBetweenPresents\n' + Array(3000).fill(pid + ',0xAB,' + interval).join('\n');
  return importPresentMon(Buffer.from(text), {
    processId: pid, swapchain: '0xAB', collectorVersion: '2.4.0',
    runConditions: { ...common, participant: side ? 'Candidate' : 'Baseline', buildSha256: (side ? 'f' : 'e').repeat(64) },
  });
}

function inputs(values, dataKind = 'measured') {
  return () => ({ dataKind, pairs: values.map((interval, index) => ({
    baseline: run(0, index, 10), candidate: run(1, index, interval),
  })) });
}

const policy = { minPairs: 3, thresholds: { averageFps: { maxRegressionPct: 3 } } };

test('gate passes a steady result and flags two of three sustained regressions', () => {
  const pass = evaluateGate(inputs([10, 10.1, 10.2]), policy);
  assert.equal(pass.status, 'pass');
  assert.equal(pass.metrics[0].votesOverLimit, 0);
  const fail = evaluateGate(inputs([10.8, 10.7, 10.1]), policy);
  assert.equal(fail.status, 'regression');
  assert.equal(fail.metrics[0].votesOverLimit, 2);
  assert.equal(fail.metrics[0].votesNeeded, 2);
  assert.ok(fail.metrics[0].medianRegression > 3);
});

test('gate handles variable, insufficient, incompatible and synthetic evidence distinctly', () => {
  assert.equal(evaluateGate(inputs([10.8, 10.1, 10.1]), policy).metrics[0].status, 'inconclusive');
  assert.match(evaluateGate(inputs([10, 10]), policy).reason, /Too few/);
  assert.match(evaluateGate(inputs([10, 11.5, 10]), policy).reason, /Run lengths/);
  assert.match(evaluateGate(inputs([10, 10, 10], 'synthetic'), policy).reason, /measured inputs/);
  assert.equal(evaluateGate(inputs([10, 10, 10], 'synthetic'), { ...policy, allowSynthetic: true }).status, 'pass');
  const mixed = inputs([10, 10, 10])();
  mixed.pairs[2].candidate.conditions.javaMajor++;
  assert.match(evaluateGate(() => mixed, policy).reason, /Conditions differ: javaMajor/);
});

test('gate supports absolute stutter thresholds and rejects unavailable tails or invalid rules', () => {
  const build = inputs([10, 10, 10]);
  assert.equal(evaluateGate(build, { thresholds: { stuttersOver100MsPerMinute: { maxRegressionAbsolute: 0 } } }).status, 'pass');
  assert.equal(evaluateGate(build, { thresholds: { stuttersOver100MsPerMinute: { maxRegressionPct: 1 } } }).status, 'inconclusive');
  assert.match(evaluateGate(build, { thresholds: { low01Fps: { maxRegressionPct: 3 } } }).metrics[0].reason, /10000/);
  assert.throws(() => evaluateGate(build, { thresholds: { bogus: { maxRegressionPct: 3 } } }), /unsupported metric/);
  assert.throws(() => evaluateGate(build, { thresholds: { p99Ms: { maxRegressionPct: 3, maxRegressionAbsolute: 1 } } }), /one finite/);
});

test('gate CLI writes status JSON with exit 0, 2 and 3 without exposing file paths', (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'rezeal-gate-'));
  const paths = [];
  t.after(() => {
    for (const file of paths) fs.rmSync(file, { force: true });
    fs.rmdirSync(root);
  });
  function write(name, data) {
    const location = join(root, name);
    paths.push(location);
    fs.writeFileSync(location, JSON.stringify(data));
    return location;
  }
  const policyFile = write('policy.json', policy);
  const manifest = write('manifest.json', {});
  function cli(name) {
    const output = join(root, name + '.json');
    paths.push(output);
    const result = spawnSync(process.execPath, [join(__dirname, 'runs.cjs'), 'gate', '--manifest', manifest,
      '--policy', policyFile, '--out', output], { encoding: 'utf8' });
    const json = JSON.parse(fs.readFileSync(output, 'utf8'));
    assert.equal(JSON.stringify(json).includes(root), false);
    return { code: result.status, status: json.status };
  }
  for (const [name, values, code, status] of [
    ['pass', [10, 10, 10], 0, 'pass'],
    ['regression', [10.7, 10.8, 10], 2, 'regression'],
  ]) {
    const data = inputs(values)();
    const pairs = data.pairs.map(({ baseline, candidate }, i) => {
      const a = name + '-a-' + i + '.json';
      const b = name + '-b-' + i + '.json';
      write(a, baseline); write(b, candidate);
      return { baseline: a, candidate: b };
    });
    fs.writeFileSync(manifest, JSON.stringify({ dataKind: data.dataKind, pairs }));
    assert.deepEqual(cli(name), { code, status });
  }
  fs.writeFileSync(manifest, JSON.stringify({ dataKind: 'measured', pairs: [{ baseline: 'missing.json', candidate: 'missing.json' }] }));
  assert.deepEqual(cli('missing'), { code: 3, status: 'inconclusive' });
  fs.writeFileSync(policyFile, '{"thresholds": {}}');
  const invalid = spawnSync(process.execPath, [join(__dirname, 'runs.cjs'), 'gate', '--manifest', manifest,
    '--policy', policyFile, '--out', join(root, 'invalid.json')], { encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.equal(fs.existsSync(join(root, 'invalid.json')), false);
});
