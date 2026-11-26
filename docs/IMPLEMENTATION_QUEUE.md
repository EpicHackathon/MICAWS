# Implementation queue

Queued by the user on November 25, 2026. These are planned changes, not implemented features. Queueing does not authorize starting implementation yet. Recheck existing functionality before implementing each item; extend it rather than duplicate it.

## Scope

Improve the meeting currently open. Keep these features independent of accounts, authentication changes, user profiles, shared libraries, hosted sharing, and persistent meeting history. Account-related work is deferred pending the team's discussion. Presentation mode is explicitly excluded.

## Queued features

- [ ] **Undo/redo for manual edits.** Recover from accidental map edits and deletions within the current session. Preserve newer transcript input and unrelated AI updates; do not introduce a saved-history system.
- [ ] **Map navigation.** Search for a topic, highlight its branch, collapse branches, and focus on one tree. Preserve the underlying meeting content and provide keyboard-accessible controls.
- [ ] **Context-aware transcript correction.** Dynamically correct likely recognition errors using surrounding speech, including later segments, while preserving the original transcription. See the safeguards and validation below before implementation.
- [ ] **Transcript readability.** Search the current transcript, highlight matches, navigate between results, and jump to corresponding recording timestamps when audio is available. Keep original text intact.
- [ ] **Processing feedback.** Clearly distinguish capturing audio, transcribing, updating the map, and waiting to retry. Provide actionable troubleshooting while preserving pending input.
- [ ] **Review AI changes.** Highlight newly added or revised map content so users can identify what changed. Distinguish AI updates from intentional manual edits without adding persistent version history.
- [ ] **Read aloud.** Provide separate Read/Stop controls beside the transcript and summary. Start speech only on request, prevent overlapping playback, and clearly handle unavailable browser speech support. Keep screen-reader support separate from built-in speech.
- [ ] **Clearer recording controls.** Show recording duration, microphone activity, and audio waiting for transcription. Indicators must reflect actual state and include text alternatives.

Prioritize the manual-edit synchronization prerequisite below before undo/redo and AI-change highlighting; improve processing feedback alongside it. The user has not fixed an implementation order.

## Previously agreed accessibility design

When accessibility implementation resumes, use a collapsible **Display & accessibility** section near the top with **Appearance** and **Accessibility** groups. Include font/text-size choices, optional stronger contrast, screen-reader support, and the Read aloud controls above. Omit reduced-motion settings and transcript pause/follow controls from the revised UI. This is a planned redesign; the current UI still reflects the earlier implementation.

## Completion criteria

Pull before editing and preserve local work. Keep the UI professional, responsive, and keyboard-accessible. Add meaningful behavioral coverage, run the relevant tests and production build, and update affected in-page instructions and README to describe actual behavior. Commit verified work locally; do not push without explicit instruction. Distinguish mocked checks from real microphone, provider, browser, and assistive-technology validation.

## Manual edits and AI synchronization prerequisite

- [ ] **Explicit editing intent.** Distinguish “protect my wording” from “let AI develop this idea.” Define which fields AI may change; preserve protected wording and placement. Treat existing manual edits as protected by default. Place the choice beside the affected content and document its effect.
- [ ] **Visible reassessment state.** Track the current edit revision and the last successfully processed revision. Show when edits are waiting for editing to finish, queued, processing, awaiting retry, or reconciled. Do not imply that an edit reaching local state means the AI has processed it. Explain when summaries update and retain the previous result while a replacement is pending.
- [ ] **Reliable edit propagation.** Reassess additions, edits, moves, and deletions even without new speech. Include the latest authoritative map and edit policy in requests; reject stale responses after newer edits or session changes. Retry failures without losing edits or duplicating successful work. Canceling a superseded request must leave the latest work pending; an explicit session reset must discard that session's work and prevent late responses from restoring it.
- [ ] **Human-added provenance.** Preserve the distinction between a user-added idea, transcript evidence, document context, and a confirmed meeting decision. Let manual context inform derived content without inventing transcript citations or presenting a proposal as a decision. Make provenance visible and preserve it through edits and exports.

Suggested dependency order: manual-edit synchronization and processing feedback, then undo/redo, then AI-change highlighting. Navigation and transcript readability can proceed alongside this work. This remains a suggested order, not authorization to implement.

