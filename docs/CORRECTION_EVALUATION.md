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
