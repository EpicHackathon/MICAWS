import { createPortal } from 'react-dom';
import WorkspaceIcon, { MapAction } from './WorkspaceIcon';
import React, { useRef, useState } from 'react';
import type { MeetingState } from '../shared/meetingSchema';
import type { MeetingSummary } from '../shared/summarySchema';
import type { MeetingEditHandler, TranscriptSegment } from './meetingTypes';
import { useMapHistory } from './useMapHistory';
import MindMap from './MindMap';
import TranscriptPanel, { type ReadingPreferences } from './TranscriptPanel.tsx';
import { mockMeeting } from '../shared/mockMeeting.js';
import './meetingLayout.css';
import MeetingOutline from './MeetingOutline.tsx';

const MIN_TRANSCRIPT = 220;
const MAX_TRANSCRIPT = 640;
const readSavedWidth = () => {
  try { return Number(localStorage.getItem('micaws.transcriptWidth')) || 320; } catch { return 320; }
};

type SummaryState = {
  status: 'idle' | 'loading' | 'done' | 'error';
  data: MeetingSummary | null;
  error: string | null;
};

type Props = {
  state: MeetingState;
  onEdit?: MeetingEditHandler;
  onEditingChange?: (editing: boolean) => void;
  pendingCount?: number;
  segments?: TranscriptSegment[];
  isRecording?: boolean;
  devMode?: boolean;
  summary?: SummaryState;
  onSeek?: (seconds: number) => void;
  translations?: string[];
  translationLanguage?: string;
  onRegenerateSummary?: () => void;
  mapTools?: React.ReactNode;
  transcriptTools?: React.ReactNode;
  headerTools?: HTMLDivElement | null;
  focusSwitch?: React.ReactNode;
  materials?: React.ReactNode;
  recordingPlayer?: React.ReactNode;
  reading?: ReadingPreferences;
  hideSummary?: boolean;
  onSelectNode?: (node: MeetingState['nodes'][number]) => void;
  taskEvidence?: (task: MeetingState['actionItems'][number]) => React.ReactNode;
};

