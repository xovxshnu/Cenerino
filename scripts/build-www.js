const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www');
async function build() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const file of ['index.html', 'styles.css', 'app.js', 'audio-processing.js', 'audio-worker.mjs', 'dfn3-chunk-worker.mjs', 'audio-alignment.mjs', 'favicon.svg', 'demo-compare.js']) {
    fs.copyFileSync(path.join(root, file), path.join(out, file));
  }
  fs.cpSync(path.join(root, 'vendor'), path.join(out, 'vendor'), { recursive: true });
  fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
  for (const asset of ['cenerino-emblem.png', 'cenerino-mark.png']) {
    fs.copyFileSync(path.join(root, 'assets', asset), path.join(out, 'assets', asset));
  }
  fs.cpSync(path.join(root, 'assets', 'demo'), path.join(out, 'assets', 'demo'), { recursive: true });
  await esbuild.build({
    entryPoints: [path.join(root, 'video-remux.js')],
    bundle: true,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    legalComments: 'eof',
    outfile: path.join(out, 'video-remux.js'),
  });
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
