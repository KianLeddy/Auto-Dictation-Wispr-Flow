# Wispr Flow for LearnHarness (`wispr-desktop`)

An unofficial, MIT-licensed Windows community plugin for LearnHarness (`v1.3.0`, compatible with LearnHarness `0.9.0+`, tested on `0.9.0`, `0.9.1`, and `0.9.2`). Its installed plugin ID remains `wispr-desktop` so existing settings survive upgrades cleanly.

> **Installation, upgrade, and rollback:** See [docs/INSTALL-AND-ROLLBACK.md](../../docs/INSTALL-AND-ROLLBACK.md). This plugin is not affiliated with, endorsed by, or supported by Wispr or LearnHarness.

## What works today

- **Teaching questions & Practice mode:** Opt-in **Auto Wispr** can start recording automatically when a new empty answer or thinking field opens. Use **Settings → Wispr Flow dictation** to toggle **Auto Wispr on startup** (off by default), or use the question bar button to toggle Auto Wispr for the current window only.
- **Coding Questions:** Manual Wispr controls attach to the Coding Questions **thinking** field so you can dictate your reasoning without ever auto-dictating into your code editor.
- **Dynamic hands-free shortcut detection:** Automatically reads your configured Wispr Flow hands-free shortcut from `%APPDATA%\Wispr Flow\config.json` — supporting both the default `Ctrl + Win + Space` and any custom hands-free shortcut configured in Wispr Flow.
- **In-Settings 4-point diagnostics:** Open **Settings → Wispr Flow dictation → Check Wispr setup** to check Windows helper readiness, whether Wispr Flow is running, your detected hands-free shortcut, and read-only access to Wispr local history.
- **Stop-before-submit verification:** Submitting asks Wispr to stop and waits for a matching completed transcript. An uncertain or conflicting result is held for review. Wispr Flow works independently of the experimental `auto-dictation` plugin.

## Keyboard navigation

On multiple-choice questions Auto Wispr leaves focus where it is when recording starts. Use `Up` and `Down` to highlight an option, `Space` to select it, `Left` and `Right` to adjust quiz confidence, and `Enter` to submit. Wispr focuses **Your Thinking** just before stopping for submission. If you want to stop manually with your Wispr shortcut, focus **Your Thinking** first so the transcript has a paste target. `Tab` switches between the rows and the editor.

## Submitting and recovering a recording

- You can scroll up to review notes and return to the same question without losing recording ownership.
- A completed zero-word result with zero detected speech lets a valid choice or typed answer proceed. If speech may have been missed, review the draft and press **Submit** again to send without a transcript. For a blank text answer, type or dictate again. Incomplete or unsupported history metadata can still require manual recovery.
- Submit once. If Windows refuses to send the shortcut because focus changed or a modifier is held, the plugin waits for stable focus and retries up to five total attempts within about 15 seconds. If necessary, return to the original question and press **Submit** again.
- After possible shortcut delivery, retries only check the transcript. If the Flow Bar still indicates recording, stop it manually before retrying. No extra stop shortcut is sent for that attempt.
- The plugin waits up to about 30 seconds per check. A missing paste can be restored from the same completed Wispr entry when the draft has not changed. Briefly switching windows does not by itself cancel **Submit** — return to the same question for submission to continue. Press **Escape** to abandon plugin tracking and check the Flow Bar.
- If the draft and transcript disagree, compare the recovered speech with the editor before submitting. **Stop & review** never initiates a submission.
- **Review last unsent transcript** looks up the bookmarked entry and shows it separately. It never sends text or inserts it into another question. **Dismiss recovery** removes the bookmark, leaving Wispr history alone.

The plugin attempts to keep one local bookmark in its `data/` folder at stop time. It stores only the recording row ID, timestamp, and random key — without duplicating audio, transcript text, or draft text. A later recording can replace it, and successful submission normally clears it. Recovery after restarting requires the bookmark and matching history entry to still exist. Recovery cannot restore unrecorded speech or prevent Wispr pasting into another foreground application.

## Development and packaging

Use 64-bit Windows with Node.js 22.13+ (or 24+, supporting unflagged `node:sqlite`), npm, and the .NET Framework 4.x C# compiler (`csc.exe`). From PowerShell at the repository root run:

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
npm.cmd run package:wispr
```

- `node plugins/wispr-flow/build.cjs` compiles `src/WindowsShortcut.cs` into `dist/assets/WindowsShortcut.exe` and copies `manifest.json`, `main.js`, and `backend.cjs` into `dist/`.
- `npm.cmd test` rebuilds before running automated tests.
- `npm.cmd run package:wispr` packages and preflights a LearnHarness catalog-compliant `release/wispr-desktop-<version>.zip` and writes a Wispr-only `release/SHA256SUMS.txt`.
- No build, test, or package command installs into or modifies your everyday LearnHarness profile.

Automated tests use simulated questions, shortcuts, and temporary SQLite databases. They cannot confirm real microphone behaviour, Windows focus changes, or live delivery by Wispr Flow.

## Limitations and privacy

- **Windows-only for now:** macOS support is planned once tested on Mac hardware.
- **Local Wispr files:** Reads `%APPDATA%\Wispr Flow\config.json` to detect your configured hands-free shortcut and opens `%APPDATA%\Wispr Flow\flow.sqlite` **read-only** to confirm starts, detect silence/manual stops, and verify or recover transcript text.
- **Unsupported upstream schema:** Wispr Flow's local database format is undocumented and local history can be disabled in Wispr Privacy Mode. Missing, locked, or incompatible history leaves idle typed submissions working while holding active unverified recordings for review.
- **Audio & unsigned helper:** Wispr Flow handles microphone capture and transcription. The bundled `assets/WindowsShortcut.exe` helper is unsigned and compiled cleanly from [src/WindowsShortcut.cs](src/WindowsShortcut.cs).

See [the roadmap](../../docs/ROADMAP.md), [release checklist](../../docs/BACKLOG.md), and [install & rollback guide](../../docs/INSTALL-AND-ROLLBACK.md) for current release status and catalog distribution instructions.
