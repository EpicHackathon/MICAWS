import { flushSync } from 'react-dom';
import React, { useEffect, useState } from 'react';
import './workspaceHelp.css';

const shared = [
  ['Make the workspace easier to read', 'Open Accessibility & reading to enlarge workspace text by 50%, increase contrast, or reduce motion. Press Shift + / (? on US keyboards) or open Keyboard shortcuts under Accessibility & reading. Change a key, choose Disable to pause it or Enable to restore it. Disabled shortcuts show the previous key crossed out. By default, = or + zooms in and − zooms out. Shortcuts pause in text fields except for Save topic in the title and summary. Preferences stay in this browser when storage is available. Press Tab from the start of the page for skip links. In the transcript, pause following to read at your own pace; Follow latest resumes scrolling. Announce new lines is optional and off by default. Hover over a workspace button or focus it with Tab to see what it does. Use the accessible outline for a readable alternative to the map.'],
  ['Explore and edit the mind map', 'Topics are grouped into trees. Select a topic to explore it; use Tree, Linear, or Bubble to change the view. Click a topic with children to zoom into its branch. Use Back, press Escape while browsing, or click the background to return one level. Branches fade at the same pace as you navigate or switch between Show all and Big picture. Reduce motion makes these changes immediate. In Edit mode, one click highlights a topic. In Big picture it also opens the branch if the topic has children. Show all keeps every branch visible. In Big picture, hover over a topic while browsing to immediately preview its smaller children. The preview stays open until you hover over another branch, click the background or press Escape. Zoom and pan keep the same topics visible. Hold for half a second and drag to move one topic. Undo map or action item changes with Ctrl/Cmd+Z and redo with Ctrl/Cmd+Shift+Z or Ctrl+Y. With editing access, double-click a topic to edit without navigating. Drag it while its editor is open to stay in Edit mode. A red outline identifies a refused edit. If a topic changes while you edit it, copy your draft before choosing Reload latest topic. In Bubble view, drag a child around its parent outside Edit mode to arrange its branch. Drag a root in either mode to arrange its whole tree in the overview. In Edit, drag a root over any visible topic in another tree. The topic highlights, and releasing makes the dragged root its child along with its whole branch. Drop a topic at the insertion bar to reorder that level. Inserting beside a topic under another parent moves the branch to that parent. Drop onto the center of another topic to nest it. In Big picture, hold over a topic with hidden descendants for two seconds. An outline traces the topic as you wait. Move away to cancel the countdown or release early to nest directly. When the branch opens, drop on the parent or any descendant to move there and stay in the branch. Drop on empty space or press Escape to return without moving. The countdown is also announced to screen readers. To start a new tree, drag the topic well clear of its branch and release over empty canvas. The outline also offers Move earlier and Move later. Use New action item below the map to enter a task. Show destination reveals a moved topic in a hidden branch. Zoom and fit controls are in the lower left. Fullscreen gives the graph more room. Use Accessible outline and keyboard editing for a text-based alternative. Choose Done editing to reassess the map. Manual wording stays protected. Use the topic permission selector beside the map to allow AI to develop a description. Editing that topic protects it again.'],
  ['Use the keyboard', 'With editing access, select a topic with one or two clicks and press Backspace to review deleting it and its descendants. Deleting the last tree also clears generated tasks. Cancel with Escape or confirm with Yes, delete. Undo restores a deleted branch. Backspace edits text normally while typing. Press Tab to move between controls and Enter or Space to open help sections and activate buttons. The accessible outline provides topic editing without dragging. Focus the divider beside the transcript and use the arrow keys to resize it.'],
];
const local = [
  ['AI & Processing', 'Open Extras or select the provider in the header. Choose an installed Ollama model and test it with sample text. Apply saves your choice for future live requests in this browser. Switching to Gemini can send earlier meeting text and document extracts to Google. Transcription and saved meetings are separate.'],
  ['Lightweight local maps', 'For a CPU laptop running an English meeting, we recommend Lightweight processing under Ollama. Choose English for English speech to skip repeated language detection. Both Ollama modes show topics from the transcript while labels are refined. Standard also suggests groups. You can edit these topics. Check suggested tasks and labels. If processing fails, Retry map uses the pending transcript. Ollama recaps quote speech or edited topics and use the map for translated text. Questions may already have answers. Corrections, attached documents and explicit reviews can take longer because they use the full model request.'],
  ['Navigate the live map', 'In Big picture, hover over a branch to preview its children. In Bubble, nearby topics move aside and glide back when you dismiss the preview. Zooming and panning leave the preview unchanged. Click to zoom into a topic. Its title stays proportional as the card expands or contracts and the branches fade. Hold for half a second and drag to move a topic once. Double-click for Edit while the editor is open. Undo map or action item changes with Ctrl/Cmd+Z and redo with Ctrl/Cmd+Shift+Z or Ctrl+Y. Save or close a quick edit to return to browsing. Dragging the open topic keeps Edit on until you choose Done editing. Fit map resets the view. Opening a panel zooms out in proportion to the space it takes. Closing it reverses that adjustment while keeping your changes to the view. Reduce motion makes navigation immediate.'],
  ['Start a meeting', 'Use Help to replay the tour. Accessibility & language contains speech detection, translation, Pause following, Announce new lines, and Show accessible outline and keyboard editing. Select Start Recording and allow microphone access. The default live shortcuts are Shift+R to start and Shift+S to stop and process. The elapsed timer and microphone level appear during recording. Sound sends a pulse along each connector that fades toward the next topic. To keep connectors still, uncheck Audio pulses on map connectors in Accessibility & language. Reduced motion also keeps them still. Stop releases the microphone and finishes the last audio chunk. You can also open Transcript, expand typed input and submit text without a microphone. Live speech needs the transcription server running.'],
  ['Understand the results', 'Automatically check new passages requests a wording suggestion at most once every 20 seconds. Review each suggestion before applying it. Under Review transcript wording, select a passage to edit it or check it with the configured AI. Save wording or Use suggestion applies a revision. Original wording lets you restore the first text. The map and translations update using the revised passage. The mind map groups the discussion into topics. Action items capture commitments, and the summary appears after recording stops and processing catches up. Review generated content before relying on it.'],
  ['Translate speech and results', 'Open Accessibility & language. Speech language tells the transcription service what language is being spoken; it does not translate speech. Translate transcript adds a translation while keeping the original. Map and summary language controls newly generated map and summary text. Translation requires a live AI provider and uses additional requests; mock mode does not translate.'],
  ['Add meeting materials', 'Open Materials to attach PDF, PPTX, or TXT files as background context. You can preview, replace, or remove them. Limits are three files, 10 MB each; scanned pages and image-only slides need text extraction first. Extracted text is sent to your configured AI provider. Documents are context, not automatically agreed decisions or tasks.'],
  ['Listen again and keep your audio', 'After stopping, use the recording player or select a transcript timestamp to jump to that moment. Open Audio and download the WAV if you need to keep it. This local page stores the meeting and audio only in memory: refreshing, closing it, or resetting loses them. Recordings stop at the storage limit of about 35 minutes.'],
  ['Processing progress', 'During recording, each chunk holds ten seconds of audio. Stop sends the last partial chunk. The recording bar shows how many chunks are pending and how long the oldest has waited since capture. Map and summary timers count elapsed seconds. Keep the page open until processing finishes.'],
  ['When something fails', 'Leave the page open to retain pending audio. Check the displayed error and whether the transcription service is running. Transcription retries automatically. Map updates retry temporary failures up to six times. If automatic retries pause, correct the problem and select Retry map. Reset session under Extras discards the current meeting and audio; it is not a repair button.'],
  ['Adjust the display', 'Open Extras and choose Neutral, Warm, Cool, or Dark to change the theme. Select a tool to open its panel or select it again to close it. The header groups map styles and editing icons below the meeting name. Hover or focus an icon to see its name and purpose. The eye icon opens Map only. Map only hides the tools. Press D by default to toggle it. Escape closes the editor or preview first, then returns you to the workspace. Regenerate summary requests a fresh summary once processing has caught up.'],
  ['Local mode versus saved meetings', 'Select Untitled meeting to rename this live session. The name lasts until reset or reload. Saved meetings opens the meeting library in a new tab. The library needs the saved-meeting server, which also serves this page in the combined setup. Your current transcript, documents, and audio are not transferred automatically.'],
];
const saved = [
  ['Start here', 'Connect through your meeting company, or enter the short-lived workspace token it provides. Never enter a service API key. Choose a meeting from the library or enter a title and select New meeting. An embedded or read-only session may hide library or editing controls.'],
  ['Save, finish, and reopen', 'Map edits and topic description permissions save to the server. Use the permission selector beside the map to allow AI to develop a description using cited transcript evidence. Transcript corrections autosave one second after you stop typing; other forms have a Save button. Check the saving status before leaving. Finish meeting closes transcript editing and requests an update. Reopen meeting allows more transcript changes.'],
  ['Follow the evidence', 'Select Source beside a highlight or task, or select a map topic, to inspect its supporting transcript passage. With a recording loaded, a source link also jumps to that time. No current source attached means the item is manual or its old source was corrected. A matching quote does not guarantee that the AI interpretation is right.'],
  ['Correct the transcript', 'Expand Transcript corrections and edit a passage or speaker. Automatically check new passages offers one suggestion at a time. A protected item with a changed source shows a review notice until you mark it reviewed. With a live provider, Check wording with AI reviews the passage and its neighbors. Compare the suggestion with the recording, then choose Use suggestion or Keep wording. Earlier wording lets you restore the first retained version. Corrections refresh generated content and translations, and invalidate old evidence links. Intentional map edits and human-confirmed decisions stay protected; review those yourself if a correction changes their meaning. Reopen a finished meeting before correcting it.'],
  ['Search or ask a question', 'Search transcript finds passages containing your words. Ask this meeting produces an AI answer with source links, or says there is not enough evidence. It uses only this meeting, not the web or other meetings. Verify the cited words. Asking requires a live provider and editing access.'],
  ['Track decisions and tasks', 'AI classifications start as suggestions. Review them before selecting Confirm classification. You can record a confirmed decision, proposal, or open question yourself and attach a source. Mark questions resolved or reopen them. Set task progress to Open, In progress, or Done.'],
  ['Connect related meetings', 'Set the same Series / project in Meeting settings for related meetings. History shows their decisions, questions, and task progress. A new decision can explicitly replace an earlier confirmed decision in the series. A meeting-only embedded session cannot open the organization library. Use Refresh history to see recent changes.'],
  ['Languages and recordings', 'In Meeting settings, set Map and summary language and, optionally, Transcript translation language. Originals stay visible. Translation needs a live AI provider. If private recording storage is enabled, upload an aligned WAV up to 64 MiB; its time zero must match the transcript. Load private recording enables playback and timestamp seeking. This workspace receives partner transcripts; it does not record your microphone.'],
  ['Recover after a connection problem', 'Accepted changes stay saved on the server. Each retained change is encrypted separately. Reopen the meeting to review them one at a time. If a change is only in this tab, keep the tab open and select Retry unsaved change before leaving. Inspect Pending change, then retry or discard it. Conflicting edits are not overwritten automatically. Unsaved typing before autosave, unfinished forms, and recording uploads are not guaranteed to recover. If the session expires, reconnect through your meeting company.'],
  ['Export, disconnect, or delete', 'Export downloads meeting data as JSON, not the recording. Disconnect ends access in this page without deleting the saved meeting. Delete removes the meeting and schedules stored-recording cleanup; confirm only when you intend to remove it. Your organization controls retention and backups.'],
];

