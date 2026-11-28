# Benchmark laboratory

The laboratory runs locally with no dependencies outside Node.js 22, 24 or 26. On Windows, capture requires a compatible PresentMon Console installed separately. On Ubuntu, use Studio for host observations, synthetic QA and completed capture analysis. Raw files remain in the directory supplied to Studio. Reports are exported only by an explicit action.

## Workflow

1. **Live Monitor** shows host CPU, host RAM, Studio CPU as a percentage of one logical core, and Studio RSS. Node samples at most once per second while the panel is visible. The first CPU sample and unavailable metrics appear blank. The rolling history holds at most 120 samples. Start the separate 30-second synthetic preview to inspect generated FPS, frametime, percentiles, slow-frame metrics and stutters. Its statistics use up to 1,200 frame intervals.
2. **Benchmark** can list Minecraft Java targets or eligible Windows application process names. Select the process, explicitly confirm the capture, and pick the appropriate swap chain after it completes. A name in the list does not establish that the process produces PresentMon events. Evaluate the saved frame metrics from **Live Monitor** before declaring conditions if needed.
3. **Compare** matches baseline and candidate runs by order. For graphics applications, provide an application alias, scenario reference, shared hardware and settings references, resolution, VSync, FPS cap, warm-up and a repeatable route. Give each build a distinct build reference. Minecraft additionally matches the game, Java, world and distance settings. The two workload types cannot be mixed.
4. **Sessions** evaluates up to five candidate groups against the same ordered baseline. Queue each candidate from Compare. Use 1–30 pairs per group and alternate run order across at least three pairs. Review quality before relying on the regression result. Completed results appear in local session history.
5. **Reports** exports JSON, Markdown or self-contained HTML. Only measured sessions can include host observations. Loading a profile in Settings is a local operation. Opt into including that profile and a current telemetry snapshot separately in Sessions. These are observations outside the recorded run.

## Measurement semantics

| Metric or observation | Source and scope |
| --- | --- |
| FPS, p50/p95/p99, 1% and 0.1% lows, stutters | A selected process and swap chain in a completed PresentMon v1 CSV. Slow-frame FPS uses the reciprocal of the mean duration of the slowest tail. Instant FPS is available in the labeled synthetic preview. |
| CPU utilization | Deltas across all logical CPU time counters from Node `os.cpus()`. Studio CPU is separately derived from `process.cpuUsage()`. |
| Memory | Host total minus OS-reported free RAM. Studio RSS describes the Node process. It excludes the browser and collector. |
| System profile | Node OS architecture, release, CPU model and total RAM. Windows optionally reports adapter model, driver version and the adapter's reported current mode using read-only CIM. The reported mode may differ from the render swap chain or physical panel. |
| Target process telemetry, GPU load, VRAM, power, temperature and clocks | Unavailable in this candidate. No placeholders are represented as measured zero. |

PresentMon Console v2.4.0 documents CSV output to stdout. The application keeps file-based frame collection until live delivery latency, interruptions, and ETW cleanup have passed live QA. The GUI does not treat PresentMon launch progress as frame data. No PresentMon binary is included. The Console's upstream MIT license and the Node runtime's own bundled notices remain separate from this project's GPL-3.0-only license.

### PresentMon 2.4.0 CSV

Rezeal uses only the three selection and interval fields. Header matching is case-insensitive and duplicate columns are rejected, including duplicates of optional fields. The capture fingerprint covers the original bytes. PresentMon 2.4.0 also writes `MsBetweenPresents` with neither metric flag set. The `--v2_metrics` column `FrameTime` has a different meaning and cannot substitute for the present interval.

| PresentMon v1 columns | Meaning and units |
| --- | --- |
| `Application`, `ProcessID`, `SwapChainAddress` | Process module name, integer PID and hexadecimal swap-chain address. |
| `Runtime`, `SyncInterval`, `PresentFlags`, `Dropped` | Runtime label, sync interval (display refresh intervals, `-1` if unavailable), API flags and whether a present failed to reach the screen (`1`) or was presented (`0`). |
| `TimeInSeconds`, `msInPresentAPI`, `msBetweenPresents` | Present start in seconds on the trace timeline (local date-time text when requested), time in the Present API in ms, and elapsed ms between consecutive submissions in the selected stream. |
| `AllowsTearing`, `PresentMode`, `msUntilRenderComplete`, `msUntilDisplayed`, `msBetweenDisplayChange`, `msFlipDelay` | Optional display tracking. Tearing flag, presentation mode, and render completion, display, display-change interval and flip delay in ms. |
| `msUntilRenderStart`, `msGPUActive`, `msGPUVideoActive`, `msSinceInput` | Optional render-start latency, GPU work, video-engine work and time since input, in ms. Rezeal capture disables input tracking. |
| `QPCTime`, `msDisplayTime`, `FrameId` | Optional performance-counter timestamp in ticks or ms, display timestamp in ms (`NA` if unavailable), and numeric frame ID. |

