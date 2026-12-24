// The Library screen itself is React (src/library). This file keeps the Studio, Enhance hand-off,
// recent clips and Editor, and shares the clip database and save helpers with the React code.
import { getClip, putClip, deleteClip, makeId, allClips, notifyLibraryChanged, LIBRARY_CHANGED } from '../src/library/db.ts';
import { downloadClip } from '../src/library/save.ts';

(() => {
  const $ = id => document.getElementById(id);
  let currentPlayingId = null;
  let editorBuffer = null;
  let editorName = '';
  let editorDuration = 0;
  let openedEditorId = null;
  const player = $('player');

  const escaped = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const formatDuration = seconds => {
    const total = Math.max(0, Math.floor(Number(seconds) || 0));
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  };
  const dateLabel = value => {
    const date = new Date(value || Date.now());
    const today = new Date();
    if (date.toDateString() === today.toDateString()) return `Today, ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };
  function svgIcon(name) {
    const paths = {
      play: '<path d="m8 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
      pause: '<path d="M8 5v14M16 5v14"/>',
      download: '<path d="M12 3v12m-5-5 5 5 5-5M5 20h14"/>',
      edit: '<path d="m15 5 4 4M4 20l4-.8L19 8a2.1 2.1 0 0 0-3-3L5 16z"/>',
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name]}</svg>`;
  }
  // A row in the Studio screen's recent clips list.
  function clipMarkup(clip) {
    const hasEnhanced = Boolean(clip.enhancedBlob);
    const label = clip.kind === 'imported' ? 'IMPORTED' : clip.kind === 'video' ? 'VIDEO' : clip.kind === 'edit' ? 'EDITED' : 'RECORDING';
    const playing = currentPlayingId === clip.id && player && !player.paused;
    const outputName = hasEnhanced ? clip.name.replace(/\.[^.]+$/, '') + '-enhanced.wav' : clip.name;
    return `<article class="clip-row clip-row-compact" data-clip-row="${escaped(clip.id)}">
      <button class="clip-play ${playing ? 'is-playing' : ''}" data-play="${escaped(clip.id)}" type="button" aria-label="${playing ? 'Pause' : 'Play'} ${escaped(clip.name)}">${svgIcon(playing ? 'pause' : 'play')}</button>
      <button class="clip-main" data-open="${escaped(clip.id)}" type="button"><div class="clip-name">${escaped(clip.name)}</div><div class="clip-meta">${formatDuration(clip.duration)} · ${dateLabel(clip.createdAt)}</div><span class="clip-tag">${hasEnhanced ? 'ENHANCED · ' : ''}${label}<span class="clip-collection">${escaped(clip.collection||'Inbox')}</span></span></button>
      <button class="clip-more" data-menu="${escaped(clip.id)}" type="button" aria-label="More actions for ${escaped(clip.name)}"><svg class="icon" aria-hidden="true"><use href="assets/icons.svg#more"/></svg></button>
      <div class="clip-actions"><button class="clip-action" data-download="${escaped(clip.id)}" type="button" aria-label="Download ${escaped(outputName)}" title="Download audio">${svgIcon('download')}</button><button class="clip-action" data-edit="${escaped(clip.id)}" type="button" aria-label="Edit ${escaped(clip.name)}" title="Edit audio">${svgIcon('edit')}</button></div>
    </article>`;
  }
  // The three newest clips on the Studio screen.
  async function renderRecent() {
    try {
      const clips = await allClips();
      $('recentList').innerHTML = clips.length ? clips.slice(0, 3).map(clipMarkup).join('')
        : '<div class="empty-state">Your recent clips will appear here.</div>';
      bindClipActions($('recentList'));
    } catch (error) {
      $('libraryStatus').textContent = `Library unavailable: ${error.message || error}`;
    }
  }
  function updatePlaybackIcons() {
    document.querySelectorAll('[data-play]').forEach(button=>{
      const playing=currentPlayingId===button.dataset.play&&player&&!player.paused;
      button.classList.toggle('is-playing',Boolean(playing));
      button.innerHTML=svgIcon(playing?'pause':'play');
      button.setAttribute('aria-label',`${playing?'Pause':'Play'} audio`);
    });
  }
  player.addEventListener('play',updatePlaybackIcons);player.addEventListener('pause',updatePlaybackIcons);player.addEventListener('ended',()=>{currentPlayingId=null;updatePlaybackIcons()});
  function bindClipActions(container) {
    container.onclick = async event => {
      const playButton = event.target.closest('[data-play]');
      const openButton = event.target.closest('[data-open]');
      const editButton = event.target.closest('[data-edit]');
      const downloadButton = event.target.closest('[data-download]');
      const menuButton = event.target.closest('[data-menu]');
      try {
        if (menuButton) { await openClipMenu(menuButton.dataset.menu); return; }
        if (playButton) {
          const clip = await getClip(playButton.dataset.play);
          if (clip) await togglePlayback(clip);
        } else if (openButton) {
          const clip = await getClip(openButton.dataset.open);
          if (clip) {
            await window.CenerinoStudio.openRecord(clip);
            showScreen('enhance');
          }
        } else if (editButton) {
          const clip = await getClip(editButton.dataset.edit);
          if (clip) {
            await window.CenerinoStudio.openRecord(clip);
            showScreen('edit');
            prepareEditor(clip.id);
          }
        } else if (downloadButton) {
          const clip=await getClip(downloadButton.dataset.download);if(clip)await downloadClip(clip);
        }
      } catch (error) {
        $('libraryStatus').textContent = `Could not open this clip: ${error.message || error}`;
      }
    };
  }
  let menuClipId = null;
  async function openClipMenu(id) {
    const clip = await getClip(id);
    if (!clip) return;
    menuClipId = id;
    $('clipMenuTitle').textContent = clip.name;
    window.CenerinoSheet?.open($('clipMenu'));
  }
  $('clipMenu').addEventListener('click', async event => {
    const action = event.target.closest('[data-clip-action]')?.dataset.clipAction;
    if (!action || !menuClipId) return;
    window.CenerinoSheet?.close($('clipMenu'));
    try {
      const clip = await getClip(menuClipId);
      if (!clip) return;
      if (action === 'enhance') { await window.CenerinoStudio.openRecord(clip); showScreen('enhance'); }
      else if (action === 'edit') { await window.CenerinoStudio.openRecord(clip); showScreen('edit'); prepareEditor(clip.id); }
      else if (action === 'save') await downloadClip(clip);
      else if (action === 'delete') {
        if (!window.confirm(`Delete "${clip.name}" from this phone? This can’t be undone.`)) return;
        await deleteClip(clip.id);
        $('libraryStatus').textContent = 'Deleted 1 clip from this phone.';
        notifyLibraryChanged();
      }
    } catch (error) { $('libraryStatus').textContent = `Could not open this clip: ${error.message || error}`; }
  });
  async function togglePlayback(clip) {
    if (currentPlayingId===clip.id&&player.src) {
      if (player.paused) await player.play(); else player.pause();
      return;
    }
    currentPlayingId=clip.id;
    window.CenerinoStudio.playBlob(clip.enhancedBlob||clip.originalBlob,clip.id);
    updatePlaybackIcons();
  }
  window.addEventListener('cenerino:playback',event=>{currentPlayingId=event.detail?.id||null;updatePlaybackIcons()});
  async function storeCurrentClip(event) {
    const detail = event.detail;
    if (!detail?.originalBlob) return;
    try {
      const id = detail.id || makeId();
      if (!detail.id) window.CenerinoStudio.setLibraryId(id);
      const previous = detail.id ? await getClip(id) : null;
      const sameEnhancement = previous && previous.preset === detail.preset
        && JSON.stringify(previous.controls || {}) === JSON.stringify(detail.controls || {});
      const row = {
        id,
        name: detail.name || 'Voice recording',
        kind: detail.kind || 'recording',
        collection: previous?.collection || 'Inbox',
        favorite: Boolean(previous?.favorite),
        duration: detail.duration || 0,
        preset: detail.preset || 'maximum',
        controls: detail.controls || {},
        originalBlob: detail.originalBlob,
        enhancedBlob: detail.enhancedBlob || (sameEnhancement ? previous.enhancedBlob : null),
        createdAt: previous?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      await putClip(row);
      $('libraryStatus').textContent = 'Saved privately in this phone’s Library.';
      notifyLibraryChanged();
    } catch (error) {
      $('libraryStatus').textContent = `Could not save to Library: ${error.message || error}`;
    }
  }

  const screenIds = { studio: 'studioScreen', enhance: 'enhanceScreen', edit: 'editScreen', library: 'libraryScreen', settings: 'settingsScreen' };
  let currentScreen = 'studio';
  function showScreen(name) {
    if (name === 'edit' && !window.CenerinoStudio.getCurrent().originalBuffer) {
      $('editorSourceLabel').textContent = 'No clip open';
      document.querySelectorAll('.app-screen').forEach(screen => screen.classList.toggle('hidden', screen.id !== screenIds.studio));
      $('libraryStatus').textContent = 'Choose a clip to edit first.';
      name = 'studio';
    }
    document.querySelectorAll('.app-screen').forEach(screen => screen.classList.toggle('hidden', screen.id !== screenIds[name]));
    document.querySelectorAll('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.go === (name === 'enhance' ? 'studio' : name)));
    if (name === 'edit') prepareEditor(openedEditorId);
    currentScreen = name;
    window.dispatchEvent(new CustomEvent('cenerino:screen', { detail: { name } }));
    window.scrollTo({ top: 0 });
  }
  window.CenerinoNav = { show: name => showScreen(name), current: () => currentScreen };
  document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => showScreen(button.dataset.go)));
  window.addEventListener('cenerino:clip', event => {
    void storeCurrentClip(event);
    if (event.detail?.originalBlob) showScreen('enhance');
  });
  window.addEventListener('cenerino:edit-created', () => showScreen('enhance'));
  window.addEventListener('cenerino:closed', () => showScreen('studio'));
  $('quickEnhanceBtn').addEventListener('click', () => { window.CenerinoStudio.queueQuickEnhance(); $('fileInput').click(); });
  /* Editor waveform. It shows what the edit will sound like: gain changes the height, fades taper
     the ends and speed squeezes or stretches the selection. Values ease towards the sliders. */
  const BASE_LOOK = { gain: 1, fadeIn: 0, fadeOut: 0, speed: 1 };
  let look = { ...BASE_LOOK };
  let peaks = new Float32Array(0);
  let playhead = 0; // seconds in the source clip
  let frozenSpan = 0; // keeps the scale still while a handle is dragged
  let drawFrame = 0;
  const calmMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const wantedLook = () => ({
    gain: Math.pow(10, Number($('gainSlider').value) / 20),
    fadeIn: Number($('fadeInSlider').value) / 1000,
    fadeOut: Number($('fadeOutSlider').value) / 1000,
    speed: Number($('speedSlider').value) || 1,
  });
  // The clip's end for the trim box, rounded up so the last few milliseconds are never cut.
  const endOfClip = () => (Math.ceil(editorDuration * 100 - 1e-6) / 100).toFixed(2);
  const selection = () => ({
    start: Math.max(0, Number($('trimStart').value) || 0),
    end: Math.min(editorDuration, Number($('trimEnd').value) || editorDuration),
  });
  // Source time <-> time on screen. Only the selection is squeezed or stretched by speed.
  function timeline() {
    const { start, end } = selection(), length = (end - start) / look.speed, total = start + length + (editorDuration - end);
    const span = frozenSpan || Math.max(editorDuration, total) || 1;
    return {
      start, end, length, total, span,
      toView: t => (t <= start ? t : t <= end ? start + (t - start) / look.speed : start + length + (t - end)),
      toSource: v => (v <= start ? v : v <= start + length ? start + (v - start) * look.speed : end + (v - start - length)),
    };
  }
  function measurePeaks() {
    const count = editorBuffer ? 4000 : 0;
    peaks = new Float32Array(count);
    if (!count) return;
    const data = editorBuffer.getChannelData(0);
    for (let i = 0; i < count; i++) {
      const to = Math.floor((i + 1) * data.length / count);
      let peak = 0;
      for (let j = Math.floor(i * data.length / count); j < to; j++) peak = Math.max(peak, Math.abs(data[j]));
      peaks[i] = peak;
    }
  }
  function peakBetween(from, to) {
    const first = Math.max(0, Math.floor(from / editorDuration * peaks.length)), last = Math.min(peaks.length, Math.max(first + 1, Math.ceil(to / editorDuration * peaks.length)));
    let peak = 0;
    for (let i = first; i < last; i++) peak = Math.max(peak, peaks[i]);
    return peak;
  }
  function fadeAt(seconds, length) {
    const fadeIn = Math.min(look.fadeIn, length / 2), fadeOut = Math.min(look.fadeOut, length / 2);
    return Math.max(0, Math.min(1, fadeIn ? seconds / fadeIn : 1, fadeOut ? (length - seconds) / fadeOut : 1));
  }
  function drawEditorWaveform() {
    const canvas = $('editorWaveform'), rect = canvas.getBoundingClientRect();
    if (!rect.width) return;
    const ctx = canvas.getContext('2d'), dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(rect.width * dpr)), height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#11182d'; ctx.fillRect(0, 0, rect.width, rect.height);
    if (!editorBuffer) {
      ctx.fillStyle = '#a9b1c9'; ctx.font = '13px Inter, system-ui'; ctx.textAlign = 'center'; ctx.fillText('No clip open', rect.width / 2, rect.height / 2);
      return;
    }
    const line = timeline(), px = v => v / line.span * rect.width, mid = rect.height / 2 - 6, tall = rect.height * .4;
    const sx = px(line.start), ex = px(line.start + line.length);
    ctx.fillStyle = 'rgba(162, 139, 255, 0.14)'; ctx.fillRect(sx, 6, ex - sx, rect.height - 24);
    const bars = Math.max(30, Math.floor(rect.width / 4)), step = line.span / bars;
    for (let i = 0; i < bars; i++) {
      const v = (i + .5) * step;
      if (v > line.total) break;
      const inside = v >= line.start && v <= line.start + line.length;
      let level = peakBetween(line.toSource(i * step), line.toSource((i + 1) * step));
      if (inside) level *= look.gain * fadeAt(v - line.start, line.length);
      const limited = inside && level > .98, h = Math.max(1.5, Math.min(1, level) * tall);
      ctx.fillStyle = !inside ? '#4a4663' : limited ? '#fbbf24' : line.toSource(v) <= playhead ? '#e2d8ff' : '#a28bff';
      ctx.beginPath(); ctx.roundRect(px(v) - 1.5, mid - h, 3, h * 2, 2); ctx.fill();
    }
    if (look.fadeIn > .005 || look.fadeOut > .005) {
      ctx.strokeStyle = '#f5f5ff'; ctx.lineWidth = 1.5; ctx.beginPath();
      for (let i = 0; i <= 80; i++) {
        const at = line.length * i / 80, y = mid - fadeAt(at, line.length) * tall;
        if (i) ctx.lineTo(px(line.start + at), y); else ctx.moveTo(px(line.start), y);
      }
      ctx.stroke();
    }
    // Trim handles: a line with a round knob at the bottom.
    for (const hx of [sx, ex]) {
      const x = Math.min(rect.width - 9, Math.max(9, hx));
      ctx.fillStyle = '#f5f5ff'; ctx.fillRect(x - 1, 6, 2, rect.height - 24);
      ctx.beginPath(); ctx.arc(x, rect.height - 12, 7, 0, Math.PI * 2); ctx.fill();
    }
    // Playhead: drag anywhere on the waveform to move it.
    const x = Math.min(rect.width - 2, Math.max(2, px(line.toView(playhead))));
    ctx.fillStyle = '#34d399'; ctx.fillRect(x - 1, 2, 2, rect.height - 22);
    ctx.beginPath(); ctx.arc(x, 6, 5, 0, Math.PI * 2); ctx.fill();
  }
  // Redraws on the next frame, and keeps going only while something is moving.
  function refreshWaveform() {
    if (drawFrame) return;
    drawFrame = requestAnimationFrame(() => {
      drawFrame = 0;
      const wanted = wantedLook();
      let moving = false;
      for (const key of Object.keys(wanted)) {
        const gap = wanted[key] - look[key];
        if (Math.abs(gap) < .004 || calmMotion?.matches) look[key] = wanted[key];
        else { look[key] += gap * .22; moving = true; }
      }
      const playing = previewing && !player.paused && !player.ended;
      if (playing) { const { start, end } = selection(); playhead = Math.min(end, start + player.currentTime * previewSpeed); }
      drawEditorWaveform();
      renderEditTime();
      if ((moving || playing) && !$('editScreen').classList.contains('hidden')) refreshWaveform();
    });
  }
  function renderEditTime() {
    const { start, end } = selection(), speed = wantedLook().speed, total = Math.max(0, (end - start) / speed), at = Math.max(0, Math.min(total, (playhead - start) / speed));
    $('editTime').textContent = `${formatDuration(at)} / ${formatDuration(total)}`;
    $('editSeek').value = String(total ? Math.round(at / total * 1000) : 0);
  }
  // Drag a trim handle, or anywhere else to move forward and back.
  (() => {
    const canvas = $('editorWaveform');
    let dragging = null, resume = false;
    const viewAt = event => { const r = canvas.getBoundingClientRect(); return Math.max(0, Math.min(1, (event.clientX - r.left) / r.width)) * timeline().span; };
    const move = event => {
      if (!dragging) return;
      const v = viewAt(event), line = timeline();
      if (dragging === 'playhead') { seekPreview(line.toSource(v)); return; }
      const value = dragging === 'trimStart' ? Math.min(v, line.end - 0.1) : Math.max(line.start + (v - line.start) * look.speed, line.start + 0.1);
      $(dragging).value = value >= editorDuration ? endOfClip() : Math.max(0, value).toFixed(2);
      updateSelection();
    };
    canvas.addEventListener('pointerdown', event => {
      if (!editorDuration) return;
      const r = canvas.getBoundingClientRect(), line = timeline(), x = event.clientX - r.left;
      const toStart = Math.abs(x - line.start / line.span * r.width), toEnd = Math.abs(x - (line.start + line.length) / line.span * r.width);
      dragging = Math.min(toStart, toEnd) > 22 ? 'playhead' : toStart <= toEnd ? 'trimStart' : 'trimEnd';
      frozenSpan = line.span;
      resume = previewing && !player.paused && !player.ended;
      if (resume) player.pause();
      canvas.setPointerCapture(event.pointerId);
      if (dragging === 'playhead') move(event);
    });
    canvas.addEventListener('pointermove', move);
    ['pointerup', 'pointercancel'].forEach(type => canvas.addEventListener(type, () => {
      if (!dragging) return;
      dragging = null; frozenSpan = 0;
      if (resume) startPreview();
      resume = false;
      renderRuler(); refreshWaveform();
    }));
  })();
  function renderRuler() {
    const ruler = $('editorRuler');
    if (!editorDuration) { ruler.innerHTML = ''; return; }
    const { start, end } = selection(), span = Math.max(editorDuration, start + (end - start) / wantedLook().speed + editorDuration - end);
    ruler.innerHTML = [0, 1, 2, 3].map(i => `<span>${formatDuration(span * i / 3)}</span>`).join('');
  }
  const readout = (start, end) => `${formatDuration(start)} – ${formatDuration(end)} · ${formatDuration(end - start)} selected`;
  const showToolValues = () => {
    $('fadeInValue').textContent = `${(Number($('fadeInSlider').value) / 1000).toFixed(1)} s`;
    $('fadeOutValue').textContent = `${(Number($('fadeOutSlider').value) / 1000).toFixed(1)} s`;
    $('gainValue').textContent = `${Number($('gainSlider').value) > 0 ? '+' : ''}${$('gainSlider').value} dB`;
    $('speedValue').textContent = `${Number($('speedSlider').value).toFixed(2)}×`;
  };
  async function prepareEditor(id = null) {
    const current = window.CenerinoStudio.getCurrent();
    if (id && id !== openedEditorId) {
      // The caller usually opened this clip already; opening it again would jump to Enhance.
      if (window.CenerinoStudio.getCurrent().id !== id) {
        const clip = await getClip(id).catch(() => null);
        if (clip) await window.CenerinoStudio.openRecord(clip);
      }
      openedEditorId = id;
    }
    const state = window.CenerinoStudio.getCurrent();
    editorBuffer = state.enhancedBuffer || state.originalBuffer;
    editorName = state.name || 'Voice clip';
    editorDuration = editorBuffer?.duration || 0;
    $('editorSourceLabel').textContent = editorBuffer ? `${editorName} · ${state.enhancedBuffer ? 'Enhanced' : 'Original'}` : 'No clip open';
    $('trimStart').max = String(editorDuration); $('trimStart').value = '0';
    $('trimEnd').max = $('trimEnd').value = endOfClip();
    $('selectionReadout').textContent = editorDuration ? readout(0, editorDuration) : '';
    // Every clip starts with clean tools, so an earlier gain or fade is never applied twice.
    for (const [id, value] of [['fadeInSlider', 0], ['fadeOutSlider', 0], ['gainSlider', 0], ['speedSlider', 1]]) $(id).value = String(value);
    showToolValues();
    if (previewing) player.pause();
    previewing = false;
    look = { ...BASE_LOOK };
    playhead = 0;
    measurePeaks();
    renderRuler();
    refreshWaveform();
  }
  function updateSelection() {
    let start = Math.max(0, Math.min(editorDuration, Number($('trimStart').value) || 0));
    let end = Math.max(0, Math.min(editorDuration, Number($('trimEnd').value) || 0));
    if (start >= end) {
      if (document.activeElement === $('trimStart')) { start = Math.max(0, end - .05); $('trimStart').value = start.toFixed(2); }
      else { end = Math.min(editorDuration, start + .05); $('trimEnd').value = end.toFixed(2); }
    }
    const selected = Math.max(0, end - start);
    $('selectionReadout').textContent = readout(start, start + selected);
    playhead = Math.max(start, Math.min(end, playhead));
    if (!frozenSpan) renderRuler();
    refreshWaveform();
  }
  $('trimStart').addEventListener('input', updateSelection); $('trimEnd').addEventListener('input', updateSelection);
  for (const id of ['fadeInSlider', 'fadeOutSlider', 'gainSlider', 'speedSlider']) {
    $(id).addEventListener('input', () => { showToolValues(); renderRuler(); refreshWaveform(); });
    // While the preview plays, let go of a slider to hear the change from the same place.
    $(id).addEventListener('change', () => { if (previewing && !player.paused && !player.ended) startPreview(); });
  }
  function makeEditedBuffer() {
    if (!editorBuffer || !editorDuration) throw new Error('Open a recording before editing it');
    const sr = editorBuffer.sampleRate, start = Math.floor(Math.max(0, Number($('trimStart').value) || 0) * sr);
    const end = Math.min(editorBuffer.length, Math.ceil(Math.min(editorDuration, Number($('trimEnd').value) || editorDuration) * sr));
    if (end <= start) throw new Error('Choose a trim range longer than zero');
    const speed = Number($('speedSlider').value) || 1, outLength = Math.max(1, Math.round((end - start) / speed));
    const channels = [];
    const fadeIn = Math.round(Number($('fadeInSlider').value) * sr / 1000);
    const fadeOut = Math.round(Number($('fadeOutSlider').value) * sr / 1000);
    const gain = Math.pow(10, Number($('gainSlider').value) / 20);
    let peak = 0;
    for (let ch = 0; ch < editorBuffer.numberOfChannels; ch++) {
      const source = editorBuffer.getChannelData(ch), result = new Float32Array(outLength);
      for (let i = 0; i < outLength; i++) {
        const at = start + Math.min(end - start - 1, i * speed), lo = Math.floor(at), hi = Math.min(end - 1, lo + 1), frac = at - lo;
        let value = (source[lo] * (1 - frac) + source[hi] * frac) * gain;
        const fi = Math.min(fadeIn, Math.floor(outLength / 2)), fo = Math.min(fadeOut, Math.floor(outLength / 2));
        if (fi && i < fi) value *= i / fi;
        if (fo && i >= outLength - fo) value *= (outLength - 1 - i) / fo;
        result[i] = value; peak = Math.max(peak, Math.abs(value));
      }
      channels.push(result);
    }
    // Hold back only the loudest peaks, so turning the gain up really makes a clip louder.
    if (peak > .98) channels.forEach((channel, index) => { channels[index] = window.VoiceAudio.peakLimit(channel, sr, -0.2); });
    const speedContext = audioContext();
    const result = speedContext.createBuffer(channels.length, outLength, sr);
    channels.forEach((channel, index) => result.copyToChannel(channel, index));
    void speedContext.close();
    return result;
  }
  let previewing = false; // the player holds this editor's preview
  let previewKey = '';
  let previewSpeed = 1;
  const editKey = () => JSON.stringify([selection(), wantedLook()]);
  function seekPreview(source) {
    const { start, end } = selection();
    playhead = Math.max(start, Math.min(end, source));
    if (previewing && previewKey === editKey()) player.currentTime = (playhead - start) / previewSpeed;
    refreshWaveform();
  }
  function startPreview() {
    try {
      const { start, end } = selection();
      if (playhead >= end - .05 || playhead < start) playhead = start;
      if (!previewing || previewKey !== editKey()) {
        const from = playhead;
        window.CenerinoStudio.playBlob(window.CenerinoStudio.createWav(makeEditedBuffer()));
        previewing = true; previewKey = editKey(); previewSpeed = wantedLook().speed;
        playhead = from;
        if (from > start) player.addEventListener('loadedmetadata', () => { if (previewing) player.currentTime = (from - start) / previewSpeed; }, { once: true });
      } else {
        player.currentTime = (playhead - start) / previewSpeed;
        void player.play();
      }
    } catch (error) { $('libraryStatus').textContent = error.message || String(error); }
  }
  const syncPreviewButton = () => {
    const playing = previewing && !player.paused && !player.ended;
    $('previewEditBtn').classList.toggle('is-playing', playing);
    $('previewEditBtn').setAttribute('aria-label', playing ? 'Pause' : 'Play edit');
  };
  player.addEventListener('play', () => { syncPreviewButton(); if (previewing) refreshWaveform(); });
  player.addEventListener('playing', () => { syncPreviewButton(); if (previewing) refreshWaveform(); });
  player.addEventListener('pause', syncPreviewButton);
  player.addEventListener('ended', () => { if (previewing) { playhead = selection().start; refreshWaveform(); } syncPreviewButton(); });
  window.addEventListener('cenerino:playback', () => { previewing = false; syncPreviewButton(); });
  // Leaving a screen stops its sound, because its pause button is gone.
  window.addEventListener('cenerino:screen', event => {
    if (previewing && event.detail.name !== 'edit') player.pause();
    if (event.detail.name !== 'enhance') window.CenerinoStudio.stopCompare();
  });
  $('previewEditBtn').addEventListener('click', () => { if (previewing && !player.paused) player.pause(); else startPreview(); });
  $('editSeek').addEventListener('input', () => { const { start, end } = selection(); seekPreview(start + (end - start) * Number($('editSeek').value) / 1000); });
  $('saveEditBtn').addEventListener('click', () => {
    try {
      const edited = makeEditedBuffer();
      const suffix = `-edit-${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }).replace(':', '')}`;
      window.CenerinoStudio.createEditedClip(`${editorName.replace(/\.[^.]+$/, '')}${suffix}.wav`, edited);
      openedEditorId = null;
    } catch (error) { $('libraryStatus').textContent = error.message || String(error); }
  });
  window.addEventListener('resize', () => { if (!$('editScreen').classList.contains('hidden')) refreshWaveform(); });
  // Used by the React Library screen.
  window.CenerinoApp = {
    async openClip(clip, target) {
      await window.CenerinoStudio.openRecord(clip);
      showScreen(target);
      if (target === 'edit') prepareEditor(clip.id);
    },
    togglePlayback,
    playingId: () => currentPlayingId,
  };
  window.addEventListener(LIBRARY_CHANGED, () => { void renderRecent(); });
  window.addEventListener('load', () => { void renderRecent(); });
  showScreen('studio');
})();
