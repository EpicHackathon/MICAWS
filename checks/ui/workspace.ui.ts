import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

const dist = 'dist';
const origin = 'http://localhost';
const files = new Map([['/', join(dist, 'index.html')]]);
for (const name of readdirSync(join(dist, 'assets'))) {
  files.set('/assets/' + name, join(dist, 'assets', name));
}

test.beforeEach(async ({ context, page }) => {
  // Only the built page and its assets can be served, even if provider keys are configured.
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const file = url.origin === origin && files.get(url.pathname);
    if (file) await route.fulfill({ path: file });
    else await route.abort();
  });
  await page.goto(origin + '/?dev');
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

test('branch navigation — single-click explores, double-click edits only in Edit', async ({ page }) => {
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
  await expectTopics(page, branch);
  await expect(editor).toHaveCount(0);
  await button(page, '← Back').click();
  await topic(page, 'stack').dblclick();
  await expect(editor.getByLabel('Title', { exact: true })).toHaveValue('Tech Stack');
  await expectTopics(page, overview);
  await button(page, 'Close').click();
  await button(page, 'Done editing').click();
  await topic(page, 'stack').dblclick();
  await expectTopics(page, branch);
  await expect(editor).toHaveCount(0);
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
  await loadSample(page);
  const label = topic(page, 'stack');
  await expect(label).toBeVisible();
  const normalMap = await fontSize(label);
  await setLargerText(page, true);
  expect(await fontSize(label), 'Enlarged map label font').toBeCloseTo(normalMap * 1.5, 1);
  await expectNoHorizontalOverflow(page);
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
      await button(page, theme).click();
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
  await button(page, 'Fullscreen').click();
  await expect(page.locator('.mindmap:fullscreen')).toBeVisible();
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
  const toolbar = await page.locator('.map-controls').boundingBox();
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
});
