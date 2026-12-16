# Phase 4 — Desktop Validation Report

**Date:** 2026-12-15  
**App version:** LearnHarness 0.9.0 (isolated standalone server + Chromium with virtual microphone)  
**Plugins tested:**
- `auto-dictation` v0.1.0 (standalone)
- `wispr-desktop` v1.2.10 (standalone and coexisting with `auto-dictation`)

**Engines tested:** LearnHarness Custom STT loopback server (controlled latency 100 ms–1200 ms, silence, HTTP 500 failure) and unconfigured/denied-microphone states. Outgoing `/api/chat` requests were intercepted locally so no model credits or study sessions were touched.

---

## Defects found and fixed during Phase 4

| ID | Plugin | Scenario | Expected | Actual before fix | Fix & verification |
| --- | --- | --- | --- | --- | --- |
| AD-1 | Auto Dictation | Two LearnHarness windows open simultaneously with empty questions | Only one window records at a time | Window 2 also started recording while Window 1 was still active (`rec1=true`, `rec2=true`) | Added cross-window `navigator.locks` recording lock (`learnharness-dictation.recording.v1`). Verified in isolated T13 (`rec1=true`, `rec2=false`) and unit test. |
| AD-2 | Auto Dictation | DOM mutation or focus event right after `button.click()` before React mounts `[data-testid="dictation-bar"]` | Free-text pending-input ownership stays intact so Enter/Submit works | `refresh()` cleared `owner = null` because `recording()` was still `false` | Added startup grace window (`sawBar` / 2500 ms) before clearing `owner` or releasing the lock. Verified in unit test. |
| AD-3 | Auto Dictation | Disabling Auto Dictation while an auto-started recording is active | Active auto-started recording stops; future questions do not start | Recording stayed active in the open tab after `dispose()` | `dispose()` now dispatches `lh:kbd-cancel-dictation` only when the plugin itself started the currently active recording (leaving manual recordings untouched). Verified in isolated T14 (`recStillActiveInOriginalTab=false`) and unit test. |
| WF-1 | Wispr Flow | Missing `flow.sqlite` (Wispr not installed or history deleted) | Typed answers submit normally; Dictate shows a clear message | `recording-state` threw `unable to open database file`, blocking every typed submission | Classified SQLite access errors; `recording-state` returns `{ active: false, uncertain: false, unavailable }` when idle, while holding submissions if an owned session is active. Verified in isolated W1 and backend unit test. |
| WF-2 | Wispr Flow | Incompatible `flow.sqlite` schema (e.g. missing `History` table) | Typed answers submit normally; Dictate reports incompatibility | `recording-state` threw `no such table: History`, blocking typed submissions | Same error classification and idle pass-through; `start` refuses cleanly before sending shortcuts. Verified in isolated W2 and backend unit test. |
| WF-3 | Wispr Flow | Locked `flow.sqlite` (`BEGIN EXCLUSIVE` / busy write) | Brief locks retry; persistent lock when idle does not block typed submits; active session holds for review | `DatabaseSync` had no busy timeout and threw `database is locked`, blocking typed submits | Added `timeout: 500` on read-only `DatabaseSync`; idle submits proceed; active owned sessions return `{ active: true, uncertain: true, unavailable: "locked" }` and can be cleared via `reset-recording`. Verified in isolated W4 and backend unit test. |
| WF-4 | Wispr Flow | Missing `config.json` | Clear user-facing configuration message | Raw Node `ENOENT: no such file or directory, open '...\\config.json'` error | Caught `ENOENT` / parse errors in `shortcut()` and returned a clear setup message. Verified in isolated W3 and backend unit test. |

---

## Automated & isolated desktop validation results

- **Unit & integration suite (`npm.cmd test`):** **184 passed, 0 failed** (37 Auto Dictation + 145 Wispr frontend + 2 Wispr backend test suites).
- **Isolated LearnHarness 0.9.0 Auto Dictation suite:** **17/17 passed**
  - T1–T2: Free-text Enter & Submit with slow transcription (1200 ms) — 1 STT call, 1 answer, full transcript.
  - T3–T4: Multiple-choice keyboard nav (`ArrowDown`, `Space`, `ArrowRight`, `Enter`) and Submit button with slow transcription (1200 ms) — option, confidence, and `thinking` transcript delivered once.
  - T5–T9: Silence blocks empty free-text submit; Escape and manual stop cancel/stop without restarting; typed drafts suppress auto-start even after clearing; typing while recording preserves both typed and spoken text.
  - T10–T14: Scrolling away/back preserves recording and Submit readiness; window blur/focus after manual stop does not restart; session navigation stops recording and prevents cross-session text leaks; two windows cannot record simultaneously; disabling the plugin stops active auto-started recording and prevents future starts.
  - T15–T17: HTTP 500 STT failure preserves typed draft with clear error; unconfigured recorder shows `"Choose a dictation engine in Settings."` without popping open Settings and allows typed submit; denied microphone permission shows `"Microphone permission denied"` without retry loops and allows typed submit.
