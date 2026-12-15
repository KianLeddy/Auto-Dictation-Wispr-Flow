# Auto Dictation & Wispr Flow

A Windows community plugin for LearnHarness. This private development baseline is version 1.2.6 of Wispr Flow dictation. Its installed ID remains `wispr-desktop` to preserve existing settings.

## What works today

On built-in questions, Auto Wispr can start recording for an empty answer or reasoning field. Submitting asks Wispr to stop and waits for a matching transcript. An uncertain result can require review. Automatic recording is opt-in. The separate option to start LearnHarness native dictation is planned.

## Development

Use 64-bit Windows with Node.js 26, npm and the .NET Framework 4.x C# compiler. From PowerShell in this folder run:

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
```

Tests rebuild the plugin first. To build alone use `npm.cmd run build`. Edit files under `src/`. Generated files go to `dist/`. No build or test command installs the plugin. Keep the everyday LearnHarness installation separate.

Automated tests use simulated questions, shortcuts and temporary history databases. They cannot confirm real microphone behaviour, Windows focus changes or delivery by Wispr.

## Limitations and privacy

The prototype triggers Ctrl+Win+Space and reads Wispr's local settings and recording history, including transcript text for verification. The database format is unsupported and history can be disabled. Missing history can block typed submissions in this baseline. Wispr handles microphone capture and transcription. The Windows helper is unsigned.

Public release is on hold. Review [the roadmap](ROADMAP.md) and [open work](BACKLOG.md) before distributing.
