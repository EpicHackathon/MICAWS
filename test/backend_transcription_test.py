"""Fast regression checks with a stub model; no downloads or GPU required."""
import importlib.util
from pathlib import Path
import sys
import tempfile
import types
import unittest
from unittest.mock import Mock, patch

fake_whisper = types.ModuleType("whisperx")
fake_utils = types.ModuleType("whisperx.utils")
fake_utils.LANGUAGES = {"en": "english", "es": "spanish"}
with patch.dict(sys.modules, {"whisperx": fake_whisper, "whisperx.utils": fake_utils}):
    spec = importlib.util.spec_from_file_location("transcription_under_test", Path(__file__).parents[1] / "transcription/whisperx/transcription.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)


class LanguageTests(unittest.TestCase):
    def test_auto_and_explicit_language_keep_original_transcription_with_offsets(self):
        fake_whisper.load_audio = Mock(return_value=types.SimpleNamespace(size=16000))
        model = Mock()
        model.transcribe.return_value = {"segments": [{"text": " Hola ", "start": 0.2, "end": 0.9}]}
        fake_whisper.load_model = Mock(return_value=model)
        with patch.object(module.shutil, "which", return_value="ffmpeg"), tempfile.NamedTemporaryFile() as audio:
            transcriber = module.Transcriber()
            for language, expected in [("es", "es"), ("auto", None)]:
                result = transcriber.transcribe_chunk(audio.name, "chunk", 5, language=language)
                self.assertEqual(result[0]["start"], 5.2)
                self.assertEqual(result[0]["text"], "Hola")
                self.assertEqual(model.transcribe.call_args.kwargs["language"], expected)
                self.assertEqual(model.transcribe.call_args.kwargs["task"], "transcribe")
            with self.assertRaisesRegex(ValueError, "Unsupported source language"):
                transcriber.transcribe_chunk(audio.name, "chunk", language="invalid")


class LiveDecoderTests(unittest.TestCase):
    def test_stream_consumed_under_lock_with_language_offsets_and_empty_speech(self):
        fake = types.ModuleType("faster_whisper")
        class FakeModel:
            def __init__(self, *args, **kwargs):
                self.supported_languages = ["en", "es"]
                self.transcribe = Mock()

            def generate_segments(self, features, tokenizer):
                tokenizer.language_code = "es"
                yield from speech()
        fake.WhisperModel = FakeModel
        with patch.dict(sys.modules, {"faster_whisper": fake}):
            spec = importlib.util.spec_from_file_location("live_under_test", Path(__file__).parents[1] / "transcription/live_decoder.py")
            decoder = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(decoder)
            engine = decoder.LiveDecoder()
            model = engine.model

        def speech():
            self.assertTrue(engine.lock.locked())
            yield types.SimpleNamespace(text=" Hola ", start=0.12, end=0.46)
            yield types.SimpleNamespace(text="  ", start=0.5, end=0.7)

        for language in ("es", "auto"):
            model.transcribe.return_value = (model.generate_segments(None, types.SimpleNamespace(language_code="en")), None)
            result = engine.transcribe_chunk(Path("test.wav"), "chunk", 20, language)
            self.assertEqual(result, [dict(id="chunk-0", text="Hola", start=20.12, end=20.46, speaker=None, language="es")])
            self.assertEqual(model.window_language, "es")
            options = model.transcribe.call_args.kwargs
            self.assertEqual(options["language"], "en" if language == "auto" else language)
            self.assertEqual(options["multilingual"], language == "auto")
            self.assertTrue(options["vad_filter"])
            self.assertEqual(options["task"], "transcribe")
        model.transcribe.return_value = (iter(()), None)
        self.assertEqual(engine.transcribe_chunk(Path("quiet.wav"), "quiet", 0, "en"), [])


if __name__ == "__main__":
    unittest.main()
