# Rezeal Performance

Compare frame pacing between two builds of a game, Minecraft mod or graphics application. Rezeal Performance checks whether the runs match, explains inconclusive results, and exports local reports as JSON, Markdown or standalone HTML. It works independently of the Rezeal client.

## Start here

| If you want to… | Start with |
| --- | --- |
| Try the Windows app | Download the Windows x64 ZIP from [GitHub releases](https://github.com/rezealdev/rezeal-performance/releases/latest), extract the whole archive and run `Start-Rezeal-Performance.cmd`. |
| Run from source on Windows or Linux | Install Node.js 22, 24 or 26, then run `node runs.cjs studio` from the checkout and open the URL printed in the terminal. No npm install is required. |
| Produce a report without a game or collector | Run the synthetic example below or choose **Open synthetic example** in Studio. |
| Record a real benchmark | Follow the [measurement protocol](docs/benchmark-protocol.md). Live capture requires Windows and a separately obtained PresentMon Console. |

![Studio showing a comparison with a visible Synthetic session label and submission FPS and frametime results](docs/studio-synthetic-session.png)

The screenshot uses generated inputs. Treat it as a preview of the workflow. [Five-minute Studio guide](docs/studio-quickstart.md)

## Generate a comparison from the terminal

```sh
node examples/series.cjs demo-output
node examples/benchmark-report.cjs demo-output/manifest.json demo-output/reports
node runs.cjs verify-report --report demo-output/reports/comparison.json
```

Open `demo-output/reports/comparison.html`. This creates three matched synthetic pairs and exports all three formats. Pass `--application` to the first command and choose a new output directory to try the renderer dataset.

## Measure and integrate

- Read the [command-line reference](docs/cli.md) for capture, CSV import, the interactive wizard and the regression gate.
- Install this repository into another Node project and follow the [JavaScript and TypeScript API guide](docs/api.md). It includes a GitHub Actions example for generating reports and evaluating a gate.
- See the [laboratory guide](docs/laboratory.md) for multiple candidate builds, host observations, report integrity and supported PresentMon columns.

### Before recording

Match the scene, settings, hardware, FPS cap, VSync and collector version. Each run needs at least 30 seconds of usable coverage and 3,000 frame intervals for comparison. Plan three alternating matched pairs to assess repeatability. The 0.1% low gate needs 10,000 intervals per run. See the [measurement protocol](docs/benchmark-protocol.md).

If Studio cannot find the collector, get a Windows Console executable from the [official PresentMon releases](https://github.com/GameTechDev/PresentMon/releases), save its path under **Settings**, and choose **Check saved collector**. This checks collector options. Recording checks ETW access separately. If Windows denies access, ask an administrator about **Performance Log Users** and sign out and back in after a membership change.

Submission FPS counts frame submissions per second for the selected swap chain. Some submissions never reach the screen. Displayed FPS is unavailable in Studio and its reports.

Studio serves the interface on your computer. Captures remain local. Real reports should be reviewed before sharing because labels and optional hardware details can identify your setup.

## Contribute

[Contributing](CONTRIBUTING.md) · [Architecture](docs/architecture.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Roadmap](ROADMAP.md) · [Changelog](CHANGELOG.md)

The toolkit is licensed under [GPL-3.0-only](LICENSE). Windows portable builds also include a separately licensed Node.js executable, its bundled notices, the application source and a software bill of materials.
