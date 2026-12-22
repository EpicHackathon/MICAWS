"""CPU live capture using the Whisper decoder without the alignment stack."""
from pathlib import Path
from threading import Lock

from faster_whisper import WhisperModel


class WindowModel(WhisperModel):
    # The metadata returned by transcribe() contains the seed language.
    # Capture the actual per-window language before yielding speech instead.
    def generate_segments(self, features, tokenizer, *args, **kwargs):
        for segment in super().generate_segments(features, tokenizer, *args, **kwargs):
            self.window_language = tokenizer.language_code
            yield segment


class LiveDecoder:
    def __init__(self):
        # Leave capacity for the browser and concurrent local map inference.
        self.model = WindowModel("base", device="cpu", compute_type="int8", cpu_threads=3)
        self.languages = self.model.supported_languages
        self.lock = Lock()

    def transcribe_chunk(self, path: Path, chunk_id: str, start_seconds: float, language: str):
        # Decoding is lazy. Consume the iterator under the lock so a second
        # meeting cannot start a concurrent decode and exhaust laptop memory.
        with self.lock:
            # In faster-whisper 1.2.1 multilingual detection runs on the
            # already encoded speech, replacing the initial language token
            # before decoding each window. Leaving language unset would
            # additionally encode the same short clip to detect it up front.
            auto = language == "auto"
            segments, _ = self.model.transcribe(
                str(path), language="en" if auto else language, multilingual=auto,
                task="transcribe", vad_filter=True, beam_size=1, temperature=0,
                condition_on_previous_text=False,
            )
            return [
                {
                    "id": f"{chunk_id}-{index}",
                    "start": round(start_seconds + segment.start, 3),
                    "end": round(start_seconds + segment.end, 3),
                    "speaker": None,
                    "language": self.model.window_language if auto else language,
                    "text": segment.text.strip(),
                }
                for index, segment in enumerate(segments) if segment.text.strip()
            ]
