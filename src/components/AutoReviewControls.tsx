import type {useAutomaticReview} from "../hooks/useAutomaticReview.js";
export type Review = ReturnType<typeof useAutomaticReview>;
export function AutoReviewControls({review, open}: {review:Review; open:()=>void}) {
  return <div><label><input type="checkbox" checked={review.enabled} onChange={review.toggle}/> Automatically check new passages</label>
    {review.enabled && <small role="status">{review.proposal ? "A wording suggestion is ready." : review.checking ? "Checking nearby speech…" : "New passages will be checked with your AI provider."}</small>}
    {review.proposal && <button aria-description="Open the passage and inspect the proposed change." type="button" onClick={open}>Review suggested passage</button>}
    {review.error && <p role="alert">Automatic review paused. {review.error}</p>}
  </div>;
}
export function ProposedWording({review,apply}:{review:Review;apply:(text:string)=>void}) {
  const proposal=review.proposal;
  return proposal && <div><p>Suggested wording: {proposal.text}</p>
    <button aria-description="Apply the proposed wording to this passage." type="button" onClick={()=>{apply(proposal.text);review.dismiss();}}>Use suggestion</button>
    <button aria-description="Dismiss the proposal and retain the current text." type="button" onClick={review.dismiss}>Keep wording</button></div>;
}
