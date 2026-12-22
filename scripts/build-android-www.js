const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www-android');
const { version } = require('../package.json');
async function build() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const mobileIndex = fs.readFileSync(path.join(root, 'mobile/index.html'), 'utf8').replaceAll('../assets/', 'assets/').replaceAll('../design/', 'design/')
    .replace('<html lang="en">', `<html lang="en" data-version="${version}" data-platform="android">`); // read by version-gate.js
  fs.writeFileSync(path.join(out, 'index.html'), mobileIndex);
  fs.mkdirSync(path.join(out, 'design'), { recursive: true });
  for (const [source, destination] of [
    ['mobile/app.css', 'app.css'],
    ['design/tokens.css', 'design/tokens.css'],
    ['design/components.css', 'design/components.css'],
    ['app.js', 'app.js'],
    ['version-gate.js', 'version-gate.js'],
    ['audio-processing.js', 'audio-processing.js'],
    ['audio-worker.mjs', 'audio-worker.mjs'],
    ['dfn3-chunk-worker.mjs', 'dfn3-chunk-worker.mjs'],
    ['audio-alignment.mjs', 'audio-alignment.mjs'],
  ]) fs.copyFileSync(path.join(root, source), path.join(out, destination));
  fs.cpSync(path.join(root, 'vendor/gtcrn'), path.join(out, 'vendor/gtcrn'), { recursive: true });
  fs.cpSync(path.join(root, 'vendor/deepfilternet3'), path.join(out, 'vendor/deepfilternet3'), { recursive: true });
  fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
  for (const asset of ['cenerino-mark.png', 'icons.svg']) fs.copyFileSync(path.join(root, 'assets', asset), path.join(out, 'assets', asset));
  fs.cpSync(path.join(root, 'assets', 'fonts'), path.join(out, 'assets', 'fonts'), { recursive: true });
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
  // React screens (src/, TypeScript). Built for production so React drops its dev-only checks.
  await esbuild.build({
    entryPoints: [path.join(root, 'src/library/main.tsx')],
    bundle: true,
    minify: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    legalComments: 'eof',
    outfile: path.join(out, 'library.js'),
  });
  await esbuild.build({
    entryPoints: [path.join(root, 'mobile/app-shell.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2020'],
    outfile: path.join(out, 'app-shell.js'),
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
