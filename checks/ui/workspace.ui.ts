import { newMeeting } from '../../src/shared/savedMeeting.js';
import { mockMeeting } from '../../src/shared/mockMeeting.js';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

const dist = 'dist';
const origin = 'http://localhost';
const files = new Map([['/', join(dist, 'index.html')]]);
for (const name of readdirSync(join(dist, 'assets'))) {
  files.set('/assets/' + name, join(dist, 'assets', name));
}

test.beforeEach(async ({ context, page }, testInfo) => {
  // Only the built page and its assets can be served, even if provider keys are configured.
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const file = url.origin === origin && files.get(url.pathname);
    if (file) await route.fulfill({ path: file });
    else await route.abort();
  });
  if (testInfo.title.startsWith('welcome page')) return;
  await page.addInitScript(() => localStorage.setItem('micaws.liveTour.v1', 'seen'));
  await page.goto(origin + '/?dev&live');
  await page.locator('.live-session').waitFor();
});

test.afterEach(async ({ page }) => {
  const missing = await page.locator('button').evaluateAll(buttons => buttons
    .filter(button => !button.getAttribute('aria-description')?.trim() &&
      !(button.matches('.react-flow__controls-button') && button.getAttribute('title')))
    .map(button => button.outerHTML.slice(0, 160)));
  expect(missing, 'Every workspace button needs a popup description').toEqual([]);
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const topic = (page: Page, id: string) => page.getByTestId('rf__node-' + id);
const loadSample = (page: Page) => button(page, 'Load sample meeting').click();

async function expectTopics(page: Page, ids: string[]) {
  const nodes = page.locator('.react-flow__node');
  await expect.poll(() => nodes.evaluateAll(els => els.map(el => el.getAttribute('data-id')).sort()),
    { message: 'The visible map should contain exactly the expected topics' }).toEqual([...ids].sort());
  for (const id of ids) await expect(topic(page, id)).toBeVisible();
}

test('AI settings keep local processing until explicit consent and test only synthetic data', async ({ page }, testInfo) => {
  const model = 'qwen3:0.6b';
  const status = { provider: 'gemini', gemini: true, ollama: 'connected', models: ['large', model],
    model: 'large', incremental: false, localEndpoint: true };
  const calls: Record<string, unknown>[] = [];
  await page.route('**/api/ai', route => {
    const body = route.request().postDataJSON();
    if (body.action === 'status') return route.fulfill({ json: status });
    calls.push(body);
    return route.fulfill({ json: body.action === 'test' ? { ms: 10800, capturedTask: true } : mockMeeting });
  });
  await page.reload();
  const chip = page.locator('.ai-indicator');
  await expect(chip).toHaveText('Gemini · Cloud');
  await page.locator('.live-extras summary').press('Enter');
  await button(page, 'AI & Processing').press('Enter');
  const dialog = page.getByRole('dialog', { name: 'AI & Processing' });
  const provider = dialog.getByLabel('AI provider');
  await provider.selectOption('ollama');
  await dialog.getByLabel('Ollama model').selectOption(model);
  await dialog.getByLabel('Lightweight processing').check();
  await expect(dialog).toContainText('Recommended for English meetings on CPU');
  const run = button(page, 'Test performance');
  await run.focus();
  await expect(dialog.locator('.workspace-button-hint')).toBeVisible();
  await run.press('Enter');
  await expect(dialog).toContainText('10.8 s');
  const choice = { provider: 'ollama', model, incremental: true };
  expect(calls).toEqual([{ action: 'test', choice }]);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBeTruthy();
  await expect(button(page, 'Apply settings')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('settings.png') });
  await button(page, 'Apply settings').click();
  await expect(chip).toHaveText('Ollama · Local');
  await page.reload();
  await expect(chip).toHaveText('Ollama · Local');
  await expectNoHorizontalOverflow(page);
  await chip.click();
  await expect(dialog.getByLabel('Lightweight processing')).toBeChecked();
  await expect(dialog.getByLabel('Ollama model')).toHaveValue(model);
  await provider.selectOption('gemini');
  await button(page, 'Apply settings').click();
  await expect(dialog.getByRole('alert')).toContainText('existing transcript');
  await button(page, 'Cancel').click();
  await page.keyboard.press('Escape');
  await expect(chip).toHaveText('Ollama · Local');
  await button(page, 'Transcript').click();
  await page.locator('.manual-input summary').click();
  await page.locator('.manual-input textarea').fill('We will launch the project on Friday.');
  await button(page, 'Send test text').click();
  await expect.poll(() => calls.find(c => c.action === 'process')?.choice, { timeout: 30000 }).toEqual(choice);
  await chip.click();
  status.ollama = 'offline';
  status.models = [];
  await button(page, 'Refresh').click();
  await expect(dialog).toContainText('Ollama offline');
  await expect(button(page, 'Apply settings')).toBeDisabled();
  await provider.selectOption('gemini');
  await button(page, 'Apply settings').click();
  await button(page, 'Allow Gemini').click();
  await expect(chip).toHaveText('Gemini · Cloud');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('micaws.liveAI.v1')!)))
    .toEqual({ provider: 'gemini', cloudConfirmed: true });
});

test('AI settings distinguish remote Ollama from local processing and protect demo mode', async ({ page }) => {
  const status = { provider: 'ollama', gemini: false, ollama: 'connected', models: ['small'],
    model: 'small', incremental: false, localEndpoint: false };
  await page.route('**/api/ai', route => route.fulfill({ json: status }));
  await page.reload();
  await button(page, 'Ollama · Server').click();
  await expect(page.getByRole('option', { name: 'Gemini (unavailable)' })).toBeDisabled();
  await button(page, 'Apply settings').click();
  await expect(page.getByRole('alert')).toContainText('configured Ollama server');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => localStorage.getItem('micaws.liveAI.v1'))).toBeNull();
  status.provider = 'mock';
  status.ollama = 'disabled';
  status.models = [];
  await page.reload();
  await button(page, 'Demo AI').click();
  await expect(page.getByRole('dialog')).toContainText('Demo mode');
  await expect(button(page, 'Apply settings')).toBeDisabled();
  await expect(button(page, 'Test performance')).toHaveCount(0);
});

test('branch navigation — single-click explores, double-click edits in either mode', async ({ page }) => {
  const overview = ['project', 'stack', 'data', 'roles', 'timeline', 'errors', 'demo', 'quiz'];
  const branch = ['stack', 'stack-react', 'stack-openai', 'stack-flow', 'openai-whisper', 'openai-gpt'];
  const editor = page.locator('.edit-panel');
  await loadSample(page);
  await expectTopics(page, overview);
  await topic(page, 'stack').click();
  await expectTopics(page, branch);
  await expect(editor).toHaveCount(0);

  await topic(page, 'stack-openai').click();
  await expectTopics(page, ['stack-openai', 'openai-whisper', 'openai-gpt']);
  await button(page, '← Back').click();
  await expectTopics(page, branch);
  await button(page, '← Back').click();
  await expectTopics(page, overview);

  await button(page, 'Edit').click();
  await topic(page, 'stack').click();
  await expect(topic(page, 'stack')).toHaveClass(/edit-selected/);
  await expectTopics(page, branch);
  await expect(editor).toHaveCount(0);
  await topic(page, 'stack-openai').click();
  await expectTopics(page, ['stack-openai', 'openai-whisper', 'openai-gpt']);
  await button(page, '← Back').click();
  await expectTopics(page, branch);
  await page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } });
  await expectTopics(page, overview);
  await expect(button(page, 'Done editing')).toBeVisible();
  await topic(page, 'stack').dblclick();
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue('Tech Stack');
  await expectTopics(page, overview);
  await button(page, 'Close').click();
  await button(page, 'Done editing').click();
  await topic(page, 'stack').dblclick();
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue('Tech Stack');
  await expect(button(page,'Done editing')).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('.edit-hint')).toHaveCount(0);
  await expectTopics(page, overview);
  await editor.getByLabel('Title', { exact: true }).fill('New stack');
  await button(page, 'Save').click();
  await expect(editor).toHaveCount(0);
  await expect(topic(page,'stack')).toContainText('New stack');
  await expect(button(page, 'Edit')).toBeVisible();
  await topic(page,'stack').click();
  await expectTopics(page, branch);
  await topic(page,'stack-react').dblclick();
  await expect(editor).toBeVisible();
  await button(page,'Close').click();
  await expectTopics(page, branch);
});

const cameraView = (page: Page) => page.locator('.react-flow__viewport').evaluate(el => {
  const m = new DOMMatrix(getComputedStyle(el).transform);
  const area = el.closest('.react-flow')!.getBoundingClientRect();
  return { zoom: m.a, x: (area.width / 2 - m.e) / m.a, y: (area.height / 2 - m.f) / m.a };
});

