import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  resolve: { alias: { 'onnx-assets': fileURLToPath(new URL('.', import.meta.resolve('onnxruntime-web/wasm'))) } },
  worker: { format: 'es' },
  envDir: fileURLToPath(new URL('../..', import.meta.url)),
  server: { proxy: { '/api': 'http://127.0.0.1:4100' } },
});
