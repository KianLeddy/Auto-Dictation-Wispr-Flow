# Release plan

Phase 3 is merged. Both plugins are development builds for LearnHarness 0.9.0. Use one at a time. Each plugin can ship independently once its checks pass.

## Phase 4 - Desktop validation

Start with standalone Auto Dictation. Use the [test checklist](BACKLOG.md) and record the app version, engine, expected result and actual result for failures. Fix and retest lost speech, duplicate starts, accidental submissions and recording that continues after exit before packaging.

See [PHASE-4-VALIDATION.md](PHASE-4-VALIDATION.md) for the LearnHarness 0.9.0 isolated desktop validation results (17/17 Auto Dictation, 6/6 Wispr Flow failure modes, 184/184 automated tests), defects fixed, and the two remaining live physical-mic / live-Wispr checks.

## Phase 5 - Packaging and beta

Prepare a separate versioned archive and installation guide for each plugin. Test each archive on a clean Windows profile, upgrade an existing installation and verify rollback. Start with Auto Dictation if Wispr-specific privacy or compatibility questions remain open.

## Phase 6 - Public release

Review the licence, permissions and public repository contents. Publish only the plugin builds that passed the checklist. Include supported versions, known issues, recovery steps and a way to report problems. Recheck each new LearnHarness version before claiming compatibility.

## Evidence from Phase 3

- 180 automated tests passed, including both plugin startup orders and delayed Wispr settings.
- In isolated LearnHarness 0.9.0, generated speech went through a virtual microphone. Deepgram returned the complete test phrase and Enter included it in the free-text answer.
- A local Windows recogniser exercised the custom endpoint for free text and multiple-choice reasoning. It misheard some words, especially without a pause before speech.
- Outgoing answers were intercepted before model delivery. These tests do not verify physical microphone timing, grading or multiple windows.
