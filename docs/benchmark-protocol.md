# Repeatable benchmark protocol

## Before recording

- [ ] Record the exact tool, PresentMon Console, game or app, runtime, driver and build versions. Use one collector and metric mode for all runs.
- [ ] Choose one scenario and one stable window mode. Match render resolution, refresh settings, graphics presets, frame cap and VSync. Keep focus and overlays consistent. If a setting is unknown, investigate it or document the uncertainty separately before interpreting a comparison.
- [ ] Account for other running software and thermal conditions. Keep the device power profile fixed and let the load settle.
- [ ] Use the same saved game or scene, start location, camera route and capture timing. For Minecraft, pin Java, seed/world snapshot and render and simulation distances. For another game or renderer, pin the scene, replay, render API and render preset.
- [ ] Choose a non-identifying alias for each build and consistent fingerprints for the shared setup. Keep the full environment record and raw CSVs local.

## Collect the comparison

1. Start the workload. After the scene loads, warm up each run for at least 60 seconds. Start PresentMon with v1 metrics or use Studio's capture button. Wait for the scene to be ready before starting the warm-up timer.
2. Record at least 30 uninterrupted seconds and 3,000 intervals per run. Plan a longer run for a lower-FPS workload or for a stable 0.1% low estimate. The gate requires 10,000 intervals per run for that metric.
3. Collect at least three matched pairs, alternating baseline/candidate order across pairs. Save each capture separately and retain long frame intervals. Note interruptions and repeat the affected pair under the original conditions.
4. Select the gameplay stream by PID and swap chain. Treat collector version, selected target, CSV hash and trace coverage as observed data. Treat room setup, graphics settings, actual warm-up, build identity and focus as operator declarations.
5. Start with an A/A control using repeated runs of the same build. If its variation exceeds the quality limit or capture durations differ materially, resolve the workload inconsistency before drawing a regression conclusion. A qualified result meets the configured policy and still needs context.

## Submission rate and on-screen delivery

`msBetweenPresents` measures the elapsed time between present calls. The tool keeps valid intervals from both displayed and undisplayed submissions. Values therefore describe submission rate and pacing. Monitor refresh rate and on-screen delivery describe different parts of the pipeline.

For a diagnostic, within one selected PID and swap chain count the PresentMon v1 rows with `Dropped=1` and divide by all rows with an observed `Dropped` flag of `0` or `1`. Only interpret this fraction from a capture that retained undisplayed rows. `--exclude_dropped` destroys the denominator, and missing or unknown flags cannot be filled in with zero. Record the row count and selected stream alongside any result. This diagnostic uses raw rows and is separate from the analyzed interval count, which may exclude an initial timestamp anchor.

Display-specific timing needs display-change observations such as `msBetweenDisplayChange`, compatible provider versions, presentation-mode coverage and its own validation. A non-dropped row count alone cannot establish a display FPS or a display frametime distribution. The tool currently reports submission FPS and does not derive display FPS. [PresentMon CSV writer](https://github.com/GameTechDev/PresentMon/blob/v2.4.0/PresentMon/CsvOutput.cpp) · [PresentMon timing definitions](https://github.com/GameTechDev/PresentMon/blob/v2.4.0/README-ConsoleApplication.md#csv-columns)

## What the v0.5.0 A/A control showed

The same renderer produced six captures with 45.3% to 97.9% of submissions marked undisplayed. Relative median absolute deviation for submission FPS was 25.28% in the baseline group and 14.89% in the repeat group, both over the 10% session limit. The session and its gate were `inconclusive`. Foreground state and host load were not recorded, and VSync could not be established. The observed co-variation cannot isolate a cause. The separate 25-second Minecraft smoke capture validated recording and cleanup, with insufficient coverage for a qualified comparison. [v0.5.0 release evidence](https://github.com/rezealdev/rezeal-performance/releases/tag/v0.5.0)

Use the [CLI reference](cli.md) to import the captures or the [Studio guide](studio-quickstart.md) to compare them locally.