test('live header includes map icons with labels, keyboard hints and Map only', async ({page}, info) => {
  const bar = page.getByRole('group', {name:'Map controls', exact:true});
  await expect(bar.locator('.focus-switch')).toBeVisible();
  await loadSample(page);
  await expect(bar.locator('[data-shortcut=edit]')).toBeVisible();
  await expect(bar.locator('.focus-switch')).toBeVisible();
  await expect(page.locator('header.live-header .live-map-tools')).toHaveCount(1);
  const header = (await page.locator('.live-header').boundingBox())!;
  const box = (await bar.boundingBox())!;
  expect(Math.abs(box.x + box.width/2 - page.viewportSize()!.width/2)).toBeLessThan(2);
  const meeting = (await page.getByLabel('Meeting name').boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(meeting.y + meeting.height - 1);
  expect(box.y + box.height).toBeLessThanOrEqual(header.y + header.height);
  expect(await bar.evaluate(el => [...el.querySelectorAll('button')].every(b => {
    const icon = b.querySelector('svg[aria-hidden=true]')?.getBoundingClientRect();
    return icon && icon.width > 12 && icon.height <= b.clientHeight;
  }))).toBe(true);
  for (const label of ['Tree','Linear','Bubble']) {
    await expect(button(page,label).locator('.map-action-label')).toBeInViewport();
  }
  await button(page,'Tree').focus();
  await page.keyboard.press('Tab');
  await expect(button(page,'Linear')).toBeFocused();
  const tip = page.locator('.workspace-button-hint');
  await expect(tip).toBeVisible();
  expect((await tip.boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
  await button(page,'Edit').hover();
  await expect(tip).toContainText('Drag topics');
  await page.mouse.move(2,2);
  await page.keyboard.press('Escape');
  expect((await page.locator('.map-canvas').boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
  expect(await bar.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  await page.screenshot({path:info.outputPath('toolbar.png')});
  await button(page,'Map only').press('Enter');
  await expect(bar.locator('[data-shortcut=edit]')).toBeHidden();
  await expect(button(page,'Exit map only')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button(page,'Edit')).toBeVisible();
  await page.locator('.accessibility-tools summary').click();
  await setLargerText(page, true);
  await page.keyboard.press('Escape');
  await expectNoHorizontalOverflow(page);
  await button(page,'Edit').click();
  await expect(button(page,'Done editing')).toHaveAttribute('aria-pressed','true');
});

test('fullscreen can cancel Backspace and Escape closes the preview editor before the branch', async ({page}) => {
  await page.emulateMedia({ reducedMotion:'reduce' });
  await loadSample(page);
  await topic(page,'stack').hover();
  const child = topic(page,'stack-react');
  await child.dblclick();
  await expect(page.locator('#edit-node-title')).toHaveValue('React frontend');
  await page.keyboard.press('Escape');
  await expect(page.locator('.edit-panel')).toHaveCount(0);
  await expect(child).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(child).toHaveCount(0);
  await button(page,'Fullscreen').click();
  await expect(page.locator('.mindmap:fullscreen')).toBeVisible();
  await topic(page,'stack').click();
  await page.keyboard.press('Backspace');
  await expect(page.getByRole('dialog',{name:/Delete “Tech Stack”/})).toBeVisible();
  await button(page,'Cancel').click();
  await expect(topic(page,'stack')).toBeVisible();
  await button(page,'Exit fullscreen').click();
});

test('hover at fit zoom reveals children and root focus preserves readable typography', async ({ page }, info) => {
  await loadSample(page);
  for (const layout of ['Tree','Linear','Bubble']) {
    await button(page,layout).click();
    await page.waitForTimeout(680);
    const before = await cameraView(page);
    await topic(page,'stack').hover();
    const child = topic(page,'stack-react');
    await expect(child).toHaveClass(/hover-detail/);
    await expect(child).toHaveCSS('opacity','1');
    await page.mouse.move(4,4);
    await page.waitForTimeout(650);
    await expect(child).toBeVisible();
    await expect(child).toBeInViewport();
    await child.hover({timeout:5000});
    await page.waitForTimeout(350);
    await expect(child).toBeVisible();
    expect(await cameraView(page)).toEqual(before);
    await topic(page,'data').hover();
    await expect(topic(page,'data-transcript')).toBeVisible();
    await expect(child).toHaveCount(0);
    await button(page,layout).hover();
    await page.waitForTimeout(650);
    await expect(topic(page,'data-transcript')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(topic(page,'data-transcript')).toHaveCount(0);
    await topic(page,'stack').hover();
    await expect(child).toBeVisible();
    await page.locator('.react-flow__pane').click({position:{x:8,y:8}});
    await expect(child).toHaveCount(0);
    const root = topic(page,'project');
    const color = await root.evaluate(el=>getComputedStyle(el).color);
    const font = await root.evaluate(el=>getComputedStyle(el).fontSize);
    await root.click();
    await expect(root.locator('.node-title')).toHaveCSS('color',color);
    await expect(root.locator('.node-title')).toHaveCSS('font-size',font);
    await expect(root.locator('.node-summary')).toHaveCSS('color',color);
    await page.waitForTimeout(650);
    if (layout === 'Tree') await page.screenshot({path:info.outputPath('root.png')});
    await button(page,'← Back').click();
  }
});

test('Backspace confirms selected branch deletion, protects drafts and supports undo', async ({ page }) => {
  await loadSample(page);
  const stack = topic(page,'stack');
  const confirm = page.getByRole('dialog', { name: /Delete “Tech Stack”/ });
  await stack.click();
  await expect(stack).toHaveClass(/is-focus/);
  await page.keyboard.press('Backspace');
  await expect(confirm).toContainText('topics inside');
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await button(page,'← Back').click();
  await page.waitForTimeout(650);
  await stack.dblclick();
  await expect(page.locator('.edit-panel')).toBeVisible();
  await page.keyboard.press('Backspace');
  await expect(confirm).toBeVisible();
  await button(page,'Cancel').click();
  const title = page.locator('#edit-node-title');
  await title.fill('Test');
  await title.press('Backspace');
  await expect(title).toHaveValue('Tes');
  await expect(confirm).toBeHidden();
  await button(page,'Delete').focus();
  await page.keyboard.press('Backspace');
  await expect(confirm).toBeVisible();
  await button(page,'Yes, delete').click();
  await expect(stack).toHaveCount(0);
  await button(page,'Undo').click();
  await expect(stack).toBeVisible();
  await page.locator('.react-flow__pane').click({position:{x:8,y:8}});
  await page.keyboard.press('Backspace');
  await expect(confirm).toHaveCount(0);
});

test('manual zoom only changes the camera while pointer hover still previews one level', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  for (const layout of ['Tree', 'Linear', 'Bubble']) {
    await button(page, layout).click();
    await expect(topic(page,'project')).toBeVisible();
    const before = await cameraView(page);
    await button(page,'Zoom in').click();
    await expect.poll(async () => (await cameraView(page)).zoom).toBeGreaterThan(before.zoom);
    await expect(page.locator('.react-flow__node.hover-detail')).toHaveCount(0);
    await button(page,'Fit map').click();
    const box = (await page.locator('.map-canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 12);
    await page.mouse.wheel(0, -100);
    await expect.poll(async () => (await cameraView(page)).zoom).toBeGreaterThan(before.zoom);
    await expect(page.locator('.react-flow__node.hover-detail')).toHaveCount(0);
    await button(page,'Fit map').click();
    await topic(page,'stack').hover();
    await expect(topic(page,'stack-react')).toBeVisible();
    await page.mouse.wheel(0, -460);
    await expect.poll(async () => (await cameraView(page)).zoom).toBeGreaterThan(before.zoom * 1.4);
    await expect(topic(page,'stack-react')).toHaveCSS('opacity','1');
    await expect(topic(page,'openai-gpt')).toHaveCount(0);
    await page.mouse.wheel(0, 490);
    await expect.poll(async () => (await cameraView(page)).zoom).toBeLessThan(before.zoom);
    await expect(topic(page,'stack-react')).toBeVisible();
    await button(page,'Fit map').click();
    await expect(topic(page,'stack-react')).toHaveCount(0);
    await expect.poll(async () => (await cameraView(page)).zoom).toBeCloseTo(before.zoom, 3);
  }
  await button(page, 'Tree').click();
  await topic(page,'roles').hover();
  await page.mouse.wheel(0,-110);
  await expect(topic(page,'roles-rikki')).toBeVisible();
  const previewWidth = await topic(page,'roles-rikki').evaluate(el => (el as HTMLElement).offsetWidth);
  const hoverZoom = await cameraView(page);
  await topic(page,'data').hover();
  await expect(topic(page,'data-transcript')).toBeVisible();
  await expect(topic(page,'roles-rikki')).toHaveCount(0);
  expect((await cameraView(page)).zoom).toBeCloseTo(hoverZoom.zoom, 3);
  await topic(page,'roles').click();
  await expect(topic(page,'roles')).toHaveClass(/is-focus/);
  const focusedWidth = await topic(page,'roles-rikki').evaluate(el => (el as HTMLElement).offsetWidth);
  expect(previewWidth / focusedWidth).toBeCloseTo(.75, 2);
});

test('map history protects text undo, replays edits and positions, and discards redo after a new edit', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  const stack = topic(page,'stack');
  await expect(stack).toBeVisible();
  const rename = async (value: string) => {
    await stack.dblclick();
    const title = page.locator('#edit-node-title');
    await title.fill(value);
    await button(page,'Save').click();
    await expect(stack).toContainText(value);
  };
  await rename('Stack v2');
  await expect(button(page,'Undo')).toBeEnabled();
  await stack.dblclick();
  const input = page.locator('#edit-node-title');
  await input.press('End');
  await input.pressSequentially('!');
  await expect(button(page,'Undo')).toBeDisabled();
  await input.press('Control+z');
  await expect(input).toHaveValue('Stack v2');
  await expect(button(page,'Undo')).toBeEnabled();
  await button(page,'Close').click();
  await page.keyboard.press('Control+z');
  await expect(stack).toContainText('Tech Stack');
  await page.keyboard.press('Control+Shift+z');
  await expect(stack).toContainText('Stack v2');
  const root = topic(page,'project');
  const start = await centerOf(root);
  await page.mouse.move(start.x,start.y);
  await page.mouse.down();
  await page.mouse.move(start.x+28,start.y+35,{steps:8});
  await page.mouse.up();
  const end = await centerOf(root);
  expect(end.y-start.y).toBeGreaterThan(25);
  await button(page,'Undo').click();
  await expect.poll(async () => (await centerOf(root)).y).toBeCloseTo(start.y,0);
  await page.keyboard.press('Control+y');
  await expect.poll(async () => (await centerOf(root)).y).toBeCloseTo(end.y,0);
  await button(page,'Undo').click();
  await rename('Updated stack');
  await expect(button(page,'Redo')).toBeDisabled();
});

test('undo recovers the last deleted tree and redo stays separate from the live meeting', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  const root = topic(page,'project');
  await root.dblclick();
  await button(page,'Delete').click();
  await expect(page.getByRole('dialog')).toContainText('generated action items');
  await button(page,'Cancel').click();
  await expect(root).toBeVisible();
  await button(page,'Delete').click();
  await button(page,'Yes, delete').click();
  await expect(root).toHaveCount(0);
  await button(page,'Undo').click();
  await expect(root).toBeVisible();
  await expect(topic(page,'stack')).toBeVisible();
  await button(page,'Back to live meeting').click();
  await expect(button(page,'Redo')).toHaveCount(0);
  await loadSample(page);
  await button(page,'Redo').click();
  await expect(root).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(root).toBeVisible();
});

test('rapid zoom steps accumulate and pointer pan takes over an active transition', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  await expect(topic(page,'stack')).toBeVisible();
  await button(page,'Fit map').click();
  const initial = await cameraView(page);
  await button(page,'Zoom in').evaluate(el => {
    for (let i = 0; i < 3; i++) (el as HTMLButtonElement).click();
  });
  await expect.poll(async () => (await cameraView(page)).zoom).toBeCloseTo(initial.zoom * 1.2 ** 3, 3);
  await button(page,'Fit map').click();
  await topic(page,'stack').click();
  await expect(topic(page,'stack')).toHaveClass(/is-focus/);
  const area = (await page.locator('.react-flow').boundingBox())!;
  await page.mouse.move(area.x + 16, area.y + 20);
  await page.mouse.down();
  await page.mouse.move(area.x + 90, area.y + 72, {steps: 5});
  await page.mouse.up();
  const end = await cameraView(page);
  await page.waitForTimeout(550);
  expect(await cameraView(page)).toEqual(end);
});

test('dragging the quick-edited topic stays in Edit after closing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await topic(page,'roles').dblclick();
  await expect(page.locator('#edit-node-title')).toBeVisible();
  const {x,y} = await centerOf(topic(page,'roles'));
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+12,y+8,{steps:5});
  await page.mouse.up();
  await expect(button(page,'Done editing')).toBeVisible();
  await button(page,'Close').click();
  await expect(button(page,'Done editing')).toBeVisible();
  await expect(topic(page,'roles')).toBeVisible();
});

test('manual camera survives Edit and scales once per sidebar open or close', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await expect(topic(page,'project')).toBeVisible();
  await button(page, 'Zoom in').click();
  const canvas = (await page.locator('.react-flow').boundingBox())!;
  await page.mouse.move(canvas.x+20,canvas.y+40);
  await page.mouse.down();
  await page.mouse.move(canvas.x+85,canvas.y+65,{steps:6});
  await page.mouse.up();
  const original = await cameraView(page);
  await button(page,'Edit').click();
  await expect.poll(async () => (await cameraView(page)).zoom).toBeCloseTo(original.zoom, 3);
  await button(page,'Done editing').click();
  await button(page, 'Transcript').click();
  const scale = async () => {
    const bounds = (await page.locator('.react-flow').boundingBox())!;
    return canvas.width > 960 ? bounds.width / canvas.width : bounds.height / canvas.height;
  };
  await expect.poll(scale).toBeLessThan(1);
  await expect.poll(async () => (await cameraView(page)).zoom).toBeCloseTo(original.zoom * await scale(), 3);
  const open = await cameraView(page);
  expect(Math.abs(open.x-original.x)).toBeLessThan(2);
  expect(Math.abs(open.y-original.y)).toBeLessThan(2);
  await button(page, 'Actions').click();
  await expect.poll(async () => (await cameraView(page)).zoom).toBeCloseTo(original.zoom * await scale(),3);
  const ratio = await scale();
  await button(page,'Zoom in').click();
  const adjusted = await cameraView(page);
  await button(page,'Actions').click();
  await expect.poll(async () => (await cameraView(page)).zoom).toBeCloseTo(adjusted.zoom / ratio,3);
});

async function setLargerText(page: Page, enabled: boolean) {
  await page.getByRole('checkbox', { name: 'Larger text', exact: true }).setChecked(enabled);
  await expect(page.locator('html')).toHaveAttribute('data-a11y-largetext', String(enabled));
}

async function fontSize(element: Locator) {
  return element.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
}

async function expectIconFits(icon: Locator, name: string) {
  await expect(icon, name).toBeVisible();
  const overflow = await icon.evaluate(el => {
    const svg = el instanceof SVGElement;
    const box = (svg ? el.closest('button')! : el).getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(el);
    const glyph = svg ? el.getBoundingClientRect() : range.getBoundingClientRect();
    return Math.max(0, box.left - glyph.left, glyph.right - box.right, box.top - glyph.top, glyph.bottom - box.bottom);
  });
  expect(overflow, name + ' extends outside its box (CSS pixels)').toBeLessThanOrEqual(0.5);
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    'Page extends past the viewport (CSS pixels)').toBeLessThanOrEqual(0);
}

test('larger text — labels grow by half and icons fit their boxes', async ({ page }) => {
  await page.locator('.accessibility-tools summary').click();
  const start = button(page, 'Start Recording');
  const normalButton = await fontSize(start);
  for (const enabled of [false, true]) {
    await setLargerText(page, enabled);
    await expectIconFits(page.locator('.brand-mark'), 'Brand mark');
    await expectIconFits(page.locator('.empty-map-symbol'), 'Empty map symbol');
    await expectIconFits(start.locator('svg'), 'Microphone icon');
    await expectIconFits(button(page, 'Stop & Process Stream').locator('svg'), 'Stop icon');
    await expectNoHorizontalOverflow(page);
  }
  expect(await fontSize(start), 'Enlarged recording button font').toBeCloseTo(normalButton * 1.5, 1);
  await setLargerText(page, false);
  await page.keyboard.press('Escape');
  await loadSample(page);
  const label = topic(page, 'stack');
  await expect(label).toBeVisible();
  const normalMap = await fontSize(label);
  await page.locator('.accessibility-tools summary').click();
  await setLargerText(page, true);
  expect(await fontSize(label), 'Enlarged map label font').toBeCloseTo(normalMap * 1.5, 1);
  await expectNoHorizontalOverflow(page);
});

test('larger text fits the live controls and task form at intermediate widths', async ({ page }, info) => {
  await page.locator('.accessibility-tools summary').click();
  await setLargerText(page, true);
  await page.keyboard.press('Escape');
  await button(page, 'Actions').click();
  for (const width of info.project.name.startsWith('mobile') ? [320, 768] : [940, 1024, 1536]) {
    await page.setViewportSize({ width, height: 820 });
    await expectNoHorizontalOverflow(page);
    const input = (await page.getByLabel('New action item').boundingBox())!;
    const card = (await page.locator('#help-tasks').boundingBox())!;
    expect(input.x + input.width).toBeLessThanOrEqual(card.x + card.width);
    await expect(page.locator('.mindmap-empty h3')).toBeVisible();
  }
});

// Two periods in each direction let us verify that actual painted pixels form a
// repeating dot pattern. A histogram tolerates different offsets of the grid.
async function dotPatch(surface: Locator) {
  const png = await surface.screenshot();
  return surface.evaluate(async (_, base64) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + base64;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, -8, -8);
    const pixels = ctx.getImageData(0, 0, 40, 40).data;
    const color = (x: number, y: number) => {
      const i = (40 * y + x) * 4;
      return pixels[i] * 65536 + pixels[i + 1] * 256 + pixels[i + 2];
    };
    const counts: Record<number, number> = {};
    let repeating = true;
    for (let y = 0; y < 40; y++) {
      for (let x = 0; x < 40; x++) {
        const rgb = color(x, y);
        counts[rgb] = (counts[rgb] || 0) + 1;
        if (rgb !== color((x + 20) % 40, y) || rgb !== color(x, (y + 20) % 40)) repeating = false;
      }
    }
    return { counts, repeating };
  }, png.toString('base64'));
}

