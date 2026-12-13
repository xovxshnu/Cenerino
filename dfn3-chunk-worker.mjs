/* Runs DeepFilterNet3 on one segment for audio-worker.mjs's parallel path (browser or Node). */
const isBrowserWorker = typeof self !== 'undefined' && typeof self.postMessage === 'function';
let port = null;
if (!isBrowserWorker) ({ parentPort: port } = await import('node:worker_threads'));
const reply = (message, transfer = []) => (isBrowserWorker ? self.postMessage(message, transfer) : port.postMessage(message, transfer));

let df = null;
let model = null;

function onMessage(data) {
  try {
    if (data.type === 'init') {
      return import('./vendor/deepfilternet3/df.mjs').then(mod => {
        mod.initSync(data.module);
        df = mod;
        model = data.model;
        reply({ type: 'ready' });
      }).catch(error => reply({ type: 'error', id: -1, message: error?.message || String(error) }));
    }
    const { id, samples, delay, thresholds } = data;
    const t0 = performance.now();
    const state = df.df_create(model, 100);
    if (thresholds) df.df_set_thresholds(state, ...thresholds);
    const createMs = performance.now() - t0;
    const hop = df.df_get_frame_length(state);
    const total = Math.ceil((samples.length + delay) / hop) * hop;
    const padded = new Float32Array(total);
    padded.set(samples);
    const out = new Float32Array(total);
    for (let start = 0; start < total; start += hop) out.set(df.df_process_frame(state, padded.subarray(start, start + hop)), start);
    const aligned = out.slice(delay, delay + samples.length);
    reply({ type: 'done', id, samples: aligned, createMs, runMs: performance.now() - t0 - createMs }, [aligned.buffer]);
  } catch (error) {
    reply({ type: 'error', id: data?.id ?? -1, message: error?.message || String(error) });
  }
}

if (isBrowserWorker) self.onmessage = event => onMessage(event.data);
else port.on('message', onMessage);
