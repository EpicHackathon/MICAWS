# Transcript correction evaluation

November 30, 2026. These are two separate six-case smoke tests. No private meeting data was used.

## Local audio recognition

Six temporary WAV files synthesized with espeakng-loader 0.2.4 were passed through the project WhisperX Transcriber on CPU using the cached base model, int8, Silero VAD, and explicit source language. Times exclude model loading. Input was clean synthetic speech with one voice per language.

| Language | Reference | WhisperX output | Seconds |
| --- | --- | --- | ---: |
| en | We will review the budget on Friday. | We will review the budget on Friday. | 11.34 |
| en | We did not approve the new contract. | We did not approve the new contract. | 7.03 |
| es | Vamos a revisar el presupuesto el viernes. | Vamos a ver y saben de su puesto de mieles. | 7.88 |
| es | No aprobamos el nuevo contrato. | Nos aprobamos el nuevo contato. | 9.12 |
| fr | Nous allons examiner le budget vendredi. | ou n'empêche pas, il n'est rien à me dire. | 24.75 |
| fr | Nous refusons le nouveau contrat. | de la fissure du bouteau. | 10.20 |

Exact text matches were 2/2 English, 0/2 Spanish and 0/2 French. The Spanish contract example lost its negation. These six synthetic clips cannot establish accuracy for human speakers or isolate the contribution of TTS pronunciation. Reproduce with the project WhisperX virtual environment, cached models, and the optional espeakng-loader package using python scripts/evaluate_correction_audio.py.

## Contextual wording checks

Gemini 3.5 Flash-Lite received six synthetic text inputs under a six-request, free-tier-only allowance. Each request used the application correction prompt, output schema and patch validator. Arguments and expected outputs are frozen in scripts/evaluate_correction_text.ts. These deliberately constructed text cases were independent of the WhisperX outputs above.

| Language | Input | Result after patch validation | Latency | Total tokens |
| --- | --- | --- | ---: | ---: |
| en | Add a cash layer. | Add a cache layer. | 1350 ms | 103 |
| en | We did not approve release. | We did not approve release. | 726 ms | 103 |
| es | Vamos a botar en las elecciones. | Vamos a votar en las elecciones. | 613 ms | 108 |
| es | No aprobamos el nuevo contrato. | No aprobamos el nuevo contrato. | 520 ms | 98 |
| fr | Le quai longe la voix ferrée. | Le quai longe la voie ferrée. | 633 ms | 119 |
| fr | La réunion est prévue mardi. | La réunion est prévue mardi. | 960 ms | 98 |

