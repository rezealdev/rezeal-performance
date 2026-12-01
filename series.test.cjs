'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');
const { compare, compareSeries, importPresentMon, renderReport, validate } = require('rezeal-performance');

function run(label, build, pid, slow, overrides = {}) {
  const rows = ['ProcessID,SwapChainAddress,MsBetweenPresents', pid + ',0xAA,0'];
  for (let index = 0; index < 3000; index++) {
    rows.push([pid, '0xAA', index % 50 === 0 ? slow : 10].join(','));
  }

  return importPresentMon(Buffer.from(rows.join('\n')), {
    processId: pid, swapchain: '0xAA', collectorVersion: '2.4.0',
    runConditions: {
      participant: label, buildSha256: build.repeat(64), minecraft: '1.20.1', javaMajor: 17,
      hardwareSha256: 'a'.repeat(64), worldSha256: 'b'.repeat(64), settingsSha256: 'c'.repeat(64),
      replaySha256: 'd'.repeat(64), resolution: [1280, 720], renderDistance: 12,
      simulationDistance: 8, fpsCap: 0, vsync: false, warmupSeconds: 60, ...overrides,
    },
  });
}

function pairs() {
  return [[25, 20], [35, 24], [27, 26]].map(([slowA, slowB], index) => ({
    baseline: run('Build (before)', 'e', 100 + index, slowA),
    candidate: run('Build_after', 'f', 200 + index, slowB),
  }));
}
const synthetic = { dataKind: 'synthetic' };

test('custom participants, Minecraft and Java are accepted and incompatible captures are rejected', () => {
  const base = run('NeoForge release 1', 'e', 101, 30);
  const newer = run('NeoForge release 2', 'f', 102, 27);
  assert.equal(compare(base, newer).b, 'NeoForge release 2');
  assert.equal(base.client.minecraft, '1.20.1');
  assert.throws(() => compare(base, run('Forge', 'f', 103, 25, { javaMajor: 21 })), /javaMajor/);
  assert.throws(() => compare(base, run('Forge', 'f', 103, 25, { minecraft: '1.21.1' })), /minecraft/);
  newer.client.minecraft = '1.8.9';
  assert.throws(() => validate(newer), /Minecraft versions differ/);
  for (const unsafe of ['<img>', 'owner/name', 'name\nInjected', 'name|table']) {
    assert.throws(() => run(unsafe, 'f', 103, 20), /participant label/);
  }
});

test('series uses paired medians and MAD without mutating reports or leaking fingerprints', () => {
  const input = pairs();
  const original = structuredClone(input);
  const series = compareSeries(input, synthetic);
  assert.equal(series.dataKind, 'synthetic');
  assert.deepEqual(series.summary.p99Ms.a, { median: 27, mad: 2, min: 25, max: 35 });
  assert.deepEqual(series.summary.p99Ms.b, { median: 24, mad: 2, min: 20, max: 26 });
  assert.deepEqual(series.summary.p99Ms.difference, { median: -5, mad: 4, min: -11, max: -1 });
  assert.equal(series.pairs[0].metrics.low01Fps.a, 40);
  assert.equal(series.pairs[0].metrics.p50Ms.b, 10);
  assert.ok(Math.abs(series.percentChanges.p99Ms.median - (-20)) < 1e-10);
  assert.equal(series.percentChanges.stuttersOver100MsPerMinute, null);
  assert.equal(series.coverage.minFrames, 3000);
  assert.deepEqual(series.distribution.baseline, [0, 0, 8820, 60, 60, 60, 0, 0]);
  assert.deepEqual(series.distribution.candidate, [0, 0, 8820, 120, 60, 0, 0, 0]);
  assert.match(series.warnings.join(' '), /fewer than ten tail samples/i);
  assert.doesNotMatch(JSON.stringify(series), /Sha256|0xAA|processId/i);
  assert.deepEqual(input, original);
});

test('rejects reused captures, mixed builds and mismatched conditions across pairs', () => {
  const input = pairs();
  assert.throws(() => compareSeries([input[0], input[0]], synthetic), /Pair 2.+reused/);
  const duplicateWithNewLabel = structuredClone(input[0]);
  duplicateWithNewLabel.candidate.inputSha256 = duplicateWithNewLabel.baseline.inputSha256;
  assert.throws(() => compareSeries([duplicateWithNewLabel], synthetic), /reused/);
  input[1].candidate.conditions.buildSha256 = '0'.repeat(64);
  assert.throws(() => compareSeries(input, synthetic), /Pair 2.+build changed/);
  input[1].candidate.conditions.buildSha256 = input[0].candidate.conditions.buildSha256;
  for (const run of Object.values(input[1])) run.conditions.resolution = [1920, 1080];
  assert.throws(() => compareSeries(input, synthetic), /Pair 2.+resolution/);
  for (const run of Object.values(input[1])) run.conditions.resolution = [1280, 720];
  for (const run of Object.values(input[1])) run.collector.version = '2.5.0';
  assert.throws(() => compareSeries(input, synthetic), /Pair 2.+collector/);
});

