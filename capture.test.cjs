'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { capture, inspectConsole, captureArguments, isConsole, runCollector, selectionFor } = require('./capture.cjs');
const { presentMonStreams, captureCoverage, readFrames, cli } = require('./runs.cjs');

const consolePath = path.resolve('PresentMon-2.4.0.exe');
const args = captureArguments(42, 60, 45, 'a file.csv', 'rezeal-local-test');
const help = 'PresentMon 2.4.0\n' + args.filter((arg) => arg.startsWith('--')).join('\n') + '\n--terminate_existing_session';
const csv = 'ProcessID,SwapChainAddress,MsBetweenPresents\n42,0xAA,0\n42,0xAA,10\n7,0xCC,70\n';

test('discovery rejects the GUI executable without running it', (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'rezeal-console-metadata-'));
  const file = path.join(root, 'PresentMon.exe');
  t.after(() => { fs.rmSync(file, { force: true }); fs.rmdirSync(root); });
  const header = Buffer.alloc(158);
  header.write('MZ');
  header.writeUInt32LE(64, 60);
  header.writeUInt32LE(0x4550, 64);
  header.writeUInt16LE(70, 64 + 20);
  header.writeUInt16LE(0x20b, 64 + 24);
  header.writeUInt16LE(2, 64 + 92);
  fs.writeFileSync(file, header);
  assert.equal(isConsole(file), false);
  header.writeUInt16LE(3, 64 + 92);
  fs.writeFileSync(file, header);
  assert.equal(isConsole(file), true);
});

test('PresentMon probe requires a version and every exact Console switch', () => {
  const result = inspectConsole(consolePath, (file, argv, options) => {
    assert.equal(file, consolePath);
    assert.deepEqual(argv, ['--help']);
    assert.equal(options.windowsHide, true);
    return { status: 1, stderr: help };
  });
  assert.equal(result.version, '2.4.0');
  assert.throws(() => inspectConsole(consolePath, () => ({ stdout: help.replace('--timed', '--timed_other') })), /lacks.*--timed/);
  assert.throws(() => inspectConsole(consolePath, () => ({ stdout: 'unrecognized help' })), /did not identify/);
});

test('capture uses a unique isolated-session argument plan without input tracking or elevation', () => {
  assert.deepEqual(args.slice(0, 6), ['--process_id', '42', '--delay', '60', '--timed', '45']);
  assert.equal(args.at(-1), 'a file.csv');
  assert.ok(args.includes('--no_track_input'));
  assert.ok(!args.some((arg) => /admin|existing|exclude_dropped/.test(arg)));
  assert.deepEqual(presentMonStreams(Buffer.from(csv), 42), [{ swapchain: '0xaa', rows: 2 }]);
  assert.match(cli(['--help']), /capture --pid <value>/);
});

test('PresentMon 2.4.0 headers work across stream selection, coverage and CLI import', (t) => {
  const fixture = path.join(__dirname, 'test-fixtures', 'presentmon-2.4.0-v1-redacted.csv');
  const bytes = fs.readFileSync(fixture);
  const selection = { processId: 42, swapchain: '0x000000000000002a' };
  assert.deepEqual(presentMonStreams(bytes, 42), [{ swapchain: selection.swapchain, rows: 3 }]);
  const [coverage] = captureCoverage(bytes, 42);
  assert.equal(coverage.swapchain, selection.swapchain);
  assert.equal(coverage.samples, 3);
  assert.ok(Math.abs(coverage.measuredMs - 15.01) < 1e-12);
  const summary = readFrames(bytes, selection);
  const legacy = Buffer.from(bytes.toString().replace('msBetweenPresents', 'MsBetweenPresents'));
  assert.deepEqual(readFrames(legacy, selection), summary);
  assert.equal(summary.anchors, 0);
  for (const newline of ['\n', '\r\n']) {
    const lines = bytes.toString().split(/\r?\n/);
    for (const duplicate of ['MsBetweenPresents', 'processid', 'MSGPUACTIVE']) {
      const invalid = Buffer.from([lines[0] + ',' + duplicate, ...lines.slice(1)].join(newline));
      for (const parse of [b => presentMonStreams(b, 42), b => captureCoverage(b, 42), b => readFrames(b, selection)]) {
        assert.throws(() => parse(invalid), /Duplicate CSV column/);
      }
    }
  }
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'rezeal-csv-import-'));
  const out = path.join(directory, 'run.json');
  const conditionsFile = path.join(__dirname, 'examples', 'conditions.example.json');
  t.after(() => { fs.rmSync(out, { force: true }); fs.rmdirSync(directory); });
  assert.equal(cli(['import-presentmon', '--csv', fixture, '--process-id', '42', '--swapchain', selection.swapchain,
    '--collector-version', '2.4.0', '--conditions', conditionsFile, '--data-kind', 'synthetic', '--out', out]),
  'rezeal-performance-run');
  assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')).frames, summary.frames);
});