test('map background and controls — dotted canvas, fullscreen and fit', async ({ page }) => {
  for (const theme of ['Neutral', 'Warm', 'Cool', 'Dark']) {
    await test.step(theme + ' background', async () => {
      await page.locator('.live-extras summary').click();
      await button(page, theme).click();
      await page.keyboard.press('Escape');
      const empty = await dotPatch(page.locator('.mindmap-empty'));
      expect(Object.keys(empty.counts).length, 'Dots must be distinguishable from the background').toBeGreaterThan(1);
      expect(empty.repeating, 'Empty map should show a repeating 20px grid').toBe(true);
      await loadSample(page);
      await expect(topic(page, 'stack')).toBeVisible();
      expect(await dotPatch(page.locator('.react-flow')), 'Painted map should match the empty map').toEqual(empty);
      await button(page, 'Back to live meeting').click();
    });
  }
  await loadSample(page);
  await page.locator('.accessibility-tools summary').click();
  await setLargerText(page, true);
  await page.keyboard.press('Escape');
  await button(page, 'Fullscreen').click();
  const fullMap = page.locator('.mindmap:fullscreen');
  await expect(fullMap).toBeVisible();
  await expect(fullMap).toHaveCSS('border-top-width', '0px');
  await expect(fullMap).toHaveCSS('outline-style', 'none');
  const attribution = page.locator('.react-flow__attribution');
  const cornerGap = () => attribution.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return Math.max(Math.abs(innerWidth - rect.right), Math.abs(innerHeight - rect.bottom));
  });
  await expect.poll(cornerGap).toBeLessThan(1);
  const canvas = page.locator('.map-canvas');
  const controls = page.locator('.react-flow__controls');
  const graphZoom = () => page.locator('.react-flow__viewport').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
  await button(page, 'Fit map').click();
  const fitted = await graphZoom();
  await button(page, 'Zoom in').click();
  await expect.poll(graphZoom, { message: 'Zoom in should magnify the fitted graph' }).toBeGreaterThan(fitted);
  await button(page, 'Fit map').click();
  await expect.poll(graphZoom, { message: 'Fit map should restore the fitted zoom' }).toBeCloseTo(fitted, 3);
  const box = await canvas.boundingBox();
  const tools = await controls.boundingBox();
  expect(box).toBeTruthy();
  expect(tools).toBeTruthy();
  const left = tools!.x - box!.x;
  const bottom = box!.y + box!.height - tools!.y - tools!.height;
  expect(left, 'Zoom controls left inset').toBeGreaterThanOrEqual(0);
  expect(left, 'Zoom controls left inset').toBeLessThanOrEqual(20);
  expect(bottom, 'Zoom controls bottom inset').toBeGreaterThanOrEqual(0);
  expect(bottom, 'Zoom controls bottom inset').toBeLessThanOrEqual(20);
  const toolbar = await page.locator('.mindmap:fullscreen .map-controls').boundingBox();
  expect(box!.y, 'Canvas starts below the fullscreen toolbar').toBeGreaterThanOrEqual(toolbar!.y + toolbar!.height - 1);
  const nodes = page.locator('.react-flow__node');
  await expect(topic(page, 'project')).toBeVisible();
  for (const node of await nodes.all()) {
    const name = await node.getAttribute('aria-label');
    const r = (await node.boundingBox())!;
    const outside = Math.max(box!.x - r.x, box!.y - r.y, r.x + r.width - box!.x - box!.width,
      r.y + r.height - box!.y - box!.height);
    expect(outside, name + ' extends outside the fitted canvas (CSS pixels)').toBeLessThanOrEqual(1);
    const overlaps = r.x < tools!.x + tools!.width && r.x + r.width > tools!.x
      && r.y < tools!.y + tools!.height && r.y + r.height > tools!.y;
    expect(overlaps, name + ' overlaps the zoom controls').toBe(false);
  }
  await button(page, 'Exit fullscreen').click();
  await expect(page.locator('.mindmap:fullscreen')).toHaveCount(0);
  await expect.poll(cornerGap).toBeLessThan(1);
});
async function centerOf(node: Locator) {
  const box = (await node.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('holding a topic enables one drag with a single centered insertion bar and one undo step', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  const quiz = topic(page,'quiz');
  await expect(quiz).toBeVisible();
  const start = await centerOf(quiz);
  await page.mouse.move(start.x,start.y);
  await page.mouse.down();
  await expect(quiz).toHaveClass(/edit-selected/);
  const left = (await topic(page,'data').boundingBox())!;
  const right = (await topic(page,'roles').boundingBox())!;
  const gap = right.x - left.x - left.width;
  for (const fraction of [.2,.8]) {
    await page.mouse.move(right.x - gap * fraction, right.y+right.height/2, {steps:8});
    const marker = page.locator('.map-insert-marker');
    await expect(marker).toHaveCount(1);
    await expect.poll(async () => Math.abs((await centerOf(marker)).x - (right.x - gap/2))).toBeLessThan(2);
  }
  await page.mouse.up();
  await expect(button(page,'Edit')).toBeVisible();
  await expect.poll(async () => (await centerOf(topic(page,'data'))).x < (await centerOf(quiz)).x
    && (await centerOf(quiz)).x < (await centerOf(topic(page,'roles'))).x).toBe(true);
  await button(page,'Undo').click();
  await expect.poll(async () => (await centerOf(quiz)).x).toBeCloseTo(start.x,0);
  await expect(button(page,'Undo')).toBeDisabled();
  await button(page,'Redo').click();
  await expect.poll(async () => (await centerOf(topic(page,'data'))).x < (await centerOf(quiz)).x
    && (await centerOf(quiz)).x < (await centerOf(topic(page,'roles'))).x).toBe(true);
});

test('map dragging — short moves are harmless, gaps reorder topics and roots carry their tree', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Fullscreen').click();
  await button(page, 'Edit').click();
  await button(page, 'Fit map').click();
  const stack = topic(page, 'stack');
  const data = topic(page, 'data');
  const roles = topic(page, 'roles');
  const quiz = topic(page, 'quiz');
  const marker = page.locator('.map-insert-marker');
  const drag = async (node: Locator, end: { x: number; y: number }) => {
    const start = await centerOf(node);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(start.x + 4, start.y, { steps: 2 });
    await page.mouse.move(end.x, end.y, { steps: 12 });
  };
  const original = await centerOf(stack);
  await drag(stack, { x: original.x + 12, y: original.y - 8 });
  await page.mouse.up();
  await expect(stack).toHaveClass(/shape-point/);
  await expect(page.locator('.shape-main')).toHaveCount(1);
  const left = (await data.boundingBox())!;
  const right = (await roles.boundingBox())!;
  await drag(quiz, { x: (left.x + left.width + right.x) / 2, y: right.y + right.height / 2 });
  await expect(marker).toBeVisible();
  await page.mouse.up();
  await expect(marker).toHaveCount(0);
  await expect.poll(async () => (await centerOf(data)).x < (await centerOf(quiz)).x
    && (await centerOf(quiz)).x < (await centerOf(roles)).x).toBe(true);
  const first = (await stack.boundingBox())!;
  await drag(roles, { x: first.x - 3, y: first.y + first.height / 2 });
  await expect(marker).toBeVisible();
  await page.mouse.up();
  await expect.poll(async () => (await centerOf(roles)).x < (await centerOf(stack)).x).toBe(true);
  const last = (await topic(page, 'demo').boundingBox())!;
  await drag(roles, { x: last.x + last.width + 3, y: last.y + last.height / 2 });
  await expect(marker).toBeVisible();
  await page.mouse.up();
  await expect.poll(async () => (await centerOf(roles)).x > (await centerOf(topic(page, 'demo'))).x).toBe(true);
  const canvas = (await page.locator('.map-canvas').boundingBox())!;
  await drag(stack, { x: canvas.x + canvas.width / 2, y: canvas.y + 16 });
  await expect(page.locator('.map-announcement.sr-only')).toContainText('create an independent tree');
  await expect(page.locator('.map-announcement')).toHaveCSS('clip-path','inset(50%)');
  await expect(page.locator('.edit-hint')).toHaveCount(0);
  await page.mouse.up();
  await expect(stack).toHaveClass(/shape-main/);
  await expect(page.locator('.shape-main')).toHaveCount(2);
  const child = topic(page, 'stack-react');
  const other = topic(page, 'project');
  await button(page, 'Fit map').click();
  const rootStart = await centerOf(stack), childStart = await centerOf(child), otherStart = await centerOf(other);
  await drag(stack, { x: rootStart.x - 32, y: rootStart.y + 50 });
  await page.mouse.up();
  const rootEnd = await centerOf(stack), childEnd = await centerOf(child);
  expect(rootEnd.y - rootStart.y).toBeGreaterThan(30);
  expect(Math.abs((rootEnd.x - rootStart.x) - (childEnd.x - childStart.x))).toBeLessThan(2);
  expect(Math.abs((rootEnd.y - rootStart.y) - (childEnd.y - childStart.y))).toBeLessThan(2);
  expect(Math.abs((await centerOf(other)).x - otherStart.x)).toBeLessThan(2);
  await button(page, 'Done editing').click();
  await button(page, 'Fit map').click();
  const normalRoot = await centerOf(stack), normalChild = await centerOf(child);
  await drag(stack, { x: normalRoot.x + 6, y: normalRoot.y + 44 });
  await page.mouse.up();
  const dy = (await centerOf(stack)).y - normalRoot.y;
  expect(dy).toBeGreaterThan(30);
  expect(Math.abs((await centerOf(child)).y - normalChild.y - dy)).toBeLessThan(2);
});

test('topic text keeps its proportions throughout zoom in and out', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  // Check the composed text transform, including the card and the camera.
  // A computed font-size alone misses stretching on an ancestor.
  await page.evaluate(() => {
    // The first animationstart event may arrive after a busy first paint.
    // Start observing when React Flow installs the class instead.
    let active: Element | null = null;
    const observer = new MutationObserver(() => {
      const card = document.querySelector('.react-flow__node.branch-focus[data-id]');
      if (!card || card === active) return;
      active = card;
      const frames: { ratio: number; size: number }[] = [];
      function sample() {
        if (!card?.isConnected || !card.classList.contains('branch-focus')) {
          active = null;
          document.body.dataset.textScale = JSON.stringify(frames);
          return;
        }
        const label = card.querySelector('.topic-copy > :first-child')!;
        let matrix = new DOMMatrix();
        let size = parseFloat(getComputedStyle(label).fontSize);
        for (let el: Element | null = label; el; el = el.parentElement) {
          // Isolate title resizing from intentional camera magnification.
          if (el.matches('.react-flow__viewport')) size *= Math.hypot(matrix.c, matrix.d);
          const transform = getComputedStyle(el).transform;
          if (transform !== 'none') matrix = new DOMMatrix(transform).multiply(matrix);
          if (el.matches('.react-flow__viewport')) break;
        }
        frames.push({ ratio: Math.hypot(matrix.a, matrix.b) / Math.hypot(matrix.c, matrix.d), size });
        requestAnimationFrame(sample);
      }
      sample();
    });
    observer.observe(document.querySelector('.react-flow__nodes')!, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
  });
  const check = async (id: string, enter: boolean) => {
    const direction = (enter ? 'enter ' : 'leave ') + id;
    const label = topic(page, id).locator('.topic-copy > :first-child');
    const fontSize = () => label.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    const before = await fontSize();
    await (enter ? topic(page, id) : button(page, '← Back')).click();
    if (id === 'stack' && !enter) {
      await page.locator('.branch-focus[data-id="stack"]').waitFor({ state: 'attached' });
      await page.screenshot({ path: info.outputPath('returning-topic.png') });
    }
    await expect(page.locator('body')).toHaveAttribute('data-text-scale', /.+/);
    const frames: { ratio: number; size: number }[] = JSON.parse((await page.locator('body').getAttribute('data-text-scale'))!);
    expect(frames.length).toBeGreaterThan(1);
    expect(Math.max(...frames.map(f => Math.abs(f.ratio - 1))), direction).toBeLessThan(.01);
    const after = await fontSize();
    const sizes = [before, ...frames.map(f => f.size), after];
    const travel = sizes.slice(1).reduce((sum, size, i) => sum + Math.abs(size - sizes[i]), 0);
    expect(travel, direction + ' must not overshoot or reverse').toBeLessThanOrEqual(Math.abs(after - before) + .1);
    if (Math.abs(after - before) > .5)
      expect(frames.some(f => Math.abs(f.size - before) > .1 && Math.abs(f.size - after) > .1), direction).toBe(true);
    await page.evaluate(() => { delete document.body.dataset.textScale; });
  };
  await check('project', true);
  await check('project', false);
  await check('stack', true);
  await check('stack-openai', true);
  await check('stack-openai', false);
  await check('stack', false);
});

test('branch transition keeps the clicked topic anchored while the camera zooms', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  const stack = topic(page, 'stack');
  await expect(stack).toBeVisible();
  // The initial fit can still be moving when the first topic becomes visible.
  // Begin sampling the click only after the overview has settled.
  await page.waitForFunction(() => {
    const viewport = document.querySelector<HTMLElement>('.react-flow__viewport')!;
    const view = getComputedStyle(viewport).transform;
    if (view !== viewport.dataset.lastView) {
      viewport.dataset.lastView = view;
      viewport.dataset.stillSince = String(performance.now());
    }
    return performance.now() - Number(viewport.dataset.stillSince) >= 100;
  });
  const worldCenter = () => stack.evaluate(el => {
    const pos = new DOMMatrix(getComputedStyle(el).transform);
    return { x: pos.e + (el as HTMLElement).offsetWidth / 2, y: pos.f + (el as HTMLElement).offsetHeight / 2 };
  });
  const start = await worldCenter();
  await stack.evaluate(el => {
    const viewport = document.querySelector('.react-flow__viewport')!;
    const measure = () => {
      const m = new DOMMatrix(getComputedStyle(viewport).transform);
      const opacity = (selector: string) => {
        const node = viewport.querySelector('.react-flow__node' + selector);
        return node ? Number(getComputedStyle(node).opacity) : -1;
      };
      return { x: m.e, y: m.f, zoom: m.a, outgoing: opacity('.branch-leaving'), incoming: opacity('.branch-arriving:not(.branch-leaving)') };
    };
    const frames = [measure()];
    const record = () => {
      frames.push(measure());
      if (el.classList.contains('is-focus')) {
        viewport.setAttribute('data-camera-samples', JSON.stringify(frames));
      }
      if (performance.now() - start < 2200) requestAnimationFrame(record);
    };
    const start = performance.now();
    requestAnimationFrame(record);
  });
  await stack.click();
  await expect(stack).toHaveClass(/is-focus/);
  await page.waitForTimeout(700);
  const frames = JSON.parse((await page.locator('.react-flow__viewport').getAttribute('data-camera-samples'))!) as { x:number; y:number; zoom:number; incoming:number; outgoing:number }[];
  expect(frames.some(f => f.zoom !== frames[0].zoom && f.incoming > .1 && f.incoming < .9 &&
    f.outgoing > .1 && f.outgoing < .9), 'Other branches and children crossfade during the camera flight').toBe(true);
  for (const axis of ['x','y','zoom'] as const) {
    const values = frames.map(f => f[axis]);
    const distance = Math.abs(values[0] - values.at(-1)!);
    const travel = values.slice(1).reduce((n, v, i) => n + Math.abs(v - values[i]), 0);
    expect(travel, 'Camera should not reverse or reset on ' + axis).toBeLessThanOrEqual(distance + .05);
  }
  expect(new Set(frames.map(f => f.zoom)).size).toBeGreaterThan(3);
  await expect(page.locator('.branch-leaving')).toHaveCount(0);
  await expect(page.locator('.branch-arriving')).toHaveCount(0);
  await expect.poll(async () => {
    const end = await worldCenter();
    return Math.hypot(end.x - start.x, end.y - start.y);
  }, { message: 'Focusing must preserve the world-space center of the clicked topic' }).toBeLessThan(2);
  // Descendants are already rendered in a focused branch. Their entry
  // animation must start again when one becomes the new branch root.
  await page.evaluate(() => {
    document.addEventListener('animationstart', event => {
      if (event.animationName === 'branch-crossfade' &&
        (event.target as Element).matches('.react-flow__node[data-id="openai-whisper"]'))
        document.body.dataset.nestedFade = 'yes';
    });
  });
  await topic(page, 'stack-openai').click();
  await expect(page.locator('body')).toHaveAttribute('data-nested-fade', 'yes');
});

