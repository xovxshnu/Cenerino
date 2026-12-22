const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'www');
const { version } = require('../package.json');
const { checkManifest } = require('./sign-manifest.js');
const PAGES = ['index.html', 'studio.html', 'features.html', 'download.html', 'whats-new.html', 'changelog.html', 'help.html', 'privacy.html', '404.html'];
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
  return html.replace('<html lang="en">', `<html lang="en" data-version="${version}" data-platform="web">`).replace(/^([ \t]*)<!-- include:([a-z]+) -->/gm, (_, indent, name) => {
    const partial = name === 'changelog' ? renderChangelog() : fs.readFileSync(path.join(root, 'design', 'partials', `${name}.html`), 'utf8').trimEnd();
    return partial.split('\n').map(line => indent + line).join('\n');
  });
}

// One plain-text file with every third-party notice, linked from the footer.
function licences() {
  const read = p => fs.readFileSync(path.join(root, p), 'utf8').trim();
  const parts = [
    ['Speech enhancement (vendor/deepfilternet3)', ['vendor/deepfilternet3/NOTICE.txt', 'vendor/deepfilternet3/LICENSE-MIT']],
    ['Speech enhancement (vendor/gtcrn)', ['vendor/gtcrn/NOTICE.txt', 'vendor/gtcrn/LICENSE']],
    ['Demo sample', ['assets/demo/ATTRIBUTION.txt']],
  ];
  let text = 'Cenerino: open-source licences and credits\n\n';
  for (const [title, files] of parts) text += `== ${title} ==\n\n${files.map(read).join('\n\n')}\n\n`;
  text += '== Video (MP4) handling ==\n\nMediabunny, Mozilla Public License 2.0. https://github.com/Vanilagy/mediabunny\n\n';
  text += '== Icons ==\n\nLucide icons, ISC License. https://lucide.dev\n\n';
  text += '== Font ==\n\nInter, SIL Open Font License 1.1. https://rsms.me/inter/\n';
  return text;
}

async function build() {
  await checkManifest(version);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  for (const file of ['styles.css', 'site.js', 'app.js', 'version-gate.js', 'app-manifest.json', 'audio-processing.js', 'audio-worker.mjs', 'dfn3-chunk-worker.mjs', 'audio-alignment.mjs', 'favicon.svg', 'demo-compare.js', 'whats-new.js', 'download-demo.js', 'home.js']) {
    fs.copyFileSync(path.join(root, file), path.join(out, file));
  }
  // Pages: shared head, header and footer come from design/partials via <!-- include:name --> markers.
  for (const page of PAGES) {
    fs.writeFileSync(path.join(out, page), renderPage(fs.readFileSync(path.join(root, page), 'utf8')));
  }
  const indexable = PAGES.filter(page => page !== '404.html' && page !== 'changelog.html');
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
  fs.cpSync(path.join(root, 'assets', 'whats-new'), path.join(out, 'assets', 'whats-new'), { recursive: true });
  fs.cpSync(path.join(root, 'assets', 'made-for'), path.join(out, 'assets', 'made-for'), { recursive: true });
  fs.writeFileSync(path.join(out, 'licences.txt'), licences());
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
  versionAssets();
}

// GitHub Pages caches files for 10 minutes. Adding ?v=<content hash> to each local CSS and JS
// link makes a new deploy reach visitors at once, while unchanged files stay cached.
function versionAssets() {
  const crypto = require('node:crypto');
  const hashes = new Map();
  const hashOf = rel => {
    if (!hashes.has(rel)) {
      const file = path.join(out, rel);
      hashes.set(rel, fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 10) : null);
    }
    return hashes.get(rel);
  };
  for (const page of PAGES) {
    const file = path.join(out, page);
    const html = fs.readFileSync(file, 'utf8').replace(/(\s(?:href|src)=")([\w./-]+\.(?:css|js))"/g, (match, attr, rel) => {
      const hash = hashOf(rel);
      return hash ? `${attr}${rel}?v=${hash}"` : match;
    });
    fs.writeFileSync(file, html);
  }
}
build().catch(error => { console.error(error); process.exitCode = 1; });
