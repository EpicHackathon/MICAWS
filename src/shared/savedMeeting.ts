import { diffMapItems } from "./mapEdits.js";
import { z } from "zod";
import { emptyMeetingState, meetingSchema } from "./meetingSchema.js";

export const identifier = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/).refine(
  value => !["__proto__", "constructor", "prototype"].includes(value), "Reserved identifier"
);
const shortText = z.string().trim().min(1).max(2000);
export const segmentSchema = z
  .strictObject({
    id: identifier,
    revision: z.int().min(1),
    time: z.number().min(0).max(7200),
    end: z.number().min(0).max(7200),
    speaker: z.string().max(160).nullable(),
    text: shortText,
  })
  .refine((s) => s.end >= s.time, "End must follow start");
export const citationSchema = z.strictObject({
  segmentId: identifier,
  revision: z.int().min(1),
  quote: shortText,
});
export const decisionSchema = z.strictObject({
  id: identifier,
  text: shortText,
  kind: z.enum(["decision", "proposal", "question"]),
  confirmed: z.boolean(),
  resolved: z.boolean().default(false),
  supersedes: z
    .strictObject({ meetingId: z.string().uuid(), decisionId: identifier })
    .nullable(),
  citations: z.array(citationSchema).max(10),
});
export const createMeetingSchema = z.strictObject({
  id: z.string().uuid(),
  title: z.string().trim().min(1).max(200),
  series: z.string().trim().max(100).default(""),
});
export const commandSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("segments"),
    segments: z.array(segmentSchema).min(1).max(100),
  }),
  z.strictObject({ type: z.literal("descriptionPermission"), id: identifier, allow: z.boolean() }),
  z.strictObject({ type: z.literal("edit"), state: meetingSchema }),
  z.strictObject({
    type: z.literal("metadata"),
    title: z.string().trim().min(1).max(200),
    series: z.string().trim().max(100),
    outputLanguage: z.string().max(60),
    translationLanguage: z.string().max(60),
  }),
  z.strictObject({ type: z.literal("decision"), decision: decisionSchema }),
  z.strictObject({
    type: z.literal("task"),
    id: identifier,
    status: z.enum(["open", "doing", "done"]),
  }),
  z.strictObject({
    type: z.literal("evidence"),
    target: shortText,
    citations: z.array(citationSchema).max(10),
  }),
  z.strictObject({ type: z.literal("acknowledgeCorrection"), target: shortText }),
  z.strictObject({ type: z.literal("finish") }),
  z.strictObject({ type: z.literal("reopen") }),
  z.strictObject({ type: z.literal("retry") }),
]);

export type SavedSegment = z.infer<typeof segmentSchema>;
export type Citation = z.infer<typeof citationSchema>;
export type SavedDecision = z.infer<typeof decisionSchema>;
export type MeetingCommand = z.input<typeof commandSchema>;
export type CitedPoint = { text: string; citations: Citation[] };
export type RecordingInfo = { type: string; size: number; offset: number };
export type SavedMeeting = z.infer<typeof createMeetingSchema> & {
  revision: number;
  inputVersion: number;
  processedVersion: number;
  status: "open" | "finished";
  segments: SavedSegment[];
  originalPassages?: SavedSegment[];
  lastCorrectionVersion?: number;
  correctionReviews?: Record<string, string[]>;
  state: z.infer<typeof meetingSchema>;
  editableSummaryIds?: string[];
  lockedIds: string[];
  lockedTaskIds: string[];
  deletedNodes: { id: string; label: string; summary: string }[];
  deletedTaskIds: string[];
  evidence: Record<string, Citation[]>;
  lockedEvidenceTargets: string[];
  summary: CitedPoint[];
  decisions: SavedDecision[];
  taskStatus: Record<string, "open" | "doing" | "done">;
  outputLanguage: string;
  translationLanguage: string;
  translations: Record<string, { revision: number; language: string; text: string }>;
  recording: (RecordingInfo & { key: string }) | null;
  processing: "idle" | "queued" | "retrying" | "failed";
  processingError: string | null;
};
export type WorkspaceMeeting = Omit<SavedMeeting, "recording"> & { recording: RecordingInfo | null };
export type PendingChange = { revision: number; command: MeetingCommand; key: string };

