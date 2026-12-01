'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { captureCoverage, read } = require('./runs.cjs');
const CAPTURE_LIMIT = 32 * 1024 * 1024;

const CONSOLE_NAME = /^presentmon(?:[-_.][a-z0-9][a-z0-9._-]*)?\.exe$/i;
const OPTIONS = [
  '--process_id', '--delay', '--timed', '--terminate_after_timed', '--terminate_on_proc_exit',
  '--output_file', '--v1_metrics', '--no_track_input', '--no_console_stats', '--session_name',
  '--terminate_existing_session',
];
const PROCESS_QUERY = String.raw`
$ErrorActionPreference = 'Stop'
$items = @(Get-CimInstance -ClassName Win32_Process -Filter "Name='javaw.exe' OR Name='java.exe'" | ForEach-Object {
  $c = $_.CommandLine
  $evidence = $null
  if ($c -match '(?:^|\s|")(?:net\.minecraft\.client\.main\.Main|net\.minecraft\.client\.Minecraft)(?:$|\s|")') { $evidence = 'minecraft-main' }
  elseif ($c -match '(?:^|\s|")net\.fabricmc\.loader\.(?:impl\.)?launch\.knot\.KnotClient(?:$|\s|")') { $evidence = 'fabric-knot-client' }
  elseif ($c -match '(?:^|\s|")(?:--launchTarget)\s+"?(?:forgeclient|neoforgeclient)(?:$|\s|")') { $evidence = 'forge-client-target' }
  elseif ($c -match '(?:^|\s|")--gameDir(?:\s|=|")' -and $c -match '(?:^|\s|")--assetIndex(?:\s|=|")') { $evidence = 'java-game-arguments' }
  if ($evidence -and $_.CreationDate) {
    [pscustomobject]@{pid=[long]$_.ProcessId; executable=[string]$_.Name; identity=$_.CreationDate.ToUniversalTime().ToString('o'); evidence=$evidence}
  }
})
ConvertTo-Json -InputObject $items -Depth 2 -Compress
`;
const APPLICATION_QUERY = String.raw`
$ErrorActionPreference = 'Stop'
$items = @(Get-CimInstance -ClassName Win32_Process -Property Name,ProcessId,CreationDate |
  Where-Object { $_.CreationDate -and $_.ProcessId -gt 4 -and $_.Name -match '^[a-zA-Z0-9][a-zA-Z0-9 ._()+-]{0,115}\.exe$' } |
  Sort-Object Name,ProcessId | Select-Object -First 512 | ForEach-Object {
    [pscustomobject]@{pid=[long]$_.ProcessId; executable=[string]$_.Name; identity=$_.CreationDate.ToUniversalTime().ToString('o'); evidence='windows-process'}
  })
ConvertTo-Json -InputObject $items -Depth 2 -Compress
`;

function requireWindows() {
  if (process.platform !== 'win32') throw Error('PresentMon capture and process discovery require Windows. Offline analysis works on other platforms.');
}

function inspectConsole(executable, run = spawnSync) {
  const result = run(executable, ['--help'], {
    encoding: 'utf8', windowsHide: true, timeout: 5000, maxBuffer: 128 * 1024,
    cwd: path.dirname(executable),
  });
  if (result.error) throw Error('Could not read PresentMon Console help. Check that the executable is accessible and responds to --help.');
  // Console releases may write help to stderr and return 1 for --help.
  const help = (result.stdout ?? '') + '\n' + (result.stderr ?? '');
  const version = help.match(/^\s*PresentMon\s+v?(\d{1,6}\.\d{1,6}\.\d{1,6})(?:\s|$)/im)?.[1];
  if (!version) throw Error('The selected executable did not identify itself as a versioned PresentMon Console.');
  const advertised = new Set(help.match(/--[a-z0-9_]+/gi) ?? []);
  const missing = OPTIONS.filter((option) => !advertised.has(option));
  if (missing.length) throw Error('PresentMon ' + version + ' lacks required console flags: ' + missing.join(', ') + '. Use a compatible Console release.');
  return { version, supportedOptions: [...OPTIONS] };
}

function locateConsole(explicit) {
  const requested = explicit ?? process.env.REZEAL_PRESENTMON;
  if (requested) {
    const executable = path.resolve(requested);
    if (!isConsole(executable)) throw Error('Expected a local Windows PresentMon Console executable. Check the saved path in Studio Settings, --presentmon, or REZEAL_PRESENTMON.');
    return executable;
  }

  const directories = new Set((process.env.PATH ?? '').split(path.delimiter)
    .map((directory) => directory.replace(/^"|"$/g, '')).filter((directory) => path.isAbsolute(directory)));
  for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    if (!root) continue;
    directories.add(path.join(root, 'PresentMon'));
    directories.add(path.join(root, 'Intel', 'PresentMon'));
  }
  const candidates = [];
  for (const directory of directories) {
    let entries;
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch (error) {
      if (['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR'].includes(error.code)) continue;
      throw error;
    }
    for (const item of entries) {
      const executable = path.join(directory, item.name);
      if (item.isFile() && isConsole(executable)) candidates.push(executable);
    }
  }
  return [...new Set(candidates)];
}

