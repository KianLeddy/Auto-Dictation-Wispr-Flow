# Release plan

This repository is preparing for a **Wispr-first single-plugin public release (Option A)** targeting LearnHarness **Browse** catalog discovery for **Wispr Flow (`wispr-desktop`)** on Windows. The experimental **Auto Dictation (`auto-dictation`)** plugin remains in `plugins/auto-dictation/` (not bundled in Wispr Flow releases; LearnHarness `0.9.2` fixed the earlier Windows audio capture timeout via `#1497`).

## Phase 4 - Desktop validation (Completed for isolated suites)

See [PHASE-4-VALIDATION.md](PHASE-4-VALIDATION.md) for the LearnHarness `0.9.0` isolated desktop validation results (17/17 Auto Dictation, 6/6 Wispr Flow failure modes, 184/184 automated tests at Phase 4), defects fixed, and live LearnHarness `0.9.1` real-microphone findings.

## Phase 5 - Packaging and clean-profile validation (Completed)

- Added [MIT License](../LICENSE) and decoupled independent plugin versioning (`wispr-desktop` `1.3.0`, `auto-dictation` `0.1.0`) with `author` and `icon` manifest metadata.
- Built zero-dependency, LearnHarness-compliant ZIP packager and preflight validator ([scripts/package.cjs](../scripts/package.cjs)). `npm run package:wispr` produces `release/wispr-desktop-<version>.zip` and a clean Wispr-only `release/SHA256SUMS.txt` (while `npm run package` packages all plugins).
- Verified packaged archives in a clean isolated **LearnHarness 0.9.2** profile (5/5 passed: fresh install via Windows `Expand-Archive`, disabled-by-default discovery, activation + `settings.json` persistence across restart, rollback `1.3.0 → 1.2.10`, upgrade `1.2.10 → 1.3.0`, and switching/coexistence), plus 13/13 Wispr Flow E2E, 6/6 Wispr failure-mode E2E, and 198/198 unit tests.
- **Release order decision (Option A — Wispr-first catalog release):**
  - LearnHarness Browse catalog discovery (`learnharness-plugin` topic) requires one public repository per plugin with **exactly one ZIP asset** per GitHub Release. This repository therefore focuses its public Browse listing and releases on **Wispr Flow (`wispr-desktop`)**; if/when `auto-dictation` ships to Browse later (now unblocked on LearnHarness `0.9.2+`), it will move to its own repository.

## Phase 6 - Public release readiness (In progress)

**Prepared:**
- **Wispr Flow feature readiness:** Dynamic hands-free shortcut auto-detection (default `Ctrl + Win + Space` or any custom Wispr Flow hands-free shortcut), in-Settings **Check Wispr setup** 4-point diagnostics, Auto Wispr on Teaching questions & Practice mode, and manual thinking-field controls on Coding Questions (never auto-dictating into code).
- **Browse listing & docs:** Rewrote root [README.md](../README.md) as a clean LearnHarness Browse listing for `wispr-desktop` (no external images, clear privacy/local-access disclosures and known limitations) and aligned [plugins/wispr-flow/README.md](../plugins/wispr-flow/README.md) and [docs/INSTALL-AND-ROLLBACK.md](INSTALL-AND-ROLLBACK.md).
- **CI & issue reporting:** Added Windows GitHub Actions CI ([.github/workflows/wispr-ci.yml](../.github/workflows/wispr-ci.yml)) to build `WindowsShortcut.exe`, run tests, package/preflight `wispr-desktop-*.zip`, and upload release artifacts without silently publishing releases; added [.github/ISSUE_TEMPLATE/bug_report.md](../.github/ISSUE_TEMPLATE/bug_report.md).
- **Git history privacy audit:** Completed read-only audit of all commits, refs, and tracked files — clean of local paths, private transcripts, API keys/tokens, private study/course names, and personal email addresses.

**Remaining gates before publishing:**
1. Review the staged draft `v1.3.0` GitHub Release (with `wispr-desktop-1.3.0.zip` and SHA-256 checksum) and publish once satisfied with live Wispr Flow verification.
2. After publishing, test deleting and re-downloading `wispr-desktop-1.3.0.zip` directly from GitHub on Windows.

## Evidence from Phase 3

- 180 automated tests passed, including both plugin startup orders and delayed Wispr settings.
- In isolated LearnHarness 0.9.0, generated speech went through a virtual microphone. Deepgram returned the complete test phrase and Enter included it in the free-text answer.
- A local Windows recogniser exercised the custom endpoint for free text and multiple-choice reasoning. It misheard some words, especially without a pause before speech.
- Outgoing answers were intercepted before model delivery. These tests do not verify physical microphone timing, grading or multiple windows.
