import type { TranscriptSegment } from "../components/meetingTypes";
export type LivePassage = TranscriptSegment & {id:string; revision:number; original:string};
export function newPassage(segment: TranscriptSegment): LivePassage {
  return {...segment, id:crypto.randomUUID(), revision:1, original:segment.text};
}
export function revisePassage(passages: LivePassage[], id: string, revision: number, wording: string) {
  const text = wording.trim();
  const index = passages.findIndex(p => p.id === id && p.revision === revision);
  if (index < 0 || !text || text === passages[index].text) return passages;
  const next = [...passages];
  next[index] = {...passages[index], revision:revision + 1, text};
  return next;
}
