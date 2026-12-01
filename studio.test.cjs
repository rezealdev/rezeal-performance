'use strict';

const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const { channel } = require('node:diagnostics_channel');
const { once } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { test } = require('node:test');
const { startStudio } = require('./studio/server.cjs');
const { syntheticPairs } = require('./studio/demo.cjs');

function nativePage(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { agent: false, signal: AbortSignal.timeout(15000) }, async (response) => {
      try {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        resolve({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks) });
      } catch (error) { reject(error); }
    });
    request.once('error', reject);
  });
}

function observePage(app, t) {
  const port = Number(new URL(app.origin).port);
  const events = [];
  for (const [name, phase] of [['http.server.request.start', 'start'], ['http.server.response.finish', 'finish']]) {
    const source = channel(name);
    const listener = ({ request, response, socket }) => {
      if (socket?.localPort === port && request.url === '/') {
        events.push({ phase, status: phase === 'finish' ? response.statusCode : undefined });
      }
    };
    source.subscribe(listener);
    t.after(() => source.unsubscribe(listener));
  }
  return events;
}

async function fixture(t, dependencies) {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'rezeal-studio-test-'));
  assert.match(path.basename(temporary), /^rezeal-studio-test-[A-Za-z0-9]+$/);
  assert.equal(path.resolve(path.dirname(temporary)), path.resolve(os.tmpdir()));
  let studio = await startStudio({ dataDir: temporary }, dependencies);
  function session(next) {
    studio = next;
    const token = new URL(studio.url).hash.slice(1);
    return { ...studio, request: async (route, input, headers = {}) => {
      const response = await fetch(studio.origin + '/api/' + route, {
        headers: { 'x-rezeal-token': token, 'content-type': 'application/json', ...headers },
        method: input === undefined ? 'GET' : 'POST',
        body: input === undefined ? undefined : JSON.stringify(input),
      });
      const type = response.headers.get('content-type');
      return { status: response.status, headers: response.headers,
        body: type?.startsWith('application/json') ? await response.json() : await response.text() };
    } };
  }
  t.after(async () => {
    await studio.close();
    fs.rmSync(temporary, { recursive: true, force: true });
  });
  return { ...session(studio), directory: temporary, restart: async () => {
    await studio.close();
    return session(await startStudio({ dataDir: temporary }, dependencies));
  } };
}

