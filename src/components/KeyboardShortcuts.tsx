import { createPortal } from 'react-dom';
import React, { useEffect, useRef, useState } from 'react';

const actions = {
  edit: ['Toggle Edit mode', 'E'],
  fit: ['Fit map', 'F'],
  all: ['Show all / Big picture', 'A'],
  tree: ['Tree view', '1'],
  linear: ['Linear view', '2'],
  bubble: ['Bubble view', '3'],
  back: ['Close editor / go back', 'Escape'],
  zoomIn: ['Zoom in', '+'],
  zoomOut: ['Zoom out', '-'],
  save: ['Save topic', 'Ctrl+Enter'],
  start: ['Start recording', 'Shift+R'],
  stop: ['Stop and process recording', 'Shift+S'],
  help: ['Keyboard shortcuts', '?'],
} as const;
type Action = keyof typeof actions;
type Bindings = Record<Action, string>;
const names = Object.keys(actions) as Action[];
const defaults = Object.fromEntries(names.map(name => [name, actions[name][1]])) as Bindings;
const storageKey = 'micaws.shortcuts.v1';

function allowed(name: Action, key: string) {
  if (!key) return true;
  if (name === 'save') return ['Ctrl+Enter', 'Ctrl+Shift+Enter', 'Meta+Enter'].includes(key);
  return /^(Shift\+)?[A-Z0-9]$/.test(key) || ['?', '+', '-', 'Escape'].includes(key);
}

function readBindings(): Bindings {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    const used = new Set<string>();
    if (names.every(name => {
      const key = saved?.[name];
      if (typeof key !== 'string' || !allowed(name, key) || used.has(key)) return false;
      if (key) used.add(key);
      return true;
    })) return saved;
  } catch { /* Storage may be disabled. */ }
  return defaults;
}

function keyName(event: KeyboardEvent) {
  if (event.altKey || event.getModifierState('AltGraph')) return '';
  if (event.ctrlKey || event.metaKey) {
    if (event.key !== 'Enter' || (event.ctrlKey && event.metaKey)) return '';
    return (event.ctrlKey ? 'Ctrl+' : 'Meta+') + (event.shiftKey ? 'Shift+' : '') + 'Enter';
  }
  if (['?', '+', '-'].includes(event.key)) return event.key;
  if (event.key === 'Escape' && !event.shiftKey) return 'Escape';
  if (!/^[a-z0-9]$/i.test(event.key)) return '';
  return (event.shiftKey ? 'Shift+' : '') + event.key.toUpperCase();
}

// Invoke the existing buttons so availability, validation and busy states stay in sync.
function control(name: Action) {
  const scope = document.fullscreenElement ?? document;
  const selectors: Partial<Record<Action, string>> = {
    fit: '.react-flow__controls-fitview',
    zoomIn: '.react-flow__controls-zoomin',
    zoomOut: '.react-flow__controls-zoomout',
    back: scope.querySelector('.edit-panel') ? '[data-shortcut="close"]' : '[data-shortcut="back"]',
  };
  return scope.querySelector<HTMLButtonElement>(selectors[name] ?? `[data-shortcut="${name}"]`);
}

export default function KeyboardShortcuts() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [bindings, setBindings] = useState(readBindings);
  const [capture, setCapture] = useState<Action | null>(null);
  const [message, setMessage] = useState('');
  const [temporary, setTemporary] = useState(false);

  function update(next: Bindings) {
    setBindings(next);
    setCapture(null);
    setMessage('');
    try { localStorage.setItem(storageKey, JSON.stringify(next)); setTemporary(false); }
    catch { setTemporary(true); }
  }

  useEffect(() => {
    function handle(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.repeat) return;
      const key = keyName(event);
      if (dialog.current?.open) {
        if (!capture || ['Shift', 'Control', 'Meta', 'Alt'].includes(event.key)) return;
        if (event.key === 'Tab') { setCapture(null); setMessage(''); return; }
        if (key === 'Escape') {
          event.preventDefault();
          setCapture(null);
          setMessage('');
          return;
        }
        if (!key || !allowed(capture, key)) {
          setMessage('Choose a supported shortcut.');
          return;
        }
        event.preventDefault();
        const conflict = names.find(name => name !== capture && bindings[name] === key);
        if (conflict) { setMessage(key + ' is already assigned to ' + actions[conflict][0] + '.'); return; }
        update({ ...bindings, [capture]: key });
        return;
      }
      if (!key || document.querySelector('dialog[open], [aria-modal="true"], .react-flow__node.dragging')) return;
      const name = names.find(action => bindings[action] === key);
      const target = event.composedPath()[0];
      if (!name || !(target instanceof HTMLElement)) return;
      const saveField = name === 'save' && target.matches('#edit-node-title, #edit-node-summary');
      if (!saveField && (target.isContentEditable || target.closest(
        'input, textarea, select, audio, video, [contenteditable], [role="textbox"], [role="combobox"], [role="slider"], [role="listbox"]'
      ))) return;
      if (key === 'Escape' && document.fullscreenElement) return;
      if (name === 'help') {
        event.preventDefault();
        dialog.current?.showModal();
        return;
      }
      const button = control(name);
      if (!button || button.matches(':disabled') || !button.getClientRects().length) return;
      event.preventDefault();
      button.click();
    }
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, [bindings, capture]);

  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
      Keyboard shortcuts
    </button>
    {createPortal(<dialog className="shortcut-dialog" ref={dialog} aria-labelledby="shortcut-title"
      onClose={() => { setCapture(null); setMessage(''); }}>
      <header>
        <h2 id="shortcut-title">Keyboard shortcuts</h2>
        <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      </header>
      <p>Choose a key to change it. Recording controls apply to the live workspace. Only Save topic works while typing in a topic title or summary.</p>
      {temporary && <p role="alert">Browser storage is unavailable. Changes apply to this tab only.</p>}
      <div className="shortcut-list">
        {names.map(name => <div key={name} className="shortcut-row">
          <span>{actions[name][0]}</span>
          <button type="button" aria-label={`Change ${actions[name][0]} shortcut, ${bindings[name] || 'off'}`}
            aria-pressed={capture === name} onClick={() => { setMessage(''); setCapture(capture === name ? null : name); }}>
            {capture === name ? 'Press a key' : bindings[name] || 'Off'}
          </button>
          <button type="button" disabled={!bindings[name]} aria-label={'Disable ' + actions[name][0] + ' shortcut'}
            onClick={() => update({ ...bindings, [name]: '' })}>Off</button>
          {capture === name && <small role="status">
            {message || (name === 'save' ? 'Use Ctrl+Enter, Ctrl+Shift+Enter or Meta+Enter.' :
              'Use a letter with optional Shift, a digit, +, − or ?.')} Esc cancels.
          </small>}
        </div>)}
      </div>
      <footer><button type="button" onClick={() => update(defaults)}>Restore default shortcuts</button></footer>
    </dialog>, document.body)}
  </>;
}
