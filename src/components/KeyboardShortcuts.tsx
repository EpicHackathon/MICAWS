import { createPortal } from 'react-dom';
import React, { useEffect, useRef, useState } from 'react';

const actions = {
  remove: ['Delete selected topic', 'Backspace'],
  edit: ['Toggle Edit mode', 'E'],
  undo: ['Undo', 'Ctrl+Z'],
  redo: ['Redo', 'Ctrl+Shift+Z'],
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
  focus: ['Map only', 'D'],
  help: ['Keyboard shortcuts', '?'],
} as const;
type Action = keyof typeof actions;
type Bindings = Record<Action, string>;
const names = Object.keys(actions) as Action[];
const defaults = Object.fromEntries(names.map(name => [name, actions[name][1]])) as Bindings;
const storageKey = 'micaws.shortcuts.v1';

function allowed(name: Action, key: string) {
  if (!key) return true;
  if (key === 'Backspace') return name === 'remove';
  if ((name === 'undo' || name === 'redo') && ['Ctrl+Z', 'Ctrl+Shift+Z'].includes(key)) return true;
  if (name === 'save') return ['Ctrl+Enter', 'Ctrl+Shift+Enter', 'Meta+Enter'].includes(key);
  return /^(Shift\+)?[A-Z0-9]$/.test(key) || ['?', '+', '-', 'Escape'].includes(key);
}

function displayKey(key: string) {
  if (key === 'Ctrl+Z') return 'Ctrl/Cmd + Z';
  if (key === 'Ctrl+Shift+Z') return 'Ctrl/Cmd + Shift + Z or Ctrl + Y';
  if (key === '?') return 'Shift + / (?)';
  if (key === '+') return '= or +';
  return key;
}

function readBindings(): { bindings: Bindings; disabled: Partial<Bindings> } {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved && saved.focus === undefined) {
      saved.focus = Object.values(saved).includes('D') ? '' : 'D';
      if (!saved.focus) saved.disabled = { ...saved.disabled, focus: 'D' };
    }
    if (saved) {
      saved.remove ??= defaults.remove;
      saved.undo ??= defaults.undo;
      saved.redo ??= defaults.redo;
    }
    const used = new Set<string>();
    if (names.every(name => {
      const key = saved?.[name];
      if (typeof key !== 'string' || !allowed(name, key) || used.has(key)) return false;
      if (key) used.add(key);
      return true;
    })) {
      const disabled: Partial<Bindings> = {};
      const bindings = { ...defaults };
      for (const name of names) {
        bindings[name] = saved[name];
        const previous = saved.disabled?.[name];
        if (!saved[name] && typeof previous === 'string' && allowed(name, previous)) disabled[name] = previous;
      }
      return { bindings, disabled };
    }
  } catch { /* Storage may be disabled. */ }
  return { bindings: defaults, disabled: {} };
}