test('returning from branches and switching overview modes crossfades both layouts', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  const settle = async () => {
    await expect(page.locator('.previous-map, .branch-arriving')).toHaveCount(0);
  };
  async function crossfade(trigger: () => Promise<void>, incoming: string, outgoing: string) {
    await page.evaluate(({ incoming, outgoing }) => {
      const viewport = document.querySelector<HTMLElement>('.react-flow__viewport')!;
      const samples: number[][] = [];
      viewport.dataset.samples = '[]';
      delete viewport.dataset.fadeStops;
      const start = performance.now();
      function sample() {
        const old = viewport.querySelector('.previous-map');
        const next = viewport.querySelector('[data-id="' + incoming + '"].branch-arriving');
        const card = old?.querySelector<HTMLElement>('.react-flow__node');
        if (old && next && card && old.textContent?.includes(outgoing)) {
          const live = viewport.querySelector('.branch-focus[data-id]') ?? next;
          const layer = (el: Element) => Number.parseInt(getComputedStyle(el).zIndex) || 0;
          // A loaded machine can skip the entire middle of a 560ms animation.
          // Inspect the actual CSS effects at shared times, then restore the
          // original playheads before paint. Keep sampling the live camera.
          if (!viewport.dataset.fadeStops) {
            const fade = (el: Element, name: string) => el.getAnimations().find(a =>
              a instanceof CSSAnimation && a.animationName === name);
            const hide = fade(old, 'branch-depart'), show = fade(next, 'branch-crossfade');
            if (hide && show) {
              const original = [hide.currentTime, show.currentTime];
              try {
                viewport.dataset.fadeStops = JSON.stringify([0, 280, 550].map(time => {
                  hide.currentTime = show.currentTime = time;
                  return [Number(getComputedStyle(old).opacity), Number(getComputedStyle(next).opacity)];
                }));
              } finally {
                [hide.currentTime, show.currentTime] = original;
              }
            }
          }
          samples.push([Number(getComputedStyle(old).opacity), Number(getComputedStyle(next).opacity),
            new DOMMatrix(getComputedStyle(viewport).transform).a, card.offsetLeft, card.offsetTop,
            layer(old) - layer(live)]);
          viewport.dataset.samples = JSON.stringify(samples);
        }
        if ((old || !samples.length) && performance.now() - start < 3500) requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    }, { incoming, outgoing });
    await trigger();
    const viewport = page.locator('.react-flow__viewport');
    await expect(viewport).not.toHaveAttribute('data-samples', '[]');
    await settle();
    const frames = JSON.parse((await viewport.getAttribute('data-samples'))!) as number[][];
    expect(frames.every(([, , , x, y]) => x === 0 && y === 0)).toBe(true);
    expect(frames.every(frame => frame[5] < 0), 'Fading connectors stay behind live cards').toBe(true);
    if (incoming === 'project' && outgoing === 'React frontend') {
      expect(new Set(frames.map(frame => frame[2])).size).toBeGreaterThan(1);
    }
    const stops = JSON.parse((await viewport.getAttribute('data-fade-stops')) ?? '[]');
    expect(stops, incoming + ' crossfades with ' + outgoing).toHaveLength(3);
    for (const [i, opacity] of [1, .5, 0].entries()) {
      expect(stops[i][0]).toBeCloseTo(opacity, 2);
      expect(stops[i][1]).toBeCloseTo(1 - opacity, 2);
    }
    expect(frames.every(([a,b]) => Math.abs(a + b - 1) < .05)).toBe(true);
  }
  const stack = topic(page, 'stack'), detail = topic(page, 'stack-openai');
  await stack.click();
  await expect(stack).toHaveClass(/is-focus/);
  await settle();
  await detail.click();
  await expect(detail).toHaveClass(/is-focus/);
  await settle();
  await crossfade(() => button(page, '← Back').click(), 'stack', 'Whisper');
  await expect(stack).toHaveClass(/is-focus/);
  await crossfade(() => page.keyboard.press('Escape'), 'project', 'React frontend');
  await expect(detail).toHaveCount(0);
  await crossfade(() => button(page, 'Show all').click(), 'stack-react', 'Tech Stack');
  await crossfade(() => button(page, 'Big picture').click(), 'project', 'React frontend');
  await stack.click();
  await expect(stack).toHaveClass(/is-focus/);
  await settle();
  await crossfade(() => page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } }), 'project', 'React frontend');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await stack.click();
  await expect(stack).toHaveClass(/is-focus/);
  await button(page, '← Back').click();
  await expect(topic(page, 'project')).toBeVisible();
  expect(await page.locator('.previous-map, .branch-arriving, .branch-leaving').count()).toBe(0);
});

test('manual action items can be created before the first topic and edited', async ({ page }) => {
  await button(page, 'Actions').click();
  const section = page.getByRole('region', { name: 'Meeting action items' });
  await section.getByLabel('New action item').fill('Send minutes');
  await button(page, 'Add action item').click();
  await expect(section.getByRole('heading')).toHaveText('Meeting action items (1)');
  await section.getByText('Edit task').click();
  await section.getByLabel('Task text').fill('Send signed minutes');
  await section.getByText('Save task').click();
  await expect(section.getByRole('listitem')).toContainText('Send signed minutes');
  await section.getByText('Delete task').click();
  await expect(section.getByRole('heading')).toHaveText('Meeting action items (0)');
  await button(page,'Undo').click();
  await expect(section.getByRole('listitem')).toContainText('Send signed minutes');
  await page.keyboard.press('Control+z');
  await expect(section.getByRole('listitem')).toContainText('Send minutes');
  await page.keyboard.press('Control+z');
  await expect(section.getByRole('listitem')).toHaveCount(0);
  await page.keyboard.press('Control+y');
  await expect(section.getByRole('listitem')).toContainText('Send minutes');
  await button(page,'Redo').click();
  await expect(section.getByRole('listitem')).toContainText('Send signed minutes');
  await button(page,'Redo').click();
  await expect(section.getByRole('listitem')).toHaveCount(0);
});

test('every format keeps cards and unrelated edges clear in overview and Show all', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  for (const style of ['Tree', 'Linear', 'Bubble']) {
    await button(page, style).click();
    for (const full of [false, true]) {
      if (full) await button(page, 'Show all').click();
      await expect.poll(() => page.locator('.react-flow').evaluate((el, style) => {
        const cards = Array.from(el.querySelectorAll<HTMLElement>('.react-flow__node'), n => {
          const m = new DOMMatrix(n.style.transform);
          return { id: n.dataset.id, x: m.e, y: m.f, w: n.offsetWidth, h: n.offsetHeight };
        });
        for (const [i, a] of cards.entries()) {
          for (const b of cards.slice(i + 1)) {
            if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h)
              return [a.id, b.id].join(' overlaps ');
          }
        }
        const paths = el.querySelectorAll<SVGPathElement>('.react-flow__edge-path');
        if (paths.length !== cards.length - 1) return 'Missing edge';
        const segments: { x: number; y: number }[][] = [];
        for (const path of paths) {
          const points = (path.getAttribute('d') ?? '').split(/[ML]/).filter(Boolean).map(pair => {
            const [x,y] = pair.trim().split(/ +/).map(Number);
            return { x, y };
          });
          for (let i = 1; i < points.length; i++) {
            const [a,b] = points.slice(i - 1, i + 1);
            if (style !== 'Bubble' && Math.abs(a.x-b.x) > .01 && Math.abs(a.y-b.y) > .01)
              return 'Diagonal connector in ' + style;
            const side = (u: typeof a, v: typeof a, w: typeof a) =>
              (v.x-u.x)*(w.y-u.y) - (v.y-u.y)*(w.x-u.x);
            for (const [c,d] of segments) {
              if (side(a,b,c)*side(a,b,d) < -0.001 && side(c,d,a)*side(c,d,b) < -0.001)
                return 'Crossing at ' + path.id;
            }
          }
          points.slice(1).forEach((p, i) => segments.push([points[i], p]));
          const length = path.getTotalLength();
          const ends = [path.getPointAtLength(0), path.getPointAtLength(length)];
          for (const card of cards) {
            const inside = (p: DOMPoint) => p.x > card.x && p.x < card.x + card.w && p.y > card.y && p.y < card.y + card.h;
            if (ends.some(inside)) continue;
            for (let d = 0; d < length; d += 5) if (inside(path.getPointAtLength(d))) return card.id + ' intersects ' + path.id;
          }
        }
        return 'clear';
      }, style), { message: style + (full ? ' Show all' : ' overview') }).toBe('clear');
      if (full) await button(page, 'Big picture').click();
    }
  }
});

test('refused edits identify the topic and preserve its title', async ({ page }) => {
  await loadSample(page);
  await button(page, 'Edit').click();
  await topic(page, 'stack').dblclick();
  await page.locator('.edit-panel').getByLabel('Title', { exact: true }).fill('   ');
  await page.locator('.edit-panel').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(topic(page, 'stack')).toHaveClass(/edit-failed/);
  await expect(page.locator('.edit-error')).toContainText('empty');
  await expect(topic(page, 'stack')).toContainText('Tech Stack');
});

test('bubble orbit preserves radius and siblings, and edges follow root dragging', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Fullscreen').click();
  await button(page, 'Bubble').click();
  const root = topic(page, 'project'), stack = topic(page, 'stack'), fixed = topic(page, 'data');
  await expect(root).toBeVisible();
  const parent = await centerOf(root), start = await centerOf(stack), other = await centerOf(fixed);
  const dx = start.x - parent.x, dy = start.y - parent.y;
  const angle = .16;
  const goal = { x: parent.x + dx*Math.cos(angle)-dy*Math.sin(angle), y: parent.y+dx*Math.sin(angle)+dy*Math.cos(angle) };
  await page.mouse.move(start.x, start.y);
  // Start the quick orbit gesture after the hover preview has rendered.
  await expect(topic(page, 'stack-react')).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(goal.x, goal.y, { steps: 3 });
  await page.mouse.up();
  const finish = await centerOf(stack), fixedEnd = await centerOf(fixed);
  expect(Math.hypot(finish.x-goal.x, finish.y-goal.y), JSON.stringify({ parent, start, goal, finish })).toBeLessThan(3);
  expect(Math.hypot(fixedEnd.x-other.x, fixedEnd.y-other.y)).toBeLessThan(1);
  await page.mouse.move(parent.x, parent.y);
  await page.mouse.down();
  await page.mouse.move(parent.x + 24, parent.y + 18, { steps: 4 });
  const edge = page.locator('.react-flow__edge-path').filter({ visible: true }).first();
  const endpoints = await edge.evaluate(el => {
    const path = el as SVGPathElement, matrix = path.getScreenCTM()!;
    return [0, path.getTotalLength()].map(d => {
      const p = path.getPointAtLength(d).matrixTransform(matrix);
      return { x: p.x, y: p.y };
    });
  });
  const rootDrag = await centerOf(root);
  expect(Math.hypot(rootDrag.x-parent.x, rootDrag.y-parent.y)).toBeGreaterThan(12);
  expect(Math.hypot(rootDrag.x-endpoints[0].x, rootDrag.y-endpoints[0].y)).toBeLessThan(1.5);
  await page.mouse.up();
  await stack.click();
  await expect(stack).toHaveClass(/is-focus/);
  await page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } });
  await expect(root).toBeVisible();
});

test('a cross-parent insertion adopts the highlighted slot in Show all', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Fullscreen').click();
  await button(page, 'Show all').click();
  await button(page, 'Edit').click();
  const moved = topic(page, 'stack-flow'), target = topic(page, 'data-output');
  const from = await centerOf(moved), to = (await target.boundingBox())!;
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width/2, to.y + 1, { steps: 12 });
  await expect(page.locator('.map-insert-marker')).toBeVisible();
  await page.mouse.up();
  await moved.dblclick();
  await expect(page.getByLabel('Move to', { exact: true })).toHaveValue('data');
});

for (const preference of ['system', 'workspace']) test('reduced motion fits the focused branch before its first visible frame — ' + preference, async ({ page }) => {
  if (preference === 'system') await page.emulateMedia({ reducedMotion: 'reduce' });
  else {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.locator('.accessibility-tools summary').click();
    await page.getByRole('checkbox', { name: 'Reduce motion' }).check();
    await page.locator('.accessibility-tools summary').click();
  }
  await loadSample(page);
  const stack = topic(page, 'stack');
  await expect(stack).toBeVisible();
  const frames = await stack.evaluate(async el => {
    (el as HTMLElement).click();
    const frames: string[] = [];
    for (let i = 0; i < 12; i++) {
      await new Promise(requestAnimationFrame);
      if (document.querySelector('.is-focus')) frames.push(getComputedStyle(document.querySelector('.react-flow__viewport')!).transform);
    }
    return frames;
  });
  expect(frames.length).toBeGreaterThan(3);
  expect([...new Set(frames)], 'Camera transforms after focus').toHaveLength(1);
});

