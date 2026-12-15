# LearnHarness Dictation

Two independent plugins for LearnHarness, developed in one repository.

| Plugin | Purpose | Status |
| --- | --- | --- |
| [Wispr Flow](plugins/wispr-flow/README.md) | Dictate with Wispr Flow and optionally start recording automatically on questions. | Windows development build 1.2.10 |
| [Auto Dictation](plugins/auto-dictation/README.md) | Automatically start the recorder configured in LearnHarness. | Isolated prototype 0.1.0 |

Wispr Flow includes its own automation. You only need that plugin to use Wispr.

## Development

From the repository root on Windows x64 with Node.js 26 and the .NET Framework 4.x compiler installed, run the following in PowerShell.

~~~powershell
npm.cmd ci --ignore-scripts
npm.cmd test
~~~

The test command builds both plugins in their own `dist/` directories and runs both isolated suites. Use `npm.cmd run test:auto` for Auto Dictation alone. Use `npm.cmd run build` for the build alone. Neither command changes your LearnHarness installation.

Read the [roadmap](docs/ROADMAP.md) and [release checklist](docs/BACKLOG.md) before distributing builds.