test('capture publishes observed metadata only after a successful, unchanged target', async () => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'rezeal-capture-test-'));
  const out = path.join(root, 'capture result');
  const failed = path.join(root, 'changed target');
  const short = path.join(root, 'short capture');
  const target = { pid: 42, identity: 'private-creation-fixture', evidence: 'minecraft-main' };
  const deps = {
    detect: () => ({ executable: consolePath, version: '2.4.0' }),
    processes: () => [target],
    run: async (executable, plan, timeout) => {
      assert.equal(executable, consolePath);
      assert.match(plan[plan.indexOf('--session_name') + 1], /^rezeal-[a-f0-9-]{36}$/);
      assert.equal(timeout, 135000);
      fs.writeFileSync(plan.at(-1), csv + '42,0xAA,10\n'.repeat(4500));
    },
  };
  const options = { pid: '42', warmup: '60', duration: '45', out };
  try {
    assert.equal(await capture(options, deps), 'rezeal-presentmon-capture');
    const contents = fs.readFileSync(path.join(out, 'capture.json'), 'utf8');
    const metadata = JSON.parse(contents);
    assert.equal(metadata.observed.processId, 42);
    assert.equal(metadata.observed.collectorVersion, '2.4.0');
    assert.match(metadata.observed.csvSha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(metadata.requested, { delaySeconds: 60, durationSeconds: 45 });
    assert.doesNotMatch(contents, /private-creation-fixture|PresentMon-2.4.0.exe/);
    await assert.rejects(capture(options, deps), /already exists/);
    let query = 0;
    await assert.rejects(capture({ ...options, out: failed }, {
      ...deps, processes: () => [{ ...target, identity: ++query === 1 ? 'first' : 'reused' }],
    }), /PID was reused/);
    assert.equal(fs.existsSync(path.join(failed, 'capture.json')), false);
    await assert.rejects(capture({ ...options, out: short }, {
      ...deps, run: async (_, plan) => fs.writeFileSync(plan.at(-1), csv),
    }), /incomplete/);
    assert.equal(fs.existsSync(path.join(short, 'capture.json')), false);
    await assert.rejects(capture({ ...options, pid: '42;whoami' }, deps), /Process ID/);
  } finally {
    for (const dir of [out, failed, short]) {
      for (const name of ['capture.csv', 'capture.json']) fs.rmSync(path.join(dir, name), { force: true });
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
    }
    fs.rmdirSync(root);
  }
});

test('aborting the collector stops only its named trace and reports the cancellation', async () => {
  const controller = new AbortController();
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => queueMicrotask(() => child.emit('close', 1));
  const stopped = [];
  const progress = [];
  const pending = runCollector(consolePath, args, 1000, {
    signal: controller.signal, warmup: 60, duration: 45, onProgress: (event) => progress.push(event),
  }, { spawn: () => child, stopTrace: (_, session) => { stopped.push(session); return true; } });
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  assert.deepEqual(stopped, ['rezeal-local-test']);
  assert.equal(progress[0].phase, 'warmup');
});

test('collector access errors give ETW recovery steps and retain cleanup uncertainty', async () => {
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  const stopped = [];
  const pending = runCollector(consolePath, args, 1000, {}, {
    spawn: () => child,
    stopTrace: (_, session) => { stopped.push(session); return false; },
  });
  child.stderr.emit('data', 'Access denied (0x80070005) private diagnostic');
  child.emit('close', 6);
  await assert.rejects(pending, error => {
    assert.match(error.message, /exit 6.*ETW trace.*Performance Log Users.*sign out and back in/);
    assert.match(error.message, /did not confirm cleanup/);
    assert.doesNotMatch(error.message, /private diagnostic/);
    return true;
  });
  assert.deepEqual(stopped, ['rezeal-local-test']);
});

test('application capture refuses stale selections and never publishes a reused PID', async (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'rezeal-application-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const target = { pid: 42, identity: 'first', evidence: 'windows-process' };
  const selection = selectionFor(target);
  const input = { pid: 42, target: 'application', selection, warmup: 0, duration: 30 };
  const detect = () => ({ executable: consolePath, version: '2.4.0' });
  await assert.rejects(capture({ ...input, out: path.join(root, 'stale') }, {
    detect, processes: () => [{ ...target, identity: 'different' }], run: () => assert.fail('Must not start a stale target'),
  }), /changed since selection/);
  let queries = 0;
  const out = path.join(root, 'reused');
  await assert.rejects(capture({ ...input, out }, { detect,
    processes: mode => {
      assert.equal(mode, 'application');
      return [{ ...target, identity: ++queries === 1 ? 'first' : 'different' }];
    },
    run: async (_, argv) => fs.writeFileSync(argv.at(-1), csv),
  }), /PID was reused/);
  assert.equal(fs.existsSync(path.join(out, 'capture.json')), false);
});

test('an oversized collector file stops the isolated capture without publishing it', async (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), 'rezeal-file-limit-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const outputFile = path.join(root, 'capture.csv');
  const child = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => queueMicrotask(() => child.emit('close', 1));
  const stopped = [];
  const pending = runCollector(consolePath, args, 2000, { outputFile, warmup: 0, duration: 1 },
    { spawn: () => child, stopTrace: (_, session) => { stopped.push(session); return true; } });
  fs.writeFileSync(outputFile, '');
  fs.truncateSync(outputFile, 32 * 1024 * 1024 + 1);
  await assert.rejects(pending, /capture limit/);
  assert.deepEqual(stopped, ['rezeal-local-test']);
});
