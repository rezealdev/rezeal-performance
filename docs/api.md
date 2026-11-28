# Integrate Rezeal Performance

Run `npm install /absolute/path/to/rezeal-performance --ignore-scripts` from a separate Node project, or use a local tarball produced by `npm pack --ignore-scripts`. npm registry installation is unavailable. Supported runtimes are Node.js 22, 24 and 26.

## JavaScript

The package exposes synchronous CommonJS functions. The runnable [report example](../examples/benchmark-report.cjs) loads a run manifest, validates the runs, creates a session, verifies its checksum and exports three formats.

From the checkout, try two generated datasets. The first models a Minecraft mod comparison and the second a generic renderer. Both write six run JSONs and an explicitly synthetic manifest.

```sh
node examples/series.cjs demo-output
node examples/series.cjs renderer-demo --application
node examples/benchmark-report.cjs renderer-demo/manifest.json renderer-demo/reports
node runs.cjs verify-report --report renderer-demo/reports/comparison.json
```

A manifest uses filenames relative to its own location. The sample script expects paths you control and the same series format as `compare-series`. To use it in your project, copy the example into the consumer project after installing the package.

## TypeScript

Copy [compare-pair.cts](../examples/compare-pair.cts) into your consuming project. With TypeScript and Node types installed as dev dependencies, compile with NodeNext and pass two validated run files.

```sh
npx tsc --module NodeNext --strict --outDir dist compare-pair.cts
node dist/compare-pair.cjs path/to/baseline-1.json path/to/candidate-1.json
```

The example prints the single-pair metrics and its declared data origin. For a gate run, supply the full ordered manifest as shown below.

## Public functions

| Function | Contract |
| --- | --- |
| `importPresentMon(bytes, options)` | Imports a selected PID and swap chain from a CSV Buffer up to 32 MiB. Options include `processId`, `swapchain`, `collectorVersion`, `runConditions` and optional `dataKind`. Errors on invalid CSV, invalid selected intervals or invalid declared conditions. |
| `validate(run)` | Checks a schema 1 run and returns the original object. Throws on invalid data. |
| `qualifyCore(report, conditions)` | Copies a supported Rezeal Core report and attaches validated comparison conditions. Core and PresentMon results use separate metrics. |
| `compare(baseline, candidate)` | Compares one pair. Throws on invalid coverage, incompatible inputs or differing conditions. Positive differences mean candidate minus baseline. |
| `compareSeries(pairs, { dataKind })` | Takes 1–100 ordered `{ baseline, candidate }` pairs. Checks shared conditions, repeated captures and provenance. Returns summary, coverage and warnings. |
| `renderReport(series, format)` | Produces `json`, `markdown` or `html` for a series. |
| `assessPairs(pairs, dataKind)` | Evaluates session evidence for up to 30 pairs. Inspect `status` and `reasons` before interpreting an optional `series`. |
| `createSession(input)` | Takes a short name, data origin, ordered baseline runs, up to five named candidate groups and an optional gate policy. Produces a checksummed schema 2 report. |
| `verifyLabReport(report)` | Checks the schema marker and canonical payload hash. A matching digest establishes content integrity against that digest. |
| `renderLabReport(report, format)` | Checks integrity and renders `json`, `markdown` or `html` for a session. |

See the [CLI reference](cli.md) and [laboratory guide](laboratory.md) for the declared Minecraft and graphics application condition fields.

## CI and automated reports

Copy the pinned [GitHub Actions example](../examples/github-actions-regression.yml) to a workflow in your repository to try the synthetic integration. It runs the report generator, verifies the JSON report and uploads the generated reports and gate decision. The synthetic policy is for checking the wiring.

For a measured gate, supply your own matched manifest and use [the measured policy](../examples/gate-policy.json). Use exit code 2 for a regression and code 3 for inconclusive evidence. Keep these outcomes distinct. Upload only reviewed outputs and keep real CSV files, capture metadata and run paths out of public workflow artifacts. [Gate exit codes and thresholds](cli.md#block-performance-regressions-in-ci)
