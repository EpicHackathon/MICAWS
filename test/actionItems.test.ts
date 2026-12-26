import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import ActionItems from '../src/components/ActionItems.tsx';

// Renders the to-do list in a fake browser (jsdom) so we can click it in a test.
async function setup(t, props) {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' });
  const originals = [];
  for (const key of ['window', 'document', 'navigator', 'HTMLElement', 'Node']) {
    originals.push([key, Object.getOwnPropertyDescriptor(globalThis, key)]);
    Object.defineProperty(globalThis, key, { value: dom.window[key], configurable: true, writable: true });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root'));
  const render = next => act(async () => root.render(React.createElement(ActionItems, next)));
  await render(props);
  t.after(async () => {
    await act(async () => root.unmount());
    dom.window.close();
    for (const [key, old] of originals) old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key];
  });
  const texts = () => [...document.querySelectorAll('.task-text')].map(el => el.textContent);
  const box = text => [...document.querySelectorAll('.task-check')].find(el => el.textContent === text).querySelector('input');
  return { render, texts, box, heading: () => document.querySelector('h2').textContent };
}

const items = [{ id: 't1', text: 'Email the slides' }, { id: 't2', text: 'Book the room' }];

test('ticking a task crosses it out, moves it to the bottom, and counts it', async t => {
  const { texts, box, heading } = await setup(t, { items });
  assert.deepEqual(texts(), ['Email the slides', 'Book the room']);

  await act(async () => box('Email the slides').click());
  assert.equal(box('Email the slides').checked, true);
  assert.deepEqual(texts(), ['Book the room', 'Email the slides'], 'done task sinks');
  assert.ok(box('Email the slides').closest('li').classList.contains('done'));
  assert.match(heading(), /1\/2 done/);

  await act(async () => box('Email the slides').click());
  assert.deepEqual(texts(), ['Email the slides', 'Book the room'], 'unticking puts it back');
});

test('a tick survives the AI sending a new task list', async t => {
  const { render, box } = await setup(t, { items });
  await act(async () => box('Book the room').click());
  await render({ items: [...items, { id: 't3', text: 'Send notes' }] });
  assert.equal(box('Book the room').checked, true);
  assert.equal(box('Send notes').checked, false);
});

test('saved workspace (checklist off) shows plain tasks, no checkboxes', async t => {
  await setup(t, { items, checklist: false });
  assert.equal(document.querySelectorAll('input[type=checkbox]').length, 0);
  assert.match(document.querySelector('li').textContent, /Email the slides/);
});

test('the AI due date fills the date box, and a date you pick replaces it', async t => {
  const { render } = await setup(t, { items: [{ id: 't1', text: 'Submit essay', due: '2026-12-31' }, { id: 't2', text: 'Book the room' }] });
  const dates = () => [...document.querySelectorAll('input[type="date"]')].map(el => el.value);
  assert.deepEqual(dates(), ['2026-12-31', ''], 'AI date shown, task without a date stays blank');

  const input = document.querySelector('input[type="date"]');
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  await act(async () => { setValue.call(input, '2027-01-03'); input.dispatchEvent(new window.Event('input', { bubbles: true })); });
  assert.deepEqual(dates(), ['2027-01-03', ''], 'your pick wins');

  await render({ items: [{ id: 't1', text: 'Submit essay', due: '2026-12-30' }, { id: 't2', text: 'Book the room' }] });
  assert.deepEqual(dates(), ['2027-01-03', ''], 'a later AI update does not undo your pick');
});