const destinations: Record<string, [string, string][]> = {
  'Make the workspace easier to read': [['help-accessibility', 'Reading preferences'], ['help-transcript', 'Transcript controls'], ['help-outline', 'Accessible outline']],
  'Explore and edit the mind map': [['help-map', 'Mind map'], ['help-outline', 'Accessible outline']],
  'Use the keyboard': [['help-outline', 'Accessible outline'], ['help-transcript', 'Transcript panel']],
  'Start a meeting': [['help-record', 'Recording controls'], ['help-transcript', 'Transcript and typed input']],
  'Processing progress': [['help-session', 'Processing status']],
  'Understand the results': [['help-transcript', 'Transcript'], ['help-map', 'Mind map'], ['help-summary', 'Summary'], ['help-tasks', 'Action items']],
  'Translate speech and results': [['help-language', 'Language settings']],
  'Add meeting materials': [['help-materials', 'Meeting materials']],
  'Listen again and keep your audio': [['help-recording', 'Recording player']],
  'When something fails': [['help-record', 'Recording status'], ['help-session', 'Processing status']],
  'Adjust the display': [['help-display', 'Theme controls'], ['help-transcript', 'Transcript panel'], ['help-summary', 'Summary']],
  'Local mode versus saved meetings': [['help-saved-link', 'Open saved workspace link']],
  'Start here': [['help-connect', 'Connect'], ['help-library', 'Meeting library']],
  'Save, finish, and reopen': [['help-meeting', 'Saving status and meeting controls']],
  'Follow the evidence': [['help-highlights', 'Cited highlights'], ['source-inspector', 'Source passage']],
  'Correct the transcript': [['help-corrections', 'Transcript corrections']],
  'Search or ask a question': [['help-search', 'Search and ask']],
  'Track decisions and tasks': [['help-decisions', 'Decisions'], ['help-progress', 'Task progress']],
  'Connect related meetings': [['help-settings', 'Meeting settings'], ['help-history', 'Related history']],
  'Languages and recordings': [['help-settings', 'Language settings'], ['source-inspector', 'Recording controls']],
  'Recover after a connection problem': [['help-recovery', 'Pending change'], ['help-account', 'Connection controls']],
  'Export, disconnect, or delete': [['help-meeting', 'Export and meeting controls'], ['help-account', 'Disconnect']],
};

