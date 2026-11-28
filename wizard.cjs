'use strict';

const fs = require('node:fs');
const { join, resolve } = require('node:path');
const { createHash } = require('node:crypto');
const { createInterface } = require('node:readline/promises');
const { conditions, importPresentMon, presentMonStreams, read } = require('./runs.cjs');
const { boundedInteger } = require('./capture.cjs');
const { compareSeries } = require('./series.cjs');

const DIGEST = /^[a-f0-9]{64}$/;
const VERSION = /^\d{1,6}\.\d{1,6}(?:\.\d{1,6})?$/;
const PROCESS_MARKERS = ['minecraft-main', 'fabric-knot-client', 'forge-client-target', 'java-game-arguments', 'windows-process'];

function readCapture(input) {
  const file = resolve(input);
  const info = fs.lstatSync(file);
  if (!info.isDirectory()) return { bytes: read(file), metadata: null };
  const bytes = read(join(file, 'capture.csv'));
  const metadata = JSON.parse(read(join(file, 'capture.json'), 16384));
  const observed = metadata.observed;
  const requested = metadata.requested;
  const dataKind = metadata.dataKind ?? 'measured';
  if (metadata.schema !== 1 || metadata.type !== 'rezeal-presentmon-capture' || !['measured', 'synthetic'].includes(dataKind) || !observed || !requested
      || typeof observed.collectorVersion !== 'string' || !VERSION.test(observed.collectorVersion)
      || !PROCESS_MARKERS.includes(observed.processEvidence)
      || typeof observed.csvSha256 !== 'string' || observed.csvSha256 !== createHash('sha256').update(bytes).digest('hex')) {
    throw Error('Capture metadata does not match the CSV. Use a complete capture directory or import the CSV as a manual record.');
  }
  const processId = boundedInteger(observed.processId, 1, 4294967295, 'Process ID');
  const delaySeconds = boundedInteger(requested.delaySeconds, 0, 600, 'Requested delay');
  const durationSeconds = boundedInteger(requested.durationSeconds, 1, 1800, 'Requested duration');
  return {
    bytes,
    metadata: {
      dataKind,
      observed: { processId, processEvidence: observed.processEvidence, collectorVersion: observed.collectorVersion, csvSha256: observed.csvSha256 },
      requested: { delaySeconds, durationSeconds },
    },
  };
}

