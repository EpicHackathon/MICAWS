# Local live map benchmark

## Transcript-first recording replay

The same three synthetic English clips, automatic language detection, local Python service and Qwen3 0.6B ran in isolated Edge profiles. The pre-change replay used Vite at commit `70db35a`. The two new runs used the production build with the same live API router on loopback, external AI disabled, Lightweight first. All times are seconds from recording start except the last two rows.

| Milestone | Prior documented Lightweight | Fresh baseline Lightweight | New Lightweight | New standard |
| --- | ---: | ---: | ---: | ---: |
| First transcription response | — | 18.25 | 20.41 | 17.60 |
| First visible transcript | — | — | 20.43 | 17.62 |
| First visible node | — | — | 20.81 | 18.02 |
| First successful map response | 33.78 | 31.87 | 33.29 | 21.26 |
| Final map response | 47.93 | 45.71 | 44.07 | 53.51 |
| Summary response | 48.39 | 46.11 | 44.26 | 53.81 |
| Stop to summary | 22.40 | 20.07 | 18.29 | 27.98 |
| Captured WAV duration | 24.17 | 25.32 | 25.27 | 25.10 |

Before the change a node could not appear before the first successful map response. The older harness did not measure the first paint. In the new runs the first node preceded that response by 12.47 and 3.24 seconds, respectively. Both ended with six distinct nodes, the Friday decision, Alex and Sam assignments and the Wednesday question. The checks covered two complete uploads, a final partial upload, microphone release, WAV download link and playback. One separate pre-change standard two-sentence request took 43.48 seconds including the local status check and fell back to transcript wording.

After adding safeguards for edits and unusually long passages, both final-build repeats passed with the same six nodes and checked facts.

| Final replay | Visible transcript | Visible node | First map response | Last map response | Summary | Stop to summary | WAV duration |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Lightweight | 16.93 | 17.14 | 29.03 | 43.61 | 43.83 | 18.11 | 25.10 |
| Standard | 16.88 | 17.08 | 18.83 | 42.47 | 42.75 | 17.13 | 24.96 |

These are short runs. Model warmth, available memory, capture duration and CPU contention varied. Faster feedback does not imply faster transcription or sustained real-time inference. Standard mode spent longer refining later groups. Use `node scripts/checkLocalRecording.mjs --standard` for that comparison or omit the flag for Lightweight. An optional `--port=5187` selects another loopback server.

## Browser recording replay

On the same ThinkPad, a headless Edge session captured the first three synthetic English fixtures through a simulated microphone. It stopped after about 26 seconds. Both runs used automatic speech detection, Qwen3 0.6B and Lightweight processing. Times below are wall-clock seconds from a single run per version. Upload and map durations can overlap.

| Measure | Original | Updated |
| --- | ---: | ---: |
| Captured WAV duration | 22.79 | 24.17 |
| First 10-second transcription request | 37.95 | 7.40 |
| Second 10-second request | 25.78 | 11.88 |
| Final partial request | 17.03 | 8.45 |
| First successful map response from recording start | 97.30 | 33.78 |
| Final map response from recording start | 104.08 | 47.93 |
| Summary request | 104.20 | 0.18 |
| Recording start to summary response | 208.27 | 48.39 |
| Stop to summary response | 182.41 | 22.40 |

The original WhisperX run and direct faster-whisper replay used the same multilingual base model. The new decoder uses greedy search and language detection on the encoded window. The shorter original WAV ended before the last sentence of the suggestion. Both included the Friday decision, two assignments and Wednesday question. Only the original summary included an unrelated microphone follow-up copied from the old prompt. The local recap now selects excerpts. This is a small correctness check, with no claim of general speech accuracy or sustained real-time throughput. Paging, model residency and other applications affect the results.

A separate standard Ollama request on the first passage failed validation after 98.33 seconds originally. The updated path returned the decision and task in 24.99 seconds using transcript recovery. This separate request is excluded from the replay totals.

Two isolated 10-second uploads through Vite averaged 4.05 seconds with automatic detection and 4.41 seconds with English fixed, previously 10.07 and 5.99 seconds. Both settings returned the same English wording on these clips. These four requests ran sequentially without competing map inference. The Python process reported about 460 MiB of private committed memory after these uploads, versus about 1,178 MiB sampled during the original replay. These are snapshots at different stages, not peak memory measurements.

### Reproduce on Windows

Use the README live setup, Edge, FFmpeg and a local Ollama service with `qwen3:0.6b`. Run the transcription server on port 8000 and Vite on 127.0.0.1 port 5173 with mock mode off and a local transcription target. With no real meeting running, use PowerShell from the repository root.

