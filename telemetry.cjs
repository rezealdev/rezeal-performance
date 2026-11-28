'use strict';

const os = require('node:os');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { stats } = require('./runs.cjs');

const SAMPLE_MS = 1000;
const MAX_HISTORY = 120;
const PREVIEW_SECONDS = 30;
const PREVIEW_WINDOW = 1200;
const query = promisify(execFile);
const positive = value => Number.isSafeInteger(value) && value > 0 ? value : null;

function model(value) {
  return typeof value === 'string' && /^[\w .(),+@®™©-]{1,96}$/u.test(value.trim())
    && !/\S@\S/.test(value) ? value.trim() : null;
}

function reportObservations({ profile, telemetry }) {
  const validObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const release = value => typeof value === 'string' && /^[\w.+-]{1,64}$/.test(value) ? value : null;
  const counter = value => Number.isFinite(value) && value >= 0 ? value : null;
  const bytes = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  return {
    profile: validObject(profile) ? {
      source: ['Node os', 'Node os; Windows CIM video controller'].includes(profile.source) ? profile.source : null,
      os: {
        platform: ['win32', 'linux', 'darwin', 'freebsd', 'openbsd', 'aix', 'sunos', 'android'].includes(profile.os?.platform)
          ? profile.os.platform : null,
        release: release(profile.os?.release),
        arch: ['x64', 'arm64', 'ia32', 'arm', 'ppc64', 's390x', 'riscv64', 'loong64', 'mips', 'mipsel'].includes(profile.os?.arch)
          ? profile.os.arch : null,
      },
      cpu: { model: model(profile.cpu?.model), logicalCores: positive(profile.cpu?.logicalCores) },
      memoryBytes: positive(profile.memoryBytes),
      video: Array.isArray(profile.video) ? profile.video.slice(0, 8).filter(row => model(row?.model)).map(row => ({
        model: model(row.model),
        driver: typeof row.driver === 'string' && /^[\d.]{1,48}$/.test(row.driver) ? row.driver : null,
        width: positive(row.width),
        height: positive(row.height),
        refreshHz: Number.isFinite(row.refreshHz) && row.refreshHz > 1 ? row.refreshHz : null,
      })) : null,
    } : null,
    telemetry: validObject(telemetry) ? {
      hostCpuPct: telemetry.hostCpuPct <= 100 ? counter(telemetry.hostCpuPct) : null,
      hostRamBytes: bytes(telemetry.hostRamBytes),
      studioCpuPct: counter(telemetry.studioCpuPct),
      studioRssBytes: bytes(telemetry.studioRssBytes),
      intervalMs: counter(telemetry.intervalMs),
      source: 'Node os and process',
      scope: 'Host and Studio process',
    } : null,
  };
}

async function windowsAdapters() {
  const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = "$ErrorActionPreference='Stop'; $items=@(Get-CimInstance -ClassName Win32_VideoController -Property Name,DriverVersion,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate | Select-Object -First 8 Name,DriverVersion,CurrentHorizontalResolution,CurrentVerticalResolution,CurrentRefreshRate); ConvertTo-Json -InputObject $items -Compress";
  const { stdout } = await query(exe, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
    { windowsHide: true, timeout: 5000, maxBuffer: 16384, encoding: 'utf8' });
  return JSON.parse(stdout);
}

async function systemProfile({ system = os, adapters = windowsAdapters } = {}) {
  const platform = system.platform();
  const cpus = system.cpus();
  let video = null;
  if (platform === 'win32') {
    try {
      const raw = await adapters();
      if (Array.isArray(raw)) {
        video = raw.slice(0, 8).filter(row => row && model(row.Name)).map(row => ({
          model: model(row.Name),
          driver: typeof row.DriverVersion === 'string' && /^[\d.]{1,48}$/.test(row.DriverVersion) ? row.DriverVersion : null,
          width: positive(row.CurrentHorizontalResolution),
          height: positive(row.CurrentVerticalResolution),
          refreshHz: Number.isFinite(row.CurrentRefreshRate) && row.CurrentRefreshRate > 1 ? row.CurrentRefreshRate : null,
        }));
        if (!video.length) video = null;
      }
    } catch { /* Windows adapter data is optional. */ }
  }
  return {
    source: video ? 'Node os; Windows CIM video controller' : 'Node os',
    os: { platform, release: /^[\w.+-]{1,64}$/.test(system.release()) ? system.release() : null, arch: system.arch() },
    cpu: { model: model(cpus[0]?.model), logicalCores: positive(cpus.length) },
    memoryBytes: positive(system.totalmem()), video,
  };
}

