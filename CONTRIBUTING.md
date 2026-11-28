# Contributing

Start with a reproducible example. Include the CLI command, the Node version, the collector version, the expected behavior, and the actual error. Use a small synthetic CSV or report when sharing inputs. Avoid account details, personal paths, game logs, and full captures.

Use Node.js 22, 24 or 26. Run `npm run build`, `npm test`, `npm run example`, and `npm run verify-package` before proposing a change. Run the [report example](docs/api.md#javascript) for report changes. Cover a failing case when changing parsing, math, conditions or report compatibility. Keep example data synthetic and describe any change in the interpretation of old reports.

Use the [architecture guide](docs/architecture.md) to find the right layer. State whether any Windows capture behavior was tested live. Use the [security reporting route](SECURITY.md) for a suspected vulnerability. Submit contributions you have the right to license under this repository's GPL-3.0-only terms.
