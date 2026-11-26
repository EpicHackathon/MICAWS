# Implementation queue

Queued by the user on November 25, 2026. These are planned changes, not implemented features. Queueing does not authorize starting implementation yet. Recheck existing functionality before implementing each item; extend it rather than duplicate it.

## Scope

Improve the meeting currently open. Keep these features independent of accounts, authentication changes, user profiles, shared libraries, hosted sharing, and persistent meeting history. Account-related work is deferred pending the team's discussion. Presentation mode is explicitly excluded.

## Queued features

- [ ] **Undo/redo for manual edits.** Recover from accidental map edits and deletions within the current session. Preserve newer transcript input and unrelated AI updates; do not introduce a saved-history system.
- [ ] **Map navigation.** Search for a topic, highlight its branch, collapse branches, and focus on one tree. Preserve the underlying meeting content and provide keyboard-accessible controls.
- [ ] **Transcript readability.** Search the current transcript, highlight matches, navigate between results, and jump to corresponding recording timestamps when audio is available. Keep original text intact.
- [ ] **Processing feedback.** Clearly distinguish capturing audio, transcribing, updating the map, and waiting to retry. Provide actionable troubleshooting while preserving pending input.
- [ ] **Review AI changes.** Highlight newly added or revised map content so users can identify what changed. Distinguish AI updates from intentional manual edits without adding persistent version history.
- [ ] **Read aloud.** Provide separate Read/Stop controls beside the transcript and summary. Start speech only on request, prevent overlapping playback, and clearly handle unavailable browser speech support. Keep screen-reader support separate from built-in speech.
- [ ] **Clearer recording controls.** Show recording duration, microphone activity, and audio waiting for transcription. Indicators must reflect actual state and include text alternatives.

Suggested first priorities: undo/redo, map navigation, and processing feedback. The user has not fixed an implementation order.

## Previously agreed accessibility design

When accessibility implementation resumes, use a collapsible **Display & accessibility** section near the top with **Appearance** and **Accessibility** groups. Include font/text-size choices, optional stronger contrast, screen-reader support, and the Read aloud controls above. Omit reduced-motion settings and transcript pause/follow controls from the revised UI. This is a planned redesign; the current UI still reflects the earlier implementation.

## Completion criteria

Pull before editing and preserve local work. Keep the UI professional, responsive, and keyboard-accessible. Add meaningful behavioral coverage, run the relevant tests and production build, and update affected in-page instructions and README to describe actual behavior. Commit verified work locally; do not push without explicit instruction. Distinguish mocked checks from real microphone, provider, browser, and assistive-technology validation.
