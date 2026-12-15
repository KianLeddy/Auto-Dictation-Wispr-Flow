# Release checklist

## Auto Dictation desktop tests

- [ ] Enable Auto Dictation alone. On a real microphone, compare speaking immediately with waiting for the recording indicator. Check the first and last words.
- [ ] For free text and multiple choice, test both Enter and Submit. Confirm one transcript and one answer, including when transcription is slow.
- [ ] Test silence, Escape, manual stop, typed drafts and edits. Confirm no empty free-text answer goes through and the same question does not restart after a manual stop.
- [ ] Test scrolling, Alt-Tab, restored questions, session changes, two windows and disabling the plugin. Check for unexpected recording or text sent to the wrong question.
- [ ] Deny microphone access, remove recorder configuration in a test profile and simulate network failure. Confirm clear recovery and preserved drafts.
- [ ] Test without Wispr installed, then with both plugins enabled in both orders. Verify only one recorder starts.

## Wispr Flow desktop tests

- [ ] Check manual stops, delayed paste, focus loss, repeated submissions and restart recovery with real Wispr.
- [ ] Test unavailable Wispr and missing, disabled, locked or incompatible history. Preserve typed answers and hold uncertain transcripts for review.
- [ ] Review Wispr integration permissions, alternatives to local history and the unsigned Windows helper before distribution.

## Packaging and release for each plugin

- [ ] Choose a licence and check dependencies, branding and redistribution rights. Review Git history for private data before making anything public.
- [ ] Document microphone activation, how to stop and disable it, provider costs, local data access and where audio goes.
- [ ] Write illustrated setup, troubleshooting, switching, uninstall and rollback instructions.
- [ ] Assign independent versions, build from a clean checkout, run tests and inspect archives for required files and unintended data.
- [ ] Test fresh installs, upgrades and rollback on another Windows profile. Verify settings survive and collect beta feedback.
- [ ] Publish approved builds with checksums, compatibility notes, known limitations and an issue template.
