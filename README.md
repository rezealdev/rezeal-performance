# Rezeal Performance

Compare Minecraft client frame captures taken under the same conditions. Rezeal Performance imports one gameplay stream from an Intel PresentMon CSV, calculates frame pacing metrics, and rejects comparisons when the recorded test conditions or collector differ. It is intended for mod, modpack, and client maintainers who want to review changes using the same measurement protocol.

The tool originated in Rezeal's performance tooling. It works without the Rezeal launcher or client. Rezeal's in-game exporter is an optional input.

## Get started

From a copy of this repository, use Node.js 24 or later. There are no npm dependencies to install.

```sh
npm run build
npm test
npm run example
node runs.cjs --help
```

The example imports two synthetic captures and prints a comparison. Its p99 frame intervals are 25 ms and 15 ms by construction. These values show how to read the output. Actual game performance requires your own measurements.

## Compare two game captures

A useful test is checking a mod update against its previous build. Run both builds on the same system with the same game version, world copy, graphics settings, and camera route. Give each build its own build fingerprint. The command also supports comparing Vanilla, Fabric with Sodium, and Rezeal.

1. Use the same pinned version of Intel PresentMon Console on Windows. Capture one process and one gameplay swap chain using `--v1_metrics`. The CSV must contain `ProcessID`, `SwapChainAddress`, and `MsBetweenPresents`. The PIDs and swap chain addresses may differ between runs.
2. Warm up for at least 60 seconds after the world has loaded. Capture at least 30 uninterrupted seconds and 3,000 intervals per run. Alternate the order of builds and take at least three matched pairs before interpreting a trend.
3. Prepare a conditions file for each capture. Use the field values and fingerprints from your own run.
4. Import the CSV files and compare the resulting reports. The PIDs, addresses, and collector version below are examples.

```sh
node runs.cjs import-presentmon --csv baseline.csv --process-id 4200 --swapchain 0xABC --collector-version 2.4.0 --conditions baseline-conditions.json --out baseline-run.json
node runs.cjs import-presentmon --csv candidate.csv --process-id 4300 --swapchain 0xDEF --collector-version 2.4.0 --conditions candidate-conditions.json --out candidate-run.json
node runs.cjs compare --a baseline-run.json --b candidate-run.json --out comparison.json
```

`difference` is the candidate value minus the baseline value. Higher FPS and lower frame intervals have different meanings, so read the metrics together. The importer retains long frame intervals and rejects invalid selected rows after a possible initial zero or `NA` marker. It creates new output files exclusively. Use a new output filename when repeating a command.

### Conditions file

Use exactly these fields. Replace placeholder hashes with 64-character lowercase SHA-256 hex digests. Fingerprint only non-identifying descriptions. Keep the route, effective graphics settings, world inventory, and build inventory definitions consistent across runs.

```json
{
  "participant": "vanilla",
  "minecraft": "1.21.1",
  "javaMajor": 21,
  "hardwareSha256": "<non-identifying hardware fingerprint>",
  "worldSha256": "<frozen world inventory fingerprint>",
  "settingsSha256": "<effective graphics options fingerprint>",
  "buildSha256": "<runtime and mod inventory fingerprint>",
  "replaySha256": "<documented route fingerprint>",
  "resolution": [1280, 720],
  "renderDistance": 12,
  "simulationDistance": 8,
  "fpsCap": 0,
  "vsync": false,
  "warmupSeconds": 60
}
```

Allowed participant labels are `vanilla`, `fabric-sodium`, and `rezeal`. Build fingerprints and participant labels may differ. The other conditions must match. A frame cap of zero means uncapped. Conditions are supplied by the operator and should be checked against the actual setup.

## Use the library

Install a local copy from a separate Node project with `npm install ../rezeal-performance`, adjusting the path to the checkout. The CommonJS package exposes four synchronous operations. They throw errors for invalid inputs.

```javascript
const fs = require('node:fs');
const { compare, importPresentMon } = require('rezeal-performance');

function importRun(csvPath, conditionsPath, processId, swapchain) {
  return importPresentMon(fs.readFileSync(csvPath), {
    processId,
    swapchain,
    collectorVersion: '2.4.0',
    runConditions: JSON.parse(fs.readFileSync(conditionsPath, 'utf8')),
  });
}

const baseline = importRun('baseline.csv', 'baseline-conditions.json', 4200, '0xABC');
const candidate = importRun('candidate.csv', 'candidate-conditions.json', 4300, '0xDEF');
console.log(compare(baseline, candidate).metrics);
```

- `importPresentMon(buffer, options)` returns a schema 1 run. It accepts up to 32 MiB of CSV.
- `validate(run)` checks the schema and returns the input run on success.
- `compare(a, b)` returns the metrics for one matched pair without altering either input.
- `qualifyCore(report, conditions)` returns a copy of a supported Rezeal report with conditions attached.

## Supported inputs and limits

- The capture protocol covers Minecraft 1.21.1 with Java 21. PresentMon capture is a Windows workflow. Analysis of the CSV and JSON is separate from capture.
- An in-game report from Rezeal Client Core 34.2.0 with config schema 20 can be qualified with `node runs.cjs qualify-core --report run.json --conditions rezeal-conditions.json --out qualified.json`. Rezeal's internal collector uses approximate quantiles and cannot be compared with PresentMon.
- Average FPS uses the number of intervals and their total time. The 1% low uses the mean of the slowest 1% of intervals, rounded up to a whole sample count. The external percentiles use nearest rank. Stutters are counted at 50 ms and 100 ms thresholds and compared per minute.
- PresentMon measures presentation intervals. GPU frametime, process peak memory, total CPU time, and world-load time are outside the present capture scope. Heap at export is a point-in-time JVM measurement.
- The CLI reads supplied files and writes reports. Capture, game launch, game settings, and driver configuration are handled separately.

See [PresentMon's console documentation](https://github.com/GameTechDev/PresentMon/blob/main/README-ConsoleApplication.md) for capture options and CSV fields.

## Contributing and license

See [contributing](CONTRIBUTING.md), [security reporting](SECURITY.md), and the [changelog](CHANGELOG.md). The proposed license for review is [GPL-3.0-only](LICENSE). Licensing and release approval are pending.