test('the five-level limit highlights the parent and leaves its branch intact', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Fullscreen').click();
  await button(page, 'Show all').click();
  await button(page, 'Edit').click();
  await topic(page, 'openai-gpt').dblclick();
  const editor = page.locator('.edit-panel');
  await editor.getByLabel(/Add a topic inside/).fill('Level five');
  await editor.getByRole('button', { name: 'Add', exact: true }).click();
  await button(page, 'Close').click();
  const fifth = page.locator('.react-flow__node').filter({ hasText: 'Level five' });
  await fifth.dblclick();
  await editor.getByLabel(/Add a topic inside/).fill('Too deep');
  await editor.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(fifth).toHaveClass(/edit-failed/);
  await expect(page.locator('.edit-error')).toContainText('5 levels');
  await expect(page.locator('.react-flow__node').filter({ hasText: 'Too deep' })).toHaveCount(0);
});

test('dragging one tree onto another keeps the stationary tree in place', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Fullscreen').click();
  await button(page, 'Bubble').click();
  page.once('dialog', dialog => dialog.accept('Independent'));
  await button(page, 'New tree').click();
  const moving = page.locator('.react-flow__node').filter({ hasText: 'Independent' });
  await expect(moving).toBeVisible();
  await button(page, 'Fit map').click();
  const fixed = topic(page, 'project');
  const start = await centerOf(moving), target = await centerOf(fixed);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(target.x, target.y, { steps: 12 });
  await page.mouse.up();
  const end = await centerOf(moving), still = await centerOf(fixed);
  expect(Math.hypot(still.x-target.x, still.y-target.y)).toBeLessThan(1);
  expect(Math.hypot(end.x-target.x,end.y-target.y)).toBeLessThan(Math.hypot(start.x-target.x,start.y-target.y));
  const overlaps = await moving.evaluate(el => {
    const a = el.getBoundingClientRect();
    return Array.from(document.querySelectorAll('.react-flow__node')).filter(n => n !== el).some(n => {
      const b = n.getBoundingClientRect();
      return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y;
    });
  });
  expect(overlaps).toBe(false);
});

test('Show all emphasizes the first two levels and keeps bubble descendants near their parent', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  const root = topic(page, 'project'), first = topic(page, 'stack'), second = topic(page, 'stack-openai');
  const overview = [await fontSize(root), await fontSize(first)];
  await button(page, 'Show all').click();
  expect(await fontSize(root)).toBeGreaterThan(overview[0]);
  expect(await fontSize(first)).toBeGreaterThan(overview[1]);
  const widths = await Promise.all([root, first, second].map(node => node.evaluate(el => (el as HTMLElement).offsetWidth)));
  expect(widths[0]).toBeGreaterThan(widths[1]);
  expect(widths[1]).toBeGreaterThan(widths[2]);
  await button(page, 'Bubble').click();
  const [r, p, c] = await Promise.all([root, first, second].map(centerOf));
  expect(Math.hypot(c.x-p.x, c.y-p.y)).toBeLessThan(Math.hypot(p.x-r.x, p.y-r.y));
});

test('a root previews a merge across the collision boundary and carries its branch on release', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Fullscreen').click();
  page.once('dialog', dialog => dialog.accept('Destination'));
  await button(page, 'New tree').click();
  await button(page, 'Edit').click();
  await button(page, 'Fit map').click();
  const moving = topic(page, 'project');
  const destination = page.locator('.react-flow__node').filter({ hasText: /^Destination$/ });
  const from = await centerOf(moving), to = await centerOf(destination);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await expect(destination).toHaveClass(/drop-target/);
  await expect(moving).toHaveClass(/shape-main/);
  await page.mouse.up();
  await expect(moving).toHaveClass(/shape-point/);
  await button(page, 'Show all').click();
  await expect(topic(page, 'openai-gpt')).toBeVisible();
  await moving.dblclick();
  await expect(page.getByLabel('Move to', { exact: true }).locator('option:checked')).toHaveText('Destination');
});

test('merging a root into a non-root topic preserves its descendants and enforces the depth limit', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Fullscreen').click();
  page.once('dialog', dialog => dialog.accept('Delivery'));
  await button(page, 'New tree').click();
  await button(page, 'Edit').click();
  const newRoot = page.locator('.react-flow__node').filter({ hasText: /^Delivery$/ });
  const deliveryId = (await newRoot.getAttribute('data-id'))!;
  const delivery = topic(page, deliveryId);
  await delivery.dblclick();
  const editor = page.locator('.edit-panel');
  await editor.getByLabel(/Add a topic inside/).fill('Handoff');
  await editor.getByRole('button', { name: 'Add', exact: true }).click();
  await button(page, 'Close').click();
  const handoffId = (await page.locator('.react-flow__node').filter({ hasText: /^Handoff$/ }).getAttribute('data-id'))!;

  async function merge(from: Locator, into: Locator) {
    await button(page, 'Fit map').click();
    const a = await centerOf(from), b = await centerOf(into);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await expect(into).toHaveClass(/drop-target/);
    await page.mouse.up();
  }

  const project = topic(page, 'project');
  await merge(project, topic(page, handoffId));
  await expect(project).toHaveClass(/edit-failed/);
  await expect(page.locator('.edit-error')).toContainText('5 levels');
  await expect(page.locator('.shape-main')).toHaveCount(2);

  await merge(delivery, topic(page, 'stack'));
  await expect(page.locator('.shape-main')).toHaveCount(1);
  await button(page, 'Show destination').click();
  await delivery.dblclick();
  await expect(page.getByLabel('Move to', { exact: true })).toHaveValue('stack');
  await button(page, 'Close').click();
  await topic(page, handoffId).dblclick();
  await expect(page.getByLabel('Move to', { exact: true })).toHaveValue(deliveryId);
});

test('an open topic editor protects newer wording and offers a reload', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Edit').click();
  await topic(page, 'stack').dblclick();
  const editor = page.locator('.edit-panel');
  const title = editor.getByLabel('Title', { exact: true });
  await title.fill('My unsaved draft');
  await page.locator('.accessibility-tools summary').click();
  await page.locator('.enable-outline').check();
  await page.locator('.accessibility-tools summary').click();
  const outline = page.locator('#help-outline');
  await button(page, 'Outline').click();
  await outline.locator(':scope > summary').click();
  await outline.getByText('Edit Tech Stack', { exact: true }).click();
  const other = outline.locator('details[open] form').first();
  await other.getByLabel('Title', { exact: true }).fill('New shared title');
  await other.getByRole('button', { name: 'Save topic' }).click();
  await button(page, 'Outline').click();
  await expect(editor.getByRole('alert')).toContainText('New shared title');
  await expect(title).toHaveValue('My unsaved draft');
  await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await button(page, 'Reload latest topic').press('Enter');
  await expect(title).toHaveValue('New shared title');
  await title.fill('Reviewed title');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(topic(page, 'stack')).toContainText('Reviewed title');
  await expect(editor.getByRole('alert')).toHaveCount(0);
});

test('map shortcuts follow the buttons and protect typing and browser commands', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  const press = (key: string) => page.keyboard.press(key);
  const stack = topic(page, 'stack');
  await expect(stack).toBeVisible();
  for (const [key, style] of [['3','Bubble'], ['2','Linear'], ['1','Tree']]) {
    await press(key);
    await expect(button(page, style)).toHaveAttribute('aria-pressed', 'true');
  }
  await press('a');
  await expect(topic(page, 'openai-gpt')).toBeVisible();
  await press('a');
  await expect(topic(page, 'openai-gpt')).toHaveCount(0);
  await press('f');
  const zoom = () => page.locator('.react-flow__viewport').evaluate(el => new DOMMatrix(getComputedStyle(el).transform).a);
  const fitted = await zoom();
  await press('+');
  await expect.poll(zoom).toBeGreaterThan(fitted);
  await press('-');
  await expect.poll(zoom).toBeCloseTo(fitted, 3);
  await press('=');
  await expect.poll(zoom).toBeGreaterThan(fitted);
  await press('f');
  await expect.poll(zoom).toBeCloseTo(fitted, 3);
  await stack.click();
  await expect(stack).toHaveClass(/is-focus/);
  await press('Escape');
  await expect(topic(page, 'project')).toBeVisible();
  await press('e');
  await stack.dblclick();
  const editor = page.locator('.edit-panel');
  const title = editor.getByLabel('Title', { exact: true });
  await title.fill('');
  await title.pressSequentially('efa123=+-?RS');
  await expect(title).toHaveValue('efa123=+-?RS');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, 'Tree')).toHaveAttribute('aria-pressed', 'true');
  await title.press('Control+Enter');
  await expect(stack).toContainText('efa123=+-?RS');
  await editor.getByRole('button', { name: 'Save', exact: true }).focus();
  await press('Escape');
  await expect(editor).toHaveCount(0);
  await press('e');
  await expect(button(page, 'Edit')).toBeVisible();
  await button(page, 'Actions').click();
  const input = page.getByLabel('New action item');
  await input.pressSequentially('efa123=+-?RS');
  await input.press('Control+Enter');
  await expect(input).toHaveValue('efa123=+-?RS');
  await expect(button(page, 'Edit')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => ['f','r','s','=','+','-','1'].every(key =>
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true, cancelable: true }))
  ))).toBe(true);
});

test('shortcut preferences reject duplicates, persist, disable and reset', async ({ page }) => {
  await loadSample(page);
  await page.keyboard.press('?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  const change = dialog.getByRole('button', { name: /Change Toggle Edit mode/ });
  await change.click();
  await page.keyboard.press('a');
  await expect(dialog.getByRole('status')).toContainText('already assigned');
  await page.keyboard.press('k');
  await expect(change).toHaveText('K');
  await dialog.getByRole('button', { name: 'Disable Show all / Big picture shortcut' }).click();
  await dialog.getByRole('button', { name: /Change Save topic/ }).click();
  await page.keyboard.press('Control+Shift+Enter');
  await expect(dialog.getByRole('button', { name: /Change Save topic/ })).toHaveText('Ctrl+Shift+Enter');
  await page.keyboard.press('Escape');
  await page.reload();
  await loadSample(page);
  await page.keyboard.press('e');
  await page.keyboard.press('a');
  await expect(button(page, 'Edit')).toBeVisible();
  await expect(button(page, 'Show all')).toBeVisible();
  await page.keyboard.press('k');
  await expect(button(page, 'Done editing')).toBeVisible();
  await topic(page, 'stack').dblclick();
  const title = page.locator('#edit-node-title');
  await title.fill('Custom save');
  await title.press('Control+Enter');
  await expect(topic(page, 'stack')).toContainText('Tech Stack');
  await title.press('Control+Shift+Enter');
  await expect(topic(page, 'stack')).toContainText('Custom save');
  await page.locator('.accessibility-tools summary').click();
  await button(page, 'Keyboard shortcuts').click();
  await dialog.getByText('Restore default shortcuts').click();
  await expect(change).toHaveText('E');
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await dialog.getByText('Close', { exact: true }).click();
  await page.keyboard.press('e');
  await expect(button(page, 'Edit')).toBeVisible();
});

test('connector pulses follow sample audio across layouts and respect motion settings', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  const active = page.locator('.react-flow__edge-path[data-pulse]');
  const extras = page.locator('.live-extras summary');
  const settings = page.locator('#help-accessibility summary');
  const toggle = page.getByLabel('Audio pulses on map connectors');
  await extras.click();
  const audio = page.locator('.sample-audio audio');
  await expect(audio).toBeVisible();
  await audio.press('Space');
  await expect(audio).toHaveJSProperty('paused', false);
  await expect(audio).toHaveJSProperty('muted', false);
  await extras.click();
  for (const style of ['Tree', 'Linear', 'Bubble']) {
    await button(page, style).click();
    await expect.poll(() => active.evaluateAll(lines => lines.some(line =>
      (line.getAttribute('d')?.split(' L').length ?? 0) > 10))).toBe(true);
    await expect.poll(() => active.evaluateAll(lines => lines.some(line =>
      line.getAttribute('d')?.includes('NaN')))).toBe(false);
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(active).toHaveCount(0);
  await settings.click();
  await page.getByLabel('Reduce motion', { exact: true }).check();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForTimeout(800);
  await expect(active).toHaveCount(0);
  await page.getByLabel('Reduce motion', { exact: true }).uncheck();
  await expect(active.first()).toBeAttached();
  await toggle.press('Space');
  await expect(toggle).not.toBeChecked();
  await expect(active).toHaveCount(0);
  await toggle.press('Space');
  await expect(active.first()).toBeAttached();
  await settings.click();
  await extras.click();
  await audio.evaluate((el: HTMLAudioElement) => { el.currentTime = 4; });
  await expect.poll(() => audio.evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(4);
  await expect(active.first()).toBeAttached();
  await audio.press('Space');
  await expect(audio).toHaveJSProperty('paused', true);
  await expect(active).toHaveCount(0);
  await extras.click();
  await settings.click();
  await toggle.uncheck();
  await page.reload();
  await settings.click();
  await expect(toggle).not.toBeChecked();
});

async function installTestMicrophone(page: Page) {
  await page.evaluate(() => {
    const track = { stop() {}, addEventListener() {} };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => stream } });
    Object.assign(window, {
      AudioContext: class {
        state = 'running';
        audioWorklet = { addModule: async () => {} };
        resume() {}
        close() { return Promise.resolve(); }
        createAnalyser() { return { fftSize: 32, getByteTimeDomainData: (data: Uint8Array) => data.fill(document.body.hasAttribute('data-muted') ? 128 : 160) }; }
        createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      },
      AudioWorkletNode: class {
        port = { onmessage: null as null | ((event: { data: { type: string } }) => void), close() {},
          postMessage: () => this.port.onmessage?.({ data: { type: 'stopped' } }) };
        connect() {
          window.addEventListener('test-audio', () => {
            for (const startSample of [0, 16000]) {
              const data = { type: 'chunk', startSample, samples: new Float32Array(16000), sampleRate: 16000 };
              this.port.onmessage?.({ data });
            }
          }, { once: true });
        }
        disconnect() {}
      }
    });
  });
}

