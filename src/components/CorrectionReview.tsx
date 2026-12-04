import { useEffect, useRef, useState } from "react";

export default function CorrectionReview({ request, apply }: {
  request: (signal: AbortSignal) => Promise<{ suggestion: string | null }>;
  apply: (text: string) => void;
}) {
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [proposal, setProposal] = useState<string | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function check() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const {suggestion} = await request(controller.signal);
      if (controller.signal.aborted) return;
      setProposal(suggestion);
      setMessage(suggestion ? "Suggested wording" : "No clear correction found.");
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Could not check this passage.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
      pending.current = null;
    }
  }
  return <div>
    {!proposal && <button aria-description="Ask the configured AI provider to review this passage in context." type="button" disabled={busy} onClick={check}>Check wording with AI</button>}
    <small role="status">{busy ? "Checking nearby speech…" : message}</small>
    {proposal && <><p>{proposal}</p>
      <button aria-description="Apply the proposed wording to this passage." type="button" onClick={() => apply(proposal)}>Use suggestion</button>
      <button aria-description="Dismiss the proposed edit." type="button" onClick={() => {setProposal(null); setMessage("");}}>Keep wording</button></>}
  </div>;
}