## Pitfalls, safeguards, and acceptance checks

| Area | Planned safeguard | Focused validation |
| --- | --- | --- |
| Manual edits and AI | Separate protected fields from AI-editable fields; distinguish pending edits from processed revisions. Preserve pending work through quotas, outages, and cancellation. | Add/edit/move/delete without new speech; edit during an in-flight request; reject delayed responses; retry after quota/outage; reset during processing. Verify protected fields stay unchanged and permitted enrichment follows the selected policy. |
| Undo/redo | Reverse individual manual operations rather than restoring an entire old map. Restore affected provenance, lock state, and edges; clear deletion records when intentionally restoring nodes/tasks. Detect conflicts with newer changes and explain any operation that cannot safely be reversed. Reassess the resulting state. | Undo a subtree deletion and redo it; restore a deleted task; interleave transcript/AI updates; ensure newer unrelated work survives and restored content is not rejected as deleted. |
| Map navigation | Keep search, collapse, and focus as view state. Retain the complete map in processing context and exports. Keep focus and selection valid after edits and deletions. | Compare AI request/export content before and after hiding branches; navigate by keyboard; remove the focused node and confirm usable focus recovery. |
| Transcript search | Search a derived view of original text; preserve stable segment references and distinguish recording offsets from display timestamps. | Corrections invalidate stale matches; absent audio produces no broken seek control; verify timestamp jumps against available recording and keyboard navigation. |
| AI-change highlighting | Compare accepted AI output against its matching input revision. Track manual versus generated changes separately; ignore canceled/stale responses and avoid repeated highlights on retries. Use text or icons as well as color. | Interleave manual edits and AI replies, retry the same result, and verify highlights identify only accepted AI changes. |
| Read aloud | Prevent overlap. For the initial implementation, stop speech when recording starts and disable Read while the microphone is active, with an explanation. Read a stable snapshot; stop on session switch/reset, unmount, or replacement playback. Handle unsupported speech and playback errors. | Test both recording/playback start orders, repeated clicks, changing transcript content, reset/unmount, and unavailable voices. Separate mocked speech tests from real browser/audio checks. |
| Recording and processing feedback | Distinguish captured audio, queued upload, active transcription, received transcript, pending AI reassessment, and completed processing. Derive indicators from actual state; retain recoverable audio and offer actionable retry feedback. | Simulate slow uploads, backend unavailability, failed final chunks, successful retry, and stopping with pending work. Ensure recording duration stops while pending processing remains visible. |
| Human-added context | Preserve source and intent instead of fabricating transcript evidence or inferring confirmation from a map edit. | Add an unsupported idea and a proposal; confirm derived output does not call either a spoken fact or confirmed decision. Check provenance after undo, processing, and export. |

## Additional quality checks

These checks apply to the current meeting and do not authorize accounts or persistent meeting-history features. Prioritize AI output validation, correction propagation, and recovery alongside the synchronization prerequisite.

