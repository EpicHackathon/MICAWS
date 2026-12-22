// Isolated live-client replay. Only loopback WhisperX and Ollama are reachable.
import { readFileSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { createHandler } from '../api/process.js';
import { processTranscript } from '../src/services/processTranscript.js';
import { transcribeAudio } from '../src/services/transcribeAudio.js';
import { processorTiming } from '../src/hooks/useMeetingProcessor.js';
import { emptyMeetingState, type MeetingState, type MeetingRequest } from '../src/shared/meetingSchema.js';

const host = 'http://127.0.0.1';
const port = Number(process.argv[2] || 8000);
const language = process.argv[3] || 'auto';
const env = { AI_PROVIDER: 'ollama', OLLAMA_INCREMENTAL: 'true', OLLAMA_MODEL: 'qwen3:0.6b', OLLAMA_URL: host + ':11434' };
const processMap = createHandler({ env });
const clips = Array.from({ length: 8 }, (_, i) => new Blob([new Uint8Array(readFileSync('.cache/local-speech/' + i + '.wav'))], { type: 'audio/wav' }));
const raw = globalThis.fetch;
const timing = () => Math.round(performance.now() - start);
const report = (data: object) => console.log(JSON.stringify({ ms: timing(), ...data }));
let calls = 0;
globalThis.fetch = async (url, init) => {
  if (url === '/api/process') return processMap(new Request(host + url, init));
  if (url === '/api/transcribe') return raw(host + ':' + port + url, { ...init, redirect: 'error' });
  if (url !== env.OLLAMA_URL + '/api/chat' || ++calls > 16) throw Error('Benchmark request outside budget');
  const result = await raw(url, { ...init, redirect: 'error' });
  const d = await result.clone().json();
  report({ model: d.model, prompt: d.prompt_eval_count, generated: d.eval_count, loadMs: d.load_duration / 1e6, tags: d.message?.content });
  return result;
};

let state: MeetingState = emptyMeetingState;
const segments: MeetingRequest['newSegments'] = [];
let finished = false, cursor = 0, last = -Infinity;
const start = performance.now();
report({ language, model: env.OLLAMA_MODEL });
async function speech() {
  try {
    for (const [i, clip] of clips.entries()) {
      const due = i * 10000; // Start when the first 10-second recording is ready.
      await wait(Math.max(0, due - timing()));
      const sent = timing();
      const parts = await transcribeAudio(clip, undefined, { chunkId: String(i), startSeconds: i * 10, language });
      segments.push(...parts.map(p => ({ time: p.start, speaker: p.speaker, text: p.text })));
      report({ clip: i, queuedMs: sent - due, speechMs: timing() - sent, parts });
    }
  } finally { finished = true; }
}
async function mapping() {
  while (!finished || cursor < segments.length) {
    if (cursor === segments.length || (!finished && timing() - last < processorTiming.minGapWhileRecording)) {
      await wait(50);
      continue;
    }
    const end = segments.length;
    last = timing();
    state = await processTranscript(segments.slice(cursor, end), state, { outputLanguage: 'English' });
    report({ from: cursor, end, mapMs: timing() - last, nodes: state.nodes.length, tasks: state.actionItems.length });
    cursor = end;
  }
}
try {
  const results = await Promise.allSettled([speech(), mapping()]);
  report({ calls, processed: cursor, segments: segments.length, state });
  for (const result of results) if (result.status === 'rejected') throw result.reason;
} finally { globalThis.fetch = raw; }