export default function MeetingView({
  state: liveState, onEdit: onLiveEdit, onEditingChange, pendingCount = 0,
  segments = [], isRecording = false, devMode = false, summary = { status: 'idle', data: null, error: null },
  onSeek, translations, translationLanguage, onRegenerateSummary,
  mapTools, transcriptTools, focusSwitch, headerTools, materials, recordingPlayer, reading, hideSummary = false, onSelectNode, taskEvidence,
}: Props) {
  // Transcript side panel: width (drag the handle) and hide/show.
  const layoutRef = useRef<HTMLDivElement>(null);
  const [transcriptWidth, setTranscriptWidth] = useState(readSavedWidth);
  const [transcriptHidden, setTranscriptHidden] = useState(false);
  const [panel, setPanel] = useState('');
  const [editorFirst, setEditorFirst] = useState(false);
  const editorChanged = React.useCallback((id?: string) => setEditorFirst(!!id), []);
  const isLiveWorkspace = !!reading;
  const [compact, setCompact] = useState(() => isLiveWorkspace && window.innerWidth <= 960);
  React.useEffect(() => {
    if (!isLiveWorkspace || !window.matchMedia) return;
    const query = window.matchMedia('(max-width: 960px)');
    const resize = () => setCompact(query.matches);
    query.addEventListener?.('change', resize);
    return () => query.removeEventListener?.('change', resize);
  }, [isLiveWorkspace]);
  const activePanel = compact && editorFirst ? '' : panel;
  function closePanel() {
    if (panel) document.querySelector<HTMLButtonElement>('[data-tool=' + panel + ']')?.focus({ preventScroll: true });
    setPanel('');
  }
  const [resizing, setResizing] = useState(false);
  function changeWidth(width: number) {
    const layoutWidth = layoutRef.current?.getBoundingClientRect().width || 1200;
    // never let the transcript take more than half the row: the map keeps most of the space
    const clamped = Math.round(Math.min(Math.max(width, MIN_TRANSCRIPT), MAX_TRANSCRIPT, layoutWidth / 2));
    setTranscriptWidth(clamped);
    try { localStorage.setItem('micaws.transcriptWidth', String(clamped)); } catch { /* storage off: fine */ }
  }
  function startResize(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture?.(event.pointerId);
    setResizing(true);
    const right = layoutRef.current?.getBoundingClientRect().right ?? window.innerWidth;
    const move = (moveEvent: PointerEvent) => changeWidth(right - moveEvent.clientX - 7);
    const stop = () => {
      setResizing(false);
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', stop);
      handle.removeEventListener('pointercancel', stop);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', stop);
    handle.addEventListener('pointercancel', stop);
  }

  // Dev helper (only with ?dev in the web address): show the sample hackathon meeting instead of the live one.
  const [showSample, setShowSample] = useState(false);
  // The sample gets its own editable copy so people can practice moving/editing.
  const [outlineFailure, setOutlineFailure] = useState<{ id: string } | null>(null);
  const [sampleState, setSampleState] = useState(mockMeeting);
  const state = showSample ? sampleState : liveState;
  // Hand edits from the map: the sample edits its copy; the live meeting goes through
  // the meeting processor so the AI keeps the edits on its next update.
  const liveHistory = useMapHistory(liveState, onLiveEdit);
  const sampleHistory = useMapHistory(sampleState, edit => setSampleState(edit(sampleState)));
  const history = showSample ? sampleHistory : liveHistory;
  const onEdit = history.edit;
  const { nodes = [], edges = [], actionItems = [] } = state || {};

  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null);
  const toolsForMap = <>
    {devMode && (
      <button aria-description="Switch between the sample map and the live meeting." type="button" onClick={() => { onEditingChange?.(false); if (panel === 'summary') setPanel(''); setShowSample(current => !current); }}>
        <MapAction icon={showSample ? "returnLive" : "sample"} label={showSample ? "Back to live meeting" : "Load sample meeting"}/>
      </button>
    )}
    {!showSample && mapTools}
    {focusSwitch}
    {!nodes.length && history.available && history.buttons()}
  </>;
  const map = (
    <div id="help-map" tabIndex={-1} className="meeting-map-area">
        <div className="panel-heading">
          {hideSummary ? <div><span className="eyebrow">Explore ideas</span><h2>Mind map</h2></div>
            : <h2><WorkspaceIcon name="map"/>Mind map</h2>}
          {!isLiveWorkspace && toolsForMap}
        </div>
        {!nodes.length ? (
            // empty map box (same size as the map) with the message centered inside
            <div className="mindmap-frame mindmap-empty">
                <div><span className="empty-map-symbol" aria-hidden="true">{hideSummary ? '✧' : <WorkspaceIcon name="map"/>}</span><h3>Give your ideas room to grow.</h3><p>No topics yet. Press Start Recording and the mind map will grow as people talk.</p><p className="empty-hint">You can also type a thought in the transcript panel.</p></div>
            </div>
        ) : (
            <div className="mindmap-frame">
                <MindMap actionItems={actionItems} toolbar={toolbar} history={history} key={showSample ? "sample" : "meeting"} nodes={nodes} edges={edges} outlineFailure={outlineFailure} live={!showSample} onEdit={onEdit}
                  panelOpen={isLiveWorkspace ? !!activePanel : !transcriptHidden}
                  onSelectNode={onSelectNode
                    ? id => {
                        const node = nodes.find(n => n.id === id);
                        if (node) onSelectNode(node);
                      }
                    : undefined}
                  onEditorChange={reading ? editorChanged : undefined}
                  onEditingChange={showSample ? undefined : onEditingChange}
                  pendingCount={showSample ? 0 : pendingCount} />
            </div>
        )}
    </div>
  );
  const resizer = (
    <div
      className={'transcript-resizer' + (resizing ? ' dragging' : '')}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize transcript"
      aria-valuemin={MIN_TRANSCRIPT}
      aria-valuemax={MAX_TRANSCRIPT}
      aria-valuenow={transcriptWidth}
      tabIndex={0}
      onPointerDown={startResize}
      onKeyDown={event => {
        if (event.key === 'ArrowLeft') { event.preventDefault(); changeWidth(transcriptWidth + 20); }
        if (event.key === 'ArrowRight') { event.preventDefault(); changeWidth(transcriptWidth - 20); }
      }}
    />
  );
  const transcript = (
    <aside id="help-transcript" tabIndex={-1}
      className={'transcript-side' + (transcriptHidden ? ' collapsed' : '')}
      style={{ width: reading || transcriptHidden ? undefined : transcriptWidth }}
    >
      {reading && !transcriptHidden && <h2 className="live-transcript-heading"><WorkspaceIcon name="transcript"/>Transcript</h2>}
      <button aria-description="Show or hide the transcript beside the map." type="button" className="transcript-toggle" aria-expanded={!transcriptHidden} onClick={() => reading ? closePanel() : setTranscriptHidden(current => !current)}>
        {transcriptHidden ? 'Show transcript' : 'Hide transcript'}
      </button>
      {!transcriptHidden && <div className="transcript-tools">{transcriptTools}</div>}
      {!transcriptHidden && <TranscriptPanel preferences={reading} segments={segments} isRecording={isRecording} onSeek={onSeek} translations={translations} translationLanguage={translationLanguage} />}
    </aside>
  );
  const outline = <MeetingOutline state={state} onEdit={onEdit} onRejected={id => setOutlineFailure({ id })}/>;
  const highlights = !showSample && !hideSummary && (
    <section aria-label="Meeting summary" id="help-summary" tabIndex={-1} className="meeting-summary" aria-live="polite">
      <h2><WorkspaceIcon name="notes"/>Meeting summary</h2>
      {summary.status === 'idle' ? <p className="summary-status">The highlights will appear here when recording finishes and your map is up to date.</p> : <button aria-description="Generate fresh highlights from the current meeting." type="button" onClick={onRegenerateSummary} disabled={isRecording || pendingCount > 0 || summary.status === 'loading'}>Regenerate summary</button>}
      {summary.status === 'loading' && !summary.data && <p className="summary-status">Writing the summary…</p>}
      {summary.status === 'loading' && summary.data && <p className="summary-status">Updating the summary…</p>}
      {summary.status === 'error' && (
        <p className="summary-status">The summary couldn't be written ({summary.error}). It will try again the next time you stop recording.</p>
      )}
      {summary.data && (
        <>
          <p className="summary-overview">{summary.data.overview}</p>
          {summary.data.keyPoints.length > 0 && (
            <ul className="summary-points">{summary.data.keyPoints.map((point, index) => <li key={index}>{point}</li>)}</ul>
          )}
          {summary.data.nextTime?.length > 0 && (
            <>
              <h3 className="summary-next-title">{summary.data.nextTime.every(point => /[?？؟]$/u.test(point)) ? 'Questions raised' : 'For next time'}</h3>
              <ul className="summary-points summary-next">{summary.data.nextTime.map((point, index) => <li key={index}>{point}</li>)}</ul>
            </>
          )}
        </>
      )}
    </section>
  );
  const actions = (
    <section aria-label="Meeting action items" id="help-tasks" tabIndex={-1} className="meeting-action-card">
      <h2>{!hideSummary && <WorkspaceIcon name="tasks"/>}Meeting action items ({actionItems.length})</h2>
      {onEdit && <form className="manual-action" onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const text = String(new FormData(form).get('text') ?? '').trim();
        if (!text) return;
        const item = { id: 'user-task-' + crypto.randomUUID(), text };
        onEdit(current => ({ ...current, actionItems: [...current.actionItems, item] }));
        form.reset();
      }}>
        <label>New action item <input name="text" required pattern=".*\S.*"/></label>
        <button type="submit" aria-description="Add this task to the meeting.">Add action item</button>
      </form>}
      {actionItems.length ? <ul className="action-items">{actionItems.map(item => <li key={item.id}>{item.text}{taskEvidence?.(item)}
        {onEdit && <details><summary>Edit task</summary><form key={item.text} onSubmit={event => { event.preventDefault(); const text = String(new FormData(event.currentTarget).get('task') ?? '').trim(); if (text) onEdit(current => ({ ...current, actionItems: current.actionItems.map(task => task.id === item.id ? { ...task, text } : task) })); }}>
          <label>Task text <input name="task" defaultValue={item.text} required/></label><button aria-description="Apply the edited task wording." type="submit">Save task</button>
          <button aria-description="Remove this task from the meeting." type="button" onClick={() => onEdit(current => ({ ...current, actionItems: current.actionItems.filter(task => task.id !== item.id) }))}>Delete task</button>
        </form></details>}
      </li>)}</ul>
        : <p className="action-items-empty">No action items yet.</p>}
    </section>
  );

  if (!reading) return (
    <section aria-label="Meeting results" data-topic-count={nodes.length}>
      <div className="meeting-layout" ref={layoutRef}>
        {map}{!transcriptHidden && resizer}{transcript}
      </div>
      {outline}
      <div className="meeting-result-cards">{highlights}{actions}</div>
    </section>
  );

  const tools = [
    { id: 'transcript', label: 'Transcript', icon: 'transcript', hint: 'Follow the discussion, type a thought or correct a passage.', content: transcript },
    { id: 'summary', label: 'Summary', icon: 'notes', hint: 'Review highlights and next steps after recording.', content: highlights },
    { id: 'tasks', label: 'Actions', icon: 'tasks', hint: 'Review, add or edit meeting action items.', content: actions },
    { id: 'materials', label: 'Materials', icon: 'attach', hint: 'Attach documents for meeting context.', content: materials },
    { id: 'recording', label: 'Audio', icon: 'mark', hint: 'Listen to or download your recording.', content: recordingPlayer },
    { id: 'outline', label: 'Outline', icon: 'map', hint: 'Explore and edit topics using the keyboard.', content: outline },
  ] as const;
  const mapBar = (
    <div className="live-map-tools map-controls" role="group" aria-label="Map controls">
      <div ref={setToolbar} className="map-commands"/>
      {toolsForMap}
    </div>
  );
  return (
    <>
    {headerTools ? createPortal(mapBar, headerTools) : mapBar}
    <section className="canvas-workspace" aria-label="Meeting results" data-topic-count={nodes.length}>
      <div className="meeting-layout" ref={layoutRef}>
        {map}
        {activePanel === 'transcript' && resizer}
        <div className="live-dock" hidden={!activePanel} style={{ width: activePanel === 'transcript' ? transcriptWidth : undefined }}>
          {tools.map(tool => <div key={tool.id} id={'dock-' + tool.id} data-panel={tool.id} hidden={activePanel !== tool.id}>
            {tool.id !== 'transcript' && <button type="button" className="close-dock" aria-description="Close this panel and keep your changes in this session."
              onClick={closePanel}>Close {tool.label}</button>}
            {tool.content}
          </div>)}
        </div>
      </div>
      <nav className="live-rail" aria-label="Meeting tools">
        {tools.map(tool => tool.content && <button key={tool.id} type="button" data-tool={tool.id}
          aria-expanded={activePanel === tool.id} aria-controls={'dock-' + tool.id} aria-description={tool.hint}
          onClick={() => {
            setEditorFirst(false);
            setPanel(activePanel === tool.id ? '' : tool.id);
          }}>
          <WorkspaceIcon name={tool.icon}/>{tool.label}
        </button>)}
      </nav>
    </section>
    </>
  );
}
