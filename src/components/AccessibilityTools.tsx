import React, { useEffect, useState } from 'react';
import { jumpToHelpTarget } from './WorkspaceHelp';
import './accessibility.css';
import KeyboardShortcuts from './KeyboardShortcuts';

const storageKey = 'micaws.accessibility.v1';
const defaults = { largeText: false, contrast: false, reduceMotion: false };
type Preferences = typeof defaults;
function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) || '{}');
    return Object.fromEntries(Object.keys(defaults).map(key => [key, saved?.[key] === true])) as Preferences;
  } catch { return { ...defaults }; }
}
export default function AccessibilityTools() {
  const [preferences, setPreferences] = useState(readPreferences);
  const [canSave, setCanSave] = useState(true);
  const [targets, setTargets] = useState<string[]>([]);
  useEffect(() => {
    const update = () => {
      const next = ['help-map', 'help-transcript', 'help-outline', 'help-connect', 'help-library'].filter(id => document.getElementById(id));
      setTargets(previous => previous.join() === next.join() ? previous : next);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    for (const [key, value] of Object.entries(preferences)) root.setAttribute(`data-a11y-${key.toLowerCase()}`, String(value));
    try { window.localStorage.setItem(storageKey, JSON.stringify(preferences)); setCanSave(true); }
    catch { setCanSave(false); }
    return () => { for (const key of Object.keys(defaults)) root.removeAttribute(`data-a11y-${key.toLowerCase()}`); };
  }, [preferences]);
  const labels: Record<string, string> = { 'help-map': 'Skip to mind map', 'help-transcript': 'Skip to transcript', 'help-outline': 'Skip to accessible outline', 'help-connect': 'Skip to connection form', 'help-library': 'Skip to meeting library' };
  return <>
    <nav className="skip-links" aria-label="Skip to workspace sections">{targets.map(id => <a key={id} href={`#${id}`} onClick={event => jumpToHelpTarget(event, id)}>{labels[id]}</a>)}</nav>
    <details className="accessibility-tools" id="help-accessibility" tabIndex={-1}>
      <summary>Accessibility &amp; reading</summary>
      <div className="accessibility-options">
        {(Object.entries({ largeText: 'Larger text', contrast: 'Stronger contrast', reduceMotion: 'Reduce motion' }) as [keyof Preferences, string][]).map(([key, label]) => <label key={key}><input type="checkbox" checked={preferences[key]} onChange={event => setPreferences(current => ({ ...current, [key]: event.target.checked }))}/>{label}</label>)}
        <KeyboardShortcuts />
        <button aria-description="Restore the default text size, contrast, and motion settings." type="button" onClick={() => setPreferences({ ...defaults })}>Reset reading preferences</button>
      </div>
      <p>Reading settings apply to both workspaces{canSave ? ' and are saved in this browser.' : ' for this visit; browser storage is unavailable.'} Your device’s reduced-motion preference is always respected. For a larger map, use its zoom controls or the accessible outline.</p>
    </details>
  </>;
}