test('loopback studio requires its session token, host and origin policies, and bounded requests', async (t) => {
  const app = await fixture(t);
  assert.match(app.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const events = observePage(app, t);
  const expected = fs.readFileSync(path.join(__dirname, 'studio', 'index.html'));
  const environment = {
    node: process.version, v8: process.versions.v8, undici: process.versions.undici,
    httpProxyConfigured: Boolean(process.env.http_proxy ?? process.env.HTTP_PROXY),
    loopbackBypassConfigured: /(?:^|,)\s*127\.0\.0\.1\s*(?:,|$)/.test(process.env.no_proxy ?? process.env.NO_PROXY ?? ''),
    envProxyEnabled: process.env.NODE_USE_ENV_PROXY === '1' || process.execArgv.includes('--use-env-proxy')
      || /(?:^|\s)--use-env-proxy(?:\s|$)/.test(process.env.NODE_OPTIONS ?? ''),
  };
  async function fetchPage() {
    const response = await fetch(app.origin, { signal: AbortSignal.timeout(15000) });
    return { status: response.status, headers: Object.fromEntries(response.headers), bytes: Buffer.from(await response.arrayBuffer()) };
  }
  for (const [transport, load] of [['fetch', fetchPage], ['node:http', () => nativePage(app.origin)]]) {
    events.length = 0;
    const started = performance.now();
    let page;
    try {
      page = await load();
    } catch (error) {
      t.diagnostic(JSON.stringify({ environment, transport, elapsedMs: Math.round(performance.now() - started),
        code: error.cause?.code ?? error.code, events }));
      throw error;
    }
    const contentLength = page.headers['content-length'];
    const diagnostic = JSON.stringify({ environment, transport, status: page.status, elapsedMs: Math.round(performance.now() - started),
      bytes: page.bytes.length, expectedBytes: expected.length, contentLength: Number(contentLength),
      isHtml: page.headers['content-type'] === 'text/html; charset=utf-8', events });
    assert.equal(page.status, 200, diagnostic);
    assert.equal(page.headers['content-type'], 'text/html; charset=utf-8', diagnostic);
    assert.equal(contentLength, String(expected.length), diagnostic);
    assert.ok(page.bytes.equals(expected), diagnostic);
    assert.match(page.bytes.toString('utf8'), /Open synthetic example/);
    assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.deepEqual(events, [{ phase: 'start', status: undefined }, { phase: 'finish', status: 200 }], diagnostic);
  }
  assert.equal((await fetch(app.origin + '/api/state')).status, 401);
  assert.equal((await app.request('state', undefined, { origin: 'https://example.invalid' })).status, 403);
  const wrongHost = await new Promise((resolve, reject) => {
    http.get(app.origin, { headers: { Host: 'example.invalid' } }, (response) => {
      response.resume(); resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(wrongHost, 403);
  assert.equal((await app.request('settings', { collector: 'a'.repeat(4 * 1024 * 1024) })).status, 413);
  assert.equal((await app.request('capture', { confirm: false })).status, 400);
  assert.equal((await app.request('report?id=..%2Fsettings')).status, 400);
  assert.equal((await app.request('settings', { collector: '\\\\remote\\PresentMon.exe', warmup: 60, duration: 60 })).status, 400);
});

test('studio shutdown closes a socket with incomplete request headers', async (t) => {
  const app = await fixture(t);
  const address = new URL(app.origin);
  const socket = net.connect(Number(address.port), address.hostname);
  try {
    await once(socket, 'connect');
    socket.write('GET / HTTP/1.1\r\nHost: ' + address.host + '\r\n');
    assert.equal((await nativePage(app.origin)).status, 200);
    const closed = once(socket, 'close', { signal: AbortSignal.timeout(2000) });
    await Promise.all([closed, app.close()]);
  } finally {
    socket.destroy();
  }
});

test('studio persists preferences and synthetic history and exports all three report formats', async (t) => {
  const app = await fixture(t);
  const prefs = { collector: 'C:\\Fixture\\PresentMon.exe', warmup: 75, duration: 90 };
  assert.equal((await app.request('settings', prefs)).status, 200);
  const report = (await app.request('synthetic', {})).body;
  assert.equal(report.series.dataKind, 'synthetic');
  assert.equal(report.series.pairs.length, 3);
  for (const [format, expected] of [['json', /rezeal-performance-series/], ['markdown', /## Interpretation/], ['html', /Average submission FPS by matched pair/]]) {
    const output = await app.request('export?id=' + report.id + '&format=' + format);
    assert.equal(output.status, 200);
    assert.match(output.headers.get('content-disposition'), /attachment/);
    assert.match(output.body, expected);
  }
  const second = await app.restart();
  const state = (await second.request('state')).body;
  assert.deepEqual(state.settings, prefs);
  assert.equal(state.reports[0].id, report.id);
  assert.equal((await second.request('remove-report', { id: report.id })).status, 200);
  assert.equal((await second.request('report?id=' + report.id)).status, 404);
});

function comparisonInput(pairs) {
  return {
    dataKind: 'synthetic', baseline: pairs.map((pair) => ({ run: pair.baseline })),
    candidate: pairs.map((pair) => ({ run: pair.candidate })),
  };
}

test('studio fails unmatched captures and treats HTML-looking labels as invalid', async (t) => {
  const app = await fixture(t);
  const pairs = syntheticPairs();
  const input = comparisonInput(pairs);
  const matched = await app.request('compare', input);
  assert.equal(matched.status, 200, 'Comparison response: ' + JSON.stringify(matched.body));
  const first = matched.body.series.pairs[0];
  // 48 intervals at 110 ms, 199 at the run's tail value, and 9,753 at 10 ms.
  for (const [side, column, tail] of [['baseline', 'a', 25n], ['candidate', 'b', 22n]]) {
    const total = 48n * 110n + 199n * tail + 9753n * 10n;
    const expected = Number(10000n * 1000n) / Number(total);
    const frames = pairs[0][side].frames;
    assert.deepEqual(JSON.parse(JSON.stringify(frames)), frames);
    assert.deepEqual(first[side], { samples: 10000, measuredMs: Number(total) });
    assert.equal(first.metrics.averageFps[column], expected);
    const low1Reference = 100000 / Number(48n * 110n + 52n * tail);
    assert.ok(Math.abs(first.metrics.low1Fps[column] - low1Reference) <= low1Reference * Number.EPSILON * 2);
    assert.equal(first.metrics.low01Fps[column], 1000 / 110);
    assert.equal(first.metrics.p50Ms[column], 10);
    assert.equal(first.metrics.p95Ms[column], 10);
    assert.equal(first.metrics.p99Ms[column], Number(tail));
  }
  pairs[1].candidate.conditions.resolution = [640, 480];
  const mismatch = await app.request('compare', input);
  assert.equal(mismatch.status, 400);
  assert.match(mismatch.body.error, /Conditions differ/);
  pairs[1].candidate.conditions.resolution = [1280, 720];
  pairs[1].candidate.conditions.participant = '<img src=x>';
  const injected = await app.request('compare', input);
  assert.equal(injected.status, 400);
  assert.match(injected.body.error, /participant label/);
});

test('studio distinguishes report storage failure from invalid comparison input', async (t) => {
  const app = await fixture(t);
  const input = comparisonInput(syntheticPairs());
  const reports = path.join(app.directory, 'reports');
  fs.rmdirSync(reports);
  fs.writeFileSync(reports, 'blocked report directory');

  const blocked = await app.request('compare', input);
  assert.equal(blocked.status, 500, 'Comparison response: ' + JSON.stringify(blocked.body));
  assert.deepEqual(blocked.body, {
    error: 'A local file could not be read or written. Check its size and permissions.',
  });
  assert.equal(fs.readFileSync(reports, 'utf8'), 'blocked report directory');

  fs.unlinkSync(reports);
  fs.mkdirSync(reports);
  const recovered = await app.request('compare', input);
  assert.equal(recovered.status, 200, 'Comparison response: ' + JSON.stringify(recovered.body));
  const state = await app.request('state');
  assert.equal(state.status, 200);
  assert.deepEqual(state.body.reports.map((report) => report.id), [recovered.body.id]);
});

async function waitJob(app, id, acceptable) {
  for (let attempt = 0; attempt < 80; attempt++) {
    const { job } = (await app.request('job?id=' + id)).body;
    if (acceptable.includes(job?.phase)) return job;
    await delay(35);
  }
  throw Error('Capture fixture did not reach ' + acceptable.join(', '));
}

test('studio loads intact history despite damaged report metadata and settings', async (t) => {
  const app = await fixture(t);
  const usable = await app.request('sample-session', {});
  assert.equal(usable.status, 200);
  const id = randomUUID();
  const settings = path.join(app.directory, 'settings.json');
  fs.writeFileSync(settings, '{broken');
  fs.writeFileSync(path.join(app.directory, 'reports', id + '.json'),
    JSON.stringify({ id, createdAt: null, series: usable.body.series }));
  const state = await app.request('state');
  assert.equal(state.status, 200);
  assert.deepEqual(state.body.reports.map(report => report.id), [usable.body.id]);
  assert.deepEqual(state.body.settings, { collector: '', warmup: 60, duration: 60 });
  assert.equal(fs.readFileSync(settings, 'utf8'), '{broken');
  assert.equal((await app.request('settings', { collector: '', warmup: 20, duration: 90 })).status, 200);
  assert.equal((await app.request('state')).body.settings.duration, 90);
});

test('studio recovers invalid persisted settings field by field and validates new values', async (t) => {
  const observedCollectors = [];
  const app = await fixture(t, { detectConsole: collector => {
    observedCollectors.push(collector);
    return { version: '2.4.0' };
  } });
  const file = path.join(app.directory, 'settings.json');
  for (const [stored, expected] of [
    [{ collector: false, warmup: 601, duration: [90] }, { collector: '', warmup: 60, duration: 60 }],
    [{ collector: 'C:/qa/PresentMon.exe', warmup: '25', duration: 1800 },
      { collector: 'C:/qa/PresentMon.exe', warmup: 60, duration: 1800 }],
    [{ collector: '//remote/PresentMon.exe', warmup: 0, duration: 1.5 }, { collector: '', warmup: 0, duration: 60 }],
    [{ collector: '', warmup: -1, duration: 0 }, { collector: '', warmup: 60, duration: 60 }],
    [{ collector: '', warmup: 600, duration: 1801 }, { collector: '', warmup: 600, duration: 60 }],
  ]) {
    const original = JSON.stringify(stored);
    fs.writeFileSync(file, original);
    const state = await app.request('state');
    assert.equal(state.status, 200);
    assert.deepEqual(state.body.settings, expected);
    assert.equal((await app.request('collector', {})).status, 200);
    assert.equal(observedCollectors.at(-1), expected.collector || undefined);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  }
  const original = fs.readFileSync(file, 'utf8');
  for (const bad of [{ warmup: [20] }, { warmup: true }, { duration: 1801 }]) {
    assert.equal((await app.request('settings', { collector: '', warmup: 20, duration: 90, ...bad })).status, 400);
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  }
  const saved = await app.request('settings', { collector: '', warmup: '20', duration: '90' });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { collector: '', warmup: 20, duration: 90 });
});

test('synthetic capture is cancellable, preserves its provenance, and can be declared locally', async (t) => {
  const app = await fixture(t, { capture: () => assert.fail('Synthetic recording may not call PresentMon') });
  const first = (await app.request('simulate', {})).body;
  assert.equal(first.dataKind, 'synthetic');
  assert.equal((await app.request('cancel', {})).status, 200);
  assert.equal((await waitJob(app, first.id, ['cancelled'])).phase, 'cancelled');
  assert.equal((await app.request('state')).body.captures.length, 0);
  const second = (await app.request('simulate', {})).body;
  await waitJob(app, second.id, ['complete']);
  const info = (await app.request('capture-info?id=' + second.id)).body;
  assert.equal(info.dataKind, 'synthetic');
  assert.equal(info.streams[0].samples, 10000);
  const summary = await app.request('frame-summary?id=' + second.id + '&stream=' + info.streams[0].swapchain);
  assert.equal(summary.status, 200);
  assert.equal(summary.body.frames.samples, 10000);
  assert.equal(summary.body.dataKind, 'synthetic');

  const saved = await app.request('import', {
    id: second.id, swapchain: info.streams[0].swapchain,
    conditions: {
      participant: 'Synthetic baseline', minecraft: '1.21.1', javaMajor: 21,
      width: 1280, height: 720, renderDistance: 12, simulationDistance: 8, fpsCap: 0, warmupSeconds: 60,
      vsync: false, hardware: 'test computer', world: 'test world', graphics: 'tested settings',
      build: 'fixture build', route: 'fixture route',
    },
  });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.ready, true);
  const refused = await app.request('compare', {
    baseline: [{ id: second.id }], candidate: [{ id: second.id }], dataKind: 'measured',
  });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /cannot be used as measured/);
  assert.equal((await app.request('remove-capture', { id: second.id })).status, 200);
});

test('Studio inspects and imports an unmodified PresentMon v1 header', async (t) => {
  const app = await fixture(t);
  const id = randomUUID();
  const directory = path.join(app.directory, 'captures', id);
  const bytes = fs.readFileSync(path.join(__dirname, 'test-fixtures', 'presentmon-2.4.0-v1-redacted.csv'));
  fs.mkdirSync(directory);
  fs.writeFileSync(path.join(directory, 'capture.csv'), bytes);
  fs.writeFileSync(path.join(directory, 'capture.json'), JSON.stringify({
    schema: 1, type: 'rezeal-presentmon-capture', dataKind: 'synthetic',
    observed: { processId: 42, processEvidence: 'windows-process', collectorVersion: '2.4.0',
      csvSha256: createHash('sha256').update(bytes).digest('hex') },
    requested: { delaySeconds: 60, durationSeconds: 15 },
  }));
  const info = await app.request('capture-info?id=' + id);
  assert.equal(info.status, 200);
  const [{ swapchain, samples, measuredMs }] = info.body.streams;
  const summary = await app.request('frame-summary?id=' + id + '&stream=' + swapchain);
  assert.equal(summary.status, 200);
  assert.equal(summary.body.frames.samples, samples);
  assert.equal(summary.body.frames.measuredMs, measuredMs);
  const result = await app.request('import', { id, swapchain, conditions: {
    participant: 'Fixture A', application: 'QA Graphics', scenario: 'fixture scene', hardware: 'fixture hardware',
    graphics: 'fixture settings', build: 'fixture build', route: 'fixture route', width: 1280, height: 720,
    fpsCap: 0, warmupSeconds: 60, vsync: false,
  } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.ready, false);
});

test('studio separates host observations, application selection, synthetic preview, and session reports', async (t) => {
  const app = await fixture(t, {
    listTargets: target => [{ pid: 42, executable: 'Fixture.exe', evidence: target === 'application' ? 'windows-process' : 'minecraft-main', selection: 'a'.repeat(64) }],
    systemProfile: async () => ({ source: 'fixture', os: { platform: 'test' }, cpu: { model: 'Fixture CPU' }, memoryBytes: 128, video: null }),
    capture: () => assert.fail('This test does not start PresentMon'),
  });
  const processes = await app.request('processes', { target: 'application' });
  assert.equal(processes.status, 200);
  assert.equal(processes.body[0].evidence, 'windows-process');
  const profile = await app.request('profile', {});
  assert.equal(profile.body.cpu.model, 'Fixture CPU');
  assert.equal((await app.request('monitor')).body.preview, null);
  assert.equal((await app.request('preview', { start: true })).status, 200);
  const state = (await app.request('monitor')).body;
  assert.equal(state.preview.dataKind, 'synthetic');
  assert.match(state.frameSource, /after a completed/);
  assert.ok(state.telemetry.history.length <= 120);
  assert.equal((await app.request('preview', { start: false })).status, 200);
  const record = await app.request('sample-session', {});
  assert.equal(record.status, 200, JSON.stringify(record.body));
  assert.equal(record.body.series.comparisons.length, 2);
  assert.equal(record.body.series.observations, null);
  const saved = (await app.request('state')).body.reports[0];
  assert.equal(saved.session, 'Synthetic renderer study');
  const exportResult = await app.request('export?id=' + saved.id + '&format=html');
  assert.equal(exportResult.status, 200);
  assert.match(exportResult.body, /Synthetic inputs/);
  assert.doesNotMatch(exportResult.body, /Fixture CPU/);
});
