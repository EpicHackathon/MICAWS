import { useReadingPreferences, type ReadingPreferences } from './components/TranscriptPanel';
import LiveHeader from './components/LiveHeader';
import { ConnectorAudio } from './components/ConnectorAudio';
import SampleAudio from './components/SampleAudio';
import { newPassage, revisePassage, type LivePassage } from './shared/livePassage.js';
import LiveCorrection from './components/LiveCorrection.js';
import DescriptionPermission from './components/DescriptionPermission.js';
import workletUrl from './audio/chunk-processor.ts?worker&url';
import { useMicrophone } from './hooks/useMicrophone.js';
import React, { useState, useRef, useEffect } from 'react';
import type { TranscriptSegment } from './components/meetingTypes';
import type { MeetingMaterial } from './services/meetingMaterials';
import { useMeetingProcessor } from './hooks/useMeetingProcessor.js';
import { useMeetingSummary } from './hooks/useMeetingSummary.js';
import MeetingView from './components/MeetingView';
import MicIcon from './components/MicIcon.tsx';
import StopIcon from './components/StopIcon.tsx';
import { MapAction } from './components/WorkspaceIcon';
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
  reading: ReadingPreferences;
  outputLanguage: string;
  nonEnglishSpeech?: boolean;
  devMode?: boolean;
  children?: (status: { isProcessing: boolean; progress: string; resetMeeting: () => void }) => React.ReactNode;
  onSeek?: (seconds: number) => void;
  translations?: string[];
  translationLanguage?: string;
  transcriptTools?: React.ReactNode;
  headerTools?: HTMLDivElement | null;
  focusSwitch?: React.ReactNode;
  recordingPlayer?: React.ReactNode;
};

const languages = ['English', 'Spanish', 'French', 'German', 'Portuguese', 'Chinese', 'Japanese', 'Korean', 'Hindi', 'Arabic'];

/**
 * MeetingResults component displays the derived state (Nodes, Edges, Actions) 
 * and controls for processing segments. It is now purely a display layer.
 */
export function MeetingResults({ reading, outputLanguage, nonEnglishSpeech, segments, isRecording, clearTranscript, onManualSegment, captureBusy, devMode = false, children, onSeek, translations, translationLanguage, transcriptTools, recordingPlayer, focusSwitch, headerTools }: ResultsProps) {
  // The hook handles state updates based on incoming segments
  const [viewVersion, setViewVersion] = useState(0);
  // True while someone edits the live mind map: AI map updates wait, recording continues.
  const [editingMap, setEditingMap] = useState(false);
  const [materials, setMaterials] = useState<MeetingMaterial[]>([]);
  const processor = useMeetingProcessor(segments, isRecording, undefined, { paused: editingMap, materials, outputLanguage, nonEnglishSpeech });
  const { state, error, isProcessing, reset } = processor;
  // End-of-meeting summary: written once recording has stopped and the mind map has caught up.
  const summaryReady = !isRecording && !captureBusy && !isProcessing && !editingMap && processor.pendingCount === 0;
  const meetingSummary = useMeetingSummary(segments, state, summaryReady, processor.context);
  const progress = isProcessing ? (processor.provisional ? 'Refining transcript topics' : 'Updating map')
    : processor.retryPaused ? 'Map needs retry'
    : processor.pendingCount ? (editingMap ? 'Map paused for edits' : error ? 'Map retry pending' : 'Map update queued')
    : !summaryReady ? ''
    : meetingSummary.summary.status === 'loading' ? 'Writing summary'
    : meetingSummary.summary.status === 'error' ? 'Summary failed'
    : meetingSummary.summary.status === 'done' ? 'Summary ready' : '';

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
      {children?.({ isProcessing, progress, resetMeeting })}

      {error && <p role="alert" className="error-message">Error: {error} {processor.retryPaused && <button type="button" disabled={editingMap}
        onClick={processor.retryMap} aria-description="Process the pending transcript and map edits again.">Retry map</button>}</p>}

      <MeetingView headerTools={headerTools} reading={reading} focusSwitch={focusSwitch}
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
        </>}
        transcriptTools={<>{transcriptTools}<ManualInput key={'input-' + viewVersion} disabled={!onManualSegment} onSubmit={onManualSegment}/></>}
        materials={<MeetingMaterials materials={materials} onChange={setMaterials}/>}
        recordingPlayer={recordingPlayer}
      />
    </>
  );
}

/**
 * Main App component handles the recording controls and pipes data into MeetingResults.
 */
