# Architecture and trust boundaries

## Data flow

1. `capture.cjs` discovers PresentMon Console and selects a Windows process using PID plus a creation identity. It validates bounded options, runs the collector without a shell and records into an isolated directory. The system starts the selected game separately.
2. `runs.cjs` parses bounded CSV input, resolves one stream and validates conditions and the schema 1 run. `series.cjs` checks whether runs match across the pairs and groups and computes summaries. `gate.cjs` evaluates allowed thresholds. `laboratory.cjs` adds repeatability checks, explicit quality outcomes and checksummed schema 2 reports.
3. `reports.cjs` produces JSON, Markdown and standalone HTML. Optional measured host observations project onto the documented hardware and numeric counters. Explicit labels and opt-in hardware details should still be reviewed before sharing.
4. `studio/server.cjs` exposes the same analysis on ephemeral IPv4 loopback. A session token and host/origin checks gate its local API. `studio/storage.cjs` owns capture and report files. `studio/app.js` renders the interface in an existing browser. `telemetry.cjs` samples bounded host and Studio process counters.

## Make a safe change

Use a synthetic fixture for parser, quality or reporting changes. Test both the intended input and the rejection branch, then run the CI matrix. A headless Studio smoke test validates the browser flow. Real process selection, cancellation and ETW cleanup need a separate Windows session. Avoid embedding access tokens, private paths or live captures in issues, reports, screenshots or tests.

## Supply chain

The core package has zero declared npm runtime dependencies. The CI matrix restricts its token to read-only repository access, checks out without retaining credentials and pins third-party actions to commits. The Windows packer verifies the bundled Node executable and license digests and the OpenJS signature. It includes matching application source, the Node runtime's complete license notices, a file hash manifest, and a CycloneDX 1.6 top-level SBOM. The SBOM lists the app and supplied runtime. Node's embedded components and license terms are detailed in `runtime/LICENSE.txt`. PresentMon and the browser are separately obtained tools. [Node distribution](https://nodejs.org/dist/v26.13.1/) · [CycloneDX specification](https://cyclonedx.org/specification/overview/)
