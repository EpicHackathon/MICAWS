import { newPassage, revisePassage, type LivePassage } from './shared/livePassage.js';
import LiveCorrection from './components/LiveCorrection.js';
import DescriptionPermission from './components/DescriptionPermission.js';
import AccessibilityTools from './components/AccessibilityTools';
import workletUrl from './audio/chunk-processor.ts?worker&url';
import WorkspaceHelp from './components/WorkspaceHelp.tsx';
import { useMicrophone } from './hooks/useMicrophone.js';
import React, { useState, useRef, useEffect } from 'react';
import type { TranscriptSegment } from './components/meetingTypes';
import type { MeetingMaterial } from './services/meetingMaterials';
import { useMeetingProcessor } from './hooks/useMeetingProcessor.js';
import { useMeetingSummary } from './hooks/useMeetingSummary.js';
import MeetingView from './components/MeetingView';
import MicIcon from './components/MicIcon.tsx';
import StopIcon from './components/StopIcon.tsx';
import ManualInput from './components/ManualInput.tsx';
import { demoBatches } from './shared/demo.js';
import MeetingMaterials from './components/MeetingMaterials.tsx';
import RecordingPlayer from './components/RecordingPlayer.tsx';
import { useTranslations } from './hooks/useTranslations.js';

type ResultsProps = {
  segments: TranscriptSegment[];
  isRecording: boolean;
  clearTranscript: () => boolean;
  onManualSegment?: (segment: TranscriptSegment) => void;
  captureBusy: boolean;
  devMode?: boolean;
  children?: (status: { isProcessing: boolean }) => React.ReactNode;
  onSeek?: (seconds: number) => void;
  translations?: string[];
  translationLanguage?: string;
  transcriptTools?: React.ReactNode;
  recordingPlayer?: React.ReactNode;
};

const languages = ['English', 'Spanish', 'French', 'German', 'Portuguese', 'Chinese', 'Japanese', 'Korean', 'Hindi', 'Arabic'];

/**
 * MeetingResults component displays the derived state (Nodes, Edges, Actions) 
 * and controls for processing segments. It is now purely a display layer.
 */
export function MeetingResults({ segments, isRecording, clearTranscript, onManualSegment, captureBusy, devMode = false, children, onSeek, translations, translationLanguage, transcriptTools, recordingPlayer }: ResultsProps) {
  // The hook handles state updates based on incoming segments
  const [viewVersion, setViewVersion] = useState(0);
  // True while someone edits the live mind map: AI map updates wait, recording continues.
  const [editingMap, setEditingMap] = useState(false);
  const [materials, setMaterials] = useState<MeetingMaterial[]>([]);
  const [outputLanguage, setOutputLanguage] = useState('English');
  const processor = useMeetingProcessor(segments, isRecording, undefined, { paused: editingMap, materials, outputLanguage });
  const { state, error, isProcessing, reset } = processor;
  // End-of-meeting summary: written once recording has stopped and the mind map has caught up.
  const summaryReady = !isRecording && !captureBusy && !isProcessing && !editingMap && processor.pendingCount === 0;
  const meetingSummary = useMeetingSummary(segments, state, summaryReady, processor.context);

  function resetMeeting() {
    if (clearTranscript() !== false) {
      reset();
      meetingSummary.reset();
      setMaterials([]);
      setViewVersion(current => current + 1);
    }
  }

  return (
    <>
      <div id="help-session" tabIndex={-1} className="session-toolbar">
        <div className="session-progress" role="status">{children?.({ isProcessing }) || null}</div>
        <button aria-description="Clear the current live session and start again." className="btn-ghost" onClick={resetMeeting}>Reset session</button>
      </div>

      {error && <p role="alert" className="error-message">Error: {error} {processor.retryPaused && <button type="button" disabled={editingMap}
        onClick={processor.retryMap} aria-description="Process the pending transcript and map edits again.">Retry map</button>}</p>}

      <MeetingView
        key={'view-' + viewVersion}
        state={state}
        onEdit={processor.applyEdit}
        onEditingChange={setEditingMap}
        pendingCount={processor.pendingCount}
        segments={segments}
        isRecording={isRecording}
        devMode={devMode}
        summary={meetingSummary.summary}
        onRegenerateSummary={meetingSummary.regenerate}
        onSeek={onSeek} translations={translations} translationLanguage={translationLanguage}
        mapTools={<><DescriptionPermission nodes={state.nodes} allowed={processor.editableSummaries} onChange={processor.setSummaryEditable}/>
          {processor.editRevision > 0 && <span role="status">{processor.editRevision === processor.processedRevision ? 'Map edits processed' : editingMap ? 'Map edits waiting for Done editing' : error ? 'Map edits awaiting retry' : 'Reassessing map edits'}</span>}
          <label className="field-label">Output language <select aria-label="Map and summary language" value={outputLanguage} onChange={event => setOutputLanguage(event.target.value)}>{languages.map(language => <option key={language}>{language}</option>)}</select></label></>}
        transcriptTools={<>{transcriptTools}<ManualInput key={'input-' + viewVersion} disabled={!onManualSegment} onSubmit={onManualSegment}/></>}
      />
      <div className="meeting-support-grid">
        <MeetingMaterials key={'materials-' + viewVersion} materials={materials} onChange={setMaterials}/>
        {recordingPlayer}
      </div>
    </>
  );
}