function isConsole(executable) {
  if (!CONSOLE_NAME.test(path.basename(executable))) return false;
  if (!fs.lstatSync(executable, { throwIfNoEntry: false })?.isFile()) return false;
  let file;
  try {
    file = fs.openSync(executable, 'r');
    const dos = Buffer.alloc(64);
    if (fs.readSync(file, dos, 0, dos.length, 0) !== dos.length || dos.toString('ascii', 0, 2) !== 'MZ') return false;
    const peOffset = dos.readUInt32LE(60);
    if (peOffset < 64 || peOffset > 1024 * 1024) return false;
    const pe = Buffer.alloc(94);
    if (fs.readSync(file, pe, 0, pe.length, peOffset) !== pe.length || pe.readUInt32LE(0) !== 0x4550) return false;
    const optionalHeader = pe.readUInt16LE(24);
    return pe.readUInt16LE(20) >= 70 && (optionalHeader === 0x10b || optionalHeader === 0x20b)
      && pe.readUInt16LE(92) === 3; // IMAGE_SUBSYSTEM_WINDOWS_CUI
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return false;
    throw error;
  } finally {
    if (file !== undefined) fs.closeSync(file);
  }
}

function detectConsole(explicit) {
  requireWindows();
  const located = locateConsole(explicit);
  if (typeof located === 'string') return { executable: located, ...inspectConsole(located) };
  if (!located.length) throw Error('PresentMon Console was not found. Get a Windows Console executable from the official PresentMon releases. Set and save its path in Studio Settings, then choose Check saved collector. For CLI capture, use --presentmon <path>.');
  for (const executable of located) {
    try {
      return { executable, ...inspectConsole(executable) };
    } catch {
      // An installed GUI application can have a matching name. Try the next Console candidate.
    }
  }
  throw Error('Installed PresentMon candidates did not advertise the required Console flags. Run doctor --presentmon with the Console executable.');
}

function targetMode(value = 'minecraft') {
  if (!['minecraft', 'application'].includes(value)) throw Error('Target must be minecraft or application.');
  return value;
}

function windowsProcesses(target) {
  requireWindows();
  const query = targetMode(target) === 'application' ? APPLICATION_QUERY : PROCESS_QUERY;
  const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(query, 'utf16le').toString('base64'),
  ], { encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 256 * 1024 });
  if (result.status !== 0 || result.error) throw Error('Could not list eligible processes. Check local process-query permissions.');
  try {
    return JSON.parse(result.stdout.trim());
  } catch {
    throw Error('Could not read the Windows process list.');
  }
}

function listMinecraft() {
  return listTargets('minecraft', false);
}

function selectionFor({ pid, identity }) {
  return createHash('sha256').update(String(pid) + '\0' + identity).digest('hex');
}

function listTargets(target = 'minecraft', includeSelection = true) {
  return windowsProcesses(targetMode(target)).map(process => {
    const { pid, executable, evidence } = process;
    return { pid, executable, evidence, ...(includeSelection ? { selection: selectionFor(process) } : {}) };
  });
}

function boundedInteger(value, min, max, label) {
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) {
    throw Error(label + ' must be an integer from ' + min + ' to ' + max + '.');
  }
  return Number(value);
}

function captureArguments(pid, warmup, duration, outputFile, session) {
  return [
    '--process_id', String(pid), '--delay', String(warmup), '--timed', String(duration),
    '--terminate_after_timed', '--terminate_on_proc_exit', '--v1_metrics',
    '--no_track_input', '--no_console_stats', '--session_name', session, '--output_file', outputFile,
  ];
}

function stopTrace(executable, session) {
  if (!/^rezeal-[a-f0-9-]{36}$/.test(session)) return false;
  const result = spawnSync(executable, ['--session_name', session, '--terminate_existing_session'], {
    cwd: path.dirname(executable), windowsHide: true, stdio: 'ignore', timeout: 5000,
  });
  return !result.error && result.status === 0;
}

