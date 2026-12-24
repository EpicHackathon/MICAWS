// Real local services, isolated Edge profile, synthetic microphone only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const args = process.argv.slice(2);
const port = Number(args.find(arg => arg.startsWith('--port='))?.slice(7) ?? 5173);
assert(Number.isInteger(port) && port > 0 && port <= 65535, 'Expected --port=1..65535');
const origin = 'http://127.0.0.1:' + port;
const choice = { provider: 'ollama', model: 'qwen3:0.6b', incremental: !args.includes('--standard') };
console.log(choice.incremental ? 'Lightweight' : 'Standard', choice.model, origin);
const audio = resolve('.cache/local-speech/recording-check.wav');
execFileSync('ffmpeg', ['-loglevel', 'error', '-y',
  ...[0, 1, 2].flatMap(i => ['-i', resolve('.cache/local-speech', i + '.wav')]),
  '-filter_complex', '[0:a][1:a][2:a]concat=n=3:v=0:a=1', '-ar', '48000', '-ac', '1', audio]);
const browser = await chromium.launch({ channel: 'msedge', args: [
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  '--use-file-for-fake-audio-capture=' + audio + '%noloop',
] });
try {
  const page = await browser.newPage({ permissions: ['microphone'], serviceWorkers: 'block' });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.addInitScript(settings => {
    localStorage.setItem('micaws.liveTour.v1', 'seen');
    localStorage.setItem('micaws.liveAI.v1', JSON.stringify(settings));
    const devices = navigator.mediaDevices;
    const capture = devices.getUserMedia.bind(devices);
    window.testTracks = [];
    devices.getUserMedia = async constraints => {
      const stream = await capture(constraints);
      window.testTracks.push(...stream.getTracks());
      return stream;
    };
  }, choice);

  let start = 0, calls = 0, uploads = 0, firstMapResponse, finalNodes;
  const requests = new Map(), failures = [];
  await page.route('**/*', route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    let action = 'transcribe';
    if (url.pathname === '/api/transcribe') uploads++;
    else if (url.pathname === '/api/ai') {
      const body = req.postDataJSON();
      action = body.action;
      if (action !== 'status' && (!['process', 'summary'].includes(action) ||
          body.choice?.provider !== 'ollama' || body.choice.model !== choice.model ||
          body.choice.incremental !== choice.incremental || ++calls > 6)) return route.abort();
      if (action === 'summary') finalNodes = body.input.state.nodes;
    } else return route.abort();
    requests.set(req, { action, sent: Date.now() });
    return route.continue();
  });
  page.on('response', res => {
    const event = requests.get(res.request());
    if (!event || event.action === 'status') return;
    if (!res.ok()) failures.push(event.action);
    if (event.action === 'process' && res.ok()) firstMapResponse ??= Date.now();
    console.log(event.action, res.status(), Date.now() - event.sent, 'ms, elapsed', Date.now() - start, 'ms');
  });
  const ready = page.waitForResponse(r => requests.get(r.request())?.action === 'status', { timeout: 60000 });
  await page.goto(origin + '/?live', { timeout: 60000 });
  const status = await (await ready).json();
  assert(status.localEndpoint && status.models.includes(choice.model), 'Check local Ollama and the installed model');
  await button('Transcript').click();
  // Sample rendered content on the next frame, excluding hidden measurement
  // cards and off-screen nodes. Stop observing once both milestones exist.
  await page.evaluate(() => {
    const timing = window.recordingTiming = {};
    const visible = el => {
      const rect = el.getBoundingClientRect();
      return rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight &&
        rect.right > 0 && rect.left < innerWidth && el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    };
    let frame;
    const sample = () => {
      frame = undefined;
      const transcript = document.querySelector('.transcript-line');
      if (transcript && visible(transcript)) timing.transcript ??= Date.now();
      const cards = [...document.querySelectorAll('.react-flow__nodes .react-flow__node[data-id]')];
      const shown = cards.filter(visible);
      if (shown.length && !timing.node) {
        timing.node = Date.now();
        timing.visibleIds = shown.map(card => card.dataset.id);
        timing.firstText = shown[0].innerText.slice(0, 120);
      }
      if (timing.transcript && timing.node) observer.disconnect();
      else if (cards.length) frame = requestAnimationFrame(sample);
    };
    const observer = new MutationObserver(() => { frame ??= requestAnimationFrame(sample); });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await button('Start Recording').click();
  await button('Stop & Process Stream').waitFor();
  start = Date.now();
  await page.waitForTimeout(25400);
  await button('Stop & Process Stream').click();
  console.log('Stop at', Date.now() - start, 'ms');
  await page.waitForFunction(() => window.testTracks.length && window.testTracks.every(t => t.readyState === 'ended'));
  await expect(page.getByText('Summary ready', { exact: true })).toBeVisible({ timeout: 240000 });
  assert.equal(uploads, 3, 'Two complete chunks and a final partial upload');
  assert.deepEqual(failures, []);
  await expect(page.locator('body')).toContainText('Wednesday');
  await expect(page.locator('.react-flow__node').first()).toBeVisible();
  const timing = await page.evaluate(() => window.recordingTiming);
  assert(timing.transcript && timing.node && firstMapResponse, 'Expected a transcript, visible map and successful refinement');
  console.log({
    firstTranscriptMs: timing.transcript - start, firstVisibleNodeMs: timing.node - start,
    firstMapResponseMs: firstMapResponse - start, leadMs: firstMapResponse - timing.node,
    visibleIds: timing.visibleIds, firstText: timing.firstText, finalNodeCount: finalNodes.length,
  });
  assert(timing.node < firstMapResponse, 'A transcript-based node should appear before Ollama responds');
  assert.equal(new Set(finalNodes.map(node => node.id)).size, finalNodes.length);
  const finalCount = String(finalNodes.length);
  await expect(page.locator('.canvas-workspace')).toHaveAttribute('data-topic-count', finalCount);
  await button('Actions').click();
  const tasks = page.getByRole('region', { name: 'Meeting action items' });
  await expect(tasks).toContainText('Alex');
  await expect(tasks).toContainText('Sam');
  await button('Summary').click();
  const recap = await page.locator('.summary-overview, .summary-points').allTextContents();
  console.log(recap);
  for (const fact of ['Friday', 'Alex', 'Sam', 'Wednesday']) assert(recap.join(' ').includes(fact), fact);
  assert(!recap.join(' ').includes('Sophia'));
  await button('Audio').click();
  await expect(page.locator('a[download="micaws-meeting.wav"]')).toBeVisible();
  const player = page.locator('audio').last();
  await player.evaluate(async a => { a.muted = true; await a.play(); });
  await expect.poll(() => player.evaluate(a => a.currentTime)).toBeGreaterThan(0);
  await expect(page.locator('.canvas-workspace')).toHaveAttribute('data-topic-count', finalCount);
  console.log('Playback passed, recorded seconds', await player.evaluate(a => a.duration));
} finally {
  await browser.close();
}