test('Ollama recording shows a provisional node before refinement and waits to summarize', async ({ page }) => {
  const text = 'The launch is on Friday.';
  const choice = { provider: 'ollama', model: 'qwen3:0.6b', incremental: false };
  await page.addInitScript(c => localStorage.setItem('micaws.liveAI.v1', JSON.stringify(c)), choice);
  let release!: (id: string) => void;
  const gate = new Promise<string>(resolve => { release = resolve; });
  let uploads = 0, summaries = 0;
  await page.route('**/api/transcribe', route => route.fulfill({ json: uploads++ ? [] :
    [{ start: 0, end: 1, speaker: null, language: 'en', text }] }));
  await page.route('**/api/ai', async route => {
    const body = route.request().postDataJSON();
    if (body.action === 'status') return route.fulfill({ json: {
      ...choice, gemini: false, ollama: 'connected', models: [choice.model], localEndpoint: true,
    } });
    expect(body.choice).toEqual(choice);
    if (body.action === 'process') {
      expect(body.input.liveAppend).toBe(true);
      expect(body.input.previousState.nodes).toHaveLength(0);
      const id = await gate;
      return route.fulfill({ json: { nodes: [{ id, label: 'Launch', summary: text, importance: 5, parentId: null }],
        edges: [], actionItems: [] } });
    }
    expect(body.action).toBe('summary');
    expect(body.input.state.nodes[0].label).toBe('Launch');
    summaries++;
    return route.fulfill({ json: { overview: text, keyPoints: [], nextTime: [] } });
  });
  await page.reload();
  await installTestMicrophone(page);
  await button(page, 'Start Recording').click();
  const stop = button(page, 'Stop & Process Stream');
  await expect(stop).toBeEnabled();
  await page.evaluate(() => window.dispatchEvent(new Event('test-audio')));
  const status = page.locator('#help-session');
  await expect(status).toContainText('Refining transcript topics');
  const card = page.locator('.react-flow__nodes .react-flow__node');
  await expect(card).toContainText('Friday');
  const id = (await card.getAttribute('data-id'))!;
  await expect(stop).toBeInViewport();
  await stop.click();
  expect(summaries).toBe(0);
  release(id);
  await expect(status).toContainText('Summary ready');
  expect(summaries).toBe(1);
  await expect(card).toHaveCount(1);
  await expect(topic(page, id)).toContainText('Launch');
});

test('recording progress tracks queue age, map generation and summary after stop', async ({ page }, testInfo) => {
  await installTestMicrophone(page);
  function gate() {
    let release!: () => void;
    const promise = new Promise<void>(resolve => { release = resolve; });
    return { promise, resolve: release };
  }
  const audio = gate(), map = gate(), summary = gate();
  let sent = 0;
  await page.route('**/api/transcribe', async route => {
    await audio.promise;
    await route.fulfill({ json: sent++ ? [] : [{ start: 0, end: 1, text: 'Revisar el proyecto.', speaker: null, language: 'es' }] });
  });
  await page.route('**/api/process', async route => {
    await map.promise;
    expect(route.request().postDataJSON()).toMatchObject({ nonEnglishSpeech: true, outputLanguage: 'English' });
    await route.fulfill({ json: mockMeeting });
  });
  await page.route('**/api/summary', async route => {
    await summary.promise;
    expect(route.request().postDataJSON()).toMatchObject({ nonEnglishSpeech: true, outputLanguage: 'English' });
    await route.fulfill({ json: { overview: 'Review the project.', keyPoints: [], nextTime: [] } });
  });
  await button(page, 'Start Recording').click();
  const stop = button(page, 'Stop & Process Stream'), status = page.locator('#help-session');
  await expect(stop).toBeEnabled();
  await page.evaluate(() => { window.dispatchEvent(new Event('test-audio')); });
  await expect(status).toContainText(/2 chunks · oldest [1-9]\d*s/);
  await page.locator('.live-session').screenshot({ path: testInfo.outputPath('queue.png') });
  await expect(stop).toBeInViewport();
  await stop.click();
  await expect(status).toContainText('2 chunks');
  await expect(status).toBeInViewport();
  audio.resolve();
  await expect(status).toHaveText(/^Updating map · \d+s$/);
  map.resolve();
  await expect(status).toHaveText(/Writing summary · \d+s/);
  summary.resolve();
  await expect(status).toHaveText('Summary ready');
  await expect(status.getByRole('timer')).toHaveCount(0);
});

test('recording shortcuts respect microphone state and never capture while typing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  const extras = page.locator('.live-extras summary');
  await extras.click();
  const player = await page.locator('.sample-audio audio').elementHandle();
  await player!.press('Space');
  await expect(page.locator('[data-pulse]').first()).toBeAttached();
  await extras.click();
  await installTestMicrophone(page);
  const start = button(page, 'Start Recording'), stop = button(page, 'Stop & Process Stream');
  await page.evaluate(() => document.body.setAttribute('data-muted', ''));
  await button(page, 'Actions').click();
  const input = page.getByLabel('New action item');
  await input.press('Shift+r');
  await expect(start).toBeEnabled();
  await start.focus();
  await page.keyboard.press('Shift+r');
  await expect(stop).toBeEnabled();
  expect(await player!.evaluate(el => (el as HTMLAudioElement).paused)).toBe(true);
  await expect(page.getByLabel('Microphone level')).toHaveJSProperty('value', 0);
  await expect(page.locator('[data-pulse]')).toHaveCount(0);
  await page.evaluate(() => document.body.removeAttribute('data-muted'));
  await expect(page.locator('[data-pulse]').first()).toBeAttached();
  await expect(page.getByLabel('Microphone level')).toHaveJSProperty('value', 0.25);
  await expect(page.locator('.capture-meter time')).not.toHaveText('00:00');
  await input.press('Shift+s');
  await expect(stop).toBeEnabled();
  await button(page, 'Map only').click();
  await expect(stop).toBeInViewport();
  await stop.focus();
  await page.keyboard.press('Shift+s');
  await expect(page.locator('[data-pulse]')).toHaveCount(0);
  await expect(page.locator('.capture-meter')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(start).toBeEnabled();
  await expect(stop).toBeDisabled();
});

async function openSaved(page: Page, role: 'viewer' | 'editor', state = mockMeeting) {
  const id = '6692f265-367e-45eb-86f9-3565022835fd';
  const meeting = { ...newMeeting({ id, title: 'Shortcut review', series: 'Test' }), state };
  await page.route('**/workspace', route => route.fulfill({ path: files.get('/')! }));
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/config')) return route.fulfill({ json: { provider: 'mock', demo: true, embedOrigins: [] } });
    if (path.endsWith('/demo-session')) return route.fulfill({ json: { token: 'test' } });
    if (path.endsWith('/session')) return route.fulfill({ json: { role, meetingId: id, org: 'test' } });
    if (path.endsWith('/recovery-key')) return route.fulfill({ json: { key: Buffer.alloc(32).toString('base64') } });
    if (path.endsWith(id)) return route.fulfill({ json: meeting });
    await route.abort();
  });
  await page.goto(origin + '/workspace');
  await button(page, 'Open sample workspace').click();
  await expect(topic(page, 'stack')).toBeVisible();
}

test('saved editor supports direct editing and proportional transcript resizing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openSaved(page,'editor');
  const first = await cameraView(page);
  const area = page.locator('.react-flow');
  const start = (await area.boundingBox())!;
  await button(page,'Hide transcript').click();
  const wide = (await area.boundingBox())!;
  await expect.poll(async () => (await cameraView(page)).zoom).toBeCloseTo(first.zoom * wide.width / start.width, 2);
  await button(page,'Show transcript').click();
  await expect.poll(async () => (await cameraView(page)).zoom).toBeCloseTo(first.zoom, 2);
  await topic(page,'stack').dblclick();
  await expect(page.locator('#edit-node-title')).toHaveValue('Tech Stack');
  await button(page,'Close').click();
  await expect(button(page,'Edit')).toBeVisible();
});

test('saved viewer shortcuts respect read-only access, search and custom preferences', async ({ page }) => {
  await page.keyboard.press('?');
  await page.getByRole('button', { name: /Change Bubble view shortcut/ }).click();
  await page.keyboard.press('b');
  await page.keyboard.press('Escape');
  await openSaved(page,'viewer');
  await topic(page,'stack').dblclick();
  await page.keyboard.press('Backspace');
  await expect(page.locator('.delete-topic-dialog[open]')).toHaveCount(0);
  await expect(page.locator('#edit-node-title')).toHaveCount(0);
  await expect(button(page,'Edit')).toHaveCount(0);
  await page.keyboard.press('b');
  await expect(button(page, 'Bubble')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('e');
  await expect(button(page, 'Done editing')).toHaveCount(0);
  const search = page.getByLabel('Find something in this meeting');
  await search.pressSequentially('a1ef?RS');
  await expect(search).toHaveValue('a1ef?RS');
  await expect(button(page, 'Bubble')).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Show all')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a wide preview fits a narrow overview without recentering', async ({page}) => {
  await page.emulateMedia({ reducedMotion:'reduce' });
  const children = Array.from({length:5}, (_, i) => ({
    ...mockMeeting.nodes.find(n => n.id === 'stack-react')!, id:'child'+i, label:'Topic '+i,
  }));
  const nodes = [...mockMeeting.nodes.filter(n => ['project','stack'].includes(n.id)), ...children];
  const edges = nodes.filter(n => n.parentId).map(n => ({id:n.parentId+'-'+n.id,source:n.parentId!,target:n.id}));
  await openSaved(page,'viewer',{nodes,edges,actionItems:[]});
  await button(page,'Fit map').click();
  await topic(page,'stack').scrollIntoViewIfNeeded();
  const before = await cameraView(page);
  await topic(page,'stack').hover();
  for (const id of ['child0','child4']) await expect(topic(page,id)).toBeInViewport({ratio:.95});
  expect(await cameraView(page)).toEqual(before);
});

test('a customized delete key replaces Backspace and respects Cancel', async ({page}) => {
  await page.emulateMedia({ reducedMotion:'reduce' });
  await page.keyboard.press('?');
  await page.getByRole('button',{name:/Change Delete selected topic shortcut/}).click();
  await page.keyboard.press('k');
  await page.keyboard.press('Escape');
  await loadSample(page);
  await topic(page,'stack').click();
  await expect(topic(page,'stack')).toHaveClass(/is-focus/);
  await page.keyboard.press('Backspace');
  await expect(page.locator('.delete-topic-dialog[open]')).toHaveCount(0);
  await page.keyboard.press('k');
  await expect(page.getByRole('dialog',{name:/Delete “Tech Stack”/})).toBeVisible();
  await button(page,'Cancel').click();
  await expect(topic(page,'stack')).toBeVisible();
});

test('shortcut labels, popup hints and disabled custom keys survive a reload', async ({ page }) => {
  const open = () => page.keyboard.press('Shift+Slash');
  await open();
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  const hint = dialog.locator('.workspace-button-hint');
  const change = dialog.getByRole('button', { name: /Change Toggle Edit mode/ });
  const disable = dialog.getByRole('button', { name: /Disable Toggle Edit mode/ });
  const enable = dialog.getByRole('button', { name: /Enable Toggle Edit mode/ });
  await expect(dialog.getByText('Shift + / (?)', { exact: true })).toBeVisible();
  await expect(dialog.getByText('= or +', { exact: true })).toBeVisible();
  for (const row of await dialog.locator('.shortcut-row').all()) {
    const tops = await row.locator('button').evaluateAll(buttons =>
      buttons.map(button => button.getBoundingClientRect().top));
    expect(Math.abs(tops[0] - tops[1])).toBeLessThan(2);
  }
  await disable.hover();
  await expect(hint).toBeVisible();
  await expect(hint).toContainText('Stop this shortcut');
  await change.focus();
  await expect(hint).toContainText('Press a new key');
  await change.press('Enter');
  await page.keyboard.press('=');
  await expect(dialog.getByRole('status')).toContainText('Zoom in');
  await page.keyboard.press('k');
  await disable.click();
  const row = dialog.locator('.shortcut-row').filter({ hasText: 'Toggle Edit mode' });
  await expect(row.getByText('Disabled', { exact: true })).toBeVisible();
  await expect(change.locator('s')).toHaveText('K');
  await expect(change.locator('s')).toHaveCSS('text-decoration-line', 'line-through');
  await expect(enable).toBeEnabled();
  await page.reload();
  await page.locator('.live-session').waitFor();
  await open();
  await expect(enable).toHaveText('Enable');
  await expect(change.locator('s')).toHaveText('K');
  await enable.click();
  await expect(row.getByText('Disabled', { exact: true })).toHaveCount(0);
  await expect(change.locator('s')).toHaveCount(0);
  await expect(change).toHaveText('K');
  await disable.click();
  await dialog.getByRole('button', { name: /Change Fit map/ }).click();
  await page.keyboard.press('k');
  await enable.click();
  await expect(dialog.getByRole('status')).toContainText('Fit map');
  await page.keyboard.press('e');
  await expect(change).toHaveText('E');
});

test('editing explores Big picture but only highlights in Show all across layouts', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Edit').click();
  const stack = topic(page, 'stack');
  for (const layout of ['Tree', 'Linear', 'Bubble']) {
    await button(page, layout).click();
    await stack.click();
    await expect(stack).toHaveClass(/is-focus/);
    await expect(topic(page, 'openai-gpt')).toBeVisible();
    await topic(page, 'openai-gpt').click();
    await expect(topic(page, 'openai-gpt')).toHaveClass(/edit-selected/);
    await expect(page.locator('.edit-panel')).toHaveCount(0);
    await button(page, '← Back').click();
    await button(page, 'Show all').click();
    await stack.click();
    await expect(stack).toHaveClass(/edit-selected/);
    // Wait beyond the double-click window to catch unintended delayed navigation.
    await page.waitForTimeout(500);
    await expect(topic(page, 'project')).toBeVisible();
    await expect(topic(page, 'openai-gpt')).toBeVisible();
    await expect(button(page, '← Back')).toHaveCount(0);
    await button(page, 'Big picture').click();
  }
});

test('hover drag opens a hidden branch, cancels safely and merges into a child', async ({ page }) => {
  await loadSample(page);
  await button(page, 'Fullscreen').click();
  await button(page, 'Edit').click();
  const stack = topic(page, 'stack'), quiz = topic(page, 'quiz');
  const child = topic(page, 'stack-react');
  const ring = stack.locator('.branch-countdown rect');
  const moveTo = async (el: Locator) => {
    const p = await centerOf(el);
    await page.mouse.move(p.x, p.y, { steps: 8 });
  };
  const begin = async () => {
    await moveTo(quiz);
    await page.mouse.down();
    await moveTo(stack);
    // Sample the countdown in one frame, before the two-second preview can replace the overview.
    expect(await ring.evaluate(el => {
      const chip = document.querySelector('.dragged-topic-label')!.getBoundingClientRect();
      const target = el.closest('.react-flow__node')!.getBoundingClientRect();
      return {
        duration: getComputedStyle(el).animationDuration,
        clear: chip.height > 0 && (chip.bottom < target.top || chip.top > target.bottom),
        childHidden: !document.querySelector('[data-id="stack-react"]'),
      };
    }, undefined, { timeout: 4000 })).toEqual({ duration: '2s', clear: true, childHidden: true });
  };
  const open = async () => {
    await expect(stack).toHaveClass(/is-focus/);
    await expect(child).toBeVisible();
    await expect(page.locator('.dragged-topic-label')).toHaveText('Quiz Study Plan');
    await expect(page.locator('.dragged-topic-label')).toBeVisible();
    await expect(child).toBeInViewport();
  };
  await expect(stack).toBeVisible();
  await button(page, 'Fit map').click();
  // Control the first hover so a slow browser cannot finish the countdown between pointer events.
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 60_000);
  await begin();
  await page.clock.fastForward(1000);
  await expect(page.locator('.map-announcement.sr-only')).toContainText('in 1s');
  await moveTo(topic(page, 'roles'));
  await expect(ring).toHaveCount(0);
  await expect(topic(page, 'roles').locator('.branch-countdown')).toBeVisible();
  await moveTo(stack);
  await expect(ring).toBeVisible();
  await page.clock.fastForward(1500);
  await expect(child).toHaveCount(0);
  await page.clock.resume();
  await open();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(topic(page, 'project')).toBeVisible();
  await expect(quiz).toHaveClass(/shape-point/);
  await button(page, 'Fit map').click();
  await begin();
  await open();
  const box = (await page.locator('.map-canvas').boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.move(box.x + 46, box.y + 8);
  await expect.poll(async () => (await page.locator('.dragged-topic-label').boundingBox())!.x).toBeCloseTo(box.x + 60, 0);
  await page.mouse.up();
  await expect(topic(page, 'project')).toBeVisible();
  await expect(quiz).toHaveClass(/shape-point/);
  await button(page, 'Fit map').click();
  await begin();
  await open();
  await moveTo(child);
  await expect(child).toHaveClass(/drop-target/);
  await page.mouse.up();
  await expect(stack).toHaveClass(/is-focus/);
  await expect(quiz).toHaveClass(/shape-detail/);
  await expect(page.locator('.map-announcement.sr-only')).toContainText('inside “React frontend”');
  await button(page, '← Back').click();
  await expect(topic(page, 'project')).toBeVisible();
  await expect(quiz).toHaveCount(0);
});

test('hover drag carries roots and enforces maximum depth in reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Fullscreen').click();
  await button(page, 'Bubble').click();
  page.once('dialog', dialog => dialog.accept('Delivery'));
  await button(page, 'New tree').click();
  await button(page, 'Edit').click();
  const root = page.locator('.react-flow__node').filter({ hasText: /^Delivery$/ });
  const delivery = topic(page, (await root.getAttribute('data-id'))!);
  await delivery.dblclick();
  const editor = page.locator('.edit-panel');
  await editor.getByLabel(/Add a topic inside/).fill('Handoff');
  await editor.getByRole('button', { name: 'Add', exact: true }).click();
  await button(page, 'Close').click();
  const stack = topic(page, 'stack');
  const move = async (node: Locator) => {
    const p = await centerOf(node);
    await page.mouse.move(p.x, p.y, { steps: 10 });
  };
  const merge = async (id: string) => {
    await button(page, 'Fit map').click();
    await move(delivery);
    await page.mouse.down();
    await move(stack);
    await expect(stack.locator('.branch-countdown rect')).toHaveCSS('animation-name', 'none');
    await expect(page.locator('.map-announcement.sr-only')).toContainText('hold to open');
    await expect(stack).toHaveClass(/is-focus/);
    await move(topic(page, id));
    await expect(topic(page, id)).toHaveClass(/drop-target/);
    await page.mouse.up();
  };
  await merge('openai-gpt');
  await expect(page.locator('.edit-error')).toContainText('5 levels');
  await expect(delivery).toHaveClass(/shape-main/);
  await expect(page.locator('.shape-main')).toHaveCount(2);
  await merge('stack-react');
  await expect(delivery).toHaveClass(/shape-detail/);
  await expect(page.locator('.map-announcement.sr-only')).toContainText('inside “React frontend”');
  await expect(page.locator('.react-flow__node').filter({ hasText: 'Handoff' })).toBeVisible();
});

