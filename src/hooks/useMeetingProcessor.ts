import { diffMapItems } from '../shared/mapEdits.js';
import type { MeetingState } from '../shared/meetingSchema.js';
import type { MeetingRequest } from '../shared/meetingSchema.js';
type TranscriptSegment = MeetingRequest['newSegments'][number];
type ProcessorOptions = { nonEnglishSpeech?: boolean; paused?: boolean; materials?: NonNullable<MeetingRequest['materials']>; outputLanguage?: string };
type InternalMeeting = {
  state: MeetingState; cursor: number; request: AbortController | null;
  corrected: Map<number, string>; editableSummaries: Set<string>; editRevision: number; processedRevision: number; failures: number;
  retryTimer: ReturnType<typeof setTimeout> | null; locked: Set<string>;
  lastCallAt: number; lastReassessmentAt: number | null; blocked: boolean;
  deletedNodes: Map<string, { id: string; label: string; summary: string }>;
  deletedTaskIds: Set<string>; lockedTaskIds: Set<string>; dirty: boolean;
};
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { subscribeProvider, usesOllama } from '../services/liveAI.js';
import { buildSpeechMap, canIncrement } from '../shared/speechMap.js';
import { processTranscript } from '../services/processTranscript.js';
import { emptyMeetingState } from '../shared/meetingSchema.js';

// Bound automatic retries so a broken provider cannot consume quota indefinitely.
// (exported as one object so tests can shrink the waits)
export const processorTiming = {
  retryDelays: [1000, 2000, 4000, 8000, 15000, 30000],
  // Gemini usage limit reached (HTTP 429): retrying fast only burns more of the limit, so wait longer.
  limitDelays: [30000, 60000],
  // While recording, call the AI at most once every 20s (more speech per call = fewer calls).
  minGapWhileRecording: 20000,
  reassessmentIntervalMs: 5 * 60 * 1000,
};
// locked: ids of topics people edited by hand; sent with every update so the AI leaves them alone.
const freshMeeting = (): InternalMeeting => ({
  state: emptyMeetingState, cursor: 0, request: null, corrected: new Map(), editableSummaries: new Set(), editRevision: 0, processedRevision: 0, failures: 0, retryTimer: null,
  locked: new Set(), lastCallAt: 0, lastReassessmentAt: null, blocked: false,
  deletedNodes: new Map(), deletedTaskIds: new Set(), lockedTaskIds: new Set(), dirty: false,
});

const MAX_HISTORICAL_SEGMENTS = 16;
const MAX_HISTORICAL_CHARS = 8000;
const RECENT_HISTORICAL_SEGMENTS = 8;

function evenlySpaced<T>(items: T[], count: number): T[] {
  if (count >= items.length) return items;
  if (count === 1) return [items[Math.floor((items.length - 1) / 2)]];
  return Array.from({ length: count }, (_, index) =>
    items[Math.round(index * (items.length - 1) / (count - 1))],
  );
}

export function selectHistoricalContext(segments: TranscriptSegment[], endIndex: number) {
  const unique: { index: number; segment: TranscriptSegment }[] = [];
  const seen = new Set<string>();
  for (const [index, segment] of segments.slice(0, endIndex).entries()) {
    const text = segment.text.trim();
    const key = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push({ index, segment: { ...segment, text } });
  }

  const recent = unique.slice(-RECENT_HISTORICAL_SEGMENTS);
  const older = unique.slice(0, -RECENT_HISTORICAL_SEGMENTS);
  const olderCount = Math.min(
    RECENT_HISTORICAL_SEGMENTS,
    MAX_HISTORICAL_SEGMENTS - recent.length,
  );
  const selected = evenlySpaced(older, olderCount);

  let totalChars = 0;
  const boundedRecent: { index: number; segment: TranscriptSegment }[] = [];
  for (const item of recent.slice().reverse()) {
    if (totalChars + item.segment.text.length > MAX_HISTORICAL_CHARS) continue;
    boundedRecent.push(item);
    totalChars += item.segment.text.length;
  }

  for (const item of selected) {
    if (totalChars + item.segment.text.length > MAX_HISTORICAL_CHARS) continue;
    boundedRecent.push(item);
    totalChars += item.segment.text.length;
  }

  return boundedRecent
    .sort((left, right) => left.index - right.index)
    .map(item => item.segment);
}

