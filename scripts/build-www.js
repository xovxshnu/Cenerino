const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const file of ['index.html', 'styles.css', 'app.js', 'audio-processing.js', 'audio-worker.mjs', 'audio-alignment.mjs', 'favicon.svg', 'realtime-processor.js', 'realtime-worklet.js', 'realtime-worker.mjs']) {
  fs.copyFileSync(path.join(root, file), path.join(out, file));
}
fs.cpSync(path.join(root, 'vendor'), path.join(out, 'vendor'), { recursive: true });
