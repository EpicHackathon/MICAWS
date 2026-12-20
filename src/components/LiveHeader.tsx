import React, { useEffect, useState } from 'react';
import AccessibilityTools from './AccessibilityTools';
import WorkspaceHelp from './WorkspaceHelp';
import WorkspaceIcon from './WorkspaceIcon';
import LiveTour, { firstVisit } from './LiveTour';

export default function LiveHeader({ children, preferences }: { children: React.ReactNode; preferences: React.ReactNode }) {
  const [theme, setTheme] = useState('neutral');
  const [tour, setTour] = useState(firstVisit);
  useEffect(() => { document.body.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    function dismiss(event: Event) {
      const menu = document.querySelector<HTMLDetailsElement>('.live-extras[open]');
      if (!menu) return;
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
      <header className="live-nav">
        <AccessibilityTools>{preferences}</AccessibilityTools>
        <a className="brand" href={new URLSearchParams(window.location.search).has('dev') ? '/?dev' : '/'} target="_blank" rel="noopener noreferrer" aria-label="MICAWS home, opens in a new tab">
          <span className="brand-mark" aria-hidden="true"><WorkspaceIcon name="mark"/></span>MICAWS
        </a>
        <a id="help-saved-link" className="live-library" href="/workspace" target="_blank" rel="noopener noreferrer"
          title="Open saved meetings in a new tab. Requires the saved-meeting server.">
          <WorkspaceIcon name="library"/> Saved meetings <WorkspaceIcon name="arrow"/>
        </a>
        <details className="live-extras" name="workspace-tools">
          <summary>Extras</summary>
          <div className="live-extras-body">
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
      </header>
    {tour && <LiveTour onClose={() => setTour(false)}/>}
  </>;
}