/**
 * Main App component handles the recording controls and pipes data into MeetingResults.
 */
export default function App() {
  // State for the live streaming session
  const [passages, setPassages] = useState<LivePassage[]>([]);
  const segments = React.useMemo(() => passages.map(({time, speaker, text}) => ({time, speaker, text})), [passages]);
  function appendSegments(lines: TranscriptSegment[]) {
    const added = lines.map(newPassage);
    setPassages(current => [...current, ...added]);
  }
  const [sampleBatch, setSampleBatch] = useState(0);
  const [sourceLanguage, setSourceLanguage] = useState('auto');
  const [translationLanguage, setTranslationLanguage] = useState('');
  const translation = useTranslations(segments, translationLanguage);
  const nextStart = useRef(0);
  // Marena's color theme switcher (neutral / warm / cool), applied to <body>.
  const [theme, setTheme] = useState('neutral');
  // Dev/backup tools (test text, sample batches, sample meeting) only show when the
  // web address ends in ?dev, e.g. http://localhost:5173/?dev
  const [devMode] = useState(() => new URLSearchParams(window.location.search).has('dev'));
  useEffect(() => {
    document.body.dataset.theme = theme;
  }, [theme]);
  const microphone = useMicrophone((transcript, endSeconds) => {
    nextStart.current = Math.max(nextStart.current, endSeconds);
    appendSegments(transcript.map(segment => ({
      time: segment.start,
      speaker: segment.speaker,
      text: segment.text,
    })));
  }, { language: sourceLanguage, workletUrl });
  const isRecording = microphone.status === 'recording';
  const busy = microphone.status !== 'idle';
  const startRecording = () => microphone.start(Math.max(nextStart.current, segments.at(-1)?.time ?? 0));
  const stopRecording = microphone.stop;
  useEffect(() => {
    if (!microphone.hasRecording && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [microphone.hasRecording, busy]);

  function clearSession() {
    if (!window.confirm('Reset this meeting? This discards the transcript, attached materials, unsaved recording and pending audio. Download the recording first if you need it.')) return false;
    microphone.reset();
    nextStart.current = 0;
    setPassages([]);
    setSampleBatch(0);
    return true;
  }

  return (
    <main className="app-container">
      <AccessibilityTools />
      <header className="app-header">
        <div className="app-title-row">
          <a className="brand" href="#workspace" aria-label="MICAWS meeting workspace"><span className="brand-mark" aria-hidden="true">M</span>MICAWS<span className="brand-caption">Meeting workspace</span></a>
          {isRecording && (
            <span className="recording-badge">
              <span className="activity-indicator" aria-hidden="true"></span>
              Live recording
            </span>
          )}
        </div>
        <div id="help-display" tabIndex={-1} className="theme-switch" role="group" aria-label="Color theme">
          <button aria-description="Use the neutral workspace colors." type="button" data-active={theme === 'neutral'} onClick={() => setTheme('neutral')}>Neutral</button>
          <button aria-description="Use the warm workspace colors." type="button" data-active={theme === 'warm'} onClick={() => setTheme('warm')}>Warm</button>
          <button aria-description="Use the cool workspace colors." type="button" data-active={theme === 'cool'} onClick={() => setTheme('cool')}>Cool</button>
          <button aria-description="Use the dark workspace colors." type="button" data-active={theme === 'dark'} onClick={() => setTheme('dark')}>Dark</button>
        </div>
      </header>
      <WorkspaceHelp mode="local" />
      <div className="workspace-intro" id="workspace">
        <div><p className="eyebrow">A little more clarity</p><h1>Your meeting, connected.</h1><p>Capture the conversation. See the bigger picture.</p></div>
        <p className="app-status" role="status"><span className={'status-dot' + (isRecording ? ' active' : '')} aria-hidden="true"/>
          {{ idle: 'Ready to record', starting: 'Waiting for microphone permission…', recording: 'Live recording in progress…', transcribing: 'Finishing pending transcription…' }[microphone.status]}
        </p>
      </div>

      <p id="help-saved-link" tabIndex={-1} className="saved-workspace-link">
        <a href="/workspace" target="_blank" rel="noopener noreferrer">
          Open saved meeting workspace
        </a>{" "}
        <span>
          Requires the saved-meeting server. Opens separately so your current audio stays here.
        </span>
      </p>

      {/* CONTROL PANEL */}
      <div id="help-record" tabIndex={-1} className="control-panel">
        <label>Speech language <select disabled={busy} value={sourceLanguage} onChange={event => setSourceLanguage(event.target.value)}>
          {Object.entries({ auto: 'Detect automatically', en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', hi: 'Hindi', ar: 'Arabic' }).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select></label>
        <button aria-description="Capture microphone audio for the live transcript." className="btn-primary" data-shortcut="start" onClick={startRecording} disabled={busy}>
          <MicIcon />Start Recording
        </button>
        <button aria-description="Finish capture and process the remaining audio." className="btn-secondary" data-shortcut="stop" onClick={stopRecording} disabled={!isRecording}>
          <StopIcon />Stop & Process Stream
        </button>
      </div>

      {microphone.status === 'starting' && <p role="status">Waiting for microphone permission…</p>}
      {microphone.status === 'transcribing' && <p role="status">Finishing pending transcription…</p>}
      {microphone.error && <p role="alert">{microphone.error}</p>}
      {/* The transcript now lives in the side panel next to the mind map (MeetingView). */}

      {/* The results component now consumes the recording state */}
      <MeetingResults 
        segments={segments} 
        isRecording={isRecording} 
        clearTranscript={clearSession}
        captureBusy={busy}
        devMode={devMode}
        onSeek={microphone.hasRecording ? microphone.seek : undefined}
        translations={translation.texts} translationLanguage={translationLanguage}
        recordingPlayer={<RecordingPlayer recording={microphone.recording} audioRef={microphone.audioRef}/>}
        transcriptTools={<>
          <LiveCorrection passages={passages} apply={(id, revision, text) =>
            setPassages(current => revisePassage(current, id, revision, text))}/>
          <label className="field-label">Translate transcript <select value={translationLanguage} onChange={event => setTranslationLanguage(event.target.value)}><option value="">Original only</option>{languages.map(language => <option key={language}>{language}</option>)}</select></label>
          {translation.busy && <p role="status" className="inline-status">Translating… Original text stays available.</p>}
          {translation.error && <p role="alert" className="inline-status">{translation.error} <button aria-description="Try translating the pending passages again." onClick={translation.retry}>Retry translation</button></p>}
        </>}
        onManualSegment={segment => appendSegments([{ ...segment, time: nextStart.current }])}
      >
        {({ isProcessing }) => (
          <>
            {devMode && <button aria-description="Append the next group of sample passages."
              disabled={busy || isProcessing || sampleBatch >= demoBatches.length}
              className="btn-ghost"
              onClick={() => {
                appendSegments(demoBatches[sampleBatch]);
                setSampleBatch(current => current + 1);
              }}
            >
              {sampleBatch < demoBatches.length ? `Send sample batch ${sampleBatch + 1}` : 'All sample batches sent'}
            </button>}
            <p className={isProcessing ? 'processing-status' : 'idle-status'}>
                {isProcessing ? 'Updating your meeting…' : `${segments.length} transcript ${segments.length === 1 ? 'segment' : 'segments'} captured`}
            </p>
          </>
        )}
      </MeetingResults>

    </main>
  );
}