The timestamps and non-interval fields may contain missing-data markers or zero, such as zero display latency for a discarded present. A positive first interval is retained because the collector may already have tracked its predecessor. Only an initial zero or `NA` interval in the selected stream is skipped as an anchor. Rezeal keeps valid intervals of all lengths, including submissions marked `Dropped=1`. Reported FPS is the submission rate, not the display refresh or delivery rate. The regression fixture uses the original column names, three rounded intervals from a local QA capture, and placeholder identity and contextual values. [PresentMon v2.4.0 CSV writer](https://github.com/GameTechDev/PresentMon/blob/v2.4.0/PresentMon/CsvOutput.cpp) · [Metric calculation](https://github.com/GameTechDev/PresentMon/blob/v2.4.0/PresentMon/OutputThread.cpp)

## Quality and integrity

- **Qualified** means valid, matched and sufficiently repeatable under the configured checks. It does not certify scientific significance.
- **Limited** flags missing frame coverage, an interruption, unavailable distribution or tail data, or approximate quantiles. Inadequate coverage does not produce a comparison.
- **Inconclusive** covers missing pairs, fewer than three repeats, duration ranges greater than 10%, or median absolute deviation above 10% of median FPS or p99 within a group.
- **Rejected** covers mismatched conditions, reused captures, incompatible collectors, inconsistent report math and conflicting provenance.

The gate applies the existing per-pair voting policy. The default session thresholds are 3% FPS loss and 5% p99 increase. The session envelope identifies schema 2 and the software version. SHA-256 hashes recursively key-sorted JSON excluding the integrity field. This detects a content change against the supplied checksum. An editor can regenerate the checksum. It does not attest to the source or prove a capture was run. A legacy report without a provenance marker remains an operator declaration. New Studio and wizard synthetic run files carry their origin and cannot enter a measured series unless that marker is removed outside the tool.

## CLI and API

```sh
node runs.cjs processes --target application
node runs.cjs capture --pid 4200 --target application --selection <selection-from-processes> --warmup 60 --duration 60 --out capture-dir
node runs.cjs laboratory --manifest session.json --format json --out report.json
node runs.cjs verify-report --report report.json
```

An application import uses the existing `import-presentmon` options. Declare `application` and `scenarioSha256` instead of `minecraft`, `javaMajor`, `worldSha256`, `renderDistance` and `simulationDistance`. Optionally add `--data-kind measured` or `--data-kind synthetic` when the origin is known.

The session manifest takes paths relative to the manifest directory. Set `allowSynthetic: true` in the optional gate policy only for demos.

```json
{
  "name": "Renderer update",
  "dataKind": "measured",
  "baseline": ["base-01.json", "base-02.json", "base-03.json"],
  "candidates": [
    { "name": "Build A", "runs": ["a-01.json", "a-02.json", "a-03.json"] },
    { "name": "Build B", "runs": ["b-01.json", "b-02.json", "b-03.json"] }
  ]
}
```

`api.cjs` exports `assessPairs`, `createSession`, `verifyLabReport` and `renderLabReport`. The last accepts JSON, Markdown or HTML just like the v1 series renderer. Hardware providers live in `telemetry.cjs`. Capture and target identity checks are independent in `capture.cjs`. Reports and analysis do not require either provider.

## Live acceptance procedure

1. Obtain approval before installing or starting a collector, renderer, game, application or administrative session. Confirm the collector source, binary checksum and Console flags. Prepare an isolated rendering workload you can stop and restart.
2. Run a 30–60 second measured capture. Check the selected process identity, output hash, expected swap chain and coverage. Start a second and cancel. Start another, exit the target, and verify that no usable metadata is published for the incomplete run. Test a stale selection after restarting the process.
3. Before, during and after each case, use read-only ETW session listing where permitted. Record only this run's `rezeal-…` session status. Distinguish normal stop, cancel cleanup failure and permission problems. A missing view of the session is not proof it was removed.
4. Repeat on a Minecraft Java target and on another graphics application. Confirm hardware profile limitations and compare three alternating pairs. For future streaming acceptance, quantify stdout row delay and determine the cost of the monitor on a paired unmonitored run.

[PresentMon Console flags](https://raw.githubusercontent.com/GameTechDev/PresentMon/v2.4.0/README-ConsoleApplication.md) · [PresentMon license](https://raw.githubusercontent.com/GameTechDev/PresentMon/v2.4.0/LICENSE.txt) · [Windows display controller fields](https://learn.microsoft.com/windows/win32/cimwin32prov/win32-videocontroller) · [ETW session controls](https://learn.microsoft.com/windows/win32/etw/controlling-event-tracing-sessions)