export function jumpToHelpTarget(event: React.MouseEvent<HTMLAnchorElement>, id: string) {
  const target = document.getElementById(id);
  if (!target) { event.preventDefault(); return; }
  event.preventDefault();
  if (target.closest('.live-shell')) {
    document.querySelector('.live-nav > details[open]')?.removeAttribute('open');
    const panel = target.closest<HTMLElement>('[data-panel]')?.dataset.panel;
    if (panel) flushSync(() => document.querySelector<HTMLButtonElement>(
      '[data-tool=' + panel + '][aria-expanded=false]')?.click());
  }
  // Reveal existing controls without submitting forms or changing meeting data.
  for (let element: HTMLElement | null = target; element; element = element.parentElement) {
    if (element.tagName === 'DETAILS') (element as HTMLDetailsElement).open = true;
  }
  if (id === 'help-corrections') {
    const passages = target.querySelector('details');
    if (passages) passages.open = true;
  }
  const toggle = target.querySelector<HTMLButtonElement>('.transcript-toggle[aria-expanded="false"]');
  toggle?.click();
  target.focus({ preventScroll: true });
  target.scrollIntoView?.({ block: 'start', behavior: 'instant' });
}

export default function WorkspaceHelp({ mode = 'local', demo = false, onTour }: { mode?: string; demo?: boolean; onTour?: () => void }) {
  const [available, setAvailable] = useState('');
  useEffect(() => {
    const ids = [...new Set(Object.values(destinations).flat().map(([id]) => id))];
    const update = () => setAvailable(ids.filter(id => document.getElementById(id)).join(' '));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  const active = new Set(available.split(' '));
  return <details className="workspace-help" name={onTour ? "workspace-tools" : undefined}>
    <summary><span className="help-symbol" aria-hidden="true">?</span>{mode === 'local' ? 'Help' : <span>How to use this workspace<span className="help-subtitle">Getting started, controls, and troubleshooting</span></span>}</summary>
    <div className="workspace-help-body">
      {onTour && <button type="button" aria-description="Walk through the live workspace controls without starting a recording."
        onClick={event => { event.currentTarget.closest('details')!.open = false; onTour(); }}>Take the tour</button>}
      <p className="help-mode">{mode === 'saved' ? 'Saved meeting workspace' : 'Local recording workspace'}{demo ? ' · Synthetic demo' : ''}</p>
      {demo && <p className="help-notice"><strong>Trying the demo?</strong> Select Open sample workspace, then Launch planning. Try a source link, correct a passage, or update a task. Demo meetings disappear when the demo server stops. AI questions and translation are unavailable in mock mode.</p>}
      <p>Open a topic, then use its jump links to go straight to the controls. Collapsed sections open automatically and keyboard focus follows you. You can close this guide without interrupting your meeting.</p>
      <div className="help-topics">{[...(mode === 'saved' ? saved : local), ...shared].map(([title, text]) => <details key={title}><summary>{title}</summary><p>{mode === 'local' ? text.replaceAll('Accessibility & reading', 'Accessibility & language').replace('New action item below the map', 'New action item in Actions') : text}</p><div className="help-jump-links" aria-label={`${title}: jump to controls`}>
        {(destinations[title] || []).map(([id, label]) => active.has(id)
          ? <a key={id} href={`#${id}`} onClick={event => jumpToHelpTarget(event, id)}>{label}<span aria-hidden="true"> →</span></a>
          : <span key={id} className="help-unavailable">{label} — {mode === 'saved' ? 'available when this control is shown for your session' : 'not currently available'}</span>)}
      </div></details>)}</div>
    </div>
  </details>;
}
