import { processingChoice, type ProcessingChoice } from '../shared/processing.js';

const key = 'micaws.liveAI.v1';
// Take a per-tab snapshot. A preference change elsewhere must never redirect
// a running meeting to a cloud provider.
function read() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return processingChoice.parse(JSON.parse(raw));
  } catch { return 'invalid' as const; }
}
let active = read();
let hostUsesOllama = false;
const listeners = new Set<() => void>();
export function usesOllama() {
  return active === null ? hostUsesOllama : active !== 'invalid' && active.provider === 'ollama';
}
export function subscribeProvider(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function setHostProvider(provider: string) {
  hostUsesOllama = provider === 'ollama';
  listeners.forEach(listener => listener());
}
export function currentChoice() { return active; }
export function saveChoice(choice: ProcessingChoice) {
  active = choice;
  listeners.forEach(listener => listener());
  try {
    window.localStorage.setItem(key, JSON.stringify(choice));
    return true;
  } catch { return false; }
}

export function liveRequest(path: string, input: unknown, signal: AbortSignal) {
  if (active === 'invalid') return Promise.resolve(Response.json({
    error: 'Check AI & Processing before sending meeting text.', retryable: false,
  }, {status: 409}));
  const body = active ? { action: path.slice('/api/'.length), choice: active, input } : input;
  return fetch(active ? '/api/ai' : path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal, redirect: 'error',
  });
}

export async function processingRequest(action: 'status' | 'test', choice?: ProcessingChoice) {
  const response = await fetch('/api/ai', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, choice }), signal: AbortSignal.timeout(action === 'status' ? 13000 : 140000),
    redirect: 'error',
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'The processing server is unavailable.');
  return data;
}