test('welcome page leads to a one-time live tour and preserves demo tools', async ({ page }) => {
  await page.goto(origin + '/?dev');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Meetings');
  await expectNoHorizontalOverflow(page);
  await expect(page.locator('.live-tour')).toHaveCount(0);
  await expect(page.locator('link[href*="Workspaces"]')).toHaveCount(0);
  await button(page, 'Design').press('Enter');
  await expect(page.locator('blockquote')).toContainText('Friday');
  await button(page, 'Outreach').click();
  await expect(page.locator('blockquote')).toContainText('invite list');
  await page.getByRole('link', { name: 'Open workspace' }).click();
  await expect(page).toHaveURL(origin + '/?dev&live');
  const tour = page.locator('.live-tour');
  const steps = ['[data-shortcut=start]', '[data-tool=transcript]', '.focus-switch', '[data-tool=tasks]', '[data-tool=recording]'];
  for (const [i, selector] of steps.entries()) {
    await expect(tour).toContainText((i+1) + ' of 5');
    await expect(page.locator(selector)).toBeInViewport();
    const target = (await page.locator(selector).boundingBox())!;
    const panel = (await tour.boundingBox())!;
    const halo = (await page.locator('.tour-highlight').boundingBox())!;
    expect(Math.abs(halo.y + 6 - target.y)).toBeLessThan(2);
    expect(panel.y >= target.y + target.height || panel.y + panel.height <= target.y).toBe(true);
    await expectNoHorizontalOverflow(page);
    if (i === 1) {
      await button(page, 'Back').click();
      await expect(tour).toContainText('1 of 5');
      await button(page, 'Next').click();
    }
    await button(page, i === 4 ? 'Finish' : 'Next').click();
  }
  await expect(tour).toHaveCount(0);
  await expect(button(page, 'Start Recording')).toBeEnabled();
  await page.reload();
  await expect(button(page, 'Load sample meeting')).toBeVisible();
  await expect(tour).toHaveCount(0);
  await page.locator('.workspace-help > summary').press('Enter');
  const localMapHelp = page.locator('.help-topics details').filter({ hasText: 'Lightweight local maps' });
  await localMapHelp.locator('summary').press('Enter');
  await expect(localMapHelp.locator('p')).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await button(page, 'Take the tour').click();
  await expect(tour).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tour).toHaveCount(0);
  await page.locator('.live-extras summary').press('Enter');
  await expect(button(page, 'Send sample batch 1')).toBeEnabled();
  await expect(button(page, 'Reset session')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Reset session')).toBeHidden();
  await button(page, 'Transcript').click();
  await button(page, 'Hide transcript').click();
  await button(page, 'Transcript').click();
  await expect(page.locator('.manual-input')).toBeVisible();
  const options = page.locator('.accessibility-tools summary');
  await expect(options).toHaveText('Accessibility & language');
  const languages = page.locator('.language-settings select');
  await expect(languages).toHaveCount(3);
  for (const select of await languages.all()) await expect(select).toBeHidden();
  const outline = page.locator('#help-outline');
  await expect(outline).toBeHidden();
  const announce = page.locator('.transcript-reading-controls button[aria-pressed]');
  await expect(page.locator('.transcript-reading-controls button').first()).toBeHidden();
  await expect(announce).toBeHidden();
  await options.press('Enter');
  await expectNoHorizontalOverflow(page);
  for (const select of await languages.all()) await expect(select).toBeVisible();
  await languages.first().selectOption('fr');
  await page.locator('.enable-outline').check();
  await expect(button(page, 'Outline')).toBeVisible();
  await button(page, 'Pause following').click();
  await announce.click();
  await options.click();
  await expect(announce).toBeHidden();
  await options.press('Space');
  await expect(languages.first()).toHaveValue('fr');
  await expect(announce).toHaveAttribute('aria-pressed', 'true');
  await expect(button(page, 'Follow latest')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Outline')).toBeVisible();
  await options.click();
  await page.locator('.enable-outline').uncheck();
  await expect(outline).toBeHidden();
  await page.getByRole('link', { name: 'Skip to accessible outline' }).press('Enter');
  await expect(outline).toBeFocused();
  await expect(outline).toHaveAttribute('open', '');
});

test('welcome page standard entry keeps demo controls out and remembers Skip tour', async ({ page }) => {
  await page.goto(origin + '/');
  await page.getByRole('link', { name: 'Open workspace' }).press('Enter');
  await expect(page).toHaveURL(origin + '/?live');
  await button(page, 'Skip tour').click();
  await page.reload();
  await expect(button(page, 'Start Recording')).toBeInViewport();
  await expect(page.locator('.live-tour')).toHaveCount(0);
  await expect(page.locator('#help-map')).toBeInViewport();
  await expect(button(page, 'Load sample meeting')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('live canvas preserves the meeting and drafts across tools and map only', async ({ page }) => {
  const title = page.getByLabel('Meeting name', { exact: true });
  await expect(title).toHaveValue('Untitled meeting');
  await expect(page.locator('.live-dock')).toBeHidden();
  await title.fill('Board');
  await title.pressSequentially(' day');
  await expect(title).toHaveValue('Board day');
  await button(page, 'Actions').click();
  const draft = page.getByLabel('New action item');
  await draft.fill('Circulate notes');
  for (const label of ['Transcript', 'Audio', 'Summary', 'Materials', 'Actions']) {
    await button(page, label).click();
    await expect(page.locator('.live-dock [data-panel]:visible')).toHaveCount(1);
    await expect(page.locator('.live-dock')).toBeInViewport();
    await expectNoHorizontalOverflow(page);
  }
  await expect(draft).toHaveValue('Circulate notes');
  await loadSample(page);
  await page.keyboard.press('d');
  await expect(page.locator('.live-dock')).toBeHidden();
  await expect(button(page, 'Exit map only')).toBeInViewport();
  await expect(topic(page, 'stack')).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(draft).toHaveValue('Circulate notes');
  await expect(draft).toBeVisible();
  await expect(title).toHaveValue('Board day');
  await page.keyboard.press('?');
  await page.getByRole('button', { name: /Change Map only shortcut/ }).click();
  await page.keyboard.press('m');
  await page.keyboard.press('Escape');
  await page.keyboard.press('d');
  await expect(button(page, 'Map only')).toBeVisible();
  await page.keyboard.press('m');
  await button(page, 'Exit map only').click();
  await expect(title).toBeVisible();
  await page.locator('.live-extras summary').click();
  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Reset session').click();
  await expect(title).toHaveValue('Untitled meeting');
  await expect(page.locator('.live-dock')).toBeHidden();
});

test('the live editor leaves room for the map and keeps a draft while tools change', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await button(page, 'Edit').click();
  await button(page, 'Actions').click();
  await expect.poll(async () => {
    const point = await centerOf(topic(page, 'stack'));
    return page.evaluate(({x,y}) => document.elementFromPoint(x,y)?.closest('.react-flow__node')?.getAttribute('data-id'), point);
  }).toBe('stack');
  await topic(page, 'stack').dblclick();
  const editor = page.locator('.map-editor-scroll');
  const title = page.locator('#edit-node-title');
  const phone = page.viewportSize()!.width <= 960;
  await expect(editor).toBeInViewport();
  await expect(button(page, 'Actions')).toHaveAttribute('aria-expanded', String(!phone));
  await title.fill('Keep this title');
  const canvas = (await page.locator('.map-canvas').boundingBox())!;
  const box = (await editor.boundingBox())!;
  expect(canvas.height).toBeGreaterThan(110);
  if (phone) expect(box.y).toBeGreaterThanOrEqual(canvas.y + canvas.height - 1);
  for (const node of await page.locator('.react-flow__node').all()) {
    const rect = (await node.boundingBox())!;
    expect(rect.x + rect.width <= box.x || box.x + box.width <= rect.x ||
      rect.y + rect.height <= box.y || box.y + box.height <= rect.y).toBe(true);
  }
  await button(page, 'Transcript').click();
  await expect(page.locator('.manual-input')).toBeVisible();
  if (phone) await expect(editor).toBeHidden();
  await button(page, 'Hide transcript').click();
  await expect(title).toBeVisible();
  await expect(title).toHaveValue('Keep this title');
  await button(page, 'Close').click();
  await expect(editor).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('preexisting custom D binding survives the map only upgrade', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('micaws.shortcuts.v1', JSON.stringify({
    edit: 'D', fit: 'F', all: 'A', tree: '1', linear: '2', bubble: '3', back: 'Escape',
    zoomIn: '+', zoomOut: '-', save: 'Ctrl+Enter', start: 'Shift+R', stop: 'Shift+S', help: '?',
  })));
  await page.reload();
  await loadSample(page);
  await page.keyboard.press('d');
  await expect(button(page, 'Done editing')).toBeVisible();
  await expect(button(page, 'Map only')).toBeVisible();
});

test('keyboard navigation reveals the transcript and supports resizing without losing text', async ({ page }) => {
  await page.getByRole('link', { name: 'Skip to transcript', exact: true }).press('Enter');
  await expect(page.locator('#help-transcript')).toBeFocused();
  const resize = page.getByRole('separator', { name: 'Resize transcript' });
  if (page.viewportSize()!.width > 960) {
    const width = (await page.locator('.live-dock').boundingBox())!.width;
    await resize.press('ArrowLeft');
    await expect(page.locator('.live-dock')).toHaveCSS('width', width + 20 + 'px');
  } else await expect(resize).toBeHidden();
  await page.locator('.manual-input summary').click();
  const text = page.locator('.manual-input textarea');
  await text.fill('Remember this thought');
  await button(page, 'Audio').click();
  await button(page, 'Transcript').click();
  await expect(text).toHaveValue('Remember this thought');
});

test('live canvas pans to both page edges and stays outline-free during editing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const map = page.locator('#help-map');
  await page.getByRole('link', { name: 'Skip to mind map' }).press('Enter');
  await expect(map).toBeFocused();
  await expect(map).toHaveCSS('outline-style', 'none');
  await button(page, 'Load sample meeting').click();
  await page.locator('.react-flow__pane').click({ position: { x: 12, y: 15 } });
  await page.keyboard.press('e');
  await expect(button(page,'Done editing')).toBeVisible();
  for (const el of await page.locator('#help-map,.mindmap,.map-canvas,.react-flow,.react-flow__pane').all())
    await expect(el).toHaveCSS('outline-style','none');
  await page.keyboard.press('e');
  const viewport = page.locator('.react-flow__viewport');
  const pane = page.locator('.react-flow__pane');
  const {width, height} = page.viewportSize()!;
  await expect.poll(() => pane.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return Math.max(Math.abs(innerWidth - rect.right), Math.abs(innerHeight - rect.bottom));
  })).toBeLessThan(1);
  const controls = page.locator('.react-flow__controls');
  const box = (await controls.boundingBox())!;
  expect(box.x).toBeLessThanOrEqual(16);
  expect(height - box.y - box.height).toBeLessThanOrEqual(16);
  for (const tool of ['.live-session', '.live-rail']) {
    const rect = (await page.locator(tool).boundingBox())!;
    expect(rect.x).toBeGreaterThan(box.x + box.width);
  }
  for (const button of await controls.locator('button').all()) await button.click({ trial: true, timeout: 5000 });
  const heading = (await page.locator('.panel-heading').boundingBox())!;
  for (const point of [{x:width - 3, y:height / 2}, {x:width / 3, y:height - 3}, {x:3, y:heading.y + 24}]) {
    const before = await viewport.evaluate(el => getComputedStyle(el).transform);
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + (point.x < 25 ? 25 : -25), point.y - 20, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => viewport.evaluate(el => getComputedStyle(el).transform)).not.toBe(before);
  }
  await page.mouse.click(width - 3, height - 30);
  await expect(map).toHaveCSS('outline-style', 'none');
  await button(page, 'Fit map').click();
  await button(page, 'Edit').click();
  const start = await centerOf(topic(page, 'stack'));
  const tool = await centerOf(button(page, 'Transcript'));
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(tool.x, tool.y, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('.shape-main')).toHaveCount(1);
  await expect(topic(page, 'stack')).toHaveClass(/shape-point/);
  await expectNoHorizontalOverflow(page);
});

