"""Replay the hosted test track through CPU Silero + Pipecat Smart Turn."""
import argparse
import hashlib
import json
import subprocess
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from scipy.signal import resample_poly
from transformers import WhisperFeatureExtractor

RATE = 16000
FRAME = 512


def cpu_session(path):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    return ort.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])


class SmartTurn:
    def __init__(self, model):
        self.session = cpu_session(model)
        self.features = WhisperFeatureExtractor(chunk_length=8)

    def score(self, samples):
        # Upstream expects the last eight seconds, left-padded when shorter.
        recent = samples[-8 * RATE:]
        window = np.pad(recent, (8 * RATE - len(recent), 0))
        features = self.features(window, sampling_rate=RATE, return_tensors="np",
                                 max_length=8 * RATE, do_normalize=True)
        scores = self.session.run(None, {"input_features": features.input_features})
        return float(scores[0].item())


def replay(audio, passages, silero, smart, threshold, pause_ms=200):
    vad = cpu_session(silero)
    state = np.zeros((2, 1, 128), np.float32)
    context = np.zeros(64, np.float32)
    speech_start = last_voiced = None
    checked = False
    events = []
    for offset in range(0, len(audio) - FRAME + 1, FRAME):
        end = offset + FRAME
        frame = audio[offset:end]
        inputs = {"input": np.concatenate((context, frame))[None, :],
                  "state": state, "sr": np.array(RATE, dtype=np.int64)}
        score, state = vad.run(None, inputs)
        context = frame[-64:]
        if score.item() >= 0.5:
            if speech_start is None:
                speech_start = offset
            last_voiced = end
            checked = False
            continue
        if speech_start is None:
            continue
        silence = (end - last_voiced) / RATE
        if silence * 1000 < pause_ms:
            continue
        # A resumption cancels the pending fallback and re-arms the acoustic check.
        if not checked:
            started = time.perf_counter()
            probability = smart.score(audio[max(0, speech_start - 1600):end])
            compute_ms = (time.perf_counter() - started) * 1000
            reason = "complete" if probability > threshold else "wait"
            checked = True
        elif silence >= 2:
            reason, probability, compute_ms = "silence_fallback", None, 0
        else:
            continue
        overlap = [p for p in passages if p["end"] > speech_start / RATE and p["start"] < end / RATE]
        events.append(dict(decision=reason, clips=[p["name"] for p in overlap],
                           start_s=(speech_start + FRAME) / RATE,
                           at_s=round(end / RATE, 3), probability=probability,
                           compute_ms=round(compute_ms, 1),
                           delay_ms=round(1000 * (end / RATE - overlap[-1]["end"]) + compute_ms)
                           if overlap else None))
        if reason != "wait":
            speech_start = None
    return events


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("track_dir", type=Path)
    parser.add_argument("silero_model", type=Path)
    parser.add_argument("smart_turn_model", type=Path)
    parser.add_argument("--threshold", type=float, default=0.5)
    parser.add_argument("--pause-ms", type=int, default=200)
    parser.add_argument("--readings", type=Path, help="Evaluate complete read-aloud .flac clips in a directory")
    args = parser.parse_args()
    if not 0 < args.pause_ms < 2000 or not 0 < args.threshold < 1:
        parser.error("Choose a pause between 0 and 2000 ms and a probability between 0 and 1")
    smart = SmartTurn(args.smart_turn_model)
    if args.readings:
        files = sorted(args.readings.glob("*.flac"))
        if not files:
            parser.error("No .flac recordings found")
        results = []
        for path in files:
            raw = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(path), "-ar", str(RATE),
                                           "-ac", "1", "-f", "f32le", "pipe:1"])
            samples = np.frombuffer(raw, dtype="<f4")
            audible = np.flatnonzero(abs(samples) > 0.009)
            if not len(audible):
                raise ValueError(f"Empty speech recording: {path.name}")
            samples = samples[:audible[-1] + 1]
            duration = len(samples) / RATE
            passage = {"start": 0, "end": duration, "name": path.stem}
            events = replay(np.pad(samples, (0, int(2.5 * RATE))), [passage],
                            args.silero_model, smart, args.threshold, args.pause_ms)
            ends = [event for event in events if event["decision"] != "wait"]
            results.append({
                "clip": path.stem, "early": any(e["at_s"] < duration - 0.5 for e in ends),
                "final": bool(ends and ends[-1]["at_s"] >= duration - 0.5),
                "last_delay_ms": ends[-1]["delay_ms"] if ends else None,
            })
        print(json.dumps(results, indent=2))
        return
    annotation = json.loads((args.track_dir / "passages.json").read_text())
    source = np.fromfile(args.track_dir / "track.s16le", dtype="<i2").astype(np.float32) / 32768
    samples = resample_poly(source, RATE, annotation["rate"])
    events = replay(samples, annotation["passages"], args.silero_model,
                    smart, args.threshold, args.pause_ms)
    digest = hashlib.sha256((args.track_dir / "track.s16le").read_bytes()).hexdigest()
    print(json.dumps({"sha256": digest, "events": events}, indent=2))


if __name__ == "__main__":
    main()
