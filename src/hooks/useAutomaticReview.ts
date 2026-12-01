import { useEffect, useLayoutEffect, useRef, useState } from "react";

type Passage = {id:string; revision:number; text:string};
type Proposal = {id:string; context:string; text:string};
export const reviewTiming = { interval: 20_000 };

export function reviewContext(passages: Passage[], index: number) {
  return JSON.stringify(passages.slice(Math.max(0,index-2),index+3).map(p => [p.id,p.revision]));
}

export function useAutomaticReview<T extends Passage>(passages:T[], available:boolean, session:string,
  request:(index:number, signal:AbortSignal)=>Promise<{suggestion:string|null}>) {
  const [enabled, setEnabled] = useState(false);
  const [proposal, setProposal] = useState<Proposal|null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const attempted = useRef(new Set<string>());
  const latest = useRef({passages, request});
  const abort = useRef<AbortController|null>(null);
  const index = proposal ? passages.findIndex(p=>p.id===proposal.id) : -1;
  const current = proposal && index >= 0 && reviewContext(passages,index) === proposal.context ? proposal : null;
  useLayoutEffect(() => { latest.current = {passages,request}; });
  function stop() {
    abort.current?.abort();
    abort.current = null;
    setEnabled(false);
    setProposal(null);
    setChecking(false);
  }
  useLayoutEffect(() => {
    stop();
    attempted.current.clear();
    setError("");
    return () => abort.current?.abort();
  }, [session]);
  useEffect(() => {
    if (!available || !enabled || current) return;
    const tick = async () => {
      if (abort.current) return;
      const snapshot = latest.current;
      const start = Math.max(0, snapshot.passages.length - 8);
      const i = snapshot.passages.findIndex((p,index) => index >= start && p.revision === 1 && !attempted.current.has(p.id));
      if (i < 0) return;
      const p = snapshot.passages[i];
      attempted.current.add(p.id);
      if (p.text.length > 2000) return;
      const context = reviewContext(snapshot.passages,i);
      const controller = new AbortController();
      abort.current = controller;
      setChecking(true);
      try {
        const result = await snapshot.request(i,controller.signal);
        const updated = latest.current.passages;
        const pos = updated.findIndex(item=>item.id===p.id);
        if (!controller.signal.aborted && result.suggestion && pos>=0 && reviewContext(updated,pos)===context)
          setProposal({id:p.id, context,text:result.suggestion});
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : "Review unavailable.");
          stop();
        }
      } finally {
        if (abort.current === controller) {abort.current=null;setChecking(false);}
      }
    };
    const timer = setInterval(tick,reviewTiming.interval);
    return () => {clearInterval(timer);abort.current?.abort();abort.current=null;setChecking(false);};
  }, [enabled, available, current, session]);
  return {enabled, proposal:current, error, checking, dismiss:()=>setProposal(null),
    toggle:() => {
      if (enabled) {stop();return;}
      attempted.current=new Set(passages.map(p=>p.id));
      setError("");setEnabled(true);
    }};
}
