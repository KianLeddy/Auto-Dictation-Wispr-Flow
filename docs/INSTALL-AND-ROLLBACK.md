# Installation, Upgrading, Switching, and Rollback

This guide covers installing, verifying, upgrading, troubleshooting, and rolling back **Wispr Flow for LearnHarness (`wispr-desktop`)** (with notes for the experimental in-repo **Auto Dictation (`auto-dictation`)** plugin).

> **Disclaimer:** This is an independent, unofficial community plugin for LearnHarness, licensed under the [MIT License](../LICENSE). It is not affiliated with, endorsed by, or supported by Wispr or LearnHarness.

---

## 1. Supported plugin & requirements

| Plugin | Archive | Platform | Status | Audio & transcription |
| --- | --- | --- | --- | --- |
| **Wispr Flow** (`wispr-desktop`) | `wispr-desktop-<version>.zip` | Windows 10/11 (x64) | Primary release target (LearnHarness `0.9.0+`, tested on `0.9.2`) | Handled by the Wispr Flow desktop app (requires a Wispr account and local history enabled). |
| **Auto Dictation** (`auto-dictation`) | `auto-dictation-<version>.zip` | Windows, macOS, Linux | Experimental in-repo (unblocked on LearnHarness `0.9.2+`; separate from Wispr Flow releases) | Handled by LearnHarness's own configured dictation engine (Deepgram, OpenAI, Groq, local Parakeet, or Custom). |

> Use **only one** dictation plugin at a time.

---

## 2. Installing Wispr Flow (`wispr-desktop`)

### Option A: Install from LearnHarness Browse (recommended once listed)

Once published to the LearnHarness community catalog:

1. Open **Settings → Community plugins** and turn off **Restricted mode** (allow Community plugins).
2. Open **Settings → Community plugins → Browse**, search for **Wispr Flow dictation**, and click **Install**.
3. LearnHarness verifies the release ZIP and leaves new installations **disabled** by default. Toggle **Wispr Flow dictation** **on** when ready.

### Option B: Manual installation from a GitHub Release ZIP

1. Download `wispr-desktop-<version>.zip` from the GitHub Release page (for example `wispr-desktop-1.3.0.zip`).
2. **(Recommended) Verify the SHA-256 checksum** in PowerShell against the checksum printed in the release notes (or `SHA256SUMS.txt` from the CI build artifact):
   ```powershell
   Get-FileHash .\wispr-desktop-1.3.0.zip -Algorithm SHA256
   ```
