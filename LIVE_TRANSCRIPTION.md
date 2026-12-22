# Live recording: chunks and segments

An audio **chunk** is the next 10 seconds of captured microphone samples. A transcript **segment** is one speech region returned by the decoder. Silero voice activity detection identifies speech, so one chunk may yield zero, one, or several segments. Segments are not necessarily sentences. The dashboard's segment count is the number of displayed transcript entries, including sample or simulated entries if you add them.

The Python transcriber returns a list of `{ id, start, end, speaker, text, language }`. Times are seconds on the recording timeline. For example, speech beginning 2 seconds into the chunk that starts at 20 seconds has `start: 22`. These are region timestamps. The app does not run word alignment or speaker diarization. Quiet chunks still advance the recording clock.

The browser uses AudioWorklet to capture continuously and make a separate complete WAV for each chunk. Each WAV contains its own header. Requests are processed one at a time in capture order. The browser records the next chunk while the decoder processes the previous one. Successful text is appended and sent to the existing mind-map API immediately; only new, unprocessed text is sent. The map request also runs one at a time.

## Files changed for live transcription

- `src/audio/chunk-processor.ts`: collects mono samples; emits a chunk every 10 seconds and flushes remaining samples on Stop.
- `src/audio/encodeWav.ts`: turns a sample array and sample rate into a complete mono, 16-bit WAV Blob.
- `src/services/microphoneSession.ts`: opens the microphone, manages audio capture and the upload queue, retains failed chunks for retry, and releases microphone resources.
- `src/services/transcribeAudio.ts`: accepts `(audioBlob, abortSignal, { chunkId, startSeconds })`, uploads multipart audio, and returns the validated list of transcript segments.
- `src/hooks/useMicrophone.ts`: exposes `start(startSeconds)`, `stop()`, `retry()`, `reset()`, `status`, and `error` to React. Calls `onTranscript(segments, chunkEndSeconds)` after each successful chunk, including silent chunks with an empty list.
- `src/hooks/useMeetingProcessor.ts`: processes new transcript entries as they arrive, drains entries received during an active map request, and spaces map requests at least 20 seconds apart during recording.
- `src/App.tsx`: appends absolute transcript timestamps and connects audio retry to the existing Process pending / retry button.
- `test/microphone.test.ts`: regression coverage for chunk boundaries, WAV encoding, ordering, silence, retry, reset cancellation, and Stop.

For new installations use `transcription/requirements-live.txt`. It runs faster-whisper 1.2.1 directly on CPU with the multilingual base model, INT8 weights and one decoding beam. Automatic language detection runs on the encoded audio for each window. The lower memory use trades some search accuracy for speed. Existing environments with older faster-whisper versions use WhisperX. In an environment with WhisperX installed, set `MICAWS_TRANSCRIPTION_ENGINE=whisperx` to select the original pipeline explicitly.

## Try the updated version on macOS

The files are already merged in this project. Bring your existing .env.local into the project folder, or configure it from .env.example. Then run these commands from your project root.

Terminal 1:

```bash
source .venv/bin/activate
python -m uvicorn transcription.main:app --host 127.0.0.1 --port 8000
```

Terminal 2:

```bash
npm run dev
```

If you extracted the full project into a new folder, first create its environment with `python3.11 -m venv .venv`, activate it, install `python -m pip install -r transcription/requirements-live.txt`, and run `npm ci`. FFmpeg must be installed separately, as before.

Use `MEETING_MOCK=false` and choose an installed Ollama model under AI & Processing or configure Gemini. Restart Vite after changing this file. Mock mode only responds to the included sample phrases; it can display real transcripts without building a map from them.

1. Open the Vite localhost URL and click Start Recording. Allow microphone access.
2. Speak for about 25 seconds. Check that the first transcript appears before you click Stop (allow additional inference time on CPU).
3. Press Stop. The final approximately 5-second chunk is sent, and Start stays disabled until queued transcriptions finish.
4. Check the transcript timestamps, Topics, and Mind Map. The Python terminal should show multiple POST requests to `/api/transcribe`.
5. Reset session to clear the transcript and map together.

## Timing, failures, and limitations

- The 10-second interval controls audio collection. Visible updates take 10 seconds plus transcription time, followed by the mind-map model's response time. The recording bar shows queued chunks including the active upload, time since the oldest chunk was captured, and progress through mapping and summary. These are elapsed times, not predictions.
- To bound memory, capture stops automatically if 12 chunks are queued; captured audio continues processing. The page displays an explanation.
- A transcription request times out after two minutes. On an error, recording stops and unprocessed audio stays in browser memory. Click the existing **Process pending / retry** button after fixing the server. Failed chunks keep their IDs and are appended only after success. Refreshing the page or Reset discards that pending audio.
- Stop flushes any shorter remainder. Reset aborts frontend requests and ignores late results; server inference already underway may still finish.
- Chunk boundaries can split a word or sentence and reduce recognition accuracy. This version does not overlap chunks or reconcile words across boundaries.
- Keep the page open and the computer awake. A browser or device interruption can pause capture; this is not an unattended background recorder.
- Transcript recognition remains on your Python server. With live mind-map processing enabled, the API processes text with the selected provider. Ollama stays local when both servers are on this computer.

The [browser recording replay](docs/LOCAL_BENCHMARK.md) uses synthetic speech, the real transcription service and local Ollama. It does not verify your physical microphone. For mixed-language meetings, detected non-English speech routes local mapping through the full model so the output language can be respected. Review translations and generated tasks before relying on them.

## Start continuous transcription on Windows

Use two terminals in the MICAWS folder. The frontend alone cannot transcribe audio.

First-time setup:

```powershell
py -3.11 -m venv .venv-whisperx
.\.venv-whisperx\Scripts\python.exe -m pip install -r transcription/requirements-live.txt
winget install --id Gyan.FFmpeg --exact
```

Terminal 1:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/start-transcription.ps1
```

Wait for **Application startup complete**. The first startup downloads the multilingual base model; keep this terminal open. Terminal 2 runs `npm.cmd run dev`. Check readiness through the frontend at http://localhost:5173/api/transcribe/health. A ready server returns {"status":"ready"}.

The default backend address is http://127.0.0.1:8000. Set TRANSCRIPTION_URL in .env.local if your backend runs elsewhere, then restart Vite. In WSL, use an address reachable from the environment running Vite. The Docker frontend uses http://transcription:8000, the Compose service name.

For Docker, run `docker compose up --build frontend transcription`. The transcription container has its own Python environment and model cache. Watch its startup logs before recording. The diart import-check container is separate from the transcription service.

If the backend is unavailable or still loading, the frontend returns an explicit 503 error. If model loading fails, inspect Terminal 1 for the underlying dependency, FFmpeg, network, or model-download error. After recovery, use **Process pending / retry** to resend retained chunks. Reset or refresh discards retained audio.
