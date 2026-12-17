# Release checklist

## Wispr Flow desktop tests (`wispr-desktop` — primary release target)

- [ ] Check manual stops, delayed paste, focus loss, repeated submissions, restart recovery (`Review last unsent transcript`), dynamic/custom hands-free shortcut detection, **Check Wispr setup** 4-point diagnostics, Practice mode, and Coding Questions thinking-field manual controls with real Wispr Flow on Windows.
- [x] Test unavailable Wispr and missing, disabled, locked or incompatible history. Preserve typed answers and hold uncertain transcripts for review. *(Fixed missing/locked/incompatible history blocking idle typed submissions and raw config ENOENT errors; verified in isolated LearnHarness 0.9.0 and backend tests.)*
- [x] Review Wispr integration permissions, alternatives to local history and the unsigned Windows helper before distribution. *(Documented in [PHASE-4-VALIDATION.md](PHASE-4-VALIDATION.md), [README.md](../README.md), and [INSTALL-AND-ROLLBACK.md](INSTALL-AND-ROLLBACK.md).)*

## Auto Dictation desktop tests (`auto-dictation` — experimental, separate from Wispr Flow releases)

- [x] Enable Auto Dictation alone. On a real microphone, compare speaking immediately with waiting for the recording indicator. Check the first and last words. *(Verified on LearnHarness 0.9.1 with Deepgram: short real-mic recordings + keyboard Enter worked; longer Windows recordings hit upstream LearnHarness 0.9.0/0.9.1 `Could not finish audio capture` flush timeout from PR #1190, reported in `#1483` and fixed upstream in LearnHarness `0.9.2` via PR `#1497`.)*
- [x] For free text and multiple choice, test both Enter and Submit. Confirm one transcript and one answer, including when transcription is slow. *(Verified in isolated LearnHarness 0.9.0 with 1200 ms STT; see [PHASE-4-VALIDATION.md](PHASE-4-VALIDATION.md).)*
- [x] Test silence, Escape, manual stop, typed drafts and edits. Confirm no empty free-text answer goes through and the same question does not restart after a manual stop. *(Verified in isolated LearnHarness 0.9.0.)*
- [x] Test scrolling, Alt-Tab, restored questions, session changes, two windows and disabling the plugin. Check for unexpected recording or text sent to the wrong question. *(Fixed cross-window duplicate starts and active recording cleanup on disable; verified in isolated LearnHarness 0.9.0.)*
- [x] Deny microphone access, remove recorder configuration in a test profile and simulate network failure. Confirm clear recovery and preserved drafts. *(Verified in isolated LearnHarness 0.9.0.)*
- [x] Test without Wispr installed, then with both plugins enabled in both orders. Verify only one recorder starts. *(Verified in isolated LearnHarness 0.9.0 and unit tests.)*

## Packaging and Browse catalog release (Option A — Wispr-first single-plugin release)

- [x] Choose a licence and check dependencies, branding and redistribution rights. Review Git history for private data before making anything public. *(MIT license added in [LICENSE](../LICENSE); unofficial community disclaimer documented; zero runtime npm dependencies. Read-only Git history privacy audit passed across all commits and tracked files — no local user paths, private transcripts, API keys, private course names, or personal emails found.)*
- [x] Document microphone activation, how to stop and disable it, provider costs, local data access and where audio goes. *(Documented in [README.md](../README.md) and [INSTALL-AND-ROLLBACK.md](INSTALL-AND-ROLLBACK.md).)*
- [x] Write setup, troubleshooting, switching, uninstall, rollback, and Browse catalog discovery instructions. *(Updated in [README.md](../README.md), [plugins/wispr-flow/README.md](../plugins/wispr-flow/README.md), and [INSTALL-AND-ROLLBACK.md](INSTALL-AND-ROLLBACK.md); optional screenshots can be added as in-repo PNG/JPEG files before tagging.)*
- [x] Assign independent versions, build from a clean checkout, run tests and inspect archives for required files and unintended data. *(Decoupled `wispr-desktop` `1.3.0` and `auto-dictation` `0.1.0`; LearnHarness ZIP preflight + target-scoped `SHA256SUMS.txt` in [scripts/package.cjs](../scripts/package.cjs); Windows CI workflow in [.github/workflows/wispr-ci.yml](../.github/workflows/wispr-ci.yml).)*
- [ ] Test fresh installs, upgrades and rollback on another Windows profile. Verify settings survive and collect beta feedback. *(5/5 automated clean-profile tests + 13/13 Wispr E2E + 6/6 failure-mode tests passed on LearnHarness 0.9.2; beta feedback pending after `v1.3.0` release.)*
- [ ] Publish approved single-ZIP `wispr-desktop-<version>.zip` GitHub Release (matching `v<version>` tag), add the `learnharness-plugin` repository topic, and include checksums, compatibility notes, and known limitations. *(Browse README, [bug report template](../.github/ISSUE_TEMPLATE/bug_report.md), CI workflow, privacy audit, and draft `v1.3.0` release staged — ready to publish.)*