- [ ] **Long-meeting stability.** Exercise a two-hour meeting and a large map; measure responsiveness, memory, retained audio, queue age, request volume, and provider cost. Establish explicit resource budgets and bounded buffers/retries; never silently discard pending audio to meet a memory limit.
- [ ] **Refresh and crash recovery.** Document and test exactly what survives refresh, connection loss, interrupted saves, and crashes. Warn before avoidable loss of unsaved edits or pending audio; do not rely on unload warnings as a recovery mechanism. Any local recovery must have explicit retention/clear controls and remain independent of accounts or server-side meeting history.
- [ ] **AI output validation.** Reject missing parents, cycles, duplicate IDs, invalid timestamps, unsupported citations, and invalid response shapes before applying output. Preserve the last valid state and expose actionable failure feedback. Test malformed, partial, and structurally valid but unsupported responses.
- [ ] **Corrections across features.** Verify transcript revisions update affected maps, summaries, tasks, translations, search matches, and evidence links without overwriting protected manual edits. Reject stale results and preserve original text and stable references.
- [ ] **Provider limits and cost.** Avoid processing unchanged revisions, retry storms, and unexpected provider switches. Bound requests, timeouts, retries, and context size; measure usage and show actionable quota errors. Test outages, exhausted quotas, and recovery without live paid calls unless separately authorized.
- [ ] **Import/export integrity.** Test malformed and oversized documents, Unicode, timestamps, provenance, and collapsed branches. Bound extraction resources and validate content safely. Export the intended full content regardless of view state, explicitly labeling original versus corrected transcript text.
- [ ] **Browser and accessibility coverage.** Test microphone permissions and revocation, unavailable browser speech, keyboard-only use, screen-reader status announcements, zoom, and narrow screens. Document tested browser versions and distinguish automated checks from manual assistive-technology validation.
- [ ] **Privacy and content safety.** Keep meeting content and credentials out of logs; render imported and generated text safely. Treat document and transcript instructions as untrusted data, enforce provider boundaries outside prompts, and test prompt-injection attempts and unsafe markup. Document local retention and clearing behavior without adding account-dependent features.
- [ ] **Test reliability.** Assert user-visible outcomes and state invariants across failure paths, not only implementation details. Keep fixtures deterministic, clean up resources, and identify mocked versus real browser, audio, and provider coverage. Record failures and limitations rather than masking flaky tests with indiscriminate retries.
- [ ] **End-to-end workflow acceptance.** Exercise record -> receive transcript -> add/edit a node -> correct transcript -> interrupt connectivity -> retry -> stop -> export. Verify no lost or duplicated content, preserved manual edits, accurate status, and valid evidence/timestamps. Run deterministic fault-injection coverage and separately record real-service results; passing isolated feature tests is insufficient.

## Context-aware transcript correction: safeguards and acceptance

- Preserve immutable original recognition text alongside the current corrected text, stable segment ID, and revision. Keep corrections traceable to the source segment and audio interval; do not fabricate word-level timing when a replacement changes token boundaries.
- Use a bounded window of preceding and following segments to repair likely recognition errors, including errors across chunk boundaries. Display incoming transcript promptly while correction runs asynchronously. Bound the revision window and number of passes so later speech does not repeatedly rewrite the whole meeting or make words oscillate.
- Offer clearly labeled correction controls beside the transcript, including access to the original and a way to revert or manually correct a change. Protect manual corrections and explicitly reverted wording from automatic replacement. Use restrained change indicators and avoid repeated screen-reader announcements on every replacement.
- Correct recognition errors rather than paraphrasing, translating, or improving the speaker's argument. Preserve ambiguity when evidence is weak. Require review for uncertain or consequential changes involving names, numbers, dates, negation, commitments, or speaker attribution; do not trust a model's self-reported confidence as the sole acceptance criterion. Text context alone cannot prove what was spoken.
- Apply corrections using segment revision checks. Batch/coalesce pending corrections and reassess affected derived content once per accepted revision. Keep transcript correction grounded in source speech rather than feeding generated summaries back as evidence for further correction. Prevent late responses from undoing newer manual edits or updating a reset session.
- Preserve usable uncorrected transcript if correction is disabled, unsupported, slow, or fails. Run within the configured provider boundary and usage limits; never silently enable external processing or switch providers. Avoid competing with transcription and meeting processing through uncontrolled per-word requests.
- Test ambiguous homophones, chunk boundaries, late context, specialist vocabulary, proper names, numbers, negation, multilingual/code-switched speech, intentional unusual phrasing, and already-correct text. Include no-change cases and measure harmful false corrections as well as successful repairs.
- Test manual edit/revert during an in-flight correction, duplicate and out-of-order revisions, provider failure/retry, recording stop/final partial chunk, reset, search/evidence updates, translation invalidation, and export of both original and corrected text. Confirm microphone capture and transcript display continue during correction.
- Evaluate correction quality on representative audio with a reviewed reference transcript, separately from mocked workflow tests. Record accuracy, meaning-changing errors, latency, request count, and cost; establish acceptance thresholds before enabling automatic correction by default. Update README and in-page guidance when implemented, clearly explaining limitations and control behavior.

## Ongoing pitfall review

Before proposing or implementing future changes, consider data loss, stale responses, cancellation/retry behavior, interactions with existing features, accessibility, and misleading status or provenance. Address relevant risks in the design and focused regression coverage. Recheck the final change against those risks, distinguish tested behavior from assumptions, and document remaining limitations. Do not expand into account-dependent work or silently implement other queued features.