export default function App() {
  // State for the live streaming session
  const [headerTools, setHeaderTools] = useState<HTMLDivElement | null>(null);
  const [mapOnly, setMapOnly] = useState(false);
  const [title, setTitle] = useState('Untitled meeting');
  const [passages, setPassages] = useState<LivePassage[]>([]);
  const segments = React.useMemo(() => passages.map(({time, speaker, text}) => ({time, speaker, text})), [passages]);
  function appendSegments(lines: TranscriptSegment[]) {
    const added = lines.map(newPassage);
    setPassages(current => [...current, ...added]);
  }
  const reading = useReadingPreferences();
  const [outputLanguage, setOutputLanguage] = useState('English');
  const [sampleBatch, setSampleBatch] = useState(0);
  const [sample, setSample] = useState<AnalyserNode>();
  const samplePlayer = useRef<HTMLAudioElement>(null);
  const [nonEnglishSpeech, setNonEnglishSpeech] = useState(false);
  const [sourceLanguage, setSourceLanguage] = useState('auto');
  const [translationLanguage, setTranslationLanguage] = useState('');
  const translation = useTranslations(segments, translationLanguage);
  const nextStart = useRef(0);
  // Dev/backup tools (test text, sample batches, sample meeting) only show when the
  // web address ends in ?dev, e.g. http://localhost:5173/?dev
  const [devMode] = useState(() => new URLSearchParams(window.location.search).has('dev'));
  const microphone = useMicrophone((transcript, endSeconds) => {
    nextStart.current = Math.max(nextStart.current, endSeconds);
    if (transcript.some(s => !['en', 'auto'].includes(s.language || sourceLanguage))) setNonEnglishSpeech(true);
    appendSegments(transcript.map(segment => ({
      time: segment.start,
      speaker: segment.speaker,
      text: segment.text,
    })));
  }, { language: sourceLanguage, workletUrl });
  const isRecording = microphone.status === 'recording';
  const busy = microphone.status !== 'idle';
  function stopPreview() {
    const player = samplePlayer.current;
    if (player && !player.paused) player.pause();
    if (player?.currentTime) player.currentTime = 0;
    setSample(undefined);
  }
  const startRecording = () => {
    stopPreview();
    return microphone.start(Math.max(nextStart.current, segments.at(-1)?.time ?? 0));
  };
  const stopRecording = microphone.stop;
  useEffect(() => {
    if (!microphone.hasRecording && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [microphone.hasRecording, busy]);

  function clearSession() {
    if (!window.confirm('Reset this meeting? This discards the transcript, attached materials, unsaved recording and pending audio. Download the recording first if you need it.')) return false;
    setTitle('Untitled meeting');
    microphone.reset();
    nextStart.current = 0;
    setPassages([]);
    setNonEnglishSpeech(false);
    setSampleBatch(0);
    stopPreview();
    return true;
  }

  return (
    <main className="app-container live-shell" data-map-only={mapOnly} data-busy={busy}>
      <ConnectorAudio analyser={isRecording ? microphone.analyser : sample}>
      <MeetingResults nonEnglishSpeech={nonEnglishSpeech || undefined} headerTools={headerTools} reading={reading} outputLanguage={outputLanguage}
        segments={segments} 
        isRecording={isRecording} 
        clearTranscript={clearSession}
        captureBusy={busy}
        devMode={devMode}
        onSeek={microphone.hasRecording ? microphone.seek : undefined}
        translations={translation.texts} translationLanguage={translationLanguage}
        focusSwitch={<button className="focus-switch" data-shortcut="focus" aria-pressed={mapOnly} type="button"
            aria-description={mapOnly ? 'Restore the workspace controls and panels.' : 'Hide meeting tools to focus on the map. Press Escape to return.'}
            onClick={() => setMapOnly(current => !current)}><MapAction icon={mapOnly ? "restore" : "focus"} label={mapOnly ? "Exit map only" : "Map only"}/></button>}
        recordingPlayer={<RecordingPlayer recording={microphone.recording} audioRef={microphone.audioRef}/>}
        transcriptTools={<>
          <LiveCorrection passages={passages} apply={(id, revision, text) =>
            setPassages(current => revisePassage(current, id, revision, text))}/>
          {translation.busy && <p role="status" className="inline-status">Translating… Original text stays available.</p>}
          {translation.error && <p role="alert" className="inline-status">{translation.error} <button aria-description="Try translating the pending passages again." onClick={translation.retry}>Retry translation</button></p>}
        </>}
        onManualSegment={segment => appendSegments([{ ...segment, time: nextStart.current }])}
      >
        {({ isProcessing, progress, resetMeeting }) => (<>
          <LiveHeader toolsRef={setHeaderTools} title={title} onTitle={setTitle} preferences={<>
            <div className="language-settings" id="help-language" tabIndex={-1}>
              <label>Speech language <select disabled={busy} value={sourceLanguage} onChange={event => setSourceLanguage(event.target.value)}>
                {Object.entries({ auto: 'Detect automatically', en: 'English', es: 'Spanish', fr: 'French', de: 'German', pt: 'Portuguese', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', hi: 'Hindi', ar: 'Arabic' }).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </select></label>
              <label className="field-label">Translate transcript <select value={translationLanguage} onChange={event => setTranslationLanguage(event.target.value)}><option value="">Original only</option>{languages.map(language => <option key={language}>{language}</option>)}</select></label>
              <label className="field-label">Map and summary language <select aria-label="Map and summary language" value={outputLanguage} onChange={event => setOutputLanguage(event.target.value)}>{languages.map(language => <option key={language}>{language}</option>)}</select></label>
            </div>
            {reading.readingControls}
          </>}>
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
            {devMode && !busy && <SampleAudio player={samplePlayer} onSignal={setSample}/>}
            <button aria-description="Clear the current live session and start again." className="btn-ghost" onClick={resetMeeting}>Reset session</button>
          </LiveHeader>
          <div className="live-session"  id="workspace">
            <div className="live-heading">
              {isRecording && <RecordingMeter analyser={microphone.analyser}/>}
              <p className="app-status" role="status"><span className={'status-dot' + (isRecording ? ' active' : '')} aria-hidden="true"/>
                {{ idle: 'Ready to record', starting: 'Waiting for microphone permission…', recording: 'Live recording in progress…', transcribing: 'Finishing pending transcription…' }[microphone.status]}
              </p>
              <ProcessingStatus queuedAt={microphone.queuedAt} progress={progress} lines={segments.length}/>
            </div>
            <div id="help-record" tabIndex={-1} className="control-panel">
              <button aria-description="Capture microphone audio for the live transcript." className="btn-primary" data-shortcut="start" onClick={startRecording} disabled={busy}>
                <MicIcon />Start Recording
              </button>
              <button aria-description="Finish capture and process the remaining audio." className="btn-secondary" data-shortcut="stop" onClick={stopRecording} disabled={!isRecording}>
                <StopIcon />Stop<span className="canvas-sr"> &amp; Process Stream</span>
              </button>
            </div>
          </div>
          {microphone.error && <p role="alert">{microphone.error}</p>}
        </>)}
      </MeetingResults>
      </ConnectorAudio>

    </main>
  );
}

function ProcessingStatus({ queuedAt, progress, lines }: { queuedAt: number[]; progress: string; lines: number }) {
  const timed = ['Updating map', 'Refining transcript topics', 'Writing summary', 'Map update queued', 'Map retry pending'].includes(progress);
  return <div id="help-session" tabIndex={-1} role="status">
    {queuedAt.length > 0 && <div>Audio pending · {queuedAt.length} {queuedAt.length === 1 ? 'chunk' : 'chunks'} · oldest <Elapsed key={queuedAt[0]} since={queuedAt[0]}/></div>}
    {progress ? <div>{progress}{timed && <> · <Elapsed key={progress}/></>}</div>
      : lines > 0 && !queuedAt.length && `${lines} transcript ${lines === 1 ? 'segment' : 'segments'} captured`}
  </div>;
}

// Only the clock rerenders each second. Announce stage changes, not ticks.
function Elapsed({ since }: { since?: number }) {
  const [start] = useState(() => since ?? performance.now());
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const update = () => setSeconds(Math.floor((performance.now() - start) / 1000));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [start]);
  return <span role="timer" aria-live="off">{seconds}s</span>;
}

function RecordingMeter({ analyser }: { analyser?: AnalyserNode }) {
  const [elapsed, setElapsed] = useState(0);
  const meter = useRef<HTMLMeterElement>(null);
  useEffect(() => {
    const start = performance.now();
    const samples = new Uint8Array(analyser?.fftSize ?? 0);
    const tick = window.setInterval(() => {
      setElapsed(Math.floor((performance.now() - start) / 1000));
      if (!analyser || !meter.current) return;
      analyser.getByteTimeDomainData(samples);
      let sum = 0;
      for (const value of samples) sum += ((value - 128) / 128) ** 2;
      meter.current.value = Math.sqrt(sum / samples.length);
    }, 100);
    return () => window.clearInterval(tick);
  }, [analyser]);
  return <div className="capture-meter">
    <time aria-label="Elapsed recording time">{[Math.floor(elapsed / 60), elapsed % 60].map(n => String(n).padStart(2, '0')).join(':')}</time>
    {analyser && <meter ref={meter} aria-label="Microphone level" min={0} max={1}/>}
  </div>;
}
