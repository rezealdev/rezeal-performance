# Five minutes with Studio

## Open Studio

- **Windows x64 ZIP.** Extract the complete archive into a regular folder. Open `Start-Rezeal-Performance.cmd`. If your browser stays closed, open the URL shown in the terminal.
- **Source checkout on Windows or Linux.** Install Node.js 22, 24 or 26, run `node runs.cjs studio` in the project directory, and open the printed local URL. Use `--data <directory>` for an isolated workspace.

Keep the terminal open while using Studio. Ctrl+C closes Studio and cancels an active recording. Open the printed URL again after restarting Studio. It contains a session-specific access token, so keep the URL private.

## Try a workflow with generated data

1. In **Overview**, choose **Open synthetic example**. Reports shows three matched pairs with throughput, slow frames and p99 frametime.
2. Export JSON for automation, Markdown for a review comment, or self-contained HTML to inspect offline.
3. Open **Sessions → Open synthetic session** to see two candidates compared against one baseline. Each candidate shows its quality verdict and regression gate.
4. In **Benchmark**, choose **Try a synthetic recording**. You can cancel and retry. Complete one recording to practice selecting its stream and declaring its conditions.

![Studio Benchmark form for selecting a running process, warm-up and capture duration, with synthetic recording available](studio-benchmark.png)

## Fix common startup and capture problems

| What you see | What to check |
| --- | --- |
| Missing runtime or application files | Extract the ZIP instead of launching from the archive viewer. Keep the extracted folders together. |
| Blank page, wrong origin or unauthorized | Use the exact URL from the current terminal. Keep `127.0.0.1` and the reported port. If you use a proxy, configure a loopback exception. |
| PresentMon not found or wrong executable | Obtain the official Windows **Console** build separately. In Settings, set its absolute path and run the collector check. The check reads help and does not record. |
| Windows denied access to ETW | Ask the machine administrator about the local **Performance Log Users** group and the organization's capture policy. Sign out and back in if membership changes. Studio never elevates on its own. |
| Minecraft process missing | Start the game, refresh the process list, and confirm it is a Java client. Some launchers hide the args used by the Minecraft filter. Use the application filter if you can identify the correct process. |
| No valid rendering stream | Select the active game process and gameplay swap chain. Leave the scene rendering for the entire recording. Check the required capture coverage before repeating the run. |

Use the [benchmark protocol](benchmark-protocol.md) for the first real measurement. [Official PresentMon Console flags](https://github.com/GameTechDev/PresentMon/blob/v2.4.0/README-ConsoleApplication.md) · [Windows ETW permissions](https://learn.microsoft.com/windows/win32/etw/controlling-event-tracing-sessions)
