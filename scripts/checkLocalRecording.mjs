// Real local services, isolated Edge profile, synthetic microphone only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';

const origin = 'http://127.0.0.1:5173';
const choice = { provider: 'ollama', model: 'qwen3:0.6b', incremental: true };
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

  let start = 0, calls = 0, uploads = 0;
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
          !body.choice.incremental || ++calls > 6)) return route.abort();
    } else return route.abort();
    requests.set(req, { action, sent: Date.now() });
    return route.continue();
  });
  page.on('response', res => {
    const event = requests.get(res.request());
    if (!event || event.action === 'status') return;
    if (!res.ok()) failures.push(event.action);
    console.log(event.action, res.status(), Date.now() - event.sent, 'ms, elapsed', Date.now() - start, 'ms');
  });
  const ready = page.waitForResponse(r => requests.get(r.request())?.action === 'status', { timeout: 60000 });
  await page.goto(origin + '/?live', { timeout: 60000 });
  const status = await (await ready).json();
  assert(status.localEndpoint && status.models.includes(choice.model), 'Check local Ollama and the installed model');
  await button('Transcript').click();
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
  console.log('Playback passed, recorded seconds', await player.evaluate(a => a.duration));
} finally {
  await browser.close();
}
