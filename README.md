# Wispr Flow for LearnHarness (`wispr-desktop`)

Hands-free voice dictation with **Wispr Flow** inside [LearnHarness](https://github.com/amosblomqvist/learnharness) on Windows — with opt-in automatic recording on empty questions, stop-before-submit transcript verification, and restart-safe transcript recovery.

> **Unofficial community plugin:** Licensed under the [MIT License](LICENSE). Not affiliated with, endorsed by, or supported by Wispr or LearnHarness.

## Requirements

- **OS:** Windows 10 or Windows 11 (64-bit)
- **LearnHarness:** `0.9.0` or newer (tested on `0.9.2`)
- **Wispr Flow for Windows:** Installed and running with **local history enabled** (not disabled by Privacy Mode)

## Key features

- **Auto Wispr on Teaching questions & Practice mode:** Optionally start Wispr Flow automatically whenever a new empty answer or thinking field opens. Automatic recording is **opt-in** (off by default in **Settings → Wispr Flow dictation**) and can be toggled on/off per window right from the question bar.
- **Safe Coding Questions support:** Attaches manual Wispr controls to the Coding Questions **thinking** field while never auto-dictating into your code editor.
- **Dynamic hands-free shortcut detection:** Automatically reads your configured Wispr Flow hands-free shortcut from Wispr Flow's local settings — works out of the box with the default `Ctrl + Win + Space` or any custom hands-free shortcut you set in Wispr Flow.
- **In-Settings diagnostics (`Check Wispr setup`):** Run a 4-point setup check directly from **Settings → Wispr Flow dictation → Check Wispr setup** to verify Windows helper readiness, whether Wispr Flow is running, your detected hands-free shortcut, and read-only access to Wispr local history.
- **Stop-before-submit transcript verification:** Submitting a question focuses the target field, stops Wispr, waits for the completed transcript, and verifies the pasted text against Wispr history before sending. If speech may have been missed or the draft and transcript disagree, the answer is held for your review instead of submitting an incomplete response.
- **Keyboard navigation & restart recovery:** Leaves multiple-choice keyboard shortcuts (`Up`/`Down`, `Space`, `Left`/`Right`, `Enter`) intact while recording, preserves recording ownership if you scroll up to review notes, and keeps a lightweight recovery bookmark so **Review last unsent transcript** can surface an unsent recording even after restarting LearnHarness.

## Privacy and local access

Wispr Flow (`wispr-desktop`) is designed to stay strictly local and minimize what it reads or stores:

- **Audio & transcription:** The plugin never records, stores, or uploads audio. Wispr Flow handles microphone capture and transcription under your own Wispr account and settings.
- **Read-only Wispr history (`flow.sqlite`):** Opens `%APPDATA%\Wispr Flow\flow.sqlite` in **read-only** mode solely to confirm recording starts, detect manual stops or silence, and verify/recover completed transcripts.
- **Wispr settings (`config.json`):** Reads `%APPDATA%\Wispr Flow\config.json` to detect your configured hands-free shortcut.
- **Local shortcut helper (`WindowsShortcut.exe`):** Ships a small helper executable (`assets/WindowsShortcut.exe`) compiled from source ([plugins/wispr-flow/src/WindowsShortcut.cs](plugins/wispr-flow/src/WindowsShortcut.cs)) that verifies LearnHarness is focused and no shortcut keys are physically held before sending your Wispr hands-free chord. The binary is **unsigned**, so Windows Defender SmartScreen may warn on download; you can inspect the source and rebuild locally at any time.
- **Zero stored transcripts or audio:** The plugin stores no audio, no transcript text, no draft text, and no credentials. Inside its LearnHarness plugin `data/` folder it saves only:
  - `settings.json` — your `Auto Wispr on startup` preference.
  - `pending-recording.json` — a temporary recovery bookmark containing only `{ id, timestamp, key }` (Wispr row ID, timestamp, and a random key), cleared automatically on successful submission or when you click **Dismiss recovery**.
- **Stopping automatic recording:** Toggle **Auto Wispr off** on the question bar (current window), turn off **Auto Wispr on startup** in **Settings → Wispr Flow dictation**, press **Esc** / click **Stop & review**, or disable the plugin in **Settings → Community plugins**.

## Install, upgrade, rollback, and troubleshooting

See [docs/INSTALL-AND-ROLLBACK.md](docs/INSTALL-AND-ROLLBACK.md) for the complete guide, including:

- **Installing from LearnHarness Browse** (**Settings → Community plugins → Browse**, once listed in the catalog) or **manual installation** from a GitHub Release ZIP with SHA-256 verification.
- **First-run verification** with **Settings → Wispr Flow dictation → Check Wispr setup**.
- **Upgrading while preserving settings** (keeping `data/` intact while replacing `dist/`).
- **Rolling back or uninstalling cleanly**.
- **Troubleshooting** shortcut detection, unavailable/locked Wispr history, and Windows SmartScreen warnings.

## Known limitations

- **Windows-only for now:** Requires Windows 10/11 (64-bit). macOS support is planned once tested on Mac hardware.
- **Depends on Wispr Flow local history:** Wispr Flow does not offer a public desktop automation API. If local history is disabled, missing, locked, or changed by a future Wispr update, idle typed submissions still work normally while active unverified recordings are held for review.
- **Unsigned Windows helper:** `assets/WindowsShortcut.exe` is compiled from source without an Authenticode certificate.
- **Experimental companion plugin in this repository:** [plugins/auto-dictation/](plugins/auto-dictation/README.md) (`auto-dictation`) is kept in this repository as separate experimental development work (not bundled in Wispr Flow release ZIPs; LearnHarness `0.9.2` fixed the earlier Windows built-in audio capture timeout).

## Development, testing, and packaging

On 64-bit Windows with Node.js 22.13+ (or 24+, supporting unflagged `node:sqlite`) and the .NET Framework 4.x C# compiler (`csc.exe`):

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
npm.cmd run package:wispr
```

- `node plugins/wispr-flow/build.cjs` compiles `WindowsShortcut.exe` from `plugins/wispr-flow/src/WindowsShortcut.cs` and writes the plugin build into `plugins/wispr-flow/dist/`.
- `npm.cmd test` rebuilds plugins and runs the full automated test suite.
- `npm.cmd run package:wispr` builds, runs LearnHarness catalog ZIP preflight checks, and writes `release/wispr-desktop-<version>.zip` plus a Wispr-only `release/SHA256SUMS.txt`.
- No build, test, or package command modifies your everyday LearnHarness installation.

## Documentation and support

- [Wispr Flow detailed behavior & recovery guide](plugins/wispr-flow/README.md)
- [Install, upgrade, rollback & troubleshooting guide](docs/INSTALL-AND-ROLLBACK.md)
- [Roadmap](docs/ROADMAP.md) & [Release checklist](docs/BACKLOG.md)
- [Phase 4 desktop validation report](docs/PHASE-4-VALIDATION.md)
- [Report a bug](.github/ISSUE_TEMPLATE/bug_report.md)
- [MIT License](LICENSE)
