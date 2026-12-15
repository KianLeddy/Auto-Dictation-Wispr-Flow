# Roadmap

1. Preserve Wispr Flow 1.2.10 and check compatibility with LearnHarness 0.9.0.
2. Give each plugin its own directory, with shared documentation and root build commands.
3. Prototype Auto Dictation independently. Use the existing recorder and let LearnHarness handle submission. Confirm automatic start works once per question and avoid competing with Auto Wispr.
4. Test clean installs, upgrades, focus changes and recovery on Windows. Complete the [release checklist](BACKLOG.md) before public distribution.

## Phase 3 verification on LearnHarness 0.9.0

The isolated app captured generated speech through a virtual microphone. Its custom transcription endpoint sent the audio to a local Windows speech recogniser. Enter included the result in a free-text answer and Submit included it in multiple-choice reasoning. The test intercepted outgoing answers before model delivery. Recognition was imperfect, especially when speech started immediately.

Automated tests cover both plugin startup orders and delayed Wispr settings. The remaining desktop checks include real microphone timing, denied permission, recorder errors and cross-window behaviour.
