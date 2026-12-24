import type { MeetingRequest, MeetingState } from './meetingSchema.js';

const key = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
async function id(prefix: string, text: string) {
  // Match the existing server IDs so labels can change without replacing cards.
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key(text)));
  return prefix + '-' + Array.from(new Uint8Array(bytes, 0, 10), b => b.toString(16).padStart(2, '0')).join('');
}
const tokens = (s: string) => key(s).match(/[\p{L}\p{N}]+/gu) ?? [];
function headline(text: string) {
  const prefix = text.split(/\s+/).slice(0, 7).join(' ').slice(0, 65);
  return prefix.length < text.length ? prefix.replace(/\s+(and|to|before|after|with|the|on)$/i, '') + '…' : prefix;
}
function sourceLabel(text: string, topic: string) {
  // Copy a contiguous phrase, preserving capitalization and avoiding a title
  // assembled from unrelated words. Expand generic verbs with their object.
  const source = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const keyword = tokens(topic).slice(0, 3);
  const start = source.findIndex((_, i) => keyword.length && keyword.every((w, j) => source[i+j]?.toLowerCase() === w));
  if (start < 0) return headline(text);
  let phrase = source.slice(start, start + keyword.length);
  if (/^(move|update|send|email|check|review|discuss|create|approve|choose|chose|team)$/i.test(phrase.join(' '))) {
    phrase = source.slice(start + 1).filter((w, i) => i > 0 || !/^(the|a|an)$/i.test(w));
    const end = phrase.findIndex(w => /^(to|on|in|at|and|by|for|before|after)$/i.test(w));
    phrase = phrase.slice(0, end < 0 ? 3 : Math.min(3, end));
  }
  const result = phrase.join(' ');
  return result ? result[0].toUpperCase() + result.slice(1) : headline(text);
}
export function commitment(text: string) {
  if (/[?]|\b(maybe|might|could|suggest|possibly|perhaps|if|unless|not|never|won't)\b/i.test(text)) return false;
  return /\b(?:will|shall|must|needs? to|assigned to|responsible for|volunteered to|promised to|[’']ll)\s+(?!be\b)\w+/i.test(text)
    || /^please\s+\w+/i.test(text);
}

export function canIncrement(request: MeetingRequest) {
  return !request.nonEnglishSpeech && !request.corrections?.length && !request.materials?.length &&
    (!request.outputLanguage || request.outputLanguage === 'English') &&
    (!request.reassessment || request.periodicReview === true);
}

export function passages(segments: MeetingRequest['newSegments']) {
  const splitter = new Intl.Segmenter('en', { granularity: 'sentence' });
  return segments.flatMap(({ text, speaker, time }, group) =>
    Array.from(splitter.segment(text), ({ segment }) => ({ text: segment.trim(), speaker, time, group }))
  ).filter(p => p.text);
}

// With no extractor the browser can show the source immediately. Only the
// server supplies model labels. Both paths share grouping and deletion rules.
type Suggestion = { topic: string; parentId?: string };
export async function buildSpeechMap(request: MeetingRequest,
  extract?: (lines: string[], roots: MeetingState['nodes']) => Promise<Suggestion[]>) {
  const { previousState } = request;
  const state: MeetingState = {
    nodes: [...previousState.nodes], edges: [...previousState.edges], actionItems: [...previousState.actionItems],
  };
  const deleted = new Set(request.deletedNodes?.map(n => key(n.label)));
  const removed = new Set(request.deletedNodes?.map(n => n.id));
  const removedEvidence = new Set(request.deletedNodes?.map(n => key(n.summary)));
  const deletedTasks = new Set(request.deletedTaskIds);
  const known = new Set(state.nodes.map(n => n.id));
  const childCounts = new Map<string, number>();
  for (const n of state.nodes) if (n.parentId) childCounts.set(n.parentId, (childCounts.get(n.parentId) ?? 0) + 1);
  const seen = new Set(state.nodes.map(n => key(n.summary)));
  const tasks = new Set(state.actionItems.map(t => key(t.text)));
  const lines = passages(request.newSegments);
  const subjects = new Map<number, string>();
  for (let start = 0; start < lines.length;) {
    const batch = lines.slice(start, start + 5);
    while (batch.length > 1 && batch.reduce((n, p) => n + p.text.length, 0) > 750) batch.pop();
    start += batch.length;
    const roots = state.nodes.filter(n => !n.parentId);
    const topics = extract ? await extract(batch.map(p => p.text.slice(0, 750)), roots) : [];
    for (const [i, { text, speaker, time, group }] of batch.entries()) {
      const summary = speaker ? speaker + ': ' + text : text;
      const nodeId = await id('fact', JSON.stringify([time, speaker, text]));
      if (known.has(nodeId) || seen.has(key(summary)) || removed.has(nodeId) || removedEvidence.has(key(summary))) continue;
      const words = new Set(tokens(text));
      const suggested = topics[i] ? sourceLabel(text, topics[i].topic) : headline(text);
      const label = deleted.has(key(suggested)) ? headline(text) : suggested;
      // Reuse exact subjects first, then a unique subject mentioned verbatim.
      const open = roots.filter(n => (childCounts.get(n.id) ?? 0) < 4);
      const matches = open.filter(n => tokens(n.label).length && tokens(n.label).every(w => words.has(w)));
      const root = open.find(n => key(n.label) === key(label)) ?? (matches.length === 1 ? matches[0] : undefined)
        ?? open.find(n => n.id === topics[i]?.parentId)
        ?? open.find(n => n.id === subjects.get(group));
      const parentId = root?.id ?? null;
      const title = root && (key(label) === key(root.label) || commitment(text)) ? headline(text) : label;
      if (deleted.has(key(title))) continue;
      const node = { id: nodeId, label: title, summary, parentId, importance: root ? 3 : 5 };
      state.nodes.push(node);
      if (root) {
        state.edges.push({ id: root.id + '-' + nodeId, source: root.id, target: nodeId });
        childCounts.set(root.id, (childCounts.get(root.id) ?? 0) + 1);
      } else roots.push(node);
      subjects.set(group, parentId ?? nodeId);
      known.add(nodeId);
      seen.add(key(summary));
      const taskId = await id('task', summary);
      if (commitment(text)
        && !deletedTasks.has(taskId) && !tasks.has(key(summary)) && !state.actionItems.some(t => t.id === taskId)) {
        state.actionItems.push({ id: taskId, text: summary });
        tasks.add(key(summary));
      }
    }
  }
  return state;
}