async function guidedBenchmark({ out, ask, say = () => {} }) {
  const directory = resolve(out);
  if (fs.existsSync(directory)) throw Error('Wizard output already exists. Choose a new directory.');

  async function answer(label, fallback, valid = (value) => value.length > 0) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const value = (await ask(label + (fallback === undefined ? '' : ' [' + fallback + ']') + ': ')).trim() || fallback;
      if (typeof value === 'string' && valid(value)) return value;
      say('Invalid ' + label.toLowerCase() + '. Try again.');
    }
    throw Error('Could not read a valid value for ' + label.toLowerCase() + '.');
  }

  const numeric = async (label, min, max, fallback) => {
    const value = await answer(label + ' (' + min + '–' + max + ')', fallback, (value) => {
      try { boundedInteger(value, min, max, label); return true; } catch { return false; }
    });
    return Number(value);
  };
  const fingerprint = (label) => answer(label + ' SHA-256', undefined, (value) => value.length === 64 && DIGEST.test(value));
  const kind = await answer('Data kind (measured or synthetic)', undefined, (value) => ['measured', 'synthetic'].includes(value));
  const count = await numeric('Matched pairs', 1, 100, '3');
  say('Declare the shared setup. Use project aliases and hashes from your own non-identifying records.');
  const minecraft = await answer('Minecraft version', undefined, (value) => /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,47}$/.test(value));
  const javaMajor = await numeric('Java major version', 1, 999);
  const width = await numeric('Resolution width', 320, 16384, '1280');
  const height = await numeric('Resolution height', 320, 16384, '720');
  const shared = {
    minecraft, javaMajor, resolution: [width, height],
    renderDistance: await numeric('Render distance', 2, 64, '12'),
    simulationDistance: await numeric('Simulation distance', 2, 64, '8'),
    fpsCap: await numeric('FPS cap (0 is uncapped)', 0, 2000, '0'),
    vsync: (await answer('VSync (yes/no)', 'no', (value) => ['yes', 'no'].includes(value))) === 'yes',
    warmupSeconds: await numeric('Warm-up seconds actually used', 60, 3600, '60'),
    hardwareSha256: await fingerprint('Non-identifying hardware'),
    worldSha256: await fingerprint('World inventory'),
    settingsSha256: await fingerprint('Effective graphics settings'),
    replaySha256: await fingerprint('Camera route'),
  };

  const groups = {};
  for (const side of ['baseline', 'candidate']) {
    const participant = await answer(side + ' build label', undefined, (value) => /^[A-Za-z0-9][A-Za-z0-9 _.()+-]{0,47}$/.test(value));
    groups[side] = conditions({ ...shared, participant, buildSha256: await fingerprint(side + ' inventory') });
  }

  const pairs = [];
  const evidence = [];
  const manifest = { dataKind: kind, pairs: [] };
  for (let index = 1; index <= count; index++) {
    const pair = {};
    const filenames = {};
    for (const side of ['baseline', 'candidate']) {
      say('Pair ' + index + ' · ' + side);
      const input = await answer('Capture directory or CSV path');
      const { bytes, metadata } = readCapture(input);
      if (kind === 'measured' && metadata?.dataKind === 'synthetic') throw Error('A synthetic capture cannot be used as a measured run.');
      const processId = metadata?.observed.processId ?? await numeric('CSV process ID', 1, 4294967295);
      const collectorVersion = metadata?.observed.collectorVersion
        ?? await answer('Collector version used (e.g. 2.4.0)', undefined, (value) => VERSION.test(value));
      const streams = presentMonStreams(bytes, processId);
      if (!streams.length) throw Error('No CSV swap chains for the selected process in pair ' + index + ' (' + side + ').');
      say('Streams observed in CSV: ' + streams.map((stream) => stream.swapchain + ' (' + stream.rows + ' rows)').join(', '));
      const swapchain = (await answer('Confirm gameplay swap chain', undefined,
        (value) => streams.some((stream) => stream.swapchain === value.toLowerCase()))).toLowerCase();

      pair[side] = importPresentMon(bytes, { processId, swapchain, collectorVersion, runConditions: groups[side], dataKind: kind });
      filenames[side] = side + '-' + index + '.json';
      evidence.push({
        pair: index, side, runFile: filenames[side],
        observed: { swapchain, csvSha256: pair[side].inputSha256 },
        recordedByCollector: metadata?.observed ?? null,
        requestedByCollector: metadata?.requested ?? null,
        declared: { dataKind: kind, ...groups[side], ...(metadata ? {} : { processId, collectorVersion }) },
      });
    }
    manifest.pairs.push(filenames);
    pairs.push(pair);
  }

  compareSeries(pairs, { dataKind: kind });
  fs.mkdirSync(directory);
  const write = (name, value) => fs.writeFileSync(join(directory, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  for (const [index, pair] of pairs.entries()) {
    for (const side of ['baseline', 'candidate']) write(manifest.pairs[index][side], pair[side]);
  }
  write('wizard-evidence.json', { schema: 1, runs: evidence });
  write('manifest.json', manifest);
  say('Wrote a validated series manifest. Run compare-series with the new manifest to export a report.');
  return 'rezeal-wizard-session';
}

async function terminalWizard(out) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error('Wizard requires an interactive terminal. Use import-presentmon and compare-series for automation.');
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const controller = new AbortController();
  terminal.once('SIGINT', () => controller.abort());
  try {
    return await guidedBenchmark({
      out, ask: (prompt) => terminal.question(prompt, { signal: controller.signal }), say: (message) => console.log(message),
    });
  } catch (error) {
    if (controller.signal.aborted) throw Error('Wizard cancelled.');
    throw error;
  } finally {
    terminal.close();
  }
}

module.exports = { guidedBenchmark, terminalWizard, readCapture };
