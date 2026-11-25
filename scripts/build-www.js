const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www');
async function build() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const file of ['index.html', 'styles.css', 'app.js', 'audio-processing.js', 'audio-worker.mjs', 'audio-alignment.mjs', 'favicon.svg', 'realtime-processor.js', 'realtime-worklet.js', 'realtime-worker.mjs']) {
    fs.copyFileSync(path.join(root, file), path.join(out, file));
  }
  fs.cpSync(path.join(root, 'vendor'), path.join(out, 'vendor'), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(root, 'native-save.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    outfile: path.join(out, 'native-save.js'),
  });
}
build().catch(error => { console.error(error); process.exitCode = 1; });