test('panning leaves the preview unchanged until another topic is hovered', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadSample(page);
  await topic(page,'roles').hover();
  await page.mouse.wheel(0, -160);
  await expect(topic(page,'roles-rikki')).toBeVisible();
  const zoom = (await cameraView(page)).zoom;
  const canvas = (await page.locator('.react-flow').boundingBox())!;
  const target = await centerOf(topic(page,'data'));
  const x = canvas.x + canvas.width * .15, y = canvas.y + 28;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + canvas.x + canvas.width / 2 - target.x,
    y + canvas.y + canvas.height / 2 - target.y, { steps: 12 });
  await page.mouse.up();
  await expect(topic(page,'data-transcript')).toHaveCount(0);
  await expect(topic(page,'roles-rikki')).toBeVisible();
  await topic(page,'data').hover();
  await expect(topic(page,'data-transcript')).toBeVisible();
  await expect(topic(page,'roles-rikki')).toHaveCount(0);
  expect((await cameraView(page)).zoom).toBeCloseTo(zoom, 3);
});

test('Map only Escape clears hover before exiting even with Back disabled', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('?');
  await button(page, 'Disable Close editor / go back shortcut').click();
  await page.keyboard.press('Escape');
  await loadSample(page);
  await button(page, 'Map only').click();
  await topic(page, 'stack').hover();
  await expect(topic(page, 'stack-react')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(topic(page, 'stack-react')).toHaveCount(0);
  await expect(button(page, 'Exit map only')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Map only')).toBeVisible();
});

test('live changes invalidate a pending deletion and allow a fresh review', async ({page}) => {
  await page.emulateMedia({ reducedMotion:'reduce' });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  const changed = structuredClone(mockMeeting);
  changed.nodes.find(n => n.id === 'stack-react')!.label = 'Updated frontend';
  await page.route('**/api/process', async route => {
    if (++requests === 1) return route.fulfill({ json: mockMeeting });
    await held;
    await route.fulfill({ json: changed });
  });
  await button(page,'Transcript').click();
  await page.locator('.manual-input summary').click();
  const input = page.locator('.manual-input textarea');
  await input.fill('We discussed the tech stack.');
  await button(page,'Send test text').click();
  await expect(topic(page,'stack')).toBeVisible({timeout:30000});
  await input.fill('We changed the frontend.');
  await button(page,'Send test text').click();
  await expect.poll(() => requests, {timeout:30000}).toBe(2);
  await button(page,'Transcript').click();
  await topic(page,'stack').click();
  await page.keyboard.press('Backspace');
  const confirm = page.getByRole('dialog',{name:/Delete “Tech Stack”/});
  await expect(confirm).toBeVisible();
  release();
  await expect(confirm.getByRole('alert')).toContainText('branch changed');
  await expect(button(page,'Yes, delete')).toBeDisabled();
  await button(page,'Cancel').click();
  await topic(page,'stack').click();
  await expect(topic(page,'stack-react')).toContainText('Updated frontend');
  await page.keyboard.press('Backspace');
  await expect(button(page,'Yes, delete')).toBeEnabled();
  await button(page,'Cancel').click();
  await expect(topic(page,'stack-react')).toBeVisible();
});

test('Bubble preview moves cards and connectors together on hover and dismissal', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  const extras = page.locator('.live-extras summary');
  await extras.click();
  await page.locator('.sample-audio audio').press('Space');
  await extras.click();
  await button(page, 'Bubble').click();
  await expect(page.locator('[data-pulse]').first()).toBeAttached();
  const stack = topic(page, 'stack');
  const root = topic(page, 'project');
  await expect(stack).toBeVisible();
  await page.waitForTimeout(750);
  for (const opening of [true, false]) {
    // Capture both transitions before a slow browser can skip the middle frames.
    await root.evaluate(el => {
      const observer = new MutationObserver(() => {
        const line = document.querySelector('.react-flow__edge-path') as SVGPathElement;
        if (!line) return;
        const move = el.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === 'transform');
        const route = line.getAnimations().find(a => a.id === 'bubble-route');
        if (!move || !route) return;
        observer.disconnect();
        const samples = [0, .5, 1].map(t => {
          for (const animation of [move, route]) {
            animation.pause();
            animation.currentTime = t * Number(animation.effect!.getTiming().duration);
          }
          const box = el.getBoundingClientRect();
          const point = line.getPointAtLength(0).matrixTransform(line.getScreenCTM()!);
          const x = box.x + box.width / 2, y = box.y + box.height / 2;
          return { x, y, error: Math.hypot(x - point.x, y - point.y) };
        });
        move.finish();
        route.finish();
        el.setAttribute('data-motion-samples', JSON.stringify(samples));
      });
      el.removeAttribute('data-motion-samples');
      observer.observe(el.closest('.react-flow__viewport')!, { subtree: true, attributes: true });
    });
    if (opening) await stack.hover();
    else await page.keyboard.press('Escape');
    await expect(root).toHaveAttribute('data-motion-samples', /error/);
    const [a, mid, b] = JSON.parse((await root.getAttribute('data-motion-samples'))!);
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(1);
    expect(Math.hypot(mid.x - (a.x + b.x)/2, mid.y - (a.y + b.y)/2)).toBeLessThan(1);
    expect(Math.max(a.error, mid.error, b.error)).toBeLessThan(2);
  }
});

test('Tree gives Team Roles and Tech Stack the same camera timing in both directions', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  await expect(topic(page, 'roles')).toBeVisible();
  const start = Date.now();
  await page.clock.install({ time: start });
  await page.clock.pauseAt(start + 60_000);
  await page.clock.runFor(800);
  const overview = await cameraView(page);
  for (const id of ['roles', 'stack']) {
    for (const entering of [true, false]) {
      const before = await cameraView(page);
      if (entering) {
        await topic(page, id).click();
        await page.clock.runFor(272);
      } else if (id === 'roles') {
        await page.locator('.react-flow__pane').click({ position: { x: 12, y: 120 } });
      } else await page.locator('[data-shortcut="back"]').click();
      await page.clock.runFor(48);
      // The compositor runs independently of the JS clock. Scrub the actual
      // displayed transform, including pan, rather than sampling only zoom.
      const samples = await page.locator('.react-flow__viewport').evaluate(el => {
        const flight = el.getAnimations().find(a => a.id === 'branch-camera')!;
        const time = flight.currentTime;
        try {
          return Array.from({ length: 9 }, (_, i) => {
            flight.currentTime = i * 70;
            const m = new DOMMatrix(getComputedStyle(el).transform);
            return [m.e, m.f, m.a];
          });
        } finally { flight.currentTime = time; }
      });
      await page.clock.runFor(608);
      const end = await cameraView(page);
      await page.clock.runFor(320);
      expect((await cameraView(page)).zoom).toBeCloseTo(end.zoom, 4);
      expect(samples[0][2]).toBeCloseTo(before.zoom, 4);
      expect(samples[8][2]).toBeCloseTo(end.zoom, 4);
      expect(Math.abs(end.zoom - before.zoom)).toBeGreaterThan(.01);
      for (const axis of [0, 1, 2]) {
        const distance = samples[8][axis] - samples[0][axis];
        if (Math.abs(distance) < .01) continue;
        const progress = samples.map(frame => (frame[axis] - samples[0][axis]) / distance);
        expect(progress[4], id).toBeCloseTo(.5, 2);
        for (let i = 1; i < progress.length; i++) {
          expect(progress[i] - progress[i-1], id).toBeGreaterThan(0);
          expect(progress[i] - progress[i-1], id).toBeLessThan(.2);
        }
      }
      if (!entering) expect(end.zoom).toBeCloseTo(overview.zoom, 4);
    }
  }
});

test('rapid branch clicks preserve the camera destination and Back history', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  const stack = topic(page, 'stack');
  const back = button(page, '← Back');
  const overview = ['project', 'stack', 'data', 'roles', 'timeline', 'errors', 'demo', 'quiz'];
  const branch = ['stack', 'stack-react', 'stack-openai', 'stack-flow', 'openai-whisper', 'openai-gpt'];
  const transitions = page.locator('.branch-focus, .branch-leaving, .branch-arriving, .previous-map');
  await stack.click();
  await expectTopics(page, branch);
  await expect(transitions).toHaveCount(0);
  const destination = await cameraView(page);
  await back.click();
  await expectTopics(page, overview);
  await expect(transitions).toHaveCount(0);

  async function clickDuringEntry(id: string) {
    await stack.click();
    // Playwright's ordinary click waits for the card to stop moving.
    await page.waitForFunction(child => {
      const el = document.querySelector<HTMLElement>('.branch-arriving[data-id="' + child + '"]');
      if (!el || !document.querySelector('.branch-focus[data-id="stack"]')) return false;
      const init = { bubbles: true, isPrimary: true, pointerType: 'mouse', button: 0 };
      el.dispatchEvent(new PointerEvent('pointerdown', init));
      el.dispatchEvent(new PointerEvent('pointerup', init));
      el.dispatchEvent(new MouseEvent('click', { ...init, detail: 1 }));
      return true;
    }, id);
  }

  await clickDuringEntry('stack-react');
  await expectTopics(page, branch);
  await expect(transitions).toHaveCount(0);
  await expect.poll(async () => {
    const view = await cameraView(page);
    return Math.max(Math.abs(view.zoom - destination.zoom) * 100, Math.abs(view.x - destination.x), Math.abs(view.y - destination.y));
  }).toBeLessThan(1);
  await back.click();
  await expectTopics(page, overview);
  await expect(transitions).toHaveCount(0);

  await clickDuringEntry('stack-openai');
  await expectTopics(page, ['stack-openai', 'openai-whisper', 'openai-gpt']);
  await back.click();
  await expect(stack).toHaveClass(/is-focus/);
  await back.click();
  await expectTopics(page, overview);
  await expect(transitions).toHaveCount(0);
  await expect(back).toHaveCount(0);
  await expect(page.locator('.edit-panel')).toHaveCount(0);
});

test('Team Roles background return keeps the full canvas width and camera flight', async ({ page }) => {
  if (page.viewportSize()!.width > 1000) await page.setViewportSize({ width: 1270, height: 587 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await loadSample(page);
  await topic(page, 'roles').hover();
  await expect(topic(page, 'roles-rikki')).toBeVisible();
  await topic(page, 'roles').click();
  await expect(topic(page, 'roles')).toHaveClass(/is-focus/);
  await expect(page.locator('.branch-focus')).toHaveCount(0);
  const viewport = page.locator('.react-flow__viewport');
  await viewport.evaluate(el => {
    const root = document.documentElement;
    const width = root.clientWidth;
    const watch = () => {
      if (root.clientWidth !== width || root.scrollWidth > width)
        el.setAttribute('data-overflow', [width, root.clientWidth, root.scrollWidth].join('/'));
      const camera = el.getAnimations().find(a => a.id === 'branch-camera');
      if (camera && !el.hasAttribute('data-return')) {
        el.setAttribute('data-return', 'started');
        camera.finished.then(() => el.setAttribute('data-return', 'finished'),
          () => el.setAttribute('data-return', 'interrupted'));
      }
      if (!el.hasAttribute('data-return') || el.getAttribute('data-return') === 'started' ||
        document.querySelector('.previous-map')) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  await page.locator('.react-flow__pane').click({ position: { x: 18, y: 145 } });
  await expect(topic(page, 'project')).toBeVisible();
  await expect(page.locator('.previous-map')).toHaveCount(0);
  expect(await viewport.getAttribute('data-overflow')).toBeNull();
  await expect(viewport).toHaveAttribute('data-return', 'finished');
});
