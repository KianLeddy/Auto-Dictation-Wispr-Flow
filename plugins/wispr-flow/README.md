# Wispr Flow

A Windows community plugin for LearnHarness. This development build is version 1.2.10, based on the 1.2.6 Wispr Flow plugin. Its installed ID remains `wispr-desktop` to preserve existing settings.

## What works today

On built-in questions, Auto Wispr can start recording for an empty answer or reasoning field. Submitting asks Wispr to stop and waits for a matching transcript. An uncertain result can require review. Automatic recording is opt-in. Wispr Flow works independently of the planned Auto Dictation plugin.

## Keyboard navigation

On multiple-choice questions Auto Wispr leaves focus where it is when recording starts. Use Up and Down to highlight an option, Space to select it, Left and Right to adjust quiz confidence, and Enter to submit. Wispr focuses Your Thinking just before stopping for submission. If you want to stop manually with your Wispr shortcut, focus Your Thinking first so the transcript has a paste target. Tab switches between the rows and the editor.

## Submitting and recovering a recording

- You can scroll up to review notes and return to the same question without losing recording ownership.
- A completed zero-word result with zero detected speech lets a valid choice or typed answer proceed. If speech may have been missed, review the draft and press Submit again to send without a transcript. For a blank text answer, type or dictate again. Incomplete or unsupported history metadata can still require manual recovery.
- Submit once. If Windows refuses to send the shortcut because focus changed or a modifier is held, the plugin waits for stable focus and retries up to five total attempts within about 15 seconds. If necessary, return to the original question and press Submit again.
- After possible shortcut delivery, retries only check the transcript. If the Flow Bar still indicates recording, stop it manually before retrying. No extra stop shortcut is sent for that attempt.
- The plugin waits up to about 30 seconds per check. A missing paste can be restored from the same completed Wispr entry when the draft has not changed. Briefly switching windows does not by itself cancel Submit. Return to the same question for submission to continue. Press Escape to abandon plugin tracking and check the Flow Bar.
- If the draft and transcript disagree, compare the recovered speech with the editor before submitting. Stop & review never initiates a submission.
- Review last unsent transcript looks up the bookmarked entry and shows it separately. It never sends text or inserts it into another question. Dismiss recovery removes the bookmark, leaving Wispr history alone.

The plugin attempts to keep one local bookmark in its data folder at stop time. It stores the recording ID, timestamp and random reference, without duplicating audio or draft text. A later recording can replace it. Successful submission normally clears it. Recovery after restarting requires the bookmark and matching history entry to still exist. Recovery cannot restore unrecorded speech or prevent Wispr pasting into another foreground application.

## Development

Use 64-bit Windows with Node.js 26, npm and the .NET Framework 4.x C# compiler. From PowerShell at the repository root run

```powershell
npm.cmd ci --ignore-scripts
npm.cmd test
```

Tests rebuild the plugin first. To build alone use `npm.cmd run build`. Edit files under `src/`. Generated files go to `dist/`. No build or test command installs the plugin. Keep the everyday LearnHarness installation separate.

Automated tests use simulated questions, shortcuts and temporary history databases. They cannot confirm real microphone behaviour, Windows focus changes or delivery by Wispr.

## Limitations and privacy

The prototype triggers Ctrl+Win+Space and reads Wispr's local settings and recording history, including transcript text for verification. The database format is unsupported and history can be disabled. Missing, locked or incompatible history leaves idle typed submissions working while holding active unverified recordings for review. Wispr handles microphone capture and transcription. The Windows helper is unsigned.

Public release is on hold. Review [the roadmap](../../docs/ROADMAP.md) and [open work](../../docs/BACKLOG.md) before distributing.
