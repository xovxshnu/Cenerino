const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www');
const PAGES = ['index.html', 'studio.html', 'features.html', 'download.html', 'changelog.html', 'help.html', 'privacy.html', '404.html'];
const SITE_URL = 'https://xovxshnu.github.io/Cenerino/';

const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = text => escapeHtml(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');

// CHANGELOG.md (## version, a summary line, then "- " items) as timeline entries.
function renderChangelog() {
  const md = fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8');
  return md.split(/^## /m).slice(1).map(block => {
    const [version, ...lines] = block.trim().split('\n');
    const items = lines.filter(l => l.startsWith('- ')).map(l => `<li>${inline(l.slice(2))}</li>`);
    const summary = lines.filter(l => l.trim() && !l.startsWith('- ')).map(l => `<p class="release-summary">${inline(l)}</p>`);
    return `<article class="release"><h2>Version ${escapeHtml(version.trim())}</h2>${summary.join('')}<ul class="doc-list">${items.join('')}</ul></article>`;
  }).join('\n');
}

function renderPage(html) {
  return html.replace(/^([ \t]*)<!-- include:([a-z]+) -->/gm, (_, indent, name) => {
    const partial = name === 'changelog' ? renderChangelog() : fs.readFileSync(path.join(root, 'design', 'partials', `${name}.html`), 'utf8').trimEnd();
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
  const indexable = PAGES.filter(page => page !== '404.html');
  fs.writeFileSync(path.join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${indexable.map(page => `  <url><loc>${SITE_URL}${page === 'index.html' ? '' : page}</loc></url>`).join('\n')}\n</urlset>\n`);
  fs.writeFileSync(path.join(out, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}sitemap.xml\n`);
  fs.mkdirSync(path.join(out, 'design'), { recursive: true });
  for (const file of ['tokens.css', 'components.css']) fs.copyFileSync(path.join(root, 'design', file), path.join(out, 'design', file));
  fs.cpSync(path.join(root, 'assets', 'fonts'), path.join(out, 'assets', 'fonts'), { recursive: true });
  fs.copyFileSync(path.join(root, 'assets', 'icons.svg'), path.join(out, 'assets', 'icons.svg'));
  fs.cpSync(path.join(root, 'vendor'), path.join(out, 'vendor'), { recursive: true });
  fs.mkdirSync(path.join(out, 'assets'), { recursive: true });
  for (const asset of ['cenerino-emblem.png', 'cenerino-mark.png', 'og-image.png']) {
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

  // forced outage
  const CRASH = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CENERINO IS DOWN</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#080c1a;color:#e8ecf8;font:600 16px/1.6 system-ui,sans-serif;text-align:center;padding:24px}h1{font-size:clamp(28px,8vw,64px);letter-spacing:-.02em;margin:0 0 8px;color:#a28bff}p{margin:0;color:#8b94ad;font-weight:400}</style></head><body><div><h1>CENERINO IS DOWN</h1><p>Forced outage &mdash; <span id="t"></span></p></div><script>document.getElementById('t').textContent=new Date().toISOString()</script></body></html>`;
  for (const page of PAGES) fs.writeFileSync(path.join(out, page), CRASH);
  fs.writeFileSync(path.join(out, 'styles.css'), '');
  fs.writeFileSync(path.join(out, 'robots.txt'), 'User-agent: *\nDisallow: /\n');
}
build().catch(error => { console.error(error); process.exitCode = 1; });
