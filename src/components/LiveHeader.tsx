import React, { useEffect, useState } from 'react';
import AccessibilityTools from './AccessibilityTools';
import WorkspaceHelp from './WorkspaceHelp';
import WorkspaceIcon from './WorkspaceIcon';
import LiveTour, { firstVisit } from './LiveTour';
import ProcessingSettings from './ProcessingSettings';

export default function LiveHeader({ title, onTitle, children, preferences, toolsRef }: { toolsRef: React.RefCallback<HTMLDivElement>; title: string; onTitle: (title: string) => void; children: React.ReactNode; preferences: React.ReactNode }) {
  const [theme, setTheme] = useState('neutral');
  const [tour, setTour] = useState(firstVisit);
  const processing = React.useRef<HTMLButtonElement>(null);
  useEffect(() => { document.body.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    function dismiss(event: Event) {
      const menu = document.querySelector<HTMLDetailsElement>('.live-nav > details[open]');
      if (!menu || document.querySelector('dialog[open]')) return;
      if (event instanceof window.KeyboardEvent) {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        menu.querySelector('summary')?.focus();
      } else if (event.target instanceof Node && menu.contains(event.target)) return;
      menu.open = false;
    }
    document.addEventListener('keydown', dismiss, true);
    document.addEventListener('pointerdown', dismiss);
    return () => {
      document.removeEventListener('keydown', dismiss, true);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, []);
  return <>
    <header className="live-header">
      <div className="live-nav">
        <AccessibilityTools>{preferences}</AccessibilityTools>
        <a className="brand" href={new URLSearchParams(window.location.search).has('dev') ? '/?dev' : '/'} target="_blank" rel="noopener noreferrer" aria-label="MICAWS home, opens in a new tab">
          <span className="brand-mark" aria-hidden="true"><WorkspaceIcon name="mark"/></span>MICAWS
        </a>
        <h1><input aria-label="Meeting name" maxLength={120} value={title}
          onChange={event => onTitle(event.target.value)}
          onBlur={() => onTitle(title.trim() || 'Untitled meeting')}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}/></h1>
        <a id="help-saved-link" className="live-library" href="/workspace" target="_blank" rel="noopener noreferrer"
          title="Open saved meetings in a new tab. Requires the saved-meeting server.">
          <WorkspaceIcon name="library"/> Saved meetings <WorkspaceIcon name="arrow"/>
        </a>
        <ProcessingSettings trigger={processing}/>
        <details className="live-extras" name="workspace-tools">
          <summary>Extras</summary>
          <div className="live-extras-body">
            <button type="button" aria-haspopup="dialog" aria-description="Choose an AI provider, manage privacy and test local models."
              onClick={event => {
                event.currentTarget.closest('details')!.open = false;
                processing.current?.focus();
                processing.current?.click();
              }}>AI &amp; Processing</button>
            <span>Color theme</span>
            <div id="help-display" tabIndex={-1} className="theme-switch" role="group" aria-label="Color theme">
              {['Neutral', 'Warm', 'Cool', 'Dark'].map(label => {
                const value = label.toLowerCase();
                return <button key={value} type="button" aria-description={`Use the ${value} workspace colors.`}
                  aria-pressed={theme === value} data-active={theme === value} onClick={() => setTheme(value)}>{label}</button>;
              })}
            </div>
            {children}
          </div>
        </details>
        <WorkspaceHelp mode="local" onTour={() => setTour(true)} />
      </div>
      <div className="header-tools" ref={toolsRef}/>
    </header>
    {tour && <LiveTour onClose={() => setTour(false)}/>}
  </>;
}