```powershell
.\scripts\localSpeech.ps1
node scripts/checkLocalRecording.mjs
```

The script uses a fresh browser profile, limits processing to six local requests and checks the final chunk, microphone release, visible map, assignments, recap, WAV link and playback. It prints timings and synthetic excerpts. A heavily loaded machine may miss the final question before Stop. Investigate that as a capture failure.

## Earlier service-only benchmark

**Use fixed English for English speech on this laptop.** The short test kept up with a small queue, but some passages took over 30 seconds to reach the map. Automatic language detection had little spare capacity.

## Measured on a ThinkPad T495s

Windows 11 Pro, Ryzen 5 PRO 3500U (4 cores, 8 threads), 8 GB installed, about 5.9 GiB usable. WhisperX 3.8.6 ran base INT8 on CPU with cached Silero. Ollama 0.40.16 ran Qwen3 0.6B (7df6b6e09427) with reasoning off, 2 CPU threads, 2,048 context, temperature zero and up to 96 output tokens per call. Whisper startup took about 81 seconds and is excluded. Ollama was warm in both measured runs.

| Metric | English selected | Auto detection |
| --- | ---: | ---: |
| Mean speech time per 10 s clip | 6.67 s | 10.06 s |
| Slowest clip | 10.18 s | 14.07 s |
| Clips over 10 s | 1/8 | 4/8 |
| Maximum wait to start transcription | 0.21 s | 6.44 s |
| Mean map time, 5 updates | 5.17 s | 5.74 s |
| Slowest map update | 8.02 s | 8.77 s |
| Largest delay from completed clip to map | 32.97 s | 40.90 s |
| Final map after last clip ready | 16.38 s | 13.39 s |
| Clips with overlapping map work | 4/8 | 6/8 |
| Ollama calls, prompt / output tokens | 6, 475 / 115 | 5, 418 / 109 |

The last update can drain immediately after transcription finishes. Batch boundaries depend on when clips finish. The final delay alone is a poor way to compare modes. For delays from a spoken word, add its remaining time in the 10-second clip. No retries or failed requests in these two runs.

[English observations](benchmarks/qwen-en.jsonl) and [automatic observations](benchmarks/qwen-auto.jsonl) include source text, raw tags, timings in milliseconds, and the resulting map. An offline regression test replays the responses through the current merge code. After timing, we capped fan-out at four children and shortened clipped titles. Those changes affect presentation and grouping, with no change to model inputs.

## Quality and limitations

Both runs kept 15 sentences, including the Friday launch, $500 budget, Tuesday training, room capacity and blue logo. The four expected assignment passages for Alex, Sam, Lisa and David were captured in both runs. The Wednesday proposal and pizza question did not become tasks. Alex's two related actions stayed together. This is a development fixture with a clean synthetic voice, short pauses and known wording. The English task rules can miss indirect assignments and mistake predictions for commitments. Topic labels may be generic. One run tagged a sentence about food as “logo”, which the source check rejected.

The first prototype used Qwen for both topic and task labels. It produced 13 tasks from four assignment passages and a peak audio queue of 53.94 seconds with automatic detection. That run included a cold model load. After switching to keyword extraction and local commitment rules, an earlier English run averaged 4.68 seconds for speech and 3.26 seconds for mapping. Laptop load and prompt caching vary. The two recorded runs above used the same implementation.

This replay exercises the live client request functions, the WhisperX HTTP route, and the live map handler in-process. It excludes browser rendering, microphone capture, long meetings, conferencing software, manual reviews and final summaries. A clean short replay cannot establish sustained production capacity.

## Repeat locally

Use a terminal in the repository with Node 22, dependencies, FFmpeg, Windows SAPI and the cached transcription setup from [the README](../README.md). Start the local WhisperX service on port 8000 and Ollama with `qwen3:0.6b` already downloaded. With the models available locally, the replay needs no cloud credentials.

```powershell
.\scripts\localSpeech.ps1
node --import tsx scripts/benchmarkLocal.ts 8000 en
node --import tsx scripts/benchmarkLocal.ts 8000 auto
```

Each invocation replays eight 10-second WAV files from `.cache/local-speech` at ten-second intervals. The first complete chunk arrives at time zero. The independent map queue uses the application's 20-second minimum interval during speech and flushes at the end. The runner limits calls to 16 per invocation and only contacts loopback. Compare the final processed count with the segment count and inspect the transcript, assignments and labels. The developer runner does not change application settings.