- **Isolated LearnHarness 0.9.0 Wispr Flow failure-mode & coexistence suite:** **6/6 passed**
  - W1–W5: Missing DB, incompatible schema, missing `config.json`, locked DB, and unavailable Wispr process all preserve and submit typed answers and surface clear messages on Dictate.
  - W6: With both plugins enabled in LearnHarness 0.9.0, Auto Dictation stands down when Wispr controls mount (`hasWisprControls=true`, `nativeRecording=false`).

---

## Wispr Flow distribution review (permissions, history alternatives, unsigned helper)

1. **Permissions and local data access**
   - `wispr-desktop` reads `%APPDATA%\Wispr Flow\config.json` (shortcut verification) and opens `%APPDATA%\Wispr Flow\flow.sqlite` read-only (`History` table) to confirm starts, detect manual stops, detect silence, and recover missed pastes.
   - Wispr Flow does not publish a public desktop automation API or stable local SQLite schema contract. Before public distribution, confirm naming/branding expectations (treat as an unofficial community integration without bundled Wispr assets) and disclose local SQLite reading clearly in user docs.
2. **Alternatives to local `flow.sqlite` history**
   - **DOM/paste-only observation (no DB read):** Avoids undocumented SQLite schema dependence, but cannot confirm whether Wispr actually started, cannot distinguish a manual stop from an active recording (creating double-toggle risks on Submit), cannot distinguish silence from pending transcription, and cannot recover pastes sent to another window.
   - **Native LearnHarness dictation (`auto-dictation`):** Provides the zero-dependency, cross-platform alternative with no local DB reads, no third-party app automation, and no binary helper.
   - **Recommendation:** Ship `auto-dictation` first in Phase 5/6; keep `wispr-desktop` either gated behind explicit Windows/local-history caveats or hold public catalog release until signing and Wispr compatibility posture are settled.
3. **Unsigned Windows helper (`WindowsShortcut.exe`)**
   - Built from the 99-line C# source `plugins/wispr-flow/src/WindowsShortcut.cs` via `.NET Framework 4.x csc.exe`. It verifies that `Wispr Flow.exe` is running, `LearnHarness.exe` is the foreground window, and no modifier/Space key is physically held before sending `Ctrl+Win+Space` via Win32 `SendInput`.
   - Because it is unsigned and calls `SendInput`, Windows Defender SmartScreen or third-party AV may flag downloaded binaries.
   - **Options before public release:** Authenticode code signing (e.g. Azure Trusted Signing / SignPath for OSS) or transparent source + reproducible build + SHA-256 checksums with explicit SmartScreen documentation. Replacing with PowerShell `Add-Type` is slower and blocked by default `ExecutionPolicy` on Windows systems.

---

## Live desktop findings (LearnHarness 0.9.1, real microphone)

- **Auto Dictation (real microphone, Deepgram on Windows 11 / Realtek HD Audio):**
  - Short recordings (~2–5 s) with keyboard navigation (`ArrowDown`, `Space`, `ArrowLeft`/`ArrowRight`, `Enter`) captured speech and submitted cleanly on the first try.
  - Longer recordings (~20–45+ s) on Windows consistently timed out 1 s after stopping with `Could not finish audio capture`, discarding all streamed speech.
  - **Root cause confirmed upstream (not Auto Dictation):** Reproduced cleanly on official LearnHarness `0.9.1` with Restricted mode enabled (zero community plugins), Wispr Flow closed, and manual **Dictate → Stop**. This regression was introduced in LearnHarness `0.9.0` (PR `#1190`, commit `93dd040`), where `stop()` stops the mic tracks before waiting 1 s for `pcm-capture.js`'s `{ type: "flushed" }` reply and aborts on timeout. Reported upstream on `amosblomqvist/learnharness`.
  - **Impact on release order:** Auto Dictation's code is ready, but public Windows promotion should wait for LearnHarness to fix `#1190`'s flush timeout (or clearly document the LearnHarness `0.9.0`/`0.9.1` long-recording bug). Wispr Flow is unaffected because it captures audio in its own Windows app.

---

## Remaining manual check (requires live Wispr desktop app)

1. **Wispr Flow (real Wispr desktop app):** Check manual stops, delayed paste, focus loss, repeated submissions, and restart recovery (`Review last unsent transcript`) against live Wispr Flow before tagging the public beta.
