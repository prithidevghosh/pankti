// Silero VAD, MIT (see Silero-LICENSE.txt), ONNX weights from
// onnx-community/silero-vad at e71cae966052b992a7eca6b17738916ce0eca4ec.
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import loader from 'onnx-assets/ort-wasm-simd-threaded.mjs?url';
import wasm from 'onnx-assets/ort-wasm-simd-threaded.wasm?url';
import model from './silero-vad.onnx?url';

env.wasm.numThreads = 1;
env.wasm.wasmPaths = { wasm: new URL(wasm, self.location.href).href, mjs: new URL(loader, self.location.href).href };

self.onmessage = async ({ data: port }) => {
  try {
    const session = await InferenceSession.create(model, { executionProviders: ['wasm'] });
    const rate = new Tensor('int64', BigInt64Array.of(16000n), []);
    const context = new Float32Array(64);
    let state = new Tensor('float32', new Float32Array(256), [2, 1, 128]);
    let previous = 0;
    port.onmessage = async ({ data: { samples, sequence } }) => {
      try {
        if (sequence !== previous + 1) {
          state.data.fill(0);
          context.fill(0);
        }
        previous = sequence;
        const input = new Float32Array(576);
        input.set(context);
        input.set(samples, 64);
        context.set(samples.subarray(448));
        const result = await session.run({ input: new Tensor('float32', input, [1, 576]), state, sr: rate });
        state = result.stateN;
        port.postMessage({ sequence, score: result.output.data[0] });
      } catch {
        port.postMessage({ unavailable: true });
        port.close();
      }
    };
    port.postMessage({ ready: true });
  } catch {
    port.postMessage({ unavailable: true });
    port.close();
  }
};