function runCollector(executable, args, timeoutMs, control = {}, dependencies = {}) {
  return new Promise((resolve, reject) => {
    if (control.signal?.aborted) {
      reject(Error('PresentMon recording was cancelled.'));
      return;
    }
    const child = (dependencies.spawn ?? spawn)(executable, args, {
      cwd: path.dirname(executable), windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    });
    let diagnostics = '';
    let interruption;
    const stop = (reason) => {
      if (interruption) return;
      interruption = reason;
      child.kill();
    };
    const cancel = () => stop('cancelled');
    const timer = setTimeout(() => stop('timed out'), timeoutMs);
    const started = performance.now();
    let ticker;
    if (control.onProgress || control.outputFile) {
      const update = () => {
        if (control.outputFile) {
          try {
            const file = fs.lstatSync(control.outputFile, { throwIfNoEntry: false });
            if (file && (!file.isFile() || file.size > CAPTURE_LIMIT)) {
              stop('stopped because output exceeded the capture limit or was not a regular file');
              return;
            }
          } catch {
            stop('stopped because its output could not be inspected');
            return;
          }
        }
        const elapsed = (performance.now() - started) / 1000;
        const phase = elapsed < control.warmup ? 'warmup'
          : elapsed < control.warmup + control.duration ? 'recording' : 'finishing';
        control.onProgress?.({ phase, elapsedSeconds: Math.floor(elapsed) });
      };
      update();
      ticker = setInterval(update, 500);
    }
    process.once('SIGINT', cancel);
    control.signal?.addEventListener('abort', cancel, { once: true });
    child.stderr.on('data', (data) => {
      if (diagnostics.length < 4096) diagnostics += data.toString().slice(0, 4096 - diagnostics.length);
    });
    const cleanup = () => {
      clearTimeout(timer);
      clearInterval(ticker);
      process.removeListener('SIGINT', cancel);
      control.signal?.removeEventListener('abort', cancel);
    };
    child.once('error', () => {
      cleanup();
      reject(Error('Could not start PresentMon Console.'));
    });
    child.once('close', (code) => {
      cleanup();
      if (interruption || code !== 0) {
        const session = args[args.indexOf('--session_name') + 1];
        const cleaned = (dependencies.stopTrace ?? stopTrace)(executable, session);
        const cleanupHint = cleaned ? '' : ' The collector did not confirm cleanup of its isolated trace session.';
        if (interruption) {
          reject(Error('PresentMon recording was ' + interruption + '.' + cleanupHint));
          return;
        }
        const hint = /(?:denied|privilege|administrator|0x80070005)/i.test(diagnostics)
          ? ' Windows denied permission to start the ETW trace. Ask an administrator for Performance Log Users access. If access changes, sign out and back in before retrying under that account.' : ' Check that the target is rendering and the collector can start a trace session.';
        reject(Error('PresentMon failed (exit ' + code + ').' + hint + cleanupHint));
      } else resolve();
    });
  });
}

async function capture(options, dependencies = {}) {
  const target = targetMode(options.target);
  const pid = boundedInteger(options.pid, 1, 4294967295, 'Process ID');
  const warmup = boundedInteger(options.warmup, 0, 600, 'Warm-up seconds');
  const duration = boundedInteger(options.duration, 1, 1800, 'Capture seconds');
  if (options.signal?.aborted) throw Error('PresentMon recording was cancelled.');
  if (target === 'application' && !/^[a-f0-9]{64}$/.test(options.selection ?? '')) throw Error('Refresh the process list and select a running application.');
  const console = (dependencies.detect ?? detectConsole)(options.presentmon);
  const findProcess = dependencies.processes ?? windowsProcesses;
  const begin = findProcess(target).find((process) => process.pid === pid);
  if (!begin?.identity) throw Error('PID is not listed as a running ' + (target === 'minecraft' ? 'Minecraft Java candidate' : 'application') + '. Refresh the process list.');
  if (options.selection !== undefined && options.selection !== selectionFor(begin)) throw Error('The target process changed since selection. Refresh the process list.');
  const directory = path.resolve(options.out);
  if (fs.existsSync(directory)) throw Error('Capture output already exists. Choose a new directory.');
  fs.mkdirSync(directory, { mode: 0o700 });
  const captureFile = path.join(directory, 'capture.csv');
  const metadataFile = path.join(directory, 'capture.json');
  const session = 'rezeal-' + randomUUID();
  try {
    const args = captureArguments(pid, warmup, duration, captureFile, session);
    await (dependencies.run ?? runCollector)(console.executable, args, (warmup + duration + 30) * 1000, {
      signal: options.signal, onProgress: options.onProgress, warmup, duration, outputFile: captureFile,
    });
    if (options.signal?.aborted) throw Error('PresentMon recording was cancelled.');
    const end = findProcess(target).find((process) => process.pid === pid);
    if (end?.identity !== begin.identity) throw Error('The target exited or its PID was reused during capture.');
    const bytes = read(captureFile);
    const streams = captureCoverage(bytes, pid);
    if (!streams.length) throw Error('No valid frame intervals for the selected PID.');
    if (!streams.some(({ measuredMs }) => measuredMs >= duration * 800)) {
      throw Error('Capture is incomplete. No valid stream covers at least 80% of the requested recording.');
    }
    const metadata = {
      schema: 1, type: 'rezeal-presentmon-capture',
      observed: { processId: pid, processEvidence: begin.evidence, collectorVersion: console.version, csvSha256: createHash('sha256').update(bytes).digest('hex') },
      requested: { delaySeconds: warmup, durationSeconds: duration },
    };
    fs.writeFileSync(metadataFile, JSON.stringify(metadata, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    return metadata.type;
  } catch (error) {
    // Leave any partial CSV for local diagnosis. Only a complete capture gets capture.json.
    if (error.code === 'ENOENT') throw Error('PresentMon returned without creating a CSV. Check Windows capture permissions and target rendering.');
    throw error;
  }
}

module.exports = { detectConsole, inspectConsole, listMinecraft, listTargets, targetMode, selectionFor, boundedInteger, captureArguments, capture, isConsole, runCollector };