// paused: while someone is editing the map, hold AI map updates. Recording and the transcript
// keep going; when paused turns off, everything said in the meantime is processed at once.
export function useMeetingProcessor(segments: TranscriptSegment[], isRecording: boolean, intervalMs = 10_000, { paused = false, materials = [], nonEnglishSpeech, outputLanguage = 'English' }: ProcessorOptions = {}) {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<MeetingState>(emptyMeetingState);
  const [error, setError] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const meeting = useRef(freshMeeting());
  const ollama = useSyncExternalStore(subscribeProvider, usesOllama, () => false);
  const [draft, setDraft] = useState<{ map: MeetingState; end: number } | null>(null);
  const displayed = useRef(draft);
  useLayoutEffect(() => { displayed.current = draft; }, [draft]);
  const latest = useRef({ segments, isRecording, paused, materials, outputLanguage, nonEnglishSpeech });
  const contextKey = JSON.stringify({ materials, outputLanguage });
  const previousContext = useRef(contextKey);

  const previous = latest.current.segments;
  const changedIndices: number[] = [];
  if (previous !== segments) {
    for (let i = 0; i < Math.min(previous.length, segments.length); i++) {
      if (previous[i].text !== segments[i].text || previous[i].speaker !== segments[i].speaker) changedIndices.push(i);
    }
  }
  useLayoutEffect(() => {
    const current = meeting.current;
    for (const i of changedIndices) {
      if (i < current.cursor && !current.corrected.has(i)) current.corrected.set(i, previous[i].text);
    }
    latest.current = { segments, isRecording, paused, materials, outputLanguage, nonEnglishSpeech };
    if (changedIndices.length || previousContext.current !== contextKey) {
      setDraft(null);
      previousContext.current = contextKey;
      const current = meeting.current;
      current.request?.abort();
      current.request = null;
      current.blocked = false;
      current.failures = 0;
      current.dirty = true;
      setIsProcessing(false);
      setRevision(value => value + 1);
    }
  }, [segments, isRecording, paused, contextKey, nonEnglishSpeech]);

  // Preview every unprocessed sentence, including speech queued behind a
  // slow request. Never send this projection as the model's previous map.
  useEffect(() => {
    const current = meeting.current;
    const end = segments.length;
    const request = {
      previousState: current.state, newSegments: segments.slice(current.cursor),
      deletedNodes: [...current.deletedNodes.values()], deletedTaskIds: [...current.deletedTaskIds],
      materials, outputLanguage, nonEnglishSpeech, reassessment: current.dirty,
    };
    if (!ollama || current.cursor >= end || !canIncrement(request)) {
      setDraft(null);
      return;
    }
    if (paused) return;
    let cancelled = false;
    const cursor = current.cursor;
    void buildSpeechMap(request).then(map => {
      if (!cancelled && meeting.current === current && cursor === current.cursor &&
          current.state === request.previousState && latest.current.segments === segments) {
        setDraft({ map, end });
      }
    }).catch(() => {
      // Web Crypto may be unavailable on insecure remote origins. The
      // normal server request still handles these meetings.
      if (!cancelled && meeting.current === current) setDraft(null);
    });
    return () => { cancelled = true; };
  }, [ollama, segments, state, paused, contextKey, nonEnglishSpeech, revision]);

  const processPending = useCallback(async function drain() {
    const current = meeting.current;
    const total = latest.current.segments.length;
    if (latest.current.paused) return;   // map is being edited: notes wait, nothing is lost
    if (current.request || current.blocked) return;
    const hasPending = total > current.cursor;
    const historicalContext = selectHistoricalContext(latest.current.segments, current.cursor);
    const reassessment = current.dirty || current.state.nodes.length > 0
      && historicalContext.length > 0
      && current.lastReassessmentAt !== null
      && Date.now() - current.lastReassessmentAt >= processorTiming.reassessmentIntervalMs;
    if (!hasPending && !reassessment) return;
    const liveAppend = usesOllama() && !current.dirty && !latest.current.materials.length &&
      !latest.current.nonEnglishSpeech && latest.current.outputLanguage === 'English';
    // Bound local catch-up work so a backlog can commit in stages.
    const end = liveAppend ? Math.min(total, current.cursor + 5) : total;
    if (current.retryTimer && current.failures > 0) return;   // Respect the scheduled backoff.

    // While recording, space calls out; the lines wait and go in the next call (nothing is lost).
    const sinceLast = Date.now() - current.lastCallAt;
    if (!usesOllama() && latest.current.isRecording && sinceLast < processorTiming.minGapWhileRecording) {
      if (!current.retryTimer) {
        current.retryTimer = setTimeout(() => { current.retryTimer = null; void drain(); },
          processorTiming.minGapWhileRecording - sinceLast);
      }
      return;
    }

    if (current.retryTimer !== null) clearTimeout(current.retryTimer);   // running now, so a scheduled retry isn't needed
    current.retryTimer = null;
    current.lastCallAt = Date.now();
    const controller = new AbortController();
    current.request = controller;
    const inputRevision = current.editRevision;
    setIsProcessing(true);
    setError(null);
    let succeeded = false;
    try {
      const next = await processTranscript(
        latest.current.segments.slice(current.cursor, end),
        current.state,
        {
          signal: controller.signal,
          liveAppend,
          editableSummaryIds: [...current.editableSummaries],
          lockedIds: [...current.locked],
          ...(current.corrected.size && { corrections: [...current.corrected].map(([index, previousText]) => ({
            previousText, previousStillSpoken: latest.current.segments.some(s => s.text === previousText), ...latest.current.segments[index],
          })) }),
          historicalContext,
          reassessment,
          periodicReview: reassessment && !current.dirty,
          materials: latest.current.materials,
          outputLanguage: latest.current.outputLanguage,
          nonEnglishSpeech: latest.current.nonEnglishSpeech,
          deletedNodes: [...current.deletedNodes.values()],
          deletedTaskIds: [...current.deletedTaskIds],
          lockedTaskIds: [...current.lockedTaskIds],
        },
      );
      if (meeting.current !== current || current.request !== controller || controller.signal.aborted) return;
      if (inputRevision !== current.editRevision) return;
      // An editor may have opened on a transcript card during inference.
      // Keep its snapshot stable and let resume drain the same pending input.
      if (liveAppend && latest.current.paused) return;
      current.processedRevision = inputRevision;
      current.corrected.clear();
      current.cursor = end;
      current.state = next;
      setDraft(visible => visible && visible.end > end ? visible : null);
      current.dirty = false;
      if (reassessment || current.lastReassessmentAt === null) {
        current.lastReassessmentAt = Date.now();
      }
      setState(next);
      current.failures = 0;
      succeeded = true;
    } catch (cause) {
      if (meeting.current === current && current.request === controller && !controller.signal.aborted) {
        // Nothing is lost (the cursor didn't move): try the same lines again after a pause.
        const failure = cause as { status?: number; retryable?: boolean } | null;
        const status = failure?.status;
        const permanent = failure?.retryable === false ||
          (status !== undefined && status >= 400 && status < 500 && ![408, 425, 429].includes(status));
        if (permanent || current.failures >= processorTiming.retryDelays.length) {
          current.blocked = true;
          const message = cause instanceof Error ? cause.message : 'Processing failed.';
          setError(message + ' Automatic retries paused. Your input is pending. Fix the issue and retry the map.');
          return;
        }
        const limited = status === 429;
        const delays = limited ? processorTiming.limitDelays : processorTiming.retryDelays;
        const delay = delays[Math.min(current.failures, delays.length - 1)];
        current.failures += 1;
        setError(limited
          ? `Gemini's usage limit was reached. Nothing is lost: the map catches up automatically in ${Math.round(delay / 1000)}s.`
          : `${cause instanceof Error ? cause.message : String(cause) || 'Processing failed.'} Retrying automatically in ${Math.round(delay / 1000)}s.`);
        current.retryTimer = setTimeout(() => { current.retryTimer = null; void drain(); }, delay);
      }
    } finally {
      if (meeting.current === current && current.request === controller) {
        current.request = null;
        setIsProcessing(false);
      }
    }

    // Process speech that arrived while the previous map update was running.
    if (succeeded && meeting.current === current
        && latest.current.segments.length > end) await drain();
  }, []);

  useEffect(() => {
    if (isRecording) {
      const timer = setInterval(processPending, intervalMs);
      return () => clearInterval(timer);
    }
  }, [isRecording, intervalMs, processPending]);

  useEffect(() => {
    void processPending();
  }, [isRecording, segments.length, paused, revision, processPending]);

  // Apply a hand edit (move / rename / delete) from the mind map.
  // `edit` is a function state -> new state (see src/shared/mapEdits.js); it may throw to refuse.
  // The edited map becomes what the AI builds on next time, so edits are kept.
  const applyEdit = useCallback((edit: (state: MeetingState) => MeetingState) => {
    const current = meeting.current;
    const preview = displayed.current;
    const before = preview?.map ?? current.state;
    const next = edit(before);   // throws -> caller shows the message
    // A hand edit adopts exactly the visible speech. Reassess the edited
    // map with the usual locks rather than re-appending those sentences.
    if (preview) {
      current.cursor = preview.end;
      setDraft(null);
    }
    const nodes = diffMapItems(before.nodes, next.nodes, (a, b) =>
      a.label === b.label && a.summary === b.summary && a.parentId === b.parentId);
    const tasks = diffMapItems(before.actionItems, next.actionItems, (a, b) => a.text === b.text);
    for (const id of nodes.changedIds) {
      current.locked.add(id);
      current.editableSummaries.delete(id);
      current.deletedNodes.delete(id);
    }
    for (const id of tasks.changedIds) current.deletedTaskIds.delete(id);
    current.editRevision++;
    for (const { id, label, summary } of nodes.deleted) {
      current.deletedNodes.set(id, { id, label, summary });
      current.editableSummaries.delete(id);
      current.locked.delete(id);
    }
    for (const task of tasks.deleted) current.deletedTaskIds.add(task.id);
    for (const id of tasks.changedIds) current.lockedTaskIds.add(id);
    current.request?.abort();
    current.request = null;
    current.dirty = true;
    current.blocked = false;
    current.failures = 0;
    current.state = next;
    setState(next);
    setIsProcessing(false);
    setRevision(value => value + 1);
  }, []);

  function setSummaryEditable(id: string, enabled: boolean) {
    const current = meeting.current;
    current.locked.add(id);
    if (enabled) current.editableSummaries.add(id);
    else current.editableSummaries.delete(id);
    applyEdit(state => state);
  }

  const invalidate = useCallback(() => {
    const old = meeting.current;
    meeting.current = freshMeeting();
    if (old.retryTimer !== null) clearTimeout(old.retryTimer);
    old.request?.abort();
  }, []);

  // Layout cleanup also covers development Strict Mode's effect replay.
  useLayoutEffect(() => invalidate, [invalidate]);

  const reset = useCallback(() => {
    invalidate();
    setDraft(null);
    setState(emptyMeetingState);
    setError(null);
    setIsProcessing(false);
  }, [invalidate]);

  // Transcript lines said but not yet on the map (shown while editing pauses updates).
  const pendingCount = Math.max(0, segments.length - meeting.current.cursor) + (meeting.current.dirty || changedIndices.length ? 1 : 0);

  function retryMap() {
    const current = meeting.current;
    if (!current.blocked) return;
    current.blocked = false;
    current.failures = 0;
    setError(null);
    void processPending();
  }
  return { retryMap, retryPaused: meeting.current.blocked, setSummaryEditable, editableSummaries: meeting.current.editableSummaries, editRevision: meeting.current.editRevision, processedRevision: meeting.current.processedRevision, state: draft?.map ?? state, provisional: !!draft, isProcessing, error, processPending, reset, applyEdit, pendingCount,
    context: { materials, outputLanguage, nonEnglishSpeech, lockedIds: [...meeting.current.locked], deletedNodes: [...meeting.current.deletedNodes.values()], deletedTaskIds: [...meeting.current.deletedTaskIds], lockedTaskIds: [...meeting.current.lockedTaskIds] } };
}
