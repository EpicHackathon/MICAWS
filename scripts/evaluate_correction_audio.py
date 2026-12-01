"""Run the local WhisperX path on synthetic meeting audio. No provider calls."""
import ctypes as c
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import wave

import espeakng_loader

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from transcription.whisperx.transcription import Transcriber

CASES = [
    ("en", "We will review the budget on Friday."),
    ("en", "We did not approve the new contract."),
    ("es", "Vamos a revisar el presupuesto el viernes."),
    ("es", "No aprobamos el nuevo contrato."),
    ("fr", "Nous allons examiner le budget vendredi."),
    ("fr", "Nous refusons le nouveau contrat."),
]


def main():
    library = c.CDLL(espeakng_loader.get_library_path())
    data = Path(espeakng_loader.get_data_path()).parent
    rate = library.espeak_Initialize(2, 0, os.fsencode(data), 0)
    if rate <= 0:
        raise RuntimeError("Speech synthesizer failed to initialize")
    samples = bytearray()

    @c.CFUNCTYPE(c.c_int, c.POINTER(c.c_short), c.c_int, c.c_void_p)
    def collect(buffer, count, _events):
        if buffer and count:
            samples.extend(c.string_at(buffer, count * 2))
        return 0

    library.espeak_SetSynthCallback(collect)
    engine = Transcriber(model_name="base")
    with tempfile.TemporaryDirectory() as directory:
        for language, reference in CASES:
            samples.clear()
            if library.espeak_SetVoiceByName(language.encode()) != 0:
                raise RuntimeError("Missing voice: " + language)
            text = reference.encode()
            if library.espeak_Synth(text, c.c_size_t(len(text)+1), 0, 1, 0, 1, None, None) != 0 or not samples:
                raise RuntimeError("Audio synthesis failed")
            path = Path(directory) / "passage.wav"
            with wave.open(str(path), "wb") as audio:
                audio.setparams((1, 2, rate, 0, "NONE", ""))
                audio.writeframes(samples)
            started = time.monotonic()
            segments = engine.transcribe_chunk(path, "evaluation", language=language)
            print(json.dumps(dict(language=language, reference=reference,
                                  transcript=" ".join(s["text"] for s in segments),
                                  seconds=round(time.monotonic()-started, 2))), flush=True)
    library.espeak_Terminate()


if __name__ == "__main__":
    main()