Three intended repairs succeeded and all three already-correct controls were preserved. Total usage was 629 reported tokens across six requests. Expected charge on the user-confirmed free tier was $0 under the published standard text rates. Billing records were not inspected. [Google pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

## Acceptance decision

Automatic checking is opt-in. A person accepts each wording change. This sample is too small to justify unattended acceptance or a claim of reliable multilingual recognition. Next evaluate paired recordings and corrected outputs against independently reviewed references, including accents, overlap, proper names, negation, and dates. Measure harmful changes to already-correct passages separately from successful repairs. Record queue delay and provider latency under the shared budget. Further live evaluation requires a new authorization.

## December 1 human speech evaluation

Six public test recordings were transcribed locally with WhisperX base on CPU. Gemini reviewed only the recognized text, one clip per request, without audio, reference answers or neighboring passages. Each language contributed the first two eligible short clips with different reference IDs from the pinned archives. These are people reading passages, so this measures recognition and isolated wording suggestions on read speech. Dataset credit goes to the FLEURS authors. [Google FLEURS, pinned revision](https://huggingface.co/datasets/google/fleurs/tree/d7c758a6dceecd54a98cac43404d3d576e721f07) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

| Locale | WAV ID | Reference words | WhisperX word errors | Errors if suggestion accepted |
|---|---|---:|---:|---:|
| English (US) | 1003119935936341070 | 19 | 1 | 1 |
| Spanish (Latin America) | 1008205615316519958 | 22 | 0 | 0 |
| French (France) | 10043298898524273336 | 20 | 6 | 6 |
| English (US) | 10052240106321793346 | 21 | 3 | 5 |
| Spanish (Latin America) | 10084850086754329587 | 15 | 0 | 0 |
| French (France) | 10138021779681596478 | 26 | 14 | 8 |

Across 123 reference words, normalized word errors fell from 24 (19.5%) to 20 (16.3%). One French passage improved, one English passage worsened, and a second French suggestion changed wording without reducing the error count. Both already-correct passages stayed intact. This metric ignores case and punctuation and counts all word edits equally. Human review remains necessary.

Each stage received its own burst of six jobs. WhisperX took 4.45–7.95 seconds per clip and the last clip waited 27.25 seconds before recognition began. The separate serial Gemini review took 0.55–2.58 seconds per request, with a maximum wait of 3.79 seconds. Six standard text requests to Gemini 3.5 Flash-Lite used 705 reported tokens. Expected cost was $0 on the user-confirmed free tier. Billing records were not inspected. These measurements exclude the browser and production queue. The ten-meeting, two-hour latency gate remains open. [Google pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

### Reproducing the measurement

Run the following from the repository root in PowerShell. The first command uses the configured WhisperX environment, cached model and public dataset. The second makes up to six live provider requests and requires a fresh approved free-tier budget. The last scores existing output offline. Use new temporary filenames for each run.

```powershell
.\.venv-whisperx\Scripts\python.exe scripts/evaluate_human_audio.py --output "$env:TEMP/fleurs-asr.json"
node --env-file=.env.local --import tsx scripts/evaluate_correction_text.ts --confirmed-free-tier --human-results "$env:TEMP/fleurs-asr.json" > "$env:TEMP/fleurs-review.jsonl"
python scripts/evaluate_human_audio.py --score "$env:TEMP/fleurs-asr.json" "$env:TEMP/fleurs-review.jsonl"
```

## December 3 overlapping meeting speech

The local benchmark uses meeting ES2004a from the AMI Meeting Corpus and the manual v1.6.2 per-speaker word annotations. The first five minutes of the mixed-headset recording are divided into disjoint 12-second windows. Before recognition, the script selects the first two windows with no annotated word overlap and the two with the most overlap. Each candidate must contain at least 12 annotated words. Overlap is the time covered by annotated words from at least two distinct speakers. [AMI corpus and license](https://groups.inf.ed.ac.uk/ami/download/) · [Audio mirror, pinned revision](https://huggingface.co/datasets/FluidInference/ami-corpus-mirror/tree/722d8891643e1e4dc62cfd0d198fa05a1646c3cc)

To reproduce from the repository root in PowerShell, download the annotations and the first 10 MB of the WAV into temporary storage. Run with the configured WhisperX environment and cached base model.

```powershell
$annotations = Join-Path $env:TEMP 'ami-manual-1.6.2.zip'
$audio = Join-Path $env:TEMP 'ES2004a.Mix-Headset.wav'
curl.exe -fL 'https://groups.inf.ed.ac.uk/ami/AMICorpusAnnotations/ami_public_manual_1.6.2.zip' -o $annotations
curl.exe -fL --range 0-9999999 'https://huggingface.co/datasets/FluidInference/ami-corpus-mirror/resolve/722d8891643e1e4dc62cfd0d198fa05a1646c3cc/sdm/ES2004a.Mix-Headset.wav' -o $audio
.\.venv-whisperx\Scripts\python.exe scripts/evaluate_meeting_overlap.py $annotations $audio
```

Word error counts use the same normalization as the FLEURS evaluation. A reference word belongs to the window containing its midpoint. Overlapping words are ordered by onset for scoring. Two intelligible simultaneous words can be transcribed in either order, so this metric can penalize a legitimate ordering. Natural recording noise was neither controlled nor independently rated. The recognition stage runs locally.

| Start (seconds) | Overlap (seconds) | Reference words | Word errors |
|---:|---:|---:|---:|
| 12 | 0.00 | 29 | 9 |
| 96 | 0.00 | 33 | 5 |
| 24 | 1.72 | 26 | 10 |
| 288 | 1.01 | 20 | 8 |

WhisperX made 14 errors across 62 reference words (22.6%) in the two controls and 18 across 46 words (39.1%) in the two overlap windows. These four excerpts from one English meeting do not establish the effect of overlap across meetings or languages. Retain manual approval for wording changes.

A separate paired review used four authorized Gemini 3.5 Flash-Lite free-tier requests, one per recognized excerpt. Only recognized text was sent. The model saw neither audio nor references nor neighboring passages. The repeat WhisperX run reproduced all four baseline scores. Gemini left both overlapping excerpts unchanged. It changed one control's wording without changing its error count. Total errors remained 32 across 108 words. The four calls used 448 reported tokens and took 2.00–4.79 seconds each. Expected cost on the user-confirmed free tier was $0. Billing records were not inspected.

For a future authorized paired run, add `--output "$env:TEMP/ami-asr.json"` to the recognition command above. Then use that file as the input to the December 1 review and offline scoring commands, choosing a fresh review output filename. Measuring the effect of neighboring context, rated noise, and sustained ten-meeting load remains open.

### Paired review with neighboring speech

Use the same pinned AMI inputs and add `--with-context --output "$env:TEMP/ami-context.json"` to the local recognition command. The evaluator recognizes the immediately preceding and following 12 seconds of audio for each target, reusing recognition when windows coincide. The pinned 10 MB audio prefix includes the required final window at 300–312 seconds. References stay local for scoring. Independent read-speech files that omit neighboring text still run as isolated passages.

Before spending provider quota, compare target IDs, reference texts, and recognized target texts with the saved isolated run. Use a fresh review filename and the same model and prompt for a paired comparison. Each four-target review costs up to four requests. Only the target and its recognized neighbors enter the request. A single completion per condition cannot separate the effect of context from model variability.

Local preparation reproduced all four isolated target texts, references and scores exactly. Targets at 96 and 288 seconds had speech on both sides. The 12-second target had only following speech and the 24-second target had only preceding speech. Silent neighboring windows were omitted. The four authorized live reviews with neighboring speech returned exactly the same target texts as the isolated reviews. Error counts stayed at 9, 5, 10 and 8 for the 12-, 96-, 24- and 288-second targets respectively (32 errors across 108 reference words). The model proposed the same edit to the 96-second control in both conditions and left the other three targets untouched. The context condition used 568 reported tokens versus 448 in isolation, with request times of 0.77–8.04 seconds. Expected charge was $0 on the user-confirmed free tier. Billing records were not inspected. This small paired result supports keeping human approval and leaves the benefit of context on other meetings open.
