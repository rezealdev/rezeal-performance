'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { read } = require('../runs.cjs');

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DEFAULTS = { collector: '', warmup: 60, duration: 60 };
const REPORT_LIMIT = 1024 * 1024;

function invalid(message, status = 400) {
  return Object.assign(Error(message), { status });
}

function validatedSettings(input, fromDisk = false) {
  const { collector } = input;
  const validCollector = typeof collector === 'string' && collector.length <= 1024
    && !/[\r\n\0]/.test(collector) && (!collector || /^[a-z]:[\\/]/i.test(collector));
  if (!validCollector && !fromDisk) {
    throw invalid('Enter an absolute Windows path to a trusted local PresentMon Console, or leave it blank.');
  }
  function timing(key, min, max, label) {
    const value = input[key];
    // The settings form sends digit strings. Persisted settings use JSON numbers.
    const number = !fromDisk && typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    if (Number.isSafeInteger(number) && number >= min && number <= max) return number;
    if (fromDisk) return DEFAULTS[key];
    throw invalid(label + ' must be an integer from ' + min + ' to ' + max + '.');
  }
  return { collector: validCollector ? collector.trim() : DEFAULTS.collector,
    warmup: timing('warmup', 0, 600, 'Warm-up'), duration: timing('duration', 1, 1800, 'Duration') };
}

function folder(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw invalid('Local data directory must be a regular directory.');
  return directory;
}

function json(file, limit) {
  return JSON.parse(read(file, limit));
}

function atomicWrite(file, value, limit) {
  const output = Buffer.from(JSON.stringify(value, null, 2) + '\n');
  if (output.length > limit) throw invalid('Local record exceeds its size limit.', 413);
  const temporary = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  try {
    fs.writeFileSync(temporary, output, { flag: 'wx', mode: 0o600 });
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function entries(directory, extension) {
  folder(directory);
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => extension
      ? entry.isFile() && entry.name.endsWith(extension) && ID.test(entry.name.slice(0, -extension.length))
      : entry.isDirectory() && ID.test(entry.name));
}

function createStorage(dataDir) {
  const root = folder(path.resolve(dataDir));
  const captures = folder(path.join(root, 'captures'));
  const reports = folder(path.join(root, 'reports'));
  const prefs = path.join(root, 'settings.json');

  function byId(parent, id, extension = '') {
    if (typeof id !== 'string' || !ID.test(id)) throw invalid('Invalid local record ID.');
    return path.join(parent, id + extension);
  }

  function capturePath(id, requireExisting = true) {
    const location = byId(captures, id);
    if (requireExisting) {
      const stat = fs.lstatSync(location, { throwIfNoEntry: false });
      if (!stat?.isDirectory() || stat.isSymbolicLink()) throw invalid('Capture was not found.', 404);
    }
    return location;
  }

  function readReport(id) {
    const file = byId(reports, id, '.json');
    if (!fs.existsSync(file)) throw invalid('Report was not found.', 404);
    return json(file, REPORT_LIMIT);
  }

  return {
    root,
    settings() {
      if (!fs.existsSync(prefs)) return { ...DEFAULTS };
      try {
        const saved = json(prefs, 8192);
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { ...DEFAULTS };
        return validatedSettings(saved, true);
      } catch (error) {
        // Keep the damaged file for diagnosis until the operator saves settings again.
        if (error instanceof SyntaxError) return { ...DEFAULTS };
        throw error;
      }
    },
    writeSettings(value) {
      atomicWrite(prefs, value, 8192);
      return value;
    },
    newCapture() {
      if (entries(captures).length >= 30) throw invalid('Capture storage is full. Archive or remove a capture first.', 409);
      const id = randomUUID();
      return { id, directory: capturePath(id, false) };
    },
    capturePath,
    captureKind(id) {
      const data = json(path.join(capturePath(id), 'capture.json'), 16384);
      const kind = data.dataKind ?? 'measured';
      if (!['measured', 'synthetic'].includes(kind)) throw invalid('Invalid local capture origin.');
      return kind;
    },
    readRun(id) {
      const file = path.join(capturePath(id), 'run.json');
      if (!fs.existsSync(file)) throw invalid('Save declared conditions for this capture first.', 409);
      return json(file, 65536);
    },
    writeRun(id, run) {
      if (fs.existsSync(path.join(capturePath(id), 'run.json'))) throw invalid('This capture already has declared conditions.', 409);
      atomicWrite(path.join(capturePath(id), 'run.json'), run, 65536);
    },
    captureList() {
      return entries(captures).slice(0, 30).map(({ name }) => {
        const dir = capturePath(name);
        let valid = false;
        let dataKind = null;
        let run = null;
        try {
          const metadata = json(path.join(dir, 'capture.json'), 16384);
          valid = metadata.type === 'rezeal-presentmon-capture';
          dataKind = valid ? (metadata.dataKind ?? 'measured') : null;
          if (valid && fs.existsSync(path.join(dir, 'run.json'))) {
            const saved = this.readRun(name);
            run = { participant: saved.conditions.participant, ready: saved.comparisonReady };
          }
        } catch { valid = false; }
        return { id: name, valid, dataKind, run, createdAt: fs.statSync(dir).birthtime.toISOString() };
      }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    removeCapture(id) {
      const dir = capturePath(id);
      const names = ['capture.csv', 'capture.json', 'run.json'];
      if (fs.readdirSync(dir).some((name) => !names.includes(name))) throw invalid('Capture contains unrecognized files. Archive the folder manually.', 409);
      for (const name of names) fs.rmSync(path.join(dir, name), { force: true });
      fs.rmdirSync(dir);
    },
    readReport,
    saveReport(series) {
      if (entries(reports, '.json').length >= 50) throw invalid('Report storage is full. Export or remove a report first.', 409);
      const id = randomUUID();
      const record = { id, createdAt: new Date().toISOString(), series };
      atomicWrite(byId(reports, id, '.json'), record, REPORT_LIMIT);
      return record;
    },
    reportList() {
      return entries(reports, '.json').slice(0, 50).flatMap(({ name }) => {
        try {
          const key = name.slice(0, -5);
          const { id, createdAt, series } = readReport(key);
          if (id !== key || typeof createdAt !== 'string'
              || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(createdAt)) return [];
          if (series.type === 'rezeal-performance-laboratory') {
            return [{ id, createdAt, dataKind: series.dataKind, session: series.name, groups: series.comparisons.length }];
          }
          if (series.type !== 'rezeal-performance-series') return [];
          return [{ id, createdAt, dataKind: series.dataKind, baseline: series.baselineLabel, candidate: series.candidateLabel, pairs: series.pairs.length }];
        } catch { return []; }
      }).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    removeReport(id) {
      readReport(id);
      fs.unlinkSync(byId(reports, id, '.json'));
    },
  };
}

module.exports = { createStorage, invalid, validatedSettings };
