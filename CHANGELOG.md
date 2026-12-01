# Changelog

## 0.5.3

- Show capture requirements before recording and explain how to recover from limited, inconclusive and rejected comparisons.
- Explain how to locate PresentMon Console and resolve ETW access errors. Identify submission FPS in Studio and exported reports.
- Keep export and removal actions tied to the report currently displayed, even when report requests complete out of order. Give exports distinct filenames by report.

## 0.5.2

- Keep Studio usable when local settings or report metadata are damaged. Use safe defaults for individual invalid settings while preserving the file until settings are explicitly saved again.
- Bound CSV fields per row and across the file before malformed input can cause excessive allocation.

## 0.5.1

- Add a five-minute Studio guide, current screenshots, two synthetic datasets and runnable JavaScript, TypeScript and CI integration examples.
- Identify mismatched conditions and groups. Explain submission FPS and show which group exceeded the repeatability limit without changing any quality threshold.
- Restrict new report observations to the documented hardware and counters. Clarify ETW permission errors.
- Ship portable builds with a CycloneDX SBOM and an archive SHA-256 file.

## 0.5.0

- Select an existing Windows graphics application by process identity or use the Minecraft Java filter. Legacy Minecraft run and series files remain readable.
- Inspect bounded host and Studio telemetry, local hardware information, completed frame metrics and a clearly labeled synthetic preview.
- Evaluate several matched candidate groups with explicit quality decisions and regression policies. Export schema 2 laboratory reports with content checksums.
- Read PresentMon 2.4.0 v1 CSVs with their original `msBetweenPresents` header and retain compatibility with `MsBetweenPresents`. Reject ambiguous headers that differ only by case.

## 0.4.1

- Send exact HTTP response lengths and close incomplete loopback requests when Studio shuts down. Verify the full page with both fetch and native HTTP and record safe response diagnostics on failure.
- Use the same mean FPS equation for import and validation. Keep the tolerance relative even at very low rates and include the six numeric inputs and results in a rejected frame summary.
- Return a server error when Studio cannot read or write local storage. Invalid comparison inputs still return a client error.
- Include the comparison response body in failed Studio test assertions and cover report storage failure and recovery.

## 0.4.0

- Add capture cancellation, timing progress, isolated trace cleanup, and checks for incomplete recordings.
- Add a local browser workspace for capture, comparison, report exports, history, and settings. Include a synthetic recording flow for first use.
- Supply a Windows x64 portable build with a verified Node runtime, runtime notices, and matching GPL application source.

## 0.3.0 · unreleased

- Detect an installed Windows PresentMon Console, list likely Minecraft Java processes, and record one selected process with explicit timing.
- Filter Windows GUI executables out of collector discovery before invoking the help probe.
- Add a terminal wizard for matched runs that records observed capture information separately from declared game conditions.
- Report paired percentage changes, per-run FPS and p99 trends, coverage warnings, and frametime distributions when the inputs include interval counts.
- Add a configurable regression gate with JSON output, repeatability rules, and a synthetic CI example.

## 0.2.0

- Accept user-defined labels and declared Java Edition and Java versions for external captures. Comparisons require matched versions.
- Compare series with medians, MAD and min/max. Calculate 0.1% lows when coverage allows and retain the previous single-pair output.
- Export JSON, Markdown and a standalone HTML report with a p99 chart.
- Include TypeScript declarations and run the suite on Node 22, 24, and 26.

## 0.1.0 · local baseline

- Separate the benchmark importer from the Rezeal workspace and expose a package API and command-line help.
- Apply the CSV size limit through the library API as well as the CLI.
- Reject hexadecimal intervals and numeric underflow in CSV input.
- Add a synthetic comparison example and Windows and Linux continuous integration.
