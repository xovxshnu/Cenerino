/* What's new: hand-drawn style dashed arrows from each note to the spot it describes.
   On narrow screens the arrows hide and numbered pins on the screenshot match the notes. */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const stages = [...document.querySelectorAll('.wn-stage')];
  const wide = window.matchMedia('(min-width: 1025px)');

  function el(name, attrs) {
    const node = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  }

  function setup(stage, index) {
    const svg = el('svg', { class: 'wn-arrows', 'aria-hidden': 'true' });
    const defs = el('defs', {});
    const marker = el('marker', { id: `wn-head-${index}`, viewBox: '0 0 12 12', refX: '9', refY: '6', markerWidth: '11', markerHeight: '11', orient: 'auto-start-reverse', markerUnits: 'userSpaceOnUse' });
    marker.appendChild(el('path', { d: 'M1 1 L11 6 L1 11 L3.5 6 Z', class: 'wn-head' }));
    defs.appendChild(marker);
    svg.appendChild(defs);
    stage.appendChild(svg);

    const images = [...stage.querySelectorAll('.wn-phone img, .wn-browser img')];
    const notes = [...stage.querySelectorAll('.wn-left li'), ...stage.querySelectorAll('.wn-right li')];
    notes.forEach((li, n) => {
      li.dataset.num = String(n + 1);
      const img = images[Number(li.dataset.target || 0)];
      const pin = document.createElement('span');
      pin.className = 'wn-pin';
      pin.textContent = String(n + 1);
      pin.style.left = `${li.dataset.x}%`;
      pin.style.top = `${li.dataset.y}%`;
      pin.setAttribute('aria-hidden', 'true');
      img.parentElement.appendChild(pin);
    });
    return { stage, svg, images, notes, index };
  }

  // Place notes near the height of the spot they point at, without overlapping.
  function placeNotes(list, images, stageTop) {
    let lastBottom = -Infinity;
    for (const li of list) {
      const img = images[Number(li.dataset.target || 0)].getBoundingClientRect();
      const targetY = img.top - stageTop + (img.height * Number(li.dataset.y)) / 100;
      let top = targetY - li.offsetHeight / 2;
      top = Math.max(top, lastBottom + 18, 0);
      li.style.top = `${top}px`;
      lastBottom = top + li.offsetHeight;
    }
  }

  function path(sx, sy, ex, ey, loop, side) {
    const dx = ex - sx, dy = ey - sy, len = Math.hypot(dx, dy) || 1;
    const tx = dx / len, ty = dy / len;
    // Bow the curve downward, like a hand-drawn arrow.
    let nx = -ty, ny = tx;
    if (ny < 0) { nx = -nx; ny = -ny; }
    const bow = Math.min(90, len * 0.22);
    if (!loop) {
      return `M${sx} ${sy} C${sx + dx * 0.35 + nx * bow} ${sy + dy * 0.35 + ny * bow} ${ex - dx * 0.25 + nx * bow * 0.6} ${ey - dy * 0.25 + ny * bow * 0.6} ${ex} ${ey}`;
    }
    const mx = sx + dx * 0.42 + nx * bow, my = sy + dy * 0.42 + ny * bow;
    const r = Math.min(32, len * 0.11);
    // A small loop: leave along the path, curl up and back over itself.
    const lx1 = mx + tx * r * 2.4 - nx * r * 2.8, ly1 = my + ty * r * 2.4 - ny * r * 2.8;
    const lx2 = mx - tx * r * 1.4 - nx * r * 2.8, ly2 = my - ty * r * 1.4 - ny * r * 2.8;
    return `M${sx} ${sy} Q${sx + dx * 0.15 + nx * bow * 0.9} ${sy + dy * 0.15 + ny * bow * 0.9} ${mx} ${my}` +
      ` C${lx1} ${ly1} ${lx2} ${ly2} ${mx + tx * 2} ${my + ty * 2}` +
      ` Q${ex - dx * 0.3 + nx * bow * 0.5} ${ey - dy * 0.3 + ny * bow * 0.5} ${ex} ${ey}`;
  }

  function draw(s) {
    const { stage, svg, images, notes, index } = s;
    svg.querySelectorAll('.wn-line, .wn-dot').forEach(n => n.remove());
    if (!wide.matches) { notes.forEach(li => (li.style.top = '')); return; }
    const box = stage.getBoundingClientRect();
    placeNotes([...stage.querySelectorAll('.wn-left li')], images, box.top);
    placeNotes([...stage.querySelectorAll('.wn-right li')], images, box.top);
    svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    svg.setAttribute('width', box.width);
    svg.setAttribute('height', box.height);
    for (const li of notes) {
      const img = images[Number(li.dataset.target || 0)].getBoundingClientRect();
      const r = li.getBoundingClientRect();
      const left = li.closest('.wn-left') !== null;
      const sx = (left ? r.right + 14 : r.left - 14) - box.left;
      const sy = r.top + Math.min(r.height / 2, 14) - box.top;
      const ex = img.left + (img.width * Number(li.dataset.x)) / 100 - box.left;
      const ey = img.top + (img.height * Number(li.dataset.y)) / 100 - box.top;
      // Stop just short of the spot so the arrowhead does not cover it.
      const len = Math.hypot(ex - sx, ey - sy) || 1;
      const stop = 12;
      const fx = ex - ((ex - sx) / len) * stop, fy = ey - ((ey - sy) / len) * stop;
      svg.appendChild(el('path', { class: 'wn-line', d: path(sx, sy, fx, fy, li.hasAttribute('data-loop'), left ? 1 : -1), 'marker-end': `url(#wn-head-${index})` }));
      svg.appendChild(el('circle', { class: 'wn-dot', cx: ex, cy: ey, r: 5 }));
    }
  }

  const all = stages.map(setup);
  const redraw = () => all.forEach(draw);
  let frame;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(redraw); };
  window.addEventListener('resize', schedule);
  wide.addEventListener('change', schedule);
  document.querySelectorAll('.wn-stage img').forEach(img => { if (!img.complete) img.addEventListener('load', schedule); });
  if (document.fonts) document.fonts.ready.then(schedule);
  schedule();

  // Draw each arrow in as its block scrolls into view.
  if ('IntersectionObserver' in window) {
    const seen = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('is-visible'); seen.unobserve(e.target); }
    }, { threshold: 0.25 });
    stages.forEach(s => seen.observe(s));
  } else {
    stages.forEach(s => s.classList.add('is-visible'));
  }
})();
