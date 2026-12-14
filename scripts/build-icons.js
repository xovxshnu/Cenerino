// Builds assets/icons.svg, an SVG sprite of Lucide icons (ISC licence) used by the site and app.
// Use: <svg class="icon" aria-hidden="true"><use href="assets/icons.svg#mic"/></svg>
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const dir = path.join(root, 'node_modules/lucide-static/icons');
const ICONS = {
  mic: 'mic', 'mic-vocal': 'mic-vocal', pause: 'pause', stop: 'square', upload: 'upload', wand: 'wand-sparkles',
  sparkles: 'sparkles', wind: 'wind', car: 'car', users: 'users', waveform: 'audio-waveform', play: 'play',
  download: 'download', share: 'share-2', film: 'film', video: 'video', scissors: 'scissors', library: 'library',
  settings: 'settings', shield: 'shield-check', cpu: 'cpu', 'chevron-right': 'chevron-right', 'chevron-left': 'chevron-left',
  'chevron-down': 'chevron-down', x: 'x', check: 'check', trash: 'trash-2', move: 'folder-input', info: 'info',
  menu: 'menu', 'arrow-right': 'arrow-right', zap: 'zap', headphones: 'headphones', lock: 'lock', offline: 'wifi-off',
  phone: 'smartphone', sliders: 'sliders-horizontal', external: 'external-link', help: 'circle-help', file: 'file-audio',
  gauge: 'gauge', plus: 'plus', history: 'history', globe: 'globe', 'circle-check': 'circle-check', 'alert': 'triangle-alert',
  search: 'search', filter: 'funnel', star: 'star', import: 'import', 'select': 'circle-check-big',
  'arrow-left': 'arrow-left', fade: 'chart-spline', gain: 'chevrons-up-down', database: 'database', more: 'ellipsis-vertical',
  sound: 'volume-2', muted: 'volume-x',
};
const symbols = Object.entries(ICONS).map(([id, file]) => {
  const svg = fs.readFileSync(path.join(dir, `${file}.svg`), 'utf8');
  const body = svg.replace(/<!--.*?-->/gs, '').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').replace(/\s*\n\s*/g, '');
  return `<symbol id="${id}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</symbol>`;
});
const out = `<svg xmlns="http://www.w3.org/2000/svg"><!-- Lucide icons (https://lucide.dev), ISC licence. Built by scripts/build-icons.js -->${symbols.join('')}</svg>\n`;
fs.writeFileSync(path.join(root, 'assets/icons.svg'), out);
console.log(`assets/icons.svg: ${symbols.length} icons, ${out.length} bytes`);
