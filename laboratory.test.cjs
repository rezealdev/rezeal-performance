'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { importPresentMon, compareSeries, assessPairs, createSession, verifyLabReport, renderLabReport } = require('./api.cjs');
const { syntheticPairs, sampleCsv } = require('./studio/demo.cjs');
const { createMonitor, systemProfile } = require('./telemetry.cjs');

function applications() {
  return [[30, 22], [31, 23], [32, 24]].map((tails, index) => {
    const run = (tail, side) => {
      const pid = 42 + side * 10 + index;
      return importPresentMon(sampleCsv(pid, tail), { processId: pid, swapchain: '0xab', collectorVersion: '2.4.0', dataKind: 'synthetic',
        runConditions: { participant: side ? 'After' : 'Before', application: 'Sample Renderer',
          scenarioSha256: 'a'.repeat(64), hardwareSha256: 'b'.repeat(64), settingsSha256: 'c'.repeat(64),
          buildSha256: (side ? 'd' : 'e').repeat(64), replaySha256: 'f'.repeat(64), resolution: [1280, 720],
          fpsCap: 0, vsync: false, warmupSeconds: 60 } });
    };
    return { baseline: run(tails[0], 0), candidate: run(tails[1], 1) };
  });
}

test('application comparisons match their workload and preserve the legacy Minecraft series', () => {
  const pairs = applications();
  assert.equal(compareSeries(pairs, { dataKind: 'synthetic' }).conditions.application, 'Sample Renderer');
  assert.throws(() => compareSeries(pairs, { dataKind: 'measured' }), /provenance/);
  const legacy = syntheticPairs();
  assert.equal(compareSeries(legacy, { dataKind: 'synthetic' }).conditions.minecraft, '1.20.1');
  assert.throws(() => compareSeries([{ baseline: pairs[0].baseline, candidate: legacy[0].candidate }], { dataKind: 'synthetic' }), /workload type/);
  pairs[1].candidate.conditions.scenarioSha256 = '9'.repeat(64);
  assert.equal(assessPairs(pairs, 'synthetic').status, 'rejected');
});

test('session quality distinguishes unusable data from repeatable matched groups', () => {
  const pairs = applications();
  assert.equal(assessPairs(pairs, 'synthetic').status, 'qualified');
  const inconclusive = assessPairs(pairs.slice(0, 1), 'synthetic');
  assert.equal(inconclusive.status, 'inconclusive');
  assert.match(inconclusive.reasons[0], /Add pairs using the same conditions/);
  const edited = structuredClone(pairs);
  edited[0].candidate.session.excludedGaps = 1;
  const limited = assessPairs(edited, 'synthetic');
  assert.equal(limited.status, 'limited');
  assert.match(limited.reasons[0], /Record again with the target rendering throughout/);
  edited[0].candidate.frames.averageFps *= 2;
  const rejected = assessPairs(edited, 'synthetic');
  assert.equal(rejected.status, 'rejected');
  assert.match(rejected.reasons[0], /Mean FPS is inconsistent.*Reimport the original capture/);
});

test('comparison rejection identifies mismatched fields and groups without exposing values', () => {
  const pairs = applications();
  pairs[0].candidate.conditions.resolution = [1920, 1080];
  pairs[0].candidate.conditions.vsync = true;
  assert.throws(() => compareSeries(pairs, { dataKind: 'synthetic' }),
    /Pair 1: Conditions differ: resolution, vsync\./);
  const groupMismatch = applications();
  groupMismatch[1].baseline.conditions.resolution = groupMismatch[1].candidate.conditions.resolution = [1920, 1080];
  const outcome = assessPairs(groupMismatch, 'synthetic');
  assert.equal(outcome.status, 'rejected');
  assert.match(outcome.reasons[0], /Pair 2: In the baseline group, compared with pair 1: Conditions differ: resolution/);
  assert.doesNotMatch(outcome.reasons[0], /1920|1280/);
});

