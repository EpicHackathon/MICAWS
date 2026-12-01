"""Score a local WhisperX worker on a bounded, pinned sample of public FLEURS read speech."""
import argparse
import json
import os
from pathlib import Path
import re
import sys
import tarfile
import tempfile
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from urllib.request import Request, urlopen

REVISION = "d7c758a6dceecd54a98cac43404d3d576e721f07"
BASE = f"https://huggingface.co/datasets/google/fleurs/resolve/{REVISION}/data"


def tokens(text):
    return re.findall(r"[^\W_]+", unicodedata.normalize("NFC", text).casefold())


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, word in enumerate(a, 1):
        nxt = [i]
        for j, other in enumerate(b, 1):
            nxt.append(min(row[j] + 1, nxt[-1] + 1, row[j - 1] + (word != other)))
        row = nxt
    return row[-1]


def sample(locale, folder):
    with urlopen(f"{BASE}/{locale}/test.tsv", timeout=40) as response:
        rows = [line.decode("utf-8").rstrip("\r\n").split("\t") for line in response]
    refs = {r[1]: r for r in rows}
    request = Request(f"{BASE}/{locale}/audio/test.tar.gz?benchmark=prefix16m",
                      headers={"Range": "bytes=0-16777215"})
    clips = []
    with urlopen(request, timeout=60) as response, tarfile.open(fileobj=response, mode="r|gz") as archive:
        for entry in archive:
            name = Path(entry.name).name
            if name not in refs or not entry.isfile() or entry.size > 1024 * 1024:
                continue
            row = refs[name]
            if not 48000 <= int(row[5]) <= 192000 or any(c["reference_id"] == row[0] for c in clips):
                continue
            path = folder / f"{locale}-{name}"
            path.write_bytes(archive.extractfile(entry).read())
            clips.append(dict(locale=locale, filename=name, reference_id=row[0], reference=row[2],
                              duration=int(row[5])/16000, path=path))
            if len(clips) == 2:
                return clips
    raise RuntimeError(f"Two suitable {locale} clips were not found in the bounded archive prefix")


def score_pairs(asr_file, review_file):
    clips = json.loads(asr_file.read_text(encoding="utf-8-sig"))
    raw = review_file.read_bytes()
    encoding = "utf-16" if raw.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
    results = [json.loads(line) for line in raw.decode(encoding).splitlines() if line.strip()]
    by_id = {result["id"]: result for result in results}
    if len(by_id) != len(results):
        raise ValueError("Duplicate correction result ID")
    for clip in clips:
        result = by_id.get(clip["filename"])
        if result is None or "actual" not in result:
            print(json.dumps(dict(locale=clip["locale"], filename=clip["filename"], reviewed=False)))
            continue
        if (result["target"], result["expected"]) != (clip["transcript"], clip["reference"]):
            raise ValueError("Mismatched transcript or reference for " + clip["filename"])
        words = tokens(clip["reference"])
        print(json.dumps(dict(locale=clip["locale"], filename=clip["filename"], reviewed=True,
                              words=len(words), before=clip["word_errors"],
                              after=distance(words, tokens(result["actual"])),
                              changed=result["target"] != result["actual"])))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--output", type=Path)
    mode.add_argument("--score", nargs=2, type=Path, metavar=("ASR_JSON", "REVIEW_JSONL"))
    args = parser.parse_args()
    if args.score:
        score_pairs(*args.score)
        return
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from transcription.whisperx.transcription import Transcriber

    with tempfile.TemporaryDirectory() as tmp:
        with ThreadPoolExecutor(max_workers=3) as downloads:
            groups = list(downloads.map(lambda locale: sample(locale, Path(tmp)), ("en_us", "es_419", "fr_fr")))
        engine = Transcriber(model_name="base")
        start = time.monotonic()

        def run(clip):
            begin = time.monotonic()
            segments = engine.transcribe_chunk(clip["path"], clip["filename"], language=clip["locale"][:2])
            end = time.monotonic()
            original = " ".join(s["text"] for s in segments)
            ref = tokens(clip["reference"])
            result = {k:v for k,v in clip.items() if k != "path"}
            result.update(transcript=original, reference_words=len(ref), word_errors=distance(ref,tokens(original)),
                          queue_seconds=round(begin-start,3), service_seconds=round(end-begin,3),
                          latency_seconds=round(end-start,3))
            print(clip["locale"],clip["filename"],result["word_errors"],flush=True)
            return result

        # Submit all six jobs together to one warm CPU worker. Queue time includes waiting for earlier clips.
        with ThreadPoolExecutor(max_workers=1) as worker:
            jobs = [worker.submit(run, clip) for group in zip(*groups) for clip in group]
            results = [job.result() for job in jobs]
        args.output.write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding="utf-8")


if __name__ == "__main__":
    main()