3. In LearnHarness, open **Settings → Community plugins**, enable **Community plugins**, and confirm your plugins directory (on Windows: `%APPDATA%\LearnHarness\data\plugins`).
4. Close LearnHarness completely.
5. Extract the ZIP directly into `<plugins-folder>\wispr-desktop\dist\`:
   ```powershell
   $dest = "$env:APPDATA\LearnHarness\data\plugins\wispr-desktop\dist"
   New-Item -ItemType Directory -Path $dest -Force | Out-Null
   Expand-Archive -Path .\wispr-desktop-1.3.0.zip -DestinationPath $dest -Force
   ```
   Expected files inside `dist\`: `manifest.json`, `main.js`, `backend.cjs`, `assets\WindowsShortcut.exe`.
6. Reopen LearnHarness, open **Settings → Community plugins**, and toggle **Wispr Flow dictation** **on**.

*(If you are testing the experimental `auto-dictation` build manually, extract `auto-dictation-<version>.zip` into `%APPDATA%\LearnHarness\data\plugins\auto-dictation\dist\` — expected files: `manifest.json`, `main.js` — configure a dictation engine in **Settings → Providers / Dictation**, and disable `wispr-desktop` first.)*

---

## 3. First-run Wispr Flow setup & diagnostics

1. Open **Wispr Flow for Windows** and confirm:
   - **Local history** is enabled (not turned off by Privacy Mode).
   - A **hands-free shortcut** is configured in Wispr Flow — either the default `Ctrl + Win + Space` or any custom hands-free shortcut you prefer. The plugin detects your configured shortcut automatically from Wispr Flow's settings.
2. In LearnHarness, open **Settings → Wispr Flow dictation** and click **Check Wispr setup**.
   - This runs a **4-point diagnostic check** (Windows helper readiness, Wispr Flow process running, detected hands-free shortcut, and read-only local history access) and reports any item that needs attention.
3. Choose how you want recording to start:
   - **Manual mode (default):** **Auto Wispr on startup** is off by default. Use the Wispr controls or **Dictate** button whenever you want to speak.
   - **Automatic mode (opt-in):** Turn on **Auto Wispr on startup** in **Settings → Wispr Flow dictation** to start recording automatically on new empty **Teaching** questions and **Practice mode** questions. You can override this per window with the **Auto Wispr on/off** button on the question bar.
   - **Coding Questions:** Manual Wispr controls attach to the Coding Questions **thinking** field only — Wispr Flow never auto-dictates into your code editor.

---

## 4. Privacy, microphone activation, and costs

### Stopping or disabling automatic microphone starts
- **Wispr Flow:** Click **Auto Wispr off** on the question bar (current window only), turn off **Auto Wispr on startup** in **Settings → Wispr Flow dictation**, press **Esc** / click **Stop & review**, or disable the plugin in **Settings → Community plugins**.
- **Auto Dictation (experimental):** Press **Esc** or click **Stop** on the recording bar (the same question will not auto-restart), or disable **Auto Dictation** in **Settings → Community plugins** (disabling immediately cancels any active auto-started recording).

### Where audio and local data go
- **Wispr Flow (`wispr-desktop`):**
  - Never records, stores, or uploads audio itself; Wispr Flow handles microphone capture and transcription under your Wispr account and billing.
  - Reads `%APPDATA%\Wispr Flow\config.json` to detect your configured hands-free shortcut and opens `%APPDATA%\Wispr Flow\flow.sqlite` **read-only** to confirm recording starts, detect silence or manual stops, and verify/recover transcripts.
  - Stores **zero audio, zero transcripts, and zero credentials**. Inside `<plugins-folder>\wispr-desktop\data\` it saves only `{ autoWispr }` in `settings.json` and a temporary `{ id, timestamp, key }` bookmark in `pending-recording.json`.
  - Runs the small bundled helper `assets\WindowsShortcut.exe`, compiled from [plugins/wispr-flow/src/WindowsShortcut.cs](../plugins/wispr-flow/src/WindowsShortcut.cs). It is **unsigned**, so Windows Defender SmartScreen may warn on download; you can inspect the source and rebuild locally with `node plugins/wispr-flow/build.cjs`.
- **Auto Dictation (`auto-dictation`, experimental):**
  - Has no backend, no executable, and reads no files outside the browser DOM.
  - Triggers LearnHarness's built-in dictation control; audio goes solely to whichever engine you configured in LearnHarness.

---

## 5. Upgrading while preserving settings

### Catalog installs
If you installed from **LearnHarness Browse**, use **Update now** (or the per-plugin, opt-in **Automatic updates** toggle) in **Settings → Community plugins**. LearnHarness updates the plugin code while keeping your `data/` folder intact.

### Manual ZIP installs
Settings and recovery bookmarks live in `<plugins-folder>\<plugin-id>\data\`, separate from `dist\`. **Never delete `data\` when upgrading.**

```powershell
$id = "wispr-desktop"
$pluginDir = "$env:APPDATA\LearnHarness\data\plugins\$id"
$backup = "$env:LOCALAPPDATA\LearnHarness-plugin-backups\$id-backup-$(Get-Date -Format 'yyyyMMdd-HHmmss')"

# 1. Close LearnHarness first, then back up your current dist/
New-Item -ItemType Directory -Path $backup -Force | Out-Null
Copy-Item "$pluginDir\dist" "$backup\dist" -Recurse

