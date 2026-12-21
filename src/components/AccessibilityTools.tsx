import React, { useEffect, useState } from 'react';
import { jumpToHelpTarget } from './WorkspaceHelp';
import './accessibility.css';
import KeyboardShortcuts from './KeyboardShortcuts';

const storageKey = 'micaws.accessibility.v1';
const defaults = { largeText: false, contrast: false, reduceMotion: false, disablePulses: false };
type Preferences = typeof defaults;
function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) || '{}');
    return Object.fromEntries(Object.keys(defaults).map(key => [key, saved?.[key] === true])) as Preferences;
  } catch { return { ...defaults }; }
}
export default function AccessibilityTools({ children }: { children?: React.ReactNode }) {
  const [preferences, setPreferences] = useState(readPreferences);
  const [canSave, setCanSave] = useState(true);
  const [outline, setOutline] = useState(() => {
    try { return window.localStorage.getItem('micaws.liveOutline') === 'visible'; }
    catch { return false; }
  });
  function showOutline(show: boolean) {
    setOutline(show);
    if (!show) {
      document.getElementById('help-outline')?.removeAttribute('open');
      document.querySelector<HTMLButtonElement>('[data-tool=outline][aria-expanded=true]')?.click();
    }
    try { window.localStorage.setItem('micaws.liveOutline', show ? 'visible' : 'hidden'); }
    catch { setCanSave(false); }
  }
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
  const options = <>
      {children}
      <div className="accessibility-options">
        {(Object.entries({ largeText: 'Larger text', contrast: 'Stronger contrast', reduceMotion: 'Reduce motion' }) as [keyof Preferences, string][]).map(([key, label]) => <label key={key}><input type="checkbox" checked={preferences[key]} onChange={event => setPreferences(current => ({ ...current, [key]: event.target.checked }))}/>{label}</label>)}
        {children && <label><input type="checkbox" checked={!preferences.disablePulses}
          onChange={() => setPreferences(current => ({ ...current, disablePulses: !current.disablePulses }))}/>Audio pulses on map connectors</label>}
        {children && preferences.reduceMotion && !preferences.disablePulses &&
          <small role="status">Pulses are paused while Reduce motion is on.</small>}
        {children && <label><input type="checkbox" className="enable-outline" checked={outline}
          onChange={event => showOutline(event.target.checked)}/>Show accessible outline and keyboard editing</label>}
        <KeyboardShortcuts live={!!children} />
        <button aria-description="Restore the default text size, contrast, and motion settings." type="button" onClick={() => { setPreferences({ ...defaults }); if (children) showOutline(false); }}>Reset reading preferences</button>
      </div>
      <p>{children ? 'Text size, contrast and motion apply to both workspaces' : 'Reading settings apply to both workspaces'}{canSave ? ' and are saved in this browser.' : ' for this visit; browser storage is unavailable.'} Your device’s reduced-motion preference is always respected. For a larger map, use its zoom controls or the accessible outline.</p>
  </>;
  return <>
    <nav className="skip-links" aria-label="Skip to workspace sections">{targets.map(id => <a key={id} href={`#${id}`} onClick={event => jumpToHelpTarget(event, id)}>{labels[id]}</a>)}</nav>
    <details name={children ? "workspace-tools" : undefined} className="accessibility-tools" id="help-accessibility" tabIndex={-1}>
      <summary>{children ? 'Accessibility & language' : 'Accessibility & reading'}</summary>
      {children ? <div className="accessibility-menu">{options}</div> : options}
    </details>
  </>;
}
