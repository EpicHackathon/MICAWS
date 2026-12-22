import logging
import math
import os
from importlib.metadata import version
import shutil
from contextlib import asynccontextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(app: FastAPI):
    engine = os.getenv("MICAWS_TRANSCRIPTION_ENGINE")
    if not engine:
        # Existing WhisperX environments may predate per-window language detection.
        engine = "faster-whisper" if tuple(map(int, version("faster-whisper").split(".")[:2])) >= (1, 2) else "whisperx"
    logger.info("Loading %s. Wait for Application startup complete before recording.", engine)
    if engine == "faster-whisper":
        from transcription.live_decoder import LiveDecoder
        app.state.transcriber = LiveDecoder()
    elif engine == "whisperx":
        from transcription.whisperx.transcription import Transcriber
        app.state.transcriber = Transcriber()
    else:
        raise ValueError("MICAWS_TRANSCRIPTION_ENGINE must be faster-whisper or whisperx")
    try:
        yield
    finally:
        app.state.transcriber = None


app = FastAPI(title="MICAWS Transcription API", lifespan=lifespan)


@app.get("/api/transcribe/health")
def transcription_health():
    return {"status": "ready"}


@app.post("/api/transcribe")
def transcribe_audio(
    request: Request,
    audio: Annotated[UploadFile, File()],
    chunk_id: Annotated[str, Form()],
    start_seconds: Annotated[float, Form()] = 0.0,
    language: Annotated[str, Form()] = "auto",
) -> list[dict]:
    if not chunk_id.strip() or not math.isfinite(start_seconds) or start_seconds < 0:
        raise HTTPException(400, "Provide a chunk ID and a finite, nonnegative start time.")
    if language != "auto" and language not in request.app.state.transcriber.languages:
        raise HTTPException(400, "Unsupported source language. Choose automatic detection or a supported Whisper language.")
    try:
        with TemporaryDirectory(prefix="micaws-") as directory:
            path = Path(directory) / "recording"
            with path.open("wb") as destination:
                shutil.copyfileobj(audio.file, destination)
            if not path.stat().st_size:
                raise HTTPException(400, "The recording is empty.")
            return request.app.state.transcriber.transcribe_chunk(path, chunk_id, start_seconds, language=language)
    except HTTPException:
        raise
    except Exception as error:
        logger.exception("Transcription failed")
        raise HTTPException(500, "Transcription failed. Check the Python server terminal.") from error
