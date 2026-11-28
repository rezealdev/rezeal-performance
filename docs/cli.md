# Command-line reference

## Record an existing Minecraft process on Windows

Install the official PresentMon **Console** yourself. Use `--presentmon` or `REZEAL_PRESENTMON` if it is outside PATH and the standard install directories.

```sh
node runs.cjs doctor
node runs.cjs processes
node runs.cjs capture --pid 4200 --warmup 60 --duration 60 --out baseline-capture
```

Replace the PID with the Minecraft Java process you intend to measure. The process list recognizes common client launch arguments and may omit clients that hide them. Discovery filters for Windows console binaries before running a help probe. The probe checks the collector's reported version and required switches.

The capture command waits the requested warm-up time (0–600 seconds) and records for the requested duration (1–1,800 seconds) to a new directory. It leaves the game running, uses its own trace session, and requests neither elevation nor input tracking. If ETW access fails, resolve permissions separately. No PresentMon binary is included or downloaded.

Use the same collector for both builds and store real captures outside the Git checkout. A successful recording writes `capture.csv` and `capture.json`. The latter records the detected collector version and frame-file fingerprint separately from requested timing. A failed capture may leave a CSV without metadata. Completion requires at least one valid stream covering 80% of the requested duration. Import and comparison still validate the selected gameplay stream separately. Ctrl+C cancels the CLI capture. The collector is asked to clean up only its generated trace name after an interruption or failed exit.

## Guide a matched benchmark

```sh
node runs.cjs wizard --out matched-runs
node runs.cjs compare-series --manifest matched-runs/manifest.json --format html --out matched-runs/report.html
```

The interactive wizard asks for the shared Minecraft and Java setup, fingerprints, baseline and candidate aliases, and matched input pairs. Supply a complete capture directory or a PresentMon CSV for each run. The tool displays the swap chains found for the selected PID. Confirm which one belongs to the gameplay scene.

The wizard records gameplay conditions and data kind as operator declarations in `wizard-evidence.json`. For an intact capture directory it reads the collector's reported version and requested timing after checking the CSV hash. A manual CSV requires the operator to declare its PID and collector version. The tool does not infer game settings, trust requested delay as actual warm-up, or sign provenance. Keep the evidence and raw CSVs local if they contain identifying metadata.

## Compare two game captures

A useful test is checking a mod update against its previous build. Run both builds on the same system with the same game version, world copy, graphics settings, and camera route. Give each build its own build fingerprint. Use a label to describe each setup, such as Lunar Client, Badlion Client, OneClient, LabyMod, Prism profile, Fabric, Forge, or NeoForge. The analyzer reads the required CSV columns. Client integrations and game compatibility are outside its scope.

1. Use the same pinned version of Intel PresentMon Console on Windows. Capture one process and one gameplay swap chain using `--v1_metrics`. The CSV must contain `ProcessID`, `SwapChainAddress`, and `msBetweenPresents`. Older `MsBetweenPresents` headers still work. Headers that differ only in case are rejected if both appear in the same file. The PIDs and swap chain addresses may differ between runs.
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

Start with [the example conditions file](../examples/conditions.example.json). Use project or build aliases of up to 48 ASCII characters. Labels start with a letter or digit and can contain spaces, periods, underscores, parentheses, plus signs, and hyphens. Enter a Minecraft version identifier such as `1.20.1` or `24w14a` and the integer Java major version. Build fingerprints and participant labels may differ between groups. All other conditions must match throughout one series. A frame cap of zero means uncapped. The checks compare operator declarations, so confirm the actual settings.

## Compare a series and share the report

Generate the synthetic inputs once using the quick start above. Use the same manifest to see the other report formats:

```sh
node runs.cjs compare-series --manifest demo-output/manifest.json --format markdown --out demo-output/report.md
node runs.cjs compare-series --manifest demo-output/manifest.json --format json --out demo-output/report.json
```

For measured runs, import every CSV and write a manifest using their run JSON filenames:

```json
{
  "dataKind": "measured",
  "pairs": [
    { "baseline": "before-1.json", "candidate": "after-1.json" },
    { "baseline": "before-2.json", "candidate": "after-2.json" },
    { "baseline": "before-3.json", "candidate": "after-3.json" }
  ]
}
```

Paths resolve relative to the manifest. Each series accepts 1 to 100 pairs. Use distinct captures with one build per side. Duplicate CSV contents or identical legacy capture summaries are rejected. The report shows separate baseline and candidate medians and the median of the within-pair differences. A delta is always candidate minus baseline. JSON includes each run's sample count and duration, min/max, and median absolute deviation (MAD). MAD is the median distance from the median in the original metric units. HTML charts each pair's p99 sample. It opens offline and includes an accessible table. The shared outputs omit input paths, process IDs, capture and build fingerprints, and frame-level data. Review your labels before sharing.

The HTML report also charts average FPS and displays the pooled frametime distribution when every input supplies compatible interval counts. Each distribution percentage is weighted by the number of intervals in the group. Legacy reports without bins retain their percentile and stutter comparisons. Paired percentage changes use each pair's baseline as the denominator, then take the median across pairs. Metrics with a zero baseline have no paired percentage summary. Coverage and variation are included to help diagnose inconsistent results.

Run the same route for the same duration, alternate run order, and use at least three pairs to start inspecting repeatability. Small series and short percentile tails are flagged. The series uses descriptive statistics, so review the observed variation before acting on any difference.

## Block performance regressions in CI

Run the gate with a matched manifest and an explicit policy:

```sh
node runs.cjs gate --manifest matched-runs/manifest.json --policy examples/gate-policy.json --out gate.json
```

The [measured policy](../examples/gate-policy.json) checks FPS loss, p99 increase, and absolute stutter-rate increase. Choose exactly one non-negative threshold per metric, either `maxRegressionPct` or `maxRegressionAbsolute`. A positive regression means worse performance. Lower FPS is worse, while higher frametime and stutter rates are worse. Use an absolute threshold when a baseline may be zero.

The gate requires at least three matched pairs, comparable conditions, and run lengths within 10%. A regression needs at least two-thirds of pairs over threshold. Mixed results, missing metrics, and insufficient evidence are inconclusive. The 0.1% low rule requires at least 10,000 intervals per run. These checks express a repeatability policy and do not test statistical significance.

| Exit code | Meaning |
|---|---|
| 0 | all configured metrics pass |
| 1 | invalid policy, invalid command, or failed output write |
| 2 | at least one confirmed threshold regression |
| 3 | measurement evidence is inconclusive |

The JSON result records each rule's status, threshold, and votes when available. Synthetic inputs are rejected by default. The [example workflow](../examples/github-actions-regression.yml) uses a separate synthetic policy to exercise the integration. Upload only the generated gate result after reviewing it.
