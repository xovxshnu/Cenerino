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
      $('editorSourceLabel').textContent = 'Open a recording from Studio or Library to edit it.';
      document.querySelectorAll('.app-screen').forEach(screen => screen.classList.toggle('hidden', screen.id !== screenIds.studio));
      $('libraryStatus').textContent = 'Choose a clip from your Library before opening Edit.';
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
  function drawEditorWaveform() {
    const canvas = $('editorWaveform');
    const ctx = canvas.getContext('2d');
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = '#11182d'; ctx.fillRect(0, 0, rect.width, rect.height);
    if (!editorBuffer) {
      ctx.fillStyle = '#a9b1c9'; ctx.font = '13px Inter, system-ui'; ctx.textAlign = 'center'; ctx.fillText('Choose a clip to see its waveform', rect.width / 2, rect.height / 2);
      return;
    }
    const data = editorBuffer.getChannelData(0), bins = Math.max(30, Math.floor(rect.width / 4)), mid = rect.height / 2 - 6;
    const start = Math.max(0, Number($('trimStart').value) || 0) / editorDuration;
    const end = Math.min(editorDuration, Number($('trimEnd').value) || editorDuration) / editorDuration;
    const sx = start * rect.width, ex = end * rect.width;
    ctx.fillStyle = 'rgba(162, 139, 255, 0.16)'; ctx.fillRect(sx, 6, ex - sx, rect.height - 24);
    for (let i = 0; i < bins; i++) {
      const from = Math.floor(i * data.length / bins), to = Math.max(from + 1, Math.floor((i + 1) * data.length / bins));
      let peak = 0; for (let j = from; j < Math.min(to, data.length); j++) peak = Math.max(peak, Math.abs(data[j]));
      const x = (i + .5) * rect.width / bins, h = Math.max(2, peak * (rect.height * .34));
      const selected = i / bins >= start && i / bins <= end;
      ctx.fillStyle = selected ? '#bd83ff' : '#625678';
      ctx.beginPath(); ctx.roundRect(x - 1.5, mid - h, 3, h * 2, 2); ctx.fill();
    }
    // Trim handles: a line with a round knob at the bottom.
    for (const hx of [sx, ex]) {
      const x = Math.min(rect.width - 9, Math.max(9, hx));
      ctx.fillStyle = '#f5f5ff'; ctx.fillRect(x - 1, 6, 2, rect.height - 24);
      ctx.beginPath(); ctx.arc(x, rect.height - 12, 7, 0, Math.PI * 2); ctx.fill();
    }
  }
  // Drag the trim handles on the waveform.
  (() => {
    const canvas = $('editorWaveform');
    let dragging = null;
    const timeAt = event => { const r = canvas.getBoundingClientRect(); return Math.max(0, Math.min(1, (event.clientX - r.left) / r.width)) * editorDuration; };
    canvas.addEventListener('pointerdown', event => {
      if (!editorDuration) return;
      const t = timeAt(event), s0 = Number($('trimStart').value) || 0, e0 = Number($('trimEnd').value) || editorDuration;
      dragging = Math.abs(t - s0) <= Math.abs(t - e0) ? 'trimStart' : 'trimEnd';
      canvas.setPointerCapture(event.pointerId);
      move(event);
    });
    const move = event => {
      if (!dragging) return;
      const t = timeAt(event), s0 = Number($('trimStart').value) || 0, e0 = Number($('trimEnd').value) || editorDuration;
      const value = dragging === 'trimStart' ? Math.min(t, e0 - 0.1) : Math.max(t, s0 + 0.1);
      $(dragging).value = Math.max(0, Math.min(editorDuration, value)).toFixed(2);
      updateSelection();
    };
    canvas.addEventListener('pointermove', move);
    ['pointerup', 'pointercancel'].forEach(type => canvas.addEventListener(type, () => { dragging = null; }));
  })();
  function renderRuler() {
    const ruler = $('editorRuler');
    if (!editorDuration) { ruler.innerHTML = ''; return; }
    ruler.innerHTML = [0, 1, 2, 3].map(i => `<span>${formatDuration(editorDuration * i / 3)}</span>`).join('');
  }
  const readout = (start, end) => `Selected: ${formatDuration(start)} – ${formatDuration(end)} (${formatDuration(end - start)})`;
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
    $('editorSourceLabel').textContent = editorBuffer ? `${editorName} · ${state.enhancedBuffer ? 'Enhanced version' : 'Original recording'} · ${formatDuration(editorDuration)}` : 'Open a recording from Studio or Library to edit it.';
    $('trimStart').max = String(editorDuration); $('trimStart').value = '0';
    $('trimEnd').max = String(editorDuration); $('trimEnd').value = String(editorDuration);
    $('selectionReadout').textContent = editorDuration ? readout(0, editorDuration) : 'Select a clip to see its duration.';
    $('editTime').textContent = `00:00 / ${formatDuration(editorDuration)}`;
    $('editProgress').style.width = '0%';
    renderRuler();
    drawEditorWaveform();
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
    drawEditorWaveform();
  }
  $('trimStart').addEventListener('input', updateSelection); $('trimEnd').addEventListener('input', updateSelection);
  $('fadeInSlider').addEventListener('input', () => $('fadeInValue').textContent = `${$('fadeInSlider').value} ms`);
  $('fadeOutSlider').addEventListener('input', () => $('fadeOutValue').textContent = `${$('fadeOutSlider').value} ms`);
  $('gainSlider').addEventListener('input', () => $('gainValue').textContent = `${Number($('gainSlider').value) > 0 ? '+' : ''}${$('gainSlider').value} dB`);
  $('speedSlider').addEventListener('input', () => $('speedValue').textContent = `${Number($('speedSlider').value).toFixed(2)}×`);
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
    if (peak > .98) { const scale = .98 / peak; channels.forEach(channel => { for (let i = 0; i < channel.length; i++) channel[i] *= scale; }); }
    const speedContext = audioContext();
    const result = speedContext.createBuffer(channels.length, outLength, sr);
    channels.forEach((channel, index) => result.copyToChannel(channel, index));
    void speedContext.close();
    return result;
  }
  let previewing = false;
  player.addEventListener('timeupdate', () => {
    if (!previewing || !player.duration) return;
    $('editProgress').style.width = `${Math.min(100, player.currentTime / player.duration * 100)}%`;
    $('editTime').textContent = `${formatDuration(player.currentTime)} / ${formatDuration(player.duration)}`;
  });
  player.addEventListener('ended', () => { previewing = false; $('previewEditBtn').classList.remove('is-playing'); });
  player.addEventListener('pause', () => $('previewEditBtn').classList.remove('is-playing'));
  window.addEventListener('cenerino:playback', () => { previewing = false; });
  $('previewEditBtn').addEventListener('click', () => {
    if (previewing && !player.paused) { player.pause(); return; }
    if (previewing && player.paused && player.currentTime < player.duration) { void player.play(); $('previewEditBtn').classList.add('is-playing'); return; }
    try { window.CenerinoStudio.playBlob(window.CenerinoStudio.createWav(makeEditedBuffer())); previewing = true; $('previewEditBtn').classList.add('is-playing'); }
    catch (error) { $('libraryStatus').textContent = error.message || String(error); }
  });
  $('saveEditBtn').addEventListener('click', () => {
    try {
      const edited = makeEditedBuffer();
      const suffix = `-edit-${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }).replace(':', '')}`;
      window.CenerinoStudio.createEditedClip(`${editorName.replace(/\.[^.]+$/, '')}${suffix}.wav`, edited);
      openedEditorId = null;
    } catch (error) { $('libraryStatus').textContent = error.message || String(error); }
  });
  window.addEventListener('resize', () => { if (!$('editScreen').classList.contains('hidden')) drawEditorWaveform(); });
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
