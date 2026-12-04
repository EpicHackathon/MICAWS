import {AutoReviewControls, ProposedWording} from "./AutoReviewControls.js";
import {useAutomaticReview} from "../hooks/useAutomaticReview.js";
import { useState } from "react";
import type { LivePassage } from "../shared/livePassage.js";
import { formatTime } from "../shared/formatTime.js";
import CorrectionReview from "./CorrectionReview.js";
import { postMeetingJson } from "../services/postMeetingJson.js";

type Props = { passages: LivePassage[]; apply: (id: string, revision: number, text: string) => void };
export default function LiveCorrection({passages, apply}: Props) {
  const [selected, select] = useState("");
  const request = async (index:number, signal:AbortSignal) => {
    const passage=passages[index];
    const words = (p: LivePassage) => p.text.slice(0,2000);
    const result = await postMeetingJson("/api/correction", {
      before:passages.slice(Math.max(0,index-2),index).map(words), target:passage.text,
      after:passages.slice(index+1,index+3).map(words),
    }, signal, {timeout:"Wording check timed out.",connection:"Could not reach the wording service.",failure:"Wording check failed"});
    if (!result || typeof result !== "object" || !("suggestion" in result) ||
    (result.suggestion !== null && typeof result.suggestion !== "string")) throw new Error("Invalid correction response.");
    return {suggestion:result.suggestion};
  };
  const review=useAutomaticReview(passages,true,"live",request);

  const index = passages.findIndex(p => p.id === selected);
  const passage = passages[index];
  const context = passages.slice(Math.max(index - 2, 0), index + 3);
  return <details className="live-wording"><summary>Review transcript wording</summary>
    <AutoReviewControls review={review} open={()=>select(review.proposal!.id)}/>
    <label className="field-label">Passage<select value={passage?.id ?? ""} onChange={e => select(e.target.value)}>
      <option value="">Choose a passage</option>
      {passages.map(p => <option value={p.id} key={p.id}>{formatTime(p.time)} Â· {p.text.slice(0,60)}</option>)}
    </select></label>
    {passage && <Editor key={passage.id + passage.revision} passage={passage}
      apply={text => apply(passage.id, passage.revision, text)}
      review={review.proposal?.id === passage.id ? <ProposedWording review={review} apply={text=>apply(passage.id,passage.revision,text)}/> : <CorrectionReview key={JSON.stringify(context.map(p => [p.id,p.revision]))}
        apply={text => apply(passage.id, passage.revision, text)}
        request={signal => request(index,signal)}/>}
    />}
  </details>;
}

function Editor({passage, apply, review}: {passage:LivePassage; apply:(text:string)=>void; review:React.ReactNode}) {
  const [draft, setDraft] = useState(passage.text);
  return <div><label className="field-label">Passage wording<textarea value={draft} onChange={e=>setDraft(e.target.value)} /></label>
    {draft !== passage.text ? <button aria-description="Apply your edited text to the selected passage." type="button" disabled={!draft.trim()} onClick={()=>apply(draft)}>Save wording</button> : review}
    {passage.revision > 1 && <details><summary>Original wording</summary><p>{passage.original}</p>
      <button aria-description="Replace the current wording with the retained original." type="button" disabled={passage.text === passage.original} onClick={()=>apply(passage.original)}>Restore wording</button></details>}
  </div>;
}
