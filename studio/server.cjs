'use strict';

const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, timingSafeEqual, createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { importPresentMon, compareSeries, renderReport } = require('../api.cjs');
const { capture, detectConsole, listTargets, targetMode, boundedInteger } = require('../capture.cjs');
const { captureCoverage, readFrames } = require('../runs.cjs');
const { readCapture } = require('../wizard.cjs');
const { createMonitor, systemProfile } = require('../telemetry.cjs');
const { createSession, renderLabReport } = require('../laboratory.cjs');
const { syntheticSeries, syntheticPairs, sampleCsv } = require('./demo.cjs');
const { createStorage, invalid } = require('./storage.cjs');

const MAX_BODY = 4 * 1024 * 1024;
const STATIC = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function send(res, status, data, contentType = 'application/json', headers = {}) {
  const payload = contentType === 'application/json' ? JSON.stringify(data) : data;
  res.writeHead(status, {
    'Content-Type': contentType + '; charset=utf-8',
    'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store', ...headers,
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function body(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) {
    req.resume();
    throw invalid('Expected a JSON request.', 415);
  }
  if (Number(req.headers['content-length']) > MAX_BODY) {
    req.resume();
    throw invalid('Request is too large.', 413);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    req.on('data', (chunk) => {
      length += chunk.length;
      if (length > MAX_BODY) {
        chunks.length = 0;
        reject(invalid('Request is too large.', 413));
        return;
      }
      chunks.push(chunk);
    });
    req.once('error', reject);
    req.once('end', () => {
      if (length > MAX_BODY) return;
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
        resolve(value);
      } catch {
        reject(invalid('Invalid JSON request object.'));
      }
    });
  });
}

function checkToken(actual, token) {
  if (typeof actual !== 'string' || actual.length !== token.length) return false;
  const candidate = Buffer.from(actual);
  return candidate.length === token.length && timingSafeEqual(candidate, Buffer.from(token));
}

function reportError(error) {
  if (error.code) return { status: 500, message: 'A local file could not be read or written. Check its size and permissions.' };
  if (error instanceof SyntaxError) return { status: 400, message: 'A local record contains invalid JSON.' };
  return { status: error.status ?? 400, message: error.message };
}

function integer(input, min, max, label) {
  return boundedInteger(input, min, max, label);
}

function declaration(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('Enter the declared benchmark conditions.');
  function fingerprint(field) {
    const supplied = input[field];
    const value = typeof supplied === 'string' ? supplied.trim() : '';
    if (typeof value !== 'string' || !value || value.length > 512 || /[\r\n]/.test(value)) {
      throw invalid('Enter a short reference for ' + field + '.');
    }
    if (/^[a-f0-9]{64}$/.test(value)) return value;
    return createHash('sha256').update(value).digest('hex');
  }
  if (typeof input.vsync !== 'boolean') throw invalid('Choose the VSync setting.');
  const shared = {
    participant: input.participant,
    resolution: [integer(input.width, 320, 16384, 'Width'), integer(input.height, 320, 16384, 'Height')],
    fpsCap: integer(input.fpsCap, 0, 2000, 'FPS cap'),
    warmupSeconds: integer(input.warmupSeconds, 60, 3600, 'Actual warm-up'),
    vsync: input.vsync, hardwareSha256: fingerprint('hardware'),
    settingsSha256: fingerprint('graphics'), buildSha256: fingerprint('build'), replaySha256: fingerprint('route'),
  };
  if (Object.hasOwn(input, 'application')) {
    return { ...shared, application: input.application, scenarioSha256: fingerprint('scenario') };
  }
  return { ...shared, minecraft: input.minecraft, javaMajor: integer(input.javaMajor, 1, 999, 'Java major version'),
    worldSha256: fingerprint('world'),
    renderDistance: integer(input.renderDistance, 2, 64, 'Render distance'),
    simulationDistance: integer(input.simulationDistance, 2, 64, 'Simulation distance') };
}

function validatedSettings(input) {
  const collector = input.collector;
  if (typeof collector !== 'string' || collector.length > 1024 || /[\r\n\0]/.test(collector)
      || (collector && !/^[a-z]:[\\/]/i.test(collector))) {
    throw invalid('Enter an absolute Windows path to a trusted local PresentMon Console, or leave it blank.');
  }
  return {
    collector: collector.trim(), warmup: integer(input.warmup, 0, 600, 'Warm-up'),
    duration: integer(input.duration, 1, 1800, 'Duration'),
  };
}