function hostSnapshot(system) {
  const times = system.cpus().map(cpu => cpu.times);
  const idle = times.reduce((sum, cpu) => sum + cpu.idle, 0);
  const total = times.reduce((sum, cpu) => sum + Object.values(cpu).reduce((n, value) => n + value, 0), 0);
  const memory = system.totalmem();
  const free = system.freemem();
  return {
    idle, total,
    used: Number.isSafeInteger(memory) && Number.isSafeInteger(free) && free >= 0 && memory >= free ? memory - free : null,
  };
}

function createMonitor({ now = () => performance.now(), system = os, studio = process } = {}) {
  const history = [];
  let previous;
  let latest;
  let previewStart = null;
  let previewCache;
  function snapshot() {
    const time = now();
    if (!previous || time - previous.time >= SAMPLE_MS) {
      let host = null;
      try { host = hostSnapshot(system); } catch { /* Leave unavailable fields null. */ }
      const cpu = studio.cpuUsage();
      const rss = positive(studio.memoryUsage.rss());
      const elapsed = previous ? time - previous.time : 0;
      const totalTicks = host && previous?.host ? host.total - previous.host.total : 0;
      const idleTicks = host && previous?.host ? host.idle - previous.host.idle : -1;
      const consumed = previous ? cpu.user + cpu.system - previous.cpu.user - previous.cpu.system : -1;
      latest = {
        hostCpuPct: totalTicks > 0 && idleTicks >= 0 && idleTicks <= totalTicks ? (1 - idleTicks / totalTicks) * 100 : null,
        hostRamBytes: host?.used ?? null,
        studioCpuPct: elapsed > 0 && consumed >= 0 ? consumed / (elapsed * 10) : null,
        studioRssBytes: rss,
        intervalMs: elapsed || null,
      };
      previous = { time, host, cpu };
      history.push(latest);
      if (history.length > MAX_HISTORY) history.shift();
    }
    return { source: 'Node os and process', scope: 'Host and Studio process', samplePeriodMs: SAMPLE_MS,
      latest, history: history.slice(), unavailable: ['target process CPU/RAM', 'GPU usage', 'VRAM', 'temperatures', 'frequencies', 'power'] };
  }

  function syntheticPreview() {
    if (previewStart === null) return null;
    const elapsed = Math.min(PREVIEW_SECONDS, Math.max(0, (now() - previewStart) / 1000));
    if (previewCache && Math.floor(previewCache.elapsedSeconds) === Math.floor(elapsed)) return previewCache;
    const end = Math.max(1, Math.floor(elapsed * 60));
    const start = Math.max(0, end - PREVIEW_WINDOW);
    const frames = Array.from({ length: end - start }, (_, i) => {
      const frame = start + i;
      return frame % 137 === 0 ? 72 : 11 + ((frame * 29) % 97) / 16;
    });
    previewCache = { dataKind: 'synthetic', elapsedSeconds: elapsed, complete: elapsed === PREVIEW_SECONDS,
      samples: end, recent: frames.slice(-90), instantFps: 1000 / frames.at(-1), frametimeMs: frames.at(-1), window: stats(frames) };
    return previewCache;
  }

  return { snapshot, startPreview() { previewStart = now(); previewCache = undefined; },
    stopPreview() { previewStart = null; previewCache = undefined; }, syntheticPreview };
}

module.exports = { createMonitor, systemProfile, reportObservations };
