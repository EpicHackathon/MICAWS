# Local live map benchmark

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
