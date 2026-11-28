# Rezeal Performance Studio

For application targets, Live Monitor and multi-candidate sessions, use the [laboratory guide](laboratory.md).

## Try the workflow

Start the portable Windows x64 build with `Start-Rezeal-Performance.cmd`, or run `node runs.cjs studio` from the source directory and open the local URL in your browser. Keep the terminal open. Ctrl+C closes the server and cancels an active recording. You can choose a separate local data directory with `--data <directory>`. Run `studio --open yes` on Windows to explicitly open the default browser.

1. In **Overview**, open the synthetic example. The **Reports** tab shows three matched pairs, FPS and p99 charts, metric changes, and coverage warnings. Export JSON, Markdown, or HTML to exercise the same reporting path used by real results.
2. In **Benchmark**, try the synthetic recording. Cancel it once, then run it to completion. Declare conditions for the saved synthetic capture. Choose the displayed stream and enter repeatable labels or hashes. The simulated result stays marked synthetic.
3. In **Compare**, choose saved runs or imported run JSON files. Put the baseline and candidate in matching pair order. Choose the correct data origin. The engine rejects inconsistent conditions, missing coverage, and duplicate captures. Locally generated synthetic captures cannot be compared as measured runs.
4. In **Settings**, change and save the default warm-up and duration. Set an absolute local path to a trusted PresentMon Console if automatic detection is insufficient. The explicit check reads help to verify the version and required options. It does not collect frames.

The UI uses your existing browser and a Node HTTP server bound to an ephemeral IPv4 loopback port. It serves a fixed asset list, checks the browser host and origin, and protects local API requests with a new session token. The URL is private to this session. Nothing requires an account, external fonts, a telemetry service, or an internet connection. The portable bundle includes the Node runtime independently of the GPL-licensed toolkit and requires a browser already installed.

For packagers, `tools/package-windows.ps1` builds the ZIP from a clean commit. Provide an existing official Windows x64 Node.js v26.13.1 executable and its matching upstream LICENSE. The script verifies both hashes, checks the OpenJS Authenticode signature, and includes the runtime notices and matching application source. [Node.js distribution files](https://nodejs.org/dist/v26.13.1/)

## Run a real benchmark

1. Install official Windows PresentMon Console separately if you permit it. Ensure you have ETW permissions and an already-running Minecraft Java client. Use **Find Minecraft processes**. Some clients hide their launch arguments and may not appear in the list.
2. Match the Minecraft and Java versions, graphics settings, resolution, and hardware. Use the same prepared world and camera route. Decide the capture duration in advance. Warm up every run for at least 60 seconds after loading the world. Aim for at least 30 seconds and at least 3,000 valid intervals per run.
3. Collect at least three matched pairs. Alternate testing order (baseline/candidate, candidate/baseline, baseline/candidate). Repeat interrupted or incomplete runs and keep genuine stutters.
4. Select the recorded gameplay swap chain. The observed collector version, PID, CSV hash, and stream coverage are separate from the declared game conditions. The requested delay is not evidence of actual warm-up. Use the same non-identifying references, or the same SHA-256 fingerprints, for matched hardware, world, graphics, and route. Use different build references when comparing versions.
5. Compare matched groups and review time coverage, variation and warnings before sharing. The app reports data from supported frame captures. CPU, GPU and memory metrics are omitted when unmeasured.

Raw CSVs, capture metadata, imported run conditions, settings, and generated comparisons stay in local application storage. Exported reports omit raw process IDs and file paths. Review any labels before sharing. The app never launches Minecraft, installs PresentMon, or elevates permissions. Real PresentMon and ETW acceptance is a separate test from synthetic or mocked capture validation.

[PresentMon Console flags](https://github.com/GameTechDev/PresentMon/blob/v2.4.0/README-ConsoleApplication.md) · [Windows ETW permissions](https://learn.microsoft.com/windows/win32/etw/controlling-event-tracing-sessions)
