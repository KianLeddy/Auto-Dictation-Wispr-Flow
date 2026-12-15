# Roadmap

One plugin with independently configurable question auto-start and Wispr integration.

1. Preserve 1.2.6, build from source and run isolated tests. Create the private GitHub baseline.
2. Prototype native auto-start on LearnHarness 0.8.0 before refactoring. Confirm the native question receives the transcript and finishes on submit. A plugin-owned recorder has a separate destination.
3. Separate question detection, settings and provider logic. Preserve existing preferences. New installations should default to native dictation with auto-start off.
4. Improve setup, recovery, privacy and accessibility. Test Deepgram and the optional external NVIDIA plugin separately.
5. Validate clean Windows installations and upgrades. Decide licensing, review Wispr permissions and document limitations before a public beta.
