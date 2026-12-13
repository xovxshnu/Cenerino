const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www');
const PAGES = ['index.html', 'studio.html'];

function renderPage(html) {
  return html.replace(/^([ \t]*)<!-- include:([a-z]+) -->/gm, (_, indent, name) => {
    const partial = fs.readFileSync(path.join(root, 'design', 'partials', `${name}.html`), 'utf8').trimEnd();
    return partial.split('\n').map(line => indent + line).join('\n');
  });
}

async function build() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const file of ['styles.css', 'site.js', 'app.js', 'audio-processing.js', 'audio-worker.mjs', 'dfn3-chunk-worker.mjs', 'audio-alignment.mjs', 'favicon.svg', 'demo-compare.js']) {
    fs.copyFileSync(path.join(root, file), path.join(out, file));
  }
  // Pages: shared head, header and footer come from design/partials via <!-- include:name --> markers.
  for (const page of PAGES) {
    fs.writeFileSync(path.join(out, page), renderPage(fs.readFileSync(path.join(root, page), 'utf8')));
  }
  fs.mkdirSync(path.join(out, 'design'), { recursive: true });
  for (const file of ['tokens.css', 'components.css']) fs.copyFileSync(path.join(root, 'design', file), path.join(out, 'design', file));
  fs.cpSync(path.join(root, 'assets', 'fonts'), path.join(out, 'assets', 'fonts'), { recursive: true });
  fs.copyFileSync(path.join(root, 'assets', 'icons.svg'), path.join(out, 'assets', 'icons.svg'));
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