export function fail(status: number, message: string): never {
  throw Object.assign(new Error(message), { status });
}
export function validCitations(citations: Citation[], segments: SavedSegment[]) {
  return citations.every((c) =>
    segments.some(
      (s) =>
        s.id === c.segmentId &&
        s.revision === c.revision &&
        s.text.includes(c.quote),
    ),
  );
}
export function newMeeting(input: unknown): SavedMeeting {
  return {
    ...createMeetingSchema.parse(input),
    revision: 0,
    inputVersion: 0,
    processedVersion: 0,
    status: "open",
    segments: [],
    state: structuredClone(emptyMeetingState),
    lockedIds: [],
    lockedTaskIds: [],
    deletedNodes: [],
    deletedTaskIds: [],
    evidence: {},
    lockedEvidenceTargets: [],
    summary: [],
    decisions: [],
    taskStatus: {},
    outputLanguage: "English",
    translationLanguage: "",
    translations: {},
    recording: null,
    processing: "idle",
    processingError: null,
  };
}
// JSONB may reorder object keys; array order remains meaningful.
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key =>
    Object.hasOwn(b, key) && sameJson((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}
const same = sameJson;
export function applyCommand(current: SavedMeeting, raw: unknown) {
  const command = commandSchema.parse(raw);
  const next = structuredClone(current);
  let reprocess = false;
  switch (command.type) {
    case "segments": {
      if (next.status !== "open")
        fail(409, "Reopen the meeting before changing its transcript.");
      const byId = new Map(next.segments.map((s) => [s.id, s]));
      let corrected = false;
      for (const segment of command.segments) {
        const old = byId.get(segment.id);
        if (old && segment.revision < old.revision) continue;
        if (old && segment.revision === old.revision) {
          if (!same(segment, old))
            fail(
              409,
              "The segment revision already contains different text. Refresh before correcting it.",
            );
          continue;
        }
        byId.set(segment.id, segment);
        if (old) {
          corrected = true;
          next.originalPassages ??= [];
          if (!next.originalPassages.some(s => s.id === old.id)) next.originalPassages.push(old);
        }
        reprocess = true;
      }
      if (!reprocess)
        return { meeting: current, changed: false, reprocess: false };
      next.segments = [...byId.values()].sort(
        (a, b) => a.time - b.time || a.id.localeCompare(b.id),
      );
      if (
        next.segments.length > 2000 ||
        next.segments.reduce((n, s) => n + s.text.length, 0) > 200000
      )
        fail(413, "Meeting transcript limit reached. Start a new meeting.");
      if (corrected) {
        const latest = new Map(next.segments.map(s => [s.id,s.revision]));
        const protectedTargets = new Set([
          ...next.lockedIds.map(id => "node:" + id), ...next.lockedTaskIds.map(id => "task:" + id),
          ...next.lockedEvidenceTargets,
        ]);
        const flag = (target: string, refs: Citation[]) => {
          const changed = refs.filter(c => latest.get(c.segmentId) !== c.revision);
          if (!changed.length) return;
          next.correctionReviews ??= {};
          next.correctionReviews[target] = [...new Set([
            ...(next.correctionReviews[target] ?? []), ...changed.map(c => c.segmentId),
          ])];
        };
        for (const [target, refs] of Object.entries(next.evidence)) {
          if (protectedTargets.has(target)) flag(target, refs);
        }
        for (const decision of next.decisions) {
          if (decision.confirmed) flag("decision:" + decision.id, decision.citations);
        }
      }
      // Remove stale quotes immediately, even while a provider is unavailable.
      next.evidence = Object.fromEntries(
        Object.entries(next.evidence).map(([key, refs]) => [
          key,
          refs.filter((c) => validCitations([c], next.segments)),
        ]),
      );
      if (corrected) {
        next.lastCorrectionVersion = current.inputVersion + 1;
        // Retain still-supported highlights while the worker reassesses the whole meeting.
        next.summary = next.summary.filter(point => point.citations?.length && validCitations(point.citations,next.segments));
        next.decisions = next.decisions
          .filter((d) => d.confirmed || (d.citations?.length && validCitations(d.citations,next.segments)))
          .map((d) => ({
            ...d,
            citations: d.citations.filter((c) =>
              validCitations([c], next.segments),
            ),
          }));
      }
      next.translations = Object.fromEntries(
        Object.entries(next.translations).filter(([id, value]) =>
          next.segments.some(
            (s) => s.id === id && s.revision === value.revision,
          ),
        ),
      );
      break;
    }
    case "descriptionPermission": {
      if (!next.state.nodes.some(n => n.id === command.id)) fail(404, "Topic no longer exists.");
      const ids = new Set(next.editableSummaryIds);
      if (ids.has(command.id) === command.allow && next.lockedIds.includes(command.id)) break;
      if (command.allow) ids.add(command.id);
      else ids.delete(command.id);
      next.editableSummaryIds = [...ids];
      next.lockedIds = [...new Set([...next.lockedIds, command.id])];
      reprocess = true;
      break;
    }
    case "edit": {
      for (const item of [...command.state.nodes, ...command.state.actionItems]) identifier.parse(item.id);
      if (
        command.state.nodes.length > 1000 ||
        command.state.actionItems.length > 500
      )
        fail(413, "Meeting map limit reached.");
      function compare<T extends { id: string }>(before: T[], after: T[], locks: string[]) {
        const { currentIds, changedIds, deleted } = diffMapItems(before, after, same);
        return { changedIds, locks: [...new Set([...locks, ...changedIds])].filter((id) => currentIds.has(id)), deleted };
      }
      const nodes = compare(next.state.nodes, command.state.nodes, next.lockedIds);
      const tasks = compare(next.state.actionItems, command.state.actionItems, next.lockedTaskIds);
      next.editableSummaryIds = next.editableSummaryIds?.filter(id =>
        nodes.locks.includes(id) && !nodes.changedIds.includes(id));
      next.lockedIds = nodes.locks;
      next.lockedTaskIds = tasks.locks;
      next.deletedNodes = next.deletedNodes.filter(node => !command.state.nodes.some(current => current.id === node.id));
      next.deletedTaskIds = next.deletedTaskIds.filter(id => !command.state.actionItems.some(current => current.id === id));
      next.deletedNodes.push(...nodes.deleted.map(({ id, label, summary }) => ({ id, label, summary })));
      next.deletedTaskIds.push(...tasks.deleted.map(({ id }) => id));
      next.state = command.state;
      if (next.correctionReviews) {
        for (const n of nodes.deleted) delete next.correctionReviews["node:"+n.id];
        for (const t of tasks.deleted) delete next.correctionReviews["task:"+t.id];
      }
      const targets = new Set([
        ...next.state.nodes.map((n) => `node:${n.id}`),
        ...next.state.actionItems.map((t) => `task:${t.id}`),
      ]);
      next.evidence = Object.fromEntries(
        Object.entries(next.evidence).filter(([key]) => targets.has(key)),
      );
      next.summary = [];
      reprocess = true;
      break;
    }
    case "metadata":
      Object.assign(next, {
        title: command.title,
        series: command.series,
        outputLanguage: command.outputLanguage,
        translationLanguage: command.translationLanguage,
      });
      if (next.translationLanguage !== current.translationLanguage)
        next.translations = {};
      reprocess =
        next.outputLanguage !== current.outputLanguage ||
        next.translationLanguage !== current.translationLanguage;
      break;
    case "decision":
      if (!validCitations(command.decision.citations, next.segments))
        fail(422, "Evidence changed. Select current transcript references.");
      next.decisions = [
        ...next.decisions.filter((d) => d.id !== command.decision.id),
        command.decision,
      ];
      if (next.decisions.length > 500) fail(413, "Decision limit reached.");
      break;
    case "task":
      if (!next.state.actionItems.some((t) => t.id === command.id))
        fail(404, "Task not found.");
      next.taskStatus[command.id] = command.status;
      next.lockedTaskIds = [...new Set([...next.lockedTaskIds, command.id])];
      break;
    case "evidence":
      if (
        ![
          ...next.state.nodes.map((n) => `node:${n.id}`),
          ...next.state.actionItems.map((t) => `task:${t.id}`),
        ].includes(command.target)
      )
        fail(404, "Evidence target not found.");
      if (!validCitations(command.citations, next.segments))
        fail(422, "Evidence no longer matches the transcript.");
      next.evidence[command.target] = command.citations;
      next.lockedEvidenceTargets = [
        ...new Set([...(next.lockedEvidenceTargets || []), command.target]),
      ];
      break;
    case "acknowledgeCorrection":
      if (next.correctionReviews && Object.hasOwn(next.correctionReviews, command.target))
        delete next.correctionReviews[command.target];
      break;
    case "finish":
      next.status = "finished";
      reprocess = true;
      break;
    case "reopen":
      next.status = "open";
      break;
    case "retry":
      reprocess = true;
      break;
  }
  if (same(current, next) && !reprocess)
    return { meeting: current, changed: false, reprocess: false };
  if (reprocess) {
    next.inputVersion += 1;
    next.processing = "queued";
    next.processingError = null;
  }
  next.revision += 1;
  return { meeting: next, changed: true, reprocess };
}

// Only revisions that supply words to the correction provider invalidate a suggestion.
export function correctionContextKey(segments: SavedSegment[], index: number) {
  if (index < 0 || index >= segments.length) return "";
  return JSON.stringify(segments.slice(Math.max(0, index - 2), index + 3).map(s => [s.id, s.revision]));
}

export function searchTranscript(meeting: Pick<SavedMeeting, "segments">, query: string) {
  const words = query.toLocaleLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
  if (!words.length) return [];
  return meeting.segments
    .map((s) => ({
      ...s,
      score: words.filter((w) => s.text.toLocaleLowerCase().includes(w)).length,
    }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.time - b.time)
    .slice(0, 20);
}
