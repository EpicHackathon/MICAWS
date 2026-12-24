# MICAWS

MICAWS is a meeting workspace that turns speech and typed meeting text into a transcript, an editable mind map, action items, and a summary. Use it during a meeting to organize the discussion, or revisit a saved meeting to see what was decided and where it came up.

On a live-enabled server, start at `/`. Select a topic in the example to read the matching sample quote, then choose **Open workspace**. The sample stays separate from your meeting. The live workspace offers a five-step tour on the first visit. **Finish**, **Skip tour**, or Escape dismisses it. Your browser remembers dismissal when storage is available. Use **Help → Take the tour** to replay it. No recording starts during the tour.

| Workspace | What you can do |
| --- | --- |
| **Live meeting** at `/?live` | Record from your microphone, type meeting text, attach PDF, PowerPoint, or text files, edit the mind map, translate the transcript, and play back or download a WAV recording. |
| **Saved meetings** at `/workspace` | Reopen meetings, correct transcripts, follow source links, track decisions and tasks, and review related meetings. With a configured AI provider, ask questions and get answers that cite the transcript. |

Live recordings and attachments stay in browser memory. The saved workspace uses PostgreSQL for persistence. Partner integrations can submit transcripts and upload recordings that match the transcript timestamps.

## Quick start

Use Node.js 22.12 or later in the Node 22 series. If you already have the repository open, run `npm ci` from its root. For a fresh checkout, run:

```bash
git clone https://github.com/EpicHackathon/MICAWS.git
cd MICAWS
npm ci
```

### Try the saved workspace

```bash
npm run build
npm run demo:saved
```

Open <http://127.0.0.1:8081/workspace>, select **Open sample workspace**, and open **Launch planning**. Use <http://127.0.0.1:8081/?dev> and choose **Open workspace** to try the live workspace on the same server. Try correcting a transcript passage, following a source link, or changing a task’s progress.

The demo uses synthetic data and in-memory storage. You can run it without a microphone, API keys, or a PostgreSQL server. Changes disappear when you stop the demo.

### Try the live workspace

