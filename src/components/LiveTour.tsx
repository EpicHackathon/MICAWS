import React, { useLayoutEffect, useRef, useState } from 'react';

const key = 'micaws.liveTour.v1';
const steps = [
  ['[data-shortcut="start"]', 'Start with your voice', 'Start Recording asks for microphone access. Speech language is detected automatically unless you choose one under Accessibility & language.'],
  ['[data-tool=transcript]', 'Prefer to type?', 'Open Transcript and select Type meeting text to add a thought without speaking. You can mix typed notes and recorded speech.'],
  ['.focus-switch', 'Explore the mind map', 'The eye icon in the header opens Map only and hides the tools while you explore. Press Escape to return. Click to explore a branch or double-click to edit a topic. Hold and drag for one move, or choose Edit for several.'],
  ['[data-tool=tasks]', 'Keep track of next steps', 'Add your own action items or review the ones found in the discussion. Stop recording to finish processing your meeting.'],
  ['[data-tool=recording]', 'Keep your recording', 'Open Audio to download your recording before closing or refreshing this tab. Replay this tour anytime from Help.'],
] as const;

export function firstVisit() {
  if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return false;
  try { return localStorage.getItem(key) !== 'seen'; }
  catch { return true; }
}

export default function LiveTour({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const highlight = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  const [selector, title, description] = steps[step];
  const last = step === steps.length - 1;

  useLayoutEffect(() => {
    const panel = dialog.current!;
    const origin = window.scrollY;
    panel.showModal();
    return () => {
      panel.close();
      window.scrollTo({ top: origin, behavior: 'instant' });
    };
  }, []);

  useLayoutEffect(() => {
    const panel = dialog.current!, box = highlight.current!;
    const target = document.querySelector<HTMLElement>(selector)!;
    function position() {
      const height = panel.offsetHeight;
      const before = target.getBoundingClientRect();
      const gap = 22;
      const desired = Math.max(16, (innerHeight - height - gap - before.height) / 2);
      target.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      window.scrollBy({ top: target.getBoundingClientRect().top - desired, behavior: 'instant' });
      const rect = target.getBoundingClientRect();
      Object.assign(box.style, {
        top: rect.top - 6 + 'px', left: rect.left - 6 + 'px',
        width: rect.width + 12 + 'px', height: rect.height + 12 + 'px',
      });
      const below = rect.bottom + gap;
      panel.style.top = Math.max(8, Math.min(innerHeight - height - 8,
        below + height <= innerHeight - 8 ? below : rect.top - gap - height)) + 'px';
      panel.style.left = Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8,
        rect.left + (rect.width - panel.offsetWidth) / 2)) + 'px';
    }
    position();
    panel.querySelector('h2')?.focus({ preventScroll: true });
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [selector]);

  function dismiss() {
    try { localStorage.setItem(key, 'seen'); } catch { /* Private browsing can block storage. */ }
    onClose();
  }

  return <>
    <div className="tour-highlight" ref={highlight} aria-hidden="true"/>
    <dialog className="live-tour" ref={dialog} onCancel={dismiss} aria-labelledby="tour-title" aria-describedby="tour-copy">
      <div className="tour-progress">Workspace tour · {step + 1} of {steps.length}</div>
      <h2 id="tour-title" tabIndex={-1}>{title}</h2>
      <p id="tour-copy">{description}</p>
      <footer>
        {!last && <button aria-description="Close the tour. Reopen it anytime from Help." onClick={dismiss}>Skip tour</button>}
        {step > 0 && <button aria-description="Return to the previous highlighted control." onClick={() => setStep(step - 1)}>Back</button>}
        <button className="btn-primary" aria-description={last ? 'Close the tour and return to your meeting.' : 'Show the next workspace control.'}
          onClick={() => last ? dismiss() : setStep(step + 1)}>{last ? 'Finish' : 'Next'}</button>
      </footer>
    </dialog>
  </>;
}
