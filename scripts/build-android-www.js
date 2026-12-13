const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www-android');
async function build() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const mobileIndex = fs.readFileSync(path.join(root, 'mobile/index.html'), 'utf8').replaceAll('../assets/', 'assets/');
  fs.writeFileSync(path.join(out, 'index.html'), mobileIndex);
  for (const [source, destination] of [
    ['mobile/mobile.css', 'mobile.css'],
    ['mobile/brand.css', 'brand.css'],
    ['mobile/studio.css', 'studio.css'],
    ['mobile/latency.css', 'latency.css'],
    ['app.js', 'app.js'],
    ['audio-processing.js', 'audio-processing.js'],
    ['audio-worker.mjs', 'audio-worker.mjs'],
    ['dfn3-chunk-worker.mjs', 'dfn3-chunk-worker.mjs'],
    ['audio-alignment.mjs', 'audio-alignment.mjs'],
  ]) fs.copyFileSync(path.join(root, source), path.join(out, destination));
  fs.cpSync(path.join(root, 'vendor/gtcrn'), path.join(out, 'vendor/gtcrn'), { recursive: true });
  fs.cpSync(path.join(root, 'vendor/deepfilternet3'), path.join(out, 'vendor/deepfilternet3'), { recursive: true });
  fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
  for (const asset of ['cenerino-emblem.png', 'cenerino-mark.png']) fs.copyFileSync(path.join(root, 'assets', asset), path.join(out, 'assets', asset));
  await esbuild.build({
    entryPoints: [path.join(root, 'mobile/studio-app.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    outfile: path.join(out, 'studio-app.js'),
  });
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
  await esbuild.build({
    entryPoints: [path.join(root, 'mobile/latency-ui.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    outfile: path.join(out, 'latency-ui.js'),
  });
}
build().catch(error => { console.error(error); process.exitCode = 1; });