**Windows quick start.** After installing the project dependencies, setting up [local transcription](LIVE_TRANSCRIPTION.md) and installing Ollama, double-click [Start MICAWS.cmd](<Start MICAWS.cmd>). You can also create a desktop shortcut to that file. The launcher starts missing services in the background, reuses running ones and opens [developer mode](http://127.0.0.1:5173/?dev) in your default browser. Choose **Open workspace** for the developer controls.

The launcher checks Ollama on port 11434, transcription on 8000 and Vite on 5173. It leaves your AI provider and model preferences unchanged. To use Ollama for meetings, select an installed model under **AI & Processing**. Closing the browser leaves the servers running. If startup fails, the window stays open with an error. Logs for services started by the launcher are in `.cache/launcher`.

If you don’t already have a `.env.local` file, create one from the [example](.env.example). In Bash or WSL:

```bash
cp -n .env.example .env.local
npm run dev
```

With `MEETING_MOCK=true`, open <http://localhost:5173/?dev> and choose **Open workspace → Extras → Send sample batch** to see how the map updates. The demo flag carries through to `/?dev&live`. **Load sample meeting** beside the map lets you explore a separate example without sending a batch.

To preview the connectors without a microphone, open **Load sample meeting → Extras → Sample audio** in that developer workspace. Press Play to loop a locally generated eight-second melody. Use the player to pause, seek or adjust volume. Starting a recording stops the preview. The sample never goes to transcription.

During live recording, microphone activity sends pulses along the visible connectors in Tree, Linear and Bubble. Each ripple fades toward the child topic. The pulses reflect volume across the whole map, not which topic is being discussed. Uncheck **Audio pulses on map connectors** under **Accessibility & language** to keep lines still. The setting is saved in this browser. Both **Reduce motion** and the device’s reduced-motion preference override it.

The live workspace opens on a full-page mind map. Select **Untitled meeting** to rename the current session. Resetting or reloading clears the name. Select a tool on the right (along the bottom on phones) to open its panel. Select it again to close it. **Transcript** includes typed input and corrections, **Summary** shows highlights after processing, **Actions** holds tasks, **Materials** accepts documents, and **Audio** provides playback and WAV download. The sample map has its own tasks and no generated summary.

Use **Start Recording** at the bottom. The timer measures this capture and the level meter shows microphone activity when available. **Stop** finishes capture and processes the remaining audio. **Map only** hides the surrounding tools while preserving the active recording controls. Exit with the visible button or Escape after closing any editor. If a preview is open in Map only, the first Escape dismisses it and the next exits Map only. Double-click any live topic to open its editor beside it when space permits, in a dock for tighter layouts, or in a bottom sheet on phones. On phones, opening a tool temporarily hides the editor. Close the tool to return to the draft.

In live and saved maps, hover over a topic in Big picture to preview its children at 75% size. Zooming and panning move the camera without changing which topics are shown. Choose **Fit map** to reset the view or click a branch to open it at full size. Choose **Back**, press Escape while browsing, or click the background to return one level. Branches crossfade over the same time in both directions, regardless of branch size. Selecting a leaf during a zoom lets the camera finish. In Bubble, surrounding topics and connectors glide into place as previews open and close. Titles keep their proportions as cards expand and contract. **Show all** and **Big picture** also crossfade. **Reduce motion** makes these changes immediate. Manual zoom and pan take priority over automatic fitting. Opening or resizing a sidebar scales the view in proportion to the space left for the map. Closing the panel reverses the adjustment while preserving your own zoom and pan changes. In an editable meeting, double-click a topic to turn on **Edit** while its editor is open. Saving or closing returns to browsing unless you started with Edit enabled or dragged that topic while editing it.

Hold a topic for about half a second until it is outlined, then drag to move it once. Release to return to browsing. For several changes, choose **Edit**, then **Done editing** when finished. Each gap has one insertion bar. At a boundary between two parents, the topic joins the preceding sibling’s parent.

**Undo** and **Redo** step through up to 50 topic edits, layout moves and manual action item changes in the current meeting. Each drag counts once. A new edit clears redo. New map or action item content from another source clears history to protect incoming updates. History stays in memory and is separate for the sample. Text fields keep their native undo shortcuts.

In the live workspace, **Extras** also contains color themes and **Reset session**. Open **Accessibility & language** for speech detection, transcript translation, map and summary language, **Pause following**, and **Announce new lines**. Closing the menu keeps your choices. **Show accessible outline and keyboard editing** adds **Outline** to the tool rail and is remembered in this browser. The skip link also opens it on demand. Saved meetings retain their existing controls.

To process your own meeting text, set `MEETING_MOCK=false` and configure a provider in `.env.local`.

| Provider | Settings |
| --- | --- |
| Google Gemini | Set `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, and `GEMINI_MODEL` to a model available to your account. |
| Ollama | Start Ollama, download a model, and set `AI_PROVIDER=ollama` and `OLLAMA_MODEL`. Set `OLLAMA_URL` if Ollama runs at a different address. |

Restart Vite after changing `.env.local`. The selected provider receives meeting text and extracted text from attached documents when processing them. Keep API keys out of Git and browser-side `VITE_` variables.

### AI & Processing

In a live meeting, open **Extras → AI & Processing** or select the provider in the header. Until you apply a choice, the host default above still applies. The browser remembers your choice for future tabs and reloads. Other open tabs keep their own selection. Saved meetings and microphone transcription are configured separately.

- Choose **Ollama**, select an installed text model and optionally turn on **Lightweight processing**. **Refresh** checks the service and reloads the model list. **Test performance** times one synthetic map update, without using the meeting or calling Gemini. It excludes transcription and concurrent workload.
- **Local** indicates a loopback workspace and Ollama service. If the workspace or service is remote, check who operates the server before confirming. The browser never supplies a server address or credentials. An unavailable selected model stops the request without switching to Gemini.
- Applying **Gemini** requires confirmation before switching. Future map updates, summaries, translations and wording checks can send existing transcript, map, tasks and extracted document text to Google, including on retries. Switching again cannot recall previous requests. The status indicates host configuration, not a live Gemini connectivity test.
- Mock mode disables switching. A host defaulting to Ollama must explicitly set `ALLOW_EXTERNAL_AI=true` and configure a Gemini key to offer Gemini. Set `ALLOW_EXTERNAL_AI=false` to disable Gemini selection. To keep all live processing on local models, also set `AI_PROVIDER=ollama` with a locally installed model and loopback service.

### Lightweight live maps with Ollama

For an English meeting on a CPU laptop, we recommend **Lightweight processing** in **AI & Processing**. To make this the server default, install `qwen3:0.6b` with Ollama, start Ollama, then use these values in `.env.local` and restart Vite.

```dotenv
MEETING_MOCK=false
AI_PROVIDER=ollama
OLLAMA_MODEL=qwen3:0.6b
OLLAMA_INCREMENTAL=true
```

Choose English for English speech under **Accessibility & language** to skip language detection for every 10-second clip. On localhost or HTTPS, both Ollama modes show transcript-based topics and suggested tasks as soon as ordinary English speech is transcribed. **Refining transcript topics** means the names and grouping can still change. You can edit a provisional card. A hand edit adopts the visible map and protects your changes during reassessment. If Ollama is unavailable, the transcript stays pending for retry. The final recap waits for processing to finish.

Local map requests run one at a time without the cloud recording delay. Each live update processes up to five transcript segments. Ollama labels up to five sentences within a 750-character input budget. Additional sentences and malformed suggestions keep transcript wording. **Lightweight processing** sends only new speech. Standard live processing can also suggest a parent from up to 12 recent root titles. Review grouping and suggested commitments. Automatic five-minute checks process pending speech without rewriting the graph.

Corrections, manual reassessments, attached materials, detected non-English speech and other output languages use the full Ollama request. These can take longer on small machines. Complex edits keep the previous map on failure. Ollama summaries reuse transcript excerpts and edited topics, with no extra generation. Questions raised may have been answered. Translated recaps rely on map accuracy. Set `OLLAMA_INCREMENTAL=false` or remove the flag for standard processing.

For a repeatable local speed check see [the local recording and Ollama benchmarks](docs/LOCAL_BENCHMARK.md).

### Enable microphone transcription

Install Python 3.11 and FFmpeg. From the repository root, run the transcription service in a second terminal. On Linux, macOS, or WSL:

```bash
python3.11 -m venv .venv-whisperx
source .venv-whisperx/bin/activate
python -m pip install -r transcription/requirements-live.txt
python -m uvicorn transcription.main:app --host 127.0.0.1 --port 8000
```

Wait for **Application startup complete**, then allow microphone access in the live workspace. The first startup may download model files. The browser sends ten-second audio chunks to the CPU decoder and flushes the remainder on Stop. The recording bar shows pending chunks, the age of the oldest upload, and map and summary progress. Timers show elapsed time. The default live installation uses faster-whisper directly with the multilingual base model. For an existing WhisperX environment, set `MICAWS_TRANSCRIPTION_ENGINE=whisperx` before starting Python to use the original pipeline. [Live transcription guide and Windows setup](LIVE_TRANSCRIPTION.md)

## Project structure

| Directory | What lives there |
| --- | --- |
| [`src/`](src/) | React 19 and TypeScript UI, React Flow and Dagre mind maps, browser audio, and shared Zod schemas |
| [`api/`](api/) | Live endpoints for mind-map updates, summaries, and translation using Gemini or Ollama |
| [`server/`](server/) | Node.js, Express, and TypeScript saved-meeting API, background worker, PostgreSQL schema, and optional S3-compatible recording storage |
| [`transcription/`](transcription/) | FastAPI live decoder and optional WhisperX service, plus optional Diart tooling |
| [`sdk/`](sdk/) | TypeScript client and iframe embedding helper for partner applications |
| [`scripts/`](scripts/) | Saved-workspace demo and Windows transcription launcher |
| [`test/`](test/) | Node and Python tests for the UI, audio processing, APIs, and saved meetings |

## Persistent setup and deployment

Express serves the React build and saved API. The Node backend uses the `pg` driver to access PostgreSQL. The live routes also run in Express during Vite development.

For self-hosting both screens at one address, set `ENABLE_LIVE_WORKSPACE=true` and point `TRANSCRIPTION_URL` at a reachable transcription service. Enable the live routes on a trusted network or behind access controls because they accept requests without a saved-workspace session.

The saved workspace can run with PostgreSQL using Docker Compose or a separately managed database. Start with [`pilot.env.example`](pilot.env.example) and follow the [saved-workspace guide](docs/SAVED_WORKSPACE.md) for configuration, authentication, recording storage, and partner embedding. [Docker Compose configuration](compose.pilot.yaml)

The [Vercel configuration](vercel.json) covers the Vite frontend and live AI endpoints. The saved-meeting API and worker, and the Python transcription service, need hosting that supports long-running processes. [Validation and deployment notes](docs/VALIDATION.md)

## Development checks

```bash
npm test
npm run build
python -m unittest discover -s test -p backend_transcription_test.py
```

The build type-checks the application and server before bundling the UI. To include PostgreSQL integration tests, set `MICAWS_TEST_DATABASE_URL` to a disposable PostgreSQL test database. [GitHub Actions workflow](.github/workflows/verify.yaml)

### Automated UI checks

After `npm ci`, run `npm run check:ui`. On Windows the suite uses installed Microsoft Edge. If it is missing, install Edge first. On macOS or Linux, install the matching browser once with `npx playwright install chromium` (use `npx playwright install --with-deps chromium` on a fresh Linux runner).

The command builds the current checkout and runs each check in a fresh browser context at 1280 × 850 and 390 × 850. It serves the production files directly to the browser and blocks API and external requests. Checks use the sample meeting and an empty local meeting.

- **Welcome and first visit** check the interactive example, regular and demo entry, tour highlights, keyboard dismissal, replay, Extras, and transcript reading options.
- **Branch navigation** checks single-click exploration, child and grandchild visibility, Back, and double-click editing.
- **Map dragging and transitions** check small-drag protection, one insertion marker per gap, hold-to-drag, undo and redo, same-level and cross-parent insertion, detachment, whole-tree movement, bubble orbiting, rapid branch clicks, Bubble preview motion, and text proportions during branch zoom. The Tree checks measure pan and zoom and verify that a background click from Team Roles completes the return without temporary page scrollbars.
- **Layout geometry** checks card separation and edge crossings in every format, including Show all.
- **Manual edits** check action-item creation and editing, rejected wording, and the five-level limit.
- **Larger text** checks 50% growth for a map label and a control, icon containment, and page width. Additional checks cover the task form from 320 to 1536 pixels.
- **Map background and controls** compares rendered dot patterns across all four themes, then checks fullscreen, zoom, fit, and control placement.

For a focused run, use `npm run check:ui -- --grep "branch navigation"`. Add `--project mobile-390` to test only the narrow viewport. A failed check reports its viewport and assertion. Screenshots and Playwright traces are written under `.cache/ui-checks/`; open a trace with `npx playwright show-trace <path-to-trace.zip>`.

## License

[MIT](LICENSE)
## In-page instructions

Open **Help** in the live workspace or **How to use this workspace** in saved meetings. Each topic includes jump links to the relevant controls. Links reveal
collapsed sections and move keyboard focus; unavailable controls are labeled.
Navigation does not start recording, submit forms, or discard pending work.
Future functionality changes must update this guide and the README together.

Use the package scripts (`npm start`, `npm run worker`, `npm run demo:saved`)
to launch TypeScript services with the required runtime loader. Saved transcript
retries use structural JSON comparisons to avoid PostgreSQL key-order conflicts.
Generated results still undergo strict local validation of citations, bounds,
and protected edits. Provider request allowances are not dollar spending limits.

## Project roles for Codex

MICAWS includes four optional roles in [`.codex/agents/`](.codex/agents/). For larger tasks, use the relevant roles. Use `feature_investigator` to trace an interaction, `ui_accessibility_reviewer` to review the experience, `regression_test_investigator` to check coverage and `independent_change_reviewer` to review the final diff. The test investigator edits tests only when explicitly assigned. The main agent owns integration, decisions and final verification. See [AGENTS.md](AGENTS.md) for the project workflow.

## Push history

See [CHANGELOG.md](CHANGELOG.md) for user-facing notes grouped by push. Collect changes under **Unpushed** and finalize that section with the date and branch before pushing. Use separate entries for multiple pushes on the same day.

On GitHub, open **Actions → Push summary** and select a run to see the revision range, commit subjects and changed files. This read-only workflow runs on pushes, without creating extra commits. It previews up to 500 entries per list and marks comparisons where the previous revision is unavailable.

## Keyboard shortcuts

Press **Shift + /** (**?** on US keyboards) or open **Keyboard shortcuts** under **Accessibility & language** in live meetings or **Accessibility & reading** in saved meetings. Choose a binding and press a replacement, or choose **Disable** to pause that shortcut. A Disabled label and crossed-out key show which shortcuts are paused. **Enable** restores the previous key if available, or prompts for a replacement. Escape cancels reassignment. Duplicate keys are rejected. Preferences are saved in this browser when storage is available.

| Default | Action |
| --- | --- |
| D | Toggle Map only in the live workspace |
| Backspace | Review deletion of a selected topic and its descendants. Cancel with Escape or confirm with Yes, delete. |
| E / A / F | Toggle Edit, toggle Show all, fit the map |
| 1 / 2 / 3 | Tree, Linear, Bubble |
| = or + | Zoom in (both keys share one binding) |
| − | Zoom out |
| Escape | Cancel deletion, close the editor, dismiss a preview or return from a branch |
| Ctrl+Enter | Save the open topic |
| Ctrl/Cmd+Z | Undo a map or action item change |
| Ctrl/Cmd+Shift+Z or Ctrl+Y | Redo a map or action item change |
| Shift+R / Shift+S | Start recording / stop and process in the live workspace |
| Shift + / (?) | Open shortcut settings on a US keyboard |

Shortcuts follow available controls and pause in text fields, menus and media controls. Save topic also works in the topic title and summary. It can use Ctrl+Enter, Ctrl+Shift+Enter or Meta+Enter (Command+Enter on Mac). Fullscreen keeps Escape for the browser. Other actions accept letters, Shift with a letter, digits, = or +, − or ?.

## Accessibility and reading

The live header groups map controls below the meeting name. Tree, Linear and Bubble have text labels. Hover over an icon or focus it with Tab to see its name and purpose. The eye icon opens **Map only**. While browsing Big picture, hover over a topic to preview its hidden children immediately, even at normal zoom. The preview stays open when you move away. Hover over another branch to switch previews. Click the canvas background or press Escape to dismiss it. Click to open a branch or double-click to edit.

With editing access, click or double-click a topic to select it. **Backspace** asks before deleting the branch. Deleting the last tree also removes generated action items and keeps manual ones. If the branch changes during confirmation, review it again before deleting. In a text field it edits text normally. **Undo** can restore a deleted branch.

Use **Accessibility & language** in live meetings or **Accessibility & reading** in saved meetings. Larger text increases workspace lettering by 50%, including map labels and controls. Other options include
stronger contrast and reduced motion. Preferences are saved only
in this browser; if storage is blocked, they still work for the current visit.
Reset reading preferences does not reset your meeting. Device reduced-motion
settings remain respected. Use map zoom or the accessible outline for map text. Hover over a workspace button or focus it with Tab for a short description.

Click a topic with children to zoom into its branch. Click the background to return. In Edit mode, one click highlights a topic. In Big picture it also opens the branch if the topic has children. Show all keeps every branch visible. Double-click to edit without navigating. A red outline identifies a refused edit. If a topic changes while you edit it, copy your draft before choosing Reload latest topic. In Bubble view, drag a child around its parent outside Edit mode to arrange its branch. Drag a root in either mode to arrange its whole tree in the overview. In Edit, drag a root over any visible topic in another tree. The topic highlights, and releasing makes the dragged root its child along with its whole branch. Drop a topic at the insertion bar to reorder that level. Inserting beside a topic under another parent moves the branch to that parent. Drop onto the center of another topic to nest it. In Big picture, hold over a topic with hidden descendants for two seconds. An outline traces the topic as you wait. Move away to cancel the countdown or release early to nest directly. When the branch opens, drop on the parent or any descendant to move there and stay in the branch. Drop on empty space or press Escape to return without moving. The countdown is also announced to screen readers. To start a new tree, drag the topic well clear of its branch and release over empty canvas. The outline also offers Move earlier and Move later. Use New action item in Actions to enter a live task. Show destination reveals a moved topic in a hidden branch. The live canvas supports panning right up to the page edges. Zoom and Fit map stay in the bottom-left corner. Fullscreen is in the top toolbar.

Press Tab from the start of the page for skip links to available workspace
sections. Links move keyboard focus and reveal collapsed panels. Transcript
**Pause following** stops automatic scrolling; **Follow latest** resumes it.
Scrolling upward also pauses following. **Announce new lines** is off by default;
turn it on for polite screen-reader announcements of the latest new passage
(without replaying the existing transcript). Original speech remains visible,
and supported translation languages receive language and text-direction markup.

These features complement browser zoom and assistive technology; they are not a
claim of accessibility certification.

### Save recovery and processing retries

Saved meetings retain encrypted pending changes separately for each command. Reopen the meeting to review outstanding changes one at a time. A change marked **only in this tab** will be lost on refresh. Keep the tab open, restore browser storage and choose **Retry unsaved change**.

Live map updates retry temporary failures up to six times. Invalid requests and missing provider credentials pause immediately. Correct the issue and use **Retry map** to process queued input.

## Planned improvements

See the [implementation queue](docs/IMPLEMENTATION_QUEUE.md) for agreed session-focused improvements and the pending accessibility redesign. These items are planned, not yet implemented.

Live map edits are reassessed after Done editing, even without new speech. Use the map permission selector to allow AI to develop a topic description. Manual edits protect it again. Gemini attempts across features and model fallback share a rolling 60-second budget. Set GEMINI_REQUESTS_PER_MINUTE to 1–15 (default 15). Pilot processes coordinate through the migrated PostgreSQL database. Standalone development uses a process-local budget that resets on restart. Share the pilot database across replicas using the same quota.

In the live workspace, expand **Review transcript wording** beside the transcript and select a passage. You can edit it directly, ask the configured live provider to check wording, or restore the original. Accepting a change updates the current session, queues map and task reassessment, and refreshes translations. The summary updates after recording stops and the map catches up. Reset discards live revisions along with the transcript.

In a saved meeting, open **Transcript corrections** and choose **Check wording with AI** for a passage. The configured live provider receives that passage and up to two neighbors on each side. Review the suggestion before accepting it. Accepted wording queues reassessment and refreshes affected translations. **Earlier wording** shows the first retained version and lets you restore it.

**Automatically check new passages** opts the current workspace into contextual review. It checks up to one new first-revision passage every 20 seconds from the eight most recent passages. Review pauses while a suggestion awaits your choice or after an error. Open **Review suggested passage** to compare the wording and accept or dismiss it. Older passages can be checked manually. In saved meetings, a corrected source leaves a review notice on its linked protected item. Open the current passage, then use **Mark reviewed** after checking the wording.

See the [multilingual correction results](docs/CORRECTION_EVALUATION.md#december-1-human-speech-evaluation) for measured queue delays and the [overlapping meeting speech benchmark](docs/CORRECTION_EVALUATION.md#december-3-overlapping-meeting-speech) to reproduce the local WhisperX evaluation. The [paired review instructions](docs/CORRECTION_EVALUATION.md#paired-review-with-neighboring-speech) also cover testing suggestions with neighboring speech.

To measure saved transcript updates and corrections across ten meetings locally, see the [saved-meeting load benchmark](docs/VALIDATION.md#saved-meeting-load-benchmark).