async function simulateCapture({ out, pid, signal, onProgress }) {
  for (const [index, phase] of ['warmup', 'recording', 'finishing'].entries()) {
    onProgress({ phase, elapsedSeconds: index });
    await delay(650, undefined, { signal });
  }
  const bytes = sampleCsv(pid, 18 + pid % 8);
  fs.mkdirSync(out, { mode: 0o700 });
  fs.writeFileSync(path.join(out, 'capture.csv'), bytes, { flag: 'wx', mode: 0o600 });
  fs.writeFileSync(path.join(out, 'capture.json'), JSON.stringify({
    schema: 1, type: 'rezeal-presentmon-capture', dataKind: 'synthetic',
    observed: {
      processId: pid, processEvidence: 'java-game-arguments', collectorVersion: '2.4.0',
      csvSha256: createHash('sha256').update(bytes).digest('hex'),
    },
    requested: { delaySeconds: 1, durationSeconds: 2 },
  }), { flag: 'wx', mode: 0o600 });
}

async function startStudio(options = {}, dependencies = {}) {
  const dataDir = options.dataDir ?? path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'Rezeal Performance');
  const storage = createStorage(dataDir);
  const token = randomBytes(32).toString('hex');
  const captureGame = dependencies.capture ?? capture;
  const detect = dependencies.detectConsole ?? detectConsole;
  const processes = dependencies.listTargets ?? dependencies.listMinecraft ?? listTargets;
  const monitor = dependencies.monitor ?? createMonitor();
  const getProfile = dependencies.systemProfile ?? systemProfile;
  const assets = new Map([...STATIC].map(([route, [file, mime]]) =>
    [route, [fs.readFileSync(path.join(__dirname, file)), mime]]));
  let origin;
  let authority;
  let active = null;
  let last = null;
  let profile = null;
  let profileTask = null;
  let profileAt = 0;

  function loadCapture(id) {
    const { bytes, metadata } = readCapture(storage.capturePath(id));
    return { bytes, metadata, streams: captureCoverage(bytes, metadata.observed.processId) };
  }

  function beginCapture(input, synthetic = false) {
    if (!synthetic && input.confirm !== true) throw invalid('Confirm that recording is allowed now.');
    if (active) throw invalid('One capture is already running.', 409);
    const { id, directory } = storage.newCapture();
    const controller = new AbortController();
    const settings = validatedSettings(storage.settings());
    const target = synthetic ? 'minecraft' : targetMode(input.target);
    const pid = synthetic ? (parseInt(id.slice(0, 8), 16) || 1) : integer(input.pid, 1, 4294967295, 'Target process ID');
    const warmup = synthetic ? 1 : integer(input.warmup, 0, 600, 'Warm-up');
    const duration = synthetic ? 2 : integer(input.duration, 1, 1800, 'Duration');
    const job = { id, phase: 'checking', elapsedSeconds: 0, warmup, duration, dataKind: synthetic ? 'synthetic' : 'measured' };
    active = { job, controller, finished: null };
    active.finished = new Promise((resolve) => setImmediate(resolve)).then(async () => {
      try {
        await (synthetic ? simulateCapture : captureGame)({
          pid, warmup, duration, out: directory, presentmon: settings.collector || undefined,
          target, selection: input.selection,
          signal: controller.signal, onProgress: (update) => {
            if (!controller.signal.aborted) Object.assign(job, update);
          },
        });
        last = { ...job, phase: 'complete' };
      } catch (error) {
        last = { ...job, phase: controller.signal.aborted ? 'cancelled' : 'failed', error: reportError(error).message };
      } finally {
        active = null;
      }
    });
    return job;
  }

  function cancelCapture() {
    if (!active) throw invalid('No capture is running.', 409);
    active.job.phase = 'cancelling';
    active.controller.abort();
    return active.job;
  }

  function runInput(item, dataKind) {
    if (!item || typeof item !== 'object') throw invalid('Invalid comparison input.');
    const fields = Object.keys(item);
    if (fields.length !== 1) throw invalid('Choose one local capture or one run JSON.');
    if (fields[0] === 'id') {
      if (storage.captureKind(item.id) !== dataKind) throw invalid('Local capture provenance differs. Synthetic captures cannot be used as measured inputs.');
      return storage.readRun(item.id);
    }
    if (fields[0] === 'run') return item.run;
    throw invalid('Invalid comparison source.');
  }

  function compare(input) {
    if (!Array.isArray(input.baseline) || !Array.isArray(input.candidate)
        || input.baseline.length < 1 || input.baseline.length > 100
        || input.baseline.length !== input.candidate.length) {
      throw invalid('Add the same number of baseline and candidate runs, in matched order.');
    }
    const pairs = input.baseline.map((baseline, index) => ({
      baseline: runInput(baseline, input.dataKind), candidate: runInput(input.candidate[index], input.dataKind),
    }));
    return storage.saveReport(compareSeries(pairs, { dataKind: input.dataKind }));
  }

  function saveSession(input) {
    const group = values => {
      if (!Array.isArray(values) || values.length > 30) throw invalid('Each session group supports up to 30 runs.');
      return values.map(item => runInput(item, input.dataKind));
    };
    if (!Array.isArray(input.candidates) || input.candidates.length > 5) throw invalid('A session supports up to five candidate groups.');
    const { name, dataKind, policy } = input;
    const report = createSession({ name, dataKind, policy, baseline: group(input.baseline),
      candidates: input.candidates.map(candidate => ({ name: candidate?.name, runs: group(candidate?.runs) })),
    }, dataKind === 'measured' ? {
      profile: input.includeProfile === true ? profile : null,
      telemetry: input.includeTelemetry === true ? { ...monitor.snapshot().latest, source: 'Node os and process', scope: 'Host and Studio process' } : null,
    } : {});
    return storage.saveReport(report);
  }

  const server = http.createServer({
    headersTimeout: 8000, requestTimeout: 20000, connectionsCheckingInterval: 1000, maxHeaderSize: 8192,
  }, async (req, res) => {
    try {
      if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== origin)
          || req.headers['sec-fetch-site'] === 'cross-site') {
        send(res, 403, { error: 'Wrong origin.' });
        return;
      }
      const url = new URL(req.url, origin);
      if (url.origin !== origin) throw invalid('Invalid URL.');
      const resource = assets.get(url.pathname);
      if (req.method === 'GET' && resource) {
        send(res, 200, resource[0], resource[1]);
        return;
      }
      if (!checkToken(req.headers['x-rezeal-token'], token)) {
        send(res, 401, { error: 'Open the studio URL printed by the local program.' });
        return;
      }
      const route = req.method + ' ' + url.pathname;
      const id = url.searchParams.get('id');
      if (route === 'GET /api/state') {
        send(res, 200, {
          reports: storage.reportList(), captures: storage.captureList(), settings: storage.settings(),
          active: active?.job ?? null, last, platform: process.platform,
        });
      } else if (route === 'GET /api/job') {
        const latest = active?.job ?? last;
        send(res, 200, { job: latest?.id === id ? latest : null });
      } else if (route === 'GET /api/monitor') {
        send(res, 200, { telemetry: monitor.snapshot(), preview: monitor.syntheticPreview(), capture: active?.job ?? null,
          frameSource: 'Real frame metrics are available after a completed PresentMon capture.' });
      } else if (route === 'GET /api/capture-info') {
        if (active?.job.id === id) throw invalid('Wait for capture to finish.', 409);
        const data = loadCapture(id);
        send(res, 200, { dataKind: data.metadata.dataKind, observed: data.metadata.observed, requested: data.metadata.requested, streams: data.streams });
      } else if (route === 'GET /api/frame-summary') {
        if (active) throw invalid('Wait for the current capture to finish before analyzing a capture.', 409);
        const { bytes, metadata } = readCapture(storage.capturePath(id));
        const { frames } = readFrames(bytes, { processId: metadata.observed.processId, swapchain: url.searchParams.get('stream') });
        send(res, 200, { dataKind: metadata.dataKind, frames, source: 'PresentMon CSV ' + metadata.observed.collectorVersion });
      } else if (route === 'GET /api/report') {
        send(res, 200, storage.readReport(id));
      } else if (route === 'GET /api/export') {
        const format = url.searchParams.get('format');
        const type = { json: ['json', 'application/octet-stream'], markdown: ['md', 'text/markdown'], html: ['html', 'text/html'] };
        if (!Object.hasOwn(type, format)) throw invalid('Choose JSON, Markdown, or HTML.');
        const [extension, mime] = type[format];
        const { series } = storage.readReport(id);
        const render = series.type === 'rezeal-performance-laboratory' ? renderLabReport : renderReport;
        send(res, 200, render(series, format), mime, {
          'Content-Disposition': 'attachment; filename="rezeal-benchmark.' + extension + '"',
        });
      } else if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
        const input = await body(req);
        let result;
        switch (route) {
          case 'POST /api/settings': result = storage.writeSettings(validatedSettings(input)); break;
          case 'POST /api/collector': {
            if (active) throw invalid('Wait for capture to finish before probing the collector.', 409);
            const { version } = detect(validatedSettings(storage.settings()).collector || undefined);
            result = { version };
            break;
          }
          case 'POST /api/processes':
            if (active) throw invalid('Wait for capture to finish before refreshing processes.', 409);
            result = processes(targetMode(input.target));
            break;
          case 'POST /api/profile':
            if (active) throw invalid('Wait for capture to finish before querying hardware.', 409);
            if (!profile || Date.now() - profileAt > 30000) {
              profileTask ??= getProfile().then(value => { profile = value; profileAt = Date.now(); }).finally(() => { profileTask = null; });
              await profileTask;
            }
            result = profile;
            break;
          case 'POST /api/preview':
            if (input.start === true) monitor.startPreview();
            else if (input.start === false) monitor.stopPreview();
            else throw invalid('Choose whether to start or stop the synthetic preview.');
            result = {};
            break;
          case 'POST /api/capture': result = beginCapture(input); break;
          case 'POST /api/simulate': result = beginCapture(input, true); break;
          case 'POST /api/cancel': result = cancelCapture(); break;
          case 'POST /api/import': {
            if (active?.job.id === input.id) throw invalid('Wait for capture to finish.', 409);
            const { bytes, metadata, streams } = loadCapture(input.id);
            if (!streams.some((stream) => stream.swapchain === input.swapchain)) throw invalid('Select a valid observed gameplay stream.');
            const conditions = declaration(input.conditions);
            if (Boolean(conditions.application) !== (metadata.observed.processEvidence === 'windows-process')) {
              throw invalid('Use the workload conditions matching the selected capture target type.');
            }
            const run = importPresentMon(bytes, {
              processId: metadata.observed.processId, collectorVersion: metadata.observed.collectorVersion,
              swapchain: input.swapchain, runConditions: conditions, dataKind: metadata.dataKind,
            });
            storage.writeRun(input.id, run);
            result = { ready: run.comparisonReady };
            break;
          }
          case 'POST /api/synthetic': result = storage.saveReport(syntheticSeries()); break;
          case 'POST /api/sample-session': {
            const first = syntheticPairs([[30, 22], [31, 23], [32, 24]]);
            const second = syntheticPairs([[30, 54], [31, 58], [32, 56]], 'Experimental build');
            result = storage.saveReport(createSession({ name: 'Synthetic renderer study', dataKind: 'synthetic',
              baseline: first.map(pair => pair.baseline),
              candidates: [
                { name: 'Candidate A', runs: first.map(pair => pair.candidate) },
                { name: 'Candidate B', runs: second.map(pair => pair.candidate) },
              ],
              policy: { allowSynthetic: true, thresholds: { averageFps: { maxRegressionPct: 3 }, p99Ms: { maxRegressionPct: 5 } } },
            }));
            break;
          }
          case 'POST /api/compare': result = compare(input); break;
          case 'POST /api/session': result = saveSession(input); break;
          case 'POST /api/remove-report': storage.removeReport(input.id); result = {}; break;
          case 'POST /api/remove-capture':
            if (active?.job.id === input.id) throw invalid('Wait for capture to finish.', 409);
            storage.removeCapture(input.id); result = {}; break;
          default: throw invalid('Route not found.', 404);
        }
        send(res, 200, result);
      } else {
        send(res, 404, { error: 'Route not found.' });
      }
    } catch (error) {
      const result = reportError(error);
      if (!res.headersSent) send(res, result.status, { error: result.message });
    }
  });
  server.maxConnections = 12;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  authority = '127.0.0.1:' + server.address().port;
  origin = 'http://' + authority;
  return {
    origin, url: origin + '/#' + token,
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      // Shutdown also stops Node's request timeout checks. Drop incomplete requests explicitly.
      server.closeAllConnections();
      const running = active;
      if (running) {
        running.controller.abort();
        await running.finished;
      }
      await closed;
    },
  };
}

async function runStudio({ dataDir, open }) {
  if (open !== undefined && open !== 'yes') throw invalid('Use --open yes to explicitly open the studio in your browser.');
  if (open && process.platform !== 'win32') throw invalid('Automatic browser opening is available only on Windows. Open the printed local URL.');
  const studio = await startStudio({ dataDir });
  console.log('Rezeal Performance · open this private local URL:\n' + studio.url + '\nPress Ctrl+C here to stop.');
  if (open) {
    const executable = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'rundll32.exe');
    const browser = spawn(executable, ['url.dll,FileProtocolHandler', studio.url], {
      windowsHide: true, stdio: 'ignore', shell: false,
    });
    browser.on('error', () => console.error('Could not open the browser. Use the printed local URL.'));
  }
  return new Promise((resolve, reject) => {
    let closing = false;
    async function stop() {
      if (closing) return;
      closing = true;
      process.removeListener('SIGINT', stop);
      process.removeListener('SIGTERM', stop);
      try { await studio.close(); resolve('Studio stopped.'); } catch (error) { reject(error); }
    }
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  });
}

module.exports = { startStudio, runStudio };