# 2. Replace ONLY dist/ (preserving sibling data/)
Remove-Item "$pluginDir\dist" -Recurse -Force
New-Item -ItemType Directory -Path "$pluginDir\dist" -Force | Out-Null
Expand-Archive -Path .\wispr-desktop-1.3.0.zip -DestinationPath "$pluginDir\dist" -Force
```

Reopen LearnHarness. Your enable state and `data\settings.json` are preserved automatically.

---

## 6. Switching between plugins

1. Open **Settings → Community plugins**.
2. Disable the currently active plugin first, then enable the other one.
3. If both `wispr-desktop` and experimental `auto-dictation` are accidentally left enabled, both coordinate via a shared question claim (`learnharness-dictation.auto-owner.v1`) so only one recorder starts, and Auto Dictation stands down whenever Wispr controls are present. Still, keep only one enabled for everyday use.

---

## 7. Rollback and uninstall

### Roll back to a previous version
1. Close LearnHarness.
2. Delete only `<plugins-folder>\<plugin-id>\dist\` (keep `data\`).
3. Copy your backed-up `dist\` folder (or extract the previous release ZIP) back into `<plugins-folder>\<plugin-id>\dist\`.
4. Reopen LearnHarness.

### Uninstall completely
1. Disable the plugin in **Settings → Community plugins**, then close LearnHarness.
2. Delete `<plugins-folder>\<plugin-id>\dist\` (or delete the entire `<plugins-folder>\<plugin-id>\` folder if you also want to remove saved settings in `data\`).

---

## 8. Troubleshooting

Start by running **Settings → Wispr Flow dictation → Check Wispr setup** — its 4-point output pinpoints most configuration issues immediately.

- **"Wispr Flow settings were not found" / hands-free shortcut not detected:** Open Wispr Flow for Windows and ensure a hands-free shortcut is enabled (the default `Ctrl + Win + Space` or any custom hands-free shortcut). Re-run **Check Wispr setup** to confirm it is detected.
- **"Wispr Flow history was not found" / "temporarily busy" / "incompatible":** Ensure Wispr Flow local history is enabled (not disabled by Privacy Mode). Typed answers still submit normally even when history is unavailable; active unverified recordings are held for review.
- **Coding Questions not auto-starting:** This is intentional. On Coding Questions, Wispr Flow attaches manual controls to the **thinking** field and never auto-dictates into the code editor.
- **Windows Defender SmartScreen warning on `WindowsShortcut.exe`:** The helper is unsigned; inspect [WindowsShortcut.cs](../plugins/wispr-flow/src/WindowsShortcut.cs) and rebuild from source via `node plugins/wispr-flow/build.cjs` if preferred.
- **Reporting a bug:** Open an issue using the [Wispr Flow bug report template](../.github/ISSUE_TEMPLATE/bug_report.md) and paste the output of **Settings → Wispr Flow dictation → Check Wispr setup**.
- **Experimental Auto Dictation on LearnHarness `0.9.0` / `0.9.1` (Windows) — `"Could not finish audio capture"` on longer recordings:** Upstream LearnHarness `0.9.0`/`0.9.1` Windows `AudioWorklet` flush timeout (fixed in LearnHarness **`0.9.2`**, PR `#1497`). Upgrade LearnHarness to `0.9.2+` or use **Wispr Flow**.

---

## 9. Maintainer notes: LearnHarness Browse catalog release

LearnHarness discovers community plugins from public, non-archived GitHub repositories carrying the `learnharness-plugin` topic (one plugin per repository):

1. Build, test, and preflight the exact Wispr Flow archive:
   ```powershell
   npm.cmd ci --ignore-scripts
   npm.cmd test
   npm.cmd run package:wispr
   ```
   This writes `release/wispr-desktop-<version>.zip` (contents of `dist/` at ZIP root, forward slashes, non-ZIP64, validated manifest & limits) and a Wispr-only `release/SHA256SUMS.txt`.
2. Preflight-test the exact ZIP by extracting it into a disposable LearnHarness profile without rebuilding.
3. Tag the release commit `v<version>` matching `manifest.json`'s `version` (plain `x.y.z`, one spelling only) and publish a non-draft, non-prerelease **GitHub Release** at that tag.
4. Upload **exactly one ZIP asset** (`wispr-desktop-<version>.zip`) to the GitHub Release (do not upload `auto-dictation-*.zip` or extra platform ZIPs; include the SHA-256 hash from `release/SHA256SUMS.txt` in the release notes).
5. Ensure the **`learnharness-plugin`** topic is set in the GitHub repository's **About** settings and keep the root `README.md` clean at the tagged commit (no externally hosted images).
6. Never move a published release tag or replace an already-listed ZIP — changing a listed tag or ZIP pauses automatic catalog updates. Bump `manifest.json` `version` for every new release.
