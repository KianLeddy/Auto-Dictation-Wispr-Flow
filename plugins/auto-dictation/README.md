# Auto Dictation 0.1.0

Independent MIT-licensed plugin for LearnHarness `0.9.0+` (no backend, no external executable, reads no Wispr files). **Enabling this plugin opts into automatic microphone starts**, including on an empty question restored at startup. Configure a LearnHarness dictation engine first and disable Wispr Flow while using Auto Dictation.

> **Installation, privacy, and rollback:** See [docs/INSTALL-AND-ROLLBACK.md](../../docs/INSTALL-AND-ROLLBACK.md).  
> **Known upstream LearnHarness `0.9.0`/`0.9.1` Windows issue:** Longer built-in dictation recordings (~20–45+ s) on Windows can fail on stop with `Could not finish audio capture` (reproduces with Restricted mode on and no plugins). Short recordings work on the first try; see [docs/PHASE-4-VALIDATION.md](../../docs/PHASE-4-VALIDATION.md).

The plugin waits 350 ms before clicking Start dictation. It focuses free-text answers and leaves multiple-choice navigation alone. For a free-text recording it started, the plugin signals pending input so Enter and Submit can finish the recording before any text appears. LearnHarness still checks that the final answer contains text or images. LearnHarness owns recording, transcription, cancellation and submission. This plugin has no backend and reads no Wispr files.

It attempts one start per mounted question. A draft, manual action, active recording or detected Wispr controls suppress automation for that question. Unfocused windows, hidden questions, modal dialogs and disabled buttons defer starting. A failed automatic start requires manual intervention.

## Verification

Run `npm.cmd run test:auto` from the repository root. The build in `plugins/auto-dictation/dist/` contains the manifest and frontend. Tests simulate the LearnHarness interface without accessing a microphone.

Before installing for everyday use, check the following in an isolated LearnHarness session.

- Confirm both answer and thinking questions receive speech. Test Submit and Enter with a delayed final transcript.
- Stop manually, scroll away and back, switch windows and reopen a saved draft. Check for unexpected restarts.
- Check missing recorder configuration, permission denial and a failed transcription.
- Repeat both plugin load orders in the desktop app. Both plugins mark the mounted question before starting, so a late arrival skips its automatic start. The mark is local to that element. A full remount or another window can appear new. Keep only one plugin enabled for everyday use.

LearnHarness can change the button labels, question markup or keyboard events. Recheck these on upgrades.
