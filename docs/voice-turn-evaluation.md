# Overview voice turn evaluation

Tested on 12 December 2026 using recorded QA audio and disposable shops. Overview now runs Silero VAD locally in a browser worker with WebRTC VAD as its fallback. The browser requests device echo cancellation and noise suppression. Recognition can start after 200 ms of quiet while Overview holds the result for a 450 ms pause. Resumed speech invalidates the provisional result. Sarvam transcribes the captured turn and Pankti checks whether it is complete and addressed to the assistant before submitting it. The Pipecat and hosted automatic endpoint comparisons below are experimental. Speech detection alone cannot establish who a remark is for.

## What the restaurant test measures

The same clip stream contains two Hindi sales questions, a rice question with an 800 ms hesitation, a quieter English instruction addressed to Amit, and a Hindi request to set cauliflower stock to zero. Synthetic fan noise, hiss and clinks continue between questions. Each run creates a temporary shop, seeds ₹380 sales, 12.5 kg rice and 2 kg cauliflower, and uses the real Overview decision, report, database and streamed Sarvam speech routes. The provider's final transcript is injected in place of a second transcription. The benchmark sends audio at conversational speed and measures from the last fixture word to receipt of the first audible PCM samples. Device playback adds further delay.

| Detector and transcription | Sales, two questions | Rice | Stock change, first spoken receipt | Coworker |
| --- | --- | --- | --- | --- |
| Sarvam automatic | 3.03–3.31 s | 2.62 s | 5.49 s | Ignored |
| OpenAI semantic VAD, medium | 3.23–3.24 s | 3.04 s | 5.28 s | Ignored |
| Silero + Smart Turn, 200 ms / 0.50, Sarvam manual, two runs | 1.89–2.42 s | 1.57–2.01 s | 5.13–6.11 s | Split and answered in both runs |
| Silero + Smart Turn, 450 ms / 0.85, Sarvam manual | 2.52–2.88 s | 2.23 s | 6.56 s | Kept together and ignored |

The 200 ms setting marks the sales and rice endpoints in about 0.28–0.34 s on this computer, including CPU feature extraction and inference. Silero first triggers after seven silent 32 ms frames. Smart Turn considers the unfinished Hindi phrase incomplete and cancels the pending silence fallback on resumption. It also considers the final stock instruction incomplete. The two-second timer recovers that instruction about 2.04 s after the final word. All four configurations set cauliflower to zero and left menu availability intact. Replaying the stock request with the same turn ID left the inventory version unchanged. The manual hybrid sometimes answered a Hindi question in English. These fixtures start a fresh conversation without an explicit Hindi preference. The 450 ms run saved the inventory change in 6.07 s. It also used the silence fallback.

The 450 ms candidate merits further recorded testing with a stable conversation language, overlapping voices and speaker playback. Keep the service listening while a candidate endpoint is evaluated and discard speculative work on resumption. Only a complete, addressed command should reach a write. Live shadow evaluation would need consent for the audio it receives.

## Mixed-language speech

With the first 12 complete Hindi–English read-aloud clips in CS-FLEURS test split order, count an early endpoint when a decision arrived at least half a second before the last audible sample. Each clip is treated as one intended turn. This measures the risk of taking the floor during a reading. Recordings have no per-pause conversation labels or regional accent labels. Median delay includes local inference. [CS-FLEURS recordings](https://huggingface.co/datasets/Trelis/cs-fleurs-hineng-read-test)

| Silence before acoustic check | Completion probability threshold | Clips with an early endpoint | Median final endpoint delay |
| --- | --- | --- | --- |
| 200 ms | 0.50 | 10 of 12 | 0.26 s |
| 450 ms | 0.50 | 4 of 12 | 0.52 s |
| 450 ms | 0.85 | 3 of 12 | 0.52 s |

All 12 eventually reached a final endpoint in each configuration. Settings were compared on these same clips. In a separate model-only check of 25 labeled examples from the first 100 rows of Pipecat’s v3.1 test set, v3.2 correctly classified 16/16 human English, 2/2 human Spanish, 3/3 synthetic Hindi, 2/3 synthetic Marathi and 1/1 synthetic Bengali examples. The Marathi error marked an incomplete thought complete. These are small convenience samples. [Pipecat evaluation data](https://huggingface.co/datasets/pipecat-ai/smart-turn-data-v3.1-test)

## Reproduce

Use a configured checkout with MongoDB, ffmpeg and a Node runtime whose WebSocket constructor accepts headers (tested on Node 26). The hosted runs use the configured Sarvam and OpenAI API keys and create isolated test databases. Run the following from the project root. Model weights and recordings are kept outside the repository.

```sh
work=$(mktemp -d)
TURN_EVAL_EXPORT_DIR="$work" node --env-file=.env evals/hosted-turns.mjs --synthesize
node --env-file=.env evals/hosted-turns.mjs --track "$work"
python3.11 -m venv "$work/env"
"$work/env/bin/pip" install numpy==2.4.6 scipy==1.17.1 onnxruntime==1.32.0 transformers==4.57.6
curl -fL https://huggingface.co/pipecat-ai/smart-turn-v3/resolve/f766f81d3cfdf7737ac64aad813d91bbfd56bf93/smart-turn-v3.2-cpu.onnx -o "$work/smart.onnx"
curl -fL https://huggingface.co/onnx-community/silero-vad/resolve/e71cae966052b992a7eca6b17738916ce0eca4ec/onnx/model.onnx -o "$work/silero.onnx"
OPENBLAS_NUM_THREADS=1 "$work/env/bin/python" evals/local-turns.py "$work" "$work/silero.onnx" "$work/smart.onnx" --pause-ms 450 --threshold .85 > "$work/decisions.json"
TURN_EVAL_MODES=sarvam-pipecat TURN_EVAL_DECISIONS="$work/decisions.json" node --env-file=.env evals/hosted-turns.mjs --track "$work"
```

Supply five authorized audio paths instead of `--synthesize` to use fixed recordings. Synthesizing again can change the timing and voice. The manual replay verifies the PCM hash and sends the local model’s recorded start and end decisions to Sarvam at their measured times. The playback simulator does not route speaker echo, a second simultaneous speaker or a real microphone into the detector. To evaluate a directory of read-aloud FLACs on CPU, add `--readings DIRECTORY` to the Python command. [Pipecat Smart Turn](https://github.com/pipecat-ai/smart-turn) · [Sarvam streaming and manual endpointing](https://docs.sarvam.ai/api/api-guides-tutorials/speech-to-text/realtime-streaming)
