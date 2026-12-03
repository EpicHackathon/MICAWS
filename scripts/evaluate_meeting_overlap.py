"""Compare WhisperX with manual AMI word annotations on fixed-duration meeting excerpts."""
import argparse
import json
import os
from pathlib import Path
import sys
import tempfile
import wave
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from evaluate_human_audio import distance, tokens


def windows(annotations):
    words = []
    with ZipFile(annotations) as archive:
        for speaker in "ABCD":
            root = ET.fromstring(archive.read(f"words/ES2004a.{speaker}.words.xml"))
            for w in root.findall("w"):
                if w.get("punc") or not w.text or not tokens(w.text):
                    continue
                if "starttime" in w.attrib and "endtime" in w.attrib:
                    words.append((float(w.attrib["starttime"]), float(w.attrib["endtime"]), speaker, w.text))
    candidates = []
    for start in range(0, 300, 12):
        end = start + 12
        selected = sorted(w for w in words if start <= (w[0] + w[1]) / 2 < end)
        if len(selected) < 12:
            continue
        events = sorted((t, change, speaker) for a, b, speaker, _ in words
                        if b > start and a < end and b > a
                        for t, change in [(max(a, start), 1), (min(b, end), -1)])
        active = dict.fromkeys("ABCD", 0)
        overlap = 0.0
        previous = start
        for t, change, speaker in events:
            if sum(count > 0 for count in active.values()) >= 2:
                overlap += t - previous
            active[speaker] += change
            previous = t
        candidates.append((round(overlap, 3), start, " ".join(w[3] for w in selected)))
    controls = [c for c in candidates if c[0] == 0][:2]
    overlapping = sorted((c for c in candidates if c[0] > 0), key=lambda c: -c[0])[:2]
    if len(controls) != 2 or len(overlapping) != 2:
        raise ValueError("Expected two non-overlap and two overlap windows")
    return controls + overlapping


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("annotations", type=Path)
    parser.add_argument("audio", type=Path, help="ES2004a.Mix-Headset.wav, first five minutes required")
    parser.add_argument("--output", type=Path, help="Optional local recognition/reference JSON for paired review")
    parser.add_argument("--with-context", action="store_true", help="Include recognized adjacent 12-second windows in output")
    args = parser.parse_args()
    if args.with_context and not args.output:
        parser.error("--with-context requires --output")
    excerpts = windows(args.annotations)
    os.environ.setdefault("HF_HUB_OFFLINE", "1")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from transcription.whisperx.transcription import Transcriber
    engine = Transcriber(model_name="base")
    results = []
    with tempfile.TemporaryDirectory() as directory, wave.open(str(args.audio)) as source:
        recognized = {}

        def recognize(start):
            if start in recognized:
                return recognized[start]
            path = Path(directory) / f"{start}.wav"
            rate = source.getframerate()
            source.setpos(rate * start)
            data = source.readframes(rate * 12)
            if len(data) != rate * 12 * source.getnchannels() * source.getsampwidth():
                raise ValueError(f"Incomplete audio window at {start}s")
            with wave.open(str(path), "wb") as target:
                target.setparams(source.getparams())
                target.writeframes(data)
            segments = engine.transcribe_chunk(path, str(start), language="en")
            recognized[start] = " ".join(segment["text"] for segment in segments)
            return recognized[start]

        for overlap, start, reference in excerpts:
            expected = tokens(reference)
            transcript = recognize(start)
            actual = tokens(transcript)
            results.append(dict(locale="en", filename=f"ES2004a-{start}", reference=reference,
                                transcript=transcript, word_errors=distance(expected, actual)))
            if args.with_context:
                previous = recognize(start - 12) if start >= 12 else ""
                following = recognize(start + 12)
                results[-1]["before"] = [previous] if previous.strip() else []
                results[-1]["after"] = [following] if following.strip() else []
            print(json.dumps(dict(start=start, overlap_seconds=overlap, words=len(expected),
                                  word_errors=distance(expected, actual))), flush=True)

    if args.output:
        args.output.write_text(json.dumps(results, ensure_ascii=False), encoding="utf-8")


if __name__ == "__main__":
    main()