test('laboratory report checksums cover multi-candidate quality and exclude synthetic host observations', () => {
  const pairs = applications();
  const report = createSession({ name: 'Renderer study', dataKind: 'synthetic', baseline: pairs.map(pair => pair.baseline),
    candidates: [{ name: 'Build A', runs: pairs.map(pair => pair.candidate) }, { name: 'Missing runs', runs: [] }],
    policy: { allowSynthetic: true, thresholds: { averageFps: { maxRegressionPct: 3 } } },
  }, { profile: { secret: 'should not export' } });
  assert.equal(report.observations, null);
  assert.equal(report.comparisons[0].gate.status, 'pass');
  assert.equal(report.comparisons[1].quality.status, 'inconclusive');
  assert.match(report.comparisons[1].quality.reasons[0], /one matching candidate run, in the same order/);
  const html = renderLabReport(report, 'html');
  const markdown = renderLabReport(report, 'markdown');
  assert.match(html, /<svg/);
  assert.match(html, /Average submission FPS by matched pair/);
  assert.match(markdown, /SHA-256/);
  assert.match(markdown, /Displayed FPS is unavailable/);
  const restored = JSON.parse(renderLabReport(report, 'json'));
  assert.equal(verifyLabReport(restored), true);
  restored.comparisons[0].quality.status = 'rejected';
  assert.equal(verifyLabReport(restored), false);
  assert.throws(() => renderLabReport(restored, 'html'), /integrity/);
});

test('measured report exports only documented host observation fields', () => {
  const pairs = applications().map(({ baseline, candidate }) => ({
    baseline: { ...baseline, dataKind: 'measured' }, candidate: { ...candidate, dataKind: 'measured' },
  }));
  const report = createSession({ name: 'Renderer study', dataKind: 'measured', baseline: pairs.map(pair => pair.baseline),
    candidates: [{ name: 'Build B', runs: pairs.map(pair => pair.candidate) }],
  }, {
    profile: { source: 'Node os; Windows CIM video controller', hostname: 'private-host', username: 'private-user',
      os: { platform: 'win32', release: '10.0.0', arch: 'x64', home: 'C:\\Users\\private-user' },
      cpu: { model: 'user@example.invalid', logicalCores: 8, serial: 'private-cpu-id' }, memoryBytes: 1024,
      video: [{ model: 'Test GPU', driver: '1.2', width: 1920, height: 1080, refreshHz: 60, deviceId: 'private-device' }],
    },
    telemetry: { hostCpuPct: 20, hostRamBytes: 512, studioCpuPct: 1, studioRssBytes: 64, intervalMs: 1000,
      source: 'private-install-path', account: 'private-account' },
  });
  assert.equal(report.observations.profile.cpu.model, null);
  assert.equal(report.observations.profile.cpu.logicalCores, 8);
  assert.equal(report.observations.profile.video[0].model, 'Test GPU');
  assert.equal(report.observations.telemetry.hostRamBytes, 512);
  for (const format of ['json', 'markdown', 'html']) {
    assert.doesNotMatch(renderLabReport(report, format), /private-|example\.invalid|deviceId|hostname|username/);
  }
  assert.equal(verifyLabReport(report), true);
});

test('telemetry keeps a fixed history and leaves unavailable counters blank', async () => {
  let clock = 0;
  const system = { cpus: () => [{ model: 'Test CPU', times: { user: clock, idle: clock } }],
    totalmem: () => 1024, freemem: () => 256, platform: () => 'win32', arch: () => 'x64', release: () => '10.0.0' };
  const studio = { cpuUsage: () => ({ user: clock, system: 0 }), memoryUsage: { rss: () => 1000 } };
  const monitor = createMonitor({ now: () => clock, system, studio });
  assert.equal(monitor.snapshot().latest.hostCpuPct, null);
  for (let i = 0; i < 3600; i++) { clock += 1000; monitor.snapshot(); }
  assert.equal(monitor.snapshot().history.length, 120);
  assert.equal(monitor.snapshot().latest.hostCpuPct, 50);
  assert.equal(monitor.snapshot().latest.hostRamBytes, 768);
  assert.equal(monitor.snapshot().latest.studioCpuPct, 0.1);
  assert.equal(monitor.syntheticPreview(), null);
  monitor.startPreview();
  clock += 30_000;
  const preview = monitor.syntheticPreview();
  assert.equal(preview.dataKind, 'synthetic');
  assert.equal(preview.complete, true);
  assert.equal(preview.window.samples, 1200);
  assert.equal(preview.recent.length, 90);
  monitor.stopPreview();
  assert.equal(monitor.syntheticPreview(), null);
  const profile = await systemProfile({ system, adapters: async () => [{ Name: 'Test GPU', DriverVersion: '1.23', SerialNumber: 'private', CurrentRefreshRate: 1 }] });
  assert.deepEqual(profile.video, [{ model: 'Test GPU', driver: '1.23', width: null, height: null, refreshHz: null }]);
  assert.doesNotMatch(JSON.stringify(profile), /private/);
  assert.equal((await systemProfile({ system, adapters: async () => { throw Error('private'); } })).video, null);
});