test('keeps the schema 1 single-pair output and accepts old reports without 0.1% low', () => {
  const input = pairs();
  delete input[0].baseline.frames.low01Fps;
  delete input[0].baseline.frames.histogram;
  const pair = compare(input[0].baseline, input[0].candidate);
  assert.deepEqual(Object.keys(pair.metrics), [
    'averageFps', 'low1Fps', 'p95Ms', 'p99Ms', 'stuttersOver50MsPerMinute', 'stuttersOver100MsPerMinute',
  ]);
  const series = compareSeries(input, synthetic);
  assert.equal(series.summary.low01Fps, undefined);
  assert.equal(series.distribution, null);
  assert.match(series.warnings.join(' '), /summary omits this metric/);
  assert.throws(() => compareSeries([{ baseline: { ...input[0].baseline, conditions: null }, candidate: input[0].candidate }], synthetic), /Unqualified/);
});

test('allows the same label with different builds and requires explicit provenance', () => {
  const input = pairs().slice(0, 1);
  input[0].candidate.conditions.participant = input[0].baseline.conditions.participant;
  assert.throws(() => compareSeries(input), /dataKind/);
  const result = compareSeries(input, { dataKind: 'measured' });
  assert.equal(result.baselineLabel, result.candidateLabel);
  assert.match(result.warnings.join(' '), /Fewer than three/);
  assert.doesNotMatch(result.warnings.join(' '), /Synthetic inputs/);
});

test('reports escape markup, preserve pair values and use no external resources', () => {
  const report = compareSeries(pairs(), synthetic);
  report.baselineLabel = '<script>alert(1)</script>|name';
  const html = renderReport(report, 'html');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /<svg/);
  assert.match(html, /Average submission FPS by matched pair/);
  assert.match(html, /Frametime distribution/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script|https?:\/\//);
  assert.match(renderReport(report, 'markdown'), /&lt;script&gt;.*\\\|name/);
  assert.deepEqual(JSON.parse(renderReport(report, 'json')), report);
  assert.throws(() => renderReport(report, 'pdf'), /Invalid format/);
});

test('distribution counts retain long frames and inconsistent optional histograms fail validation', () => {
  const capture = run('Baseline', 'e', 101, 150);
  assert.equal(capture.frames.stuttersOver100Ms, 60);
  assert.equal(capture.frames.histogram.at(-1), 60);
  capture.frames.histogram[0]++;
  assert.throws(() => validate(capture), /Invalid frametime histogram/);
});

test('CLI resolves run paths relative to the manifest, writes all formats and refuses overwrite', () => {
  const root = fs.mkdtempSync(join(tmpdir(), 'rezeal-series-'));
  const names = ['input.json', 'a.json', 'b.json', 'report.html', 'report.json', 'report.md'];
  try {
    const [{ baseline, candidate }] = pairs();
    const write = (name, data) => fs.writeFileSync(join(root, name), JSON.stringify(data));
    write('a.json', baseline);
    write('b.json', candidate);
    write('input.json', { dataKind: 'synthetic', pairs: [{ baseline: 'a.json', candidate: 'b.json' }] });
    const cli = (format, file) => spawnSync(process.execPath, [join(__dirname, 'runs.cjs'), 'compare-series',
      '--manifest', join(root, 'input.json'), '--format', format, '--out', join(root, file)], { encoding: 'utf8' });
    for (const [format, file] of [['html', 'report.html'], ['json', 'report.json'], ['markdown', 'report.md']]) {
      const result = cli(format, file);
      assert.equal(result.status, 0, result.stderr);
      assert.match(fs.readFileSync(join(root, file), 'utf8'), /synthetic/);
    }
    const collision = cli('html', 'report.html');
    assert.equal(collision.status, 1);
    assert.match(collision.stderr, /EEXIST/);
  } finally {
    for (const name of names) fs.rmSync(join(root, name), { force: true });
    fs.rmdirSync(root);
  }
});
