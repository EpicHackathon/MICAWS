import React, { useLayoutEffect, useRef, useState } from 'react';

const key = 'micaws.liveTour.v1';
const steps = [
  ['[data-shortcut="start"]', 'Start with your voice', 'Start Recording asks for microphone access. Speech language is detected automatically unless you choose one under Accessibility & language.'],
  ['.manual-input > summary', 'Prefer to type?', 'Open this control in the transcript panel to add a thought without speaking. You can mix typed notes and recorded speech.'],
  ['#help-map .panel-heading', 'Explore the mind map', 'Topics appear here as you talk. Click a topic to explore its branch. Turn on Edit and double-click to change its wording.'],
  ['#help-tasks h2', 'Keep track of next steps', 'Add your own action items or review the ones found in the discussion. Stop recording to finish processing your meeting.'],
  ['#help-recording h2', 'Keep your recording', 'Download the audio below the map before closing or refreshing this tab. Replay this tour anytime from Help.'],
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
  const showTranscript = selector.startsWith('.manual') && !document.querySelector(selector);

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
    const target = document.querySelector<HTMLElement>(selector) ??
      document.querySelector<HTMLElement>('.transcript-toggle')!;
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
      <p id="tour-copy">{showTranscript
        ? 'Select Show transcript, then open Type meeting text instead of speaking.' : description}</p>
      <footer>
        {!last && <button aria-description="Close the tour. Reopen it anytime from Help." onClick={dismiss}>Skip tour</button>}
        {step > 0 && <button aria-description="Return to the previous highlighted control." onClick={() => setStep(step - 1)}>Back</button>}
        <button className="btn-primary" aria-description={last ? 'Close the tour and return to your meeting.' : 'Show the next workspace control.'}
          onClick={() => last ? dismiss() : setStep(step + 1)}>{last ? 'Finish' : 'Next'}</button>
      </footer>
    </dialog>
  </>;
}