function keyName(event: KeyboardEvent) {
  if (event.altKey || event.getModifierState('AltGraph')) return '';
  if (event.ctrlKey || event.metaKey) {
    if (event.ctrlKey && event.metaKey) return '';
    if (event.key.toLowerCase() === 'z') return event.shiftKey ? 'Ctrl+Shift+Z' : 'Ctrl+Z';
    if (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'y') return 'Ctrl+Shift+Z';
    if (event.key !== 'Enter') return '';
    return (event.ctrlKey ? 'Ctrl+' : 'Meta+') + (event.shiftKey ? 'Shift+' : '') + 'Enter';
  }
  if (event.key === 'Backspace' && !event.shiftKey) return 'Backspace';
  if (event.key === '=') return '+';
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

export default function KeyboardShortcuts({ live = false }: { live?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [{ bindings, disabled }, setPreferences] = useState(readBindings);
  const [capture, setCapture] = useState<Action | null>(null);
  const [message, setMessage] = useState('');
  const [temporary, setTemporary] = useState(false);

  function update(next: Bindings, remembered = disabled) {
    setPreferences({ bindings: next, disabled: remembered });
    setCapture(null);
    setMessage('');
    try { localStorage.setItem(storageKey, JSON.stringify({ ...next, disabled: remembered })); setTemporary(false); }
    catch { setTemporary(true); }
  }

  function assign(name: Action, key: string) {
    const conflict = names.find(other => other !== name && bindings[other] === key);
    // The saved workspace has no Map only command. Keep all its keys
    // available, remembering a displaced live binding as disabled.
    if (!live && conflict === 'focus') {
      update({ ...bindings, focus: '', [name]: key }, { ...disabled, focus: key, [name]: undefined });
      return;
    }
    if (conflict) {
      setCapture(name);
      setMessage(displayKey(key) + ' is already assigned to ' + actions[conflict][0] + '. Choose another key.');
      return;
    }
    update({ ...bindings, [name]: key }, { ...disabled, [name]: undefined });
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
        assign(capture, key);
        return;
      }
      if (!key || document.querySelector('dialog[open], [aria-modal="true"], .react-flow__node.dragging')) return;
      const preview = document.querySelector('.mindmap[data-preview-open]');
      // Map only always has an Escape exit, even with Back reassigned.
      const exit = key === 'Escape' && document.querySelector('[data-map-only=true]:not(:has(.edit-panel))');
      const name = exit ? (preview ? 'back' : 'focus') : names.find(action => bindings[action] === key);
      const target = event.composedPath()[0];
      if (!name || !(target instanceof HTMLElement)) return;
      const saveField = name === 'save' && target.matches('#edit-node-title, #edit-node-summary');
      if (!saveField && (target.isContentEditable || target.closest(
        'input, textarea, select, audio, video, [contenteditable], [role="textbox"], [role="combobox"], [role="slider"], [role="listbox"]'
      ))) return;
      if (name === 'back' && preview && preview.getClientRects().length) {
        event.preventDefault();
        preview.dispatchEvent(new Event('dismiss-preview'));
        return;
      }
      if (key === 'Escape' && document.fullscreenElement) return;
      if (name === 'help') {
        event.preventDefault();
        dialog.current?.showModal();
        return;
      }
      if (name === 'remove') {
        const scope = document.fullscreenElement;
        const selector = '.mindmap[data-can-delete]';
        const map = scope?.matches(selector) ? scope : (scope ?? document).querySelector(selector);
        if (map?.getClientRects().length && !window.getSelection()?.toString()) {
          event.preventDefault();
          map.dispatchEvent(new Event('request-topic-delete'));
        }
        return;
      }
      const button = control(name);
      if (!button || button.matches(':disabled') || !button.getClientRects().length) return;
      event.preventDefault();
      button.click();
    }
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, [bindings, disabled, capture, live]);

  return <>
    <button type="button" aria-haspopup="dialog" aria-description="View, change or disable keyboard shortcuts for this browser." onClick={() => dialog.current?.showModal()}>
      Keyboard shortcuts
    </button>
    {createPortal(<dialog className="shortcut-dialog" ref={dialog} aria-labelledby="shortcut-title"
      onClose={() => { setCapture(null); setMessage(''); }}>
      <header>
        <h2 id="shortcut-title">Keyboard shortcuts</h2>
        <button type="button" aria-description="Return to the workspace. Shortcut changes apply immediately." onClick={() => dialog.current?.close()}>Close</button>
      </header>
      <p>Select a key to change it. Disable pauses a shortcut and Enable restores its key. Recording controls apply to the live workspace. Only Save topic works while typing in a topic title or summary.</p>
      {temporary && <p role="alert">Browser storage is unavailable. Changes apply to this tab only.</p>}
      <div className="shortcut-list">
        {names.filter(name => live || name !== 'focus').map(name => <div key={name} className="shortcut-row" data-disabled={!bindings[name]}>
          <span>{actions[name][0]}{!bindings[name] && <strong>Disabled</strong>}</span>
          <button type="button" aria-label={`Change ${actions[name][0]} shortcut, ${bindings[name] ? displayKey(bindings[name]) : 'disabled, previous key ' + displayKey(disabled[name] || defaults[name])}`}
            aria-description={capture === name ? 'Cancel changing this shortcut.' : 'Press a new key after choosing this button. Escape cancels.'}
            aria-pressed={capture === name} onClick={() => { setMessage(''); setCapture(capture === name ? null : name); }}>
            {capture === name ? 'Press a key' : bindings[name] ? displayKey(bindings[name]) : <s>{displayKey(disabled[name] || defaults[name])}</s>}
          </button>
          <button type="button"
            aria-label={(bindings[name] ? 'Disable ' : 'Enable ') + actions[name][0] + ' shortcut'}
            aria-description={bindings[name]
              ? 'Stop this shortcut from running. Enable restores its key.'
              : 'Restore ' + displayKey(disabled[name] || defaults[name]) + ' for this action.'}
            onClick={() => bindings[name]
              ? update({ ...bindings, [name]: '' }, { ...disabled, [name]: bindings[name] })
              : assign(name, disabled[name] || defaults[name])}>
            {bindings[name] ? 'Disable' : 'Enable'}
          </button>
          {capture === name && <small role="status">
            {message || (name === 'save' ? 'Use Ctrl+Enter, Ctrl+Shift+Enter or Meta+Enter.' :
              'Use ' + (name === 'remove' ? 'Backspace, ' : '') + 'a letter with optional Shift, a digit, = or +, − or Shift + / (?).')} Esc cancels.
          </small>}
        </div>)}
      </div>
      <footer><button type="button" aria-description="Replace all custom shortcuts and enable every default key." onClick={() => update(defaults, {})}>Restore default shortcuts</button></footer>
    </dialog>, document.body)}
  </>;
}
