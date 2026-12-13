(() => {
  const $ = id => document.getElementById(id);
  const dbName = 'cenerino-local-library';
  let dbPromise;
  let activeFilter = 'all';
  let activeCollection = 'Inbox';
  let selectionMode = false;
  const selectedIds = new Set();
  let currentPlayingId = null;
  let editorBuffer = null;
  let editorName = '';
  let editorDuration = 0;
  let openedEditorId = null;
  const player = $('player');

  function openDatabase() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore('clips', { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('Could not open local clip library'));
    });
    return dbPromise;
  }
  async function transaction(mode, action) {
    const db = await openDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('clips', mode);
      const store = tx.objectStore('clips');
      let result;
      try { result = action(store); } catch (error) { reject(error); return; }
      tx.oncomplete = () => resolve(result?.result);
      tx.onerror = () => reject(tx.error || new Error('Local library operation failed'));
      tx.onabort = () => reject(tx.error || new Error('Local library operation was cancelled'));
    });
  }
  const getClip = id => transaction('readonly', store => store.get(id));
  const allClips = async () => {
    const rows = await transaction('readonly', store => store.getAll());
    return (rows || []).sort((a, b) => b.createdAt - a.createdAt);
  };
  const putClip = row => transaction('readwrite', store => store.put(row));
  const deleteClip = id => transaction('readwrite', store => store.delete(id));
  const deleteClips = ids => transaction('readwrite', store => ids.forEach(id => store.delete(id)));
  const makeId = () => globalThis.crypto?.randomUUID?.() || `clip-${Date.now()}-${Math.random().toString(16).slice(2)}`;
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
  function clipMarkup(clip, compact = false) {
    const hasEnhanced = Boolean(clip.enhancedBlob);
    const label = clip.kind === 'imported' ? 'IMPORTED' : clip.kind === 'video' ? 'VIDEO' : clip.kind === 'edit' ? 'EDITED' : 'RECORDING';
    const playing = currentPlayingId === clip.id && player && !player.paused;
    const selected = selectedIds.has(clip.id);
    const outputName = hasEnhanced ? clip.name.replace(/\.[^.]+$/, '') + '-enhanced.wav' : clip.name;
    return `<article class="clip-row ${compact ? 'clip-row-compact' : ''} ${selected ? 'selected' : ''}" data-clip-row="${escaped(clip.id)}">
      ${compact ? '' : `<label class="clip-select" aria-label="Select ${escaped(clip.name)}"><input type="checkbox" data-select="${escaped(clip.id)}" ${selected ? 'checked' : ''} /></label>`}
      <button class="clip-play ${playing ? 'is-playing' : ''}" data-play="${escaped(clip.id)}" type="button" aria-label="${playing ? 'Pause' : 'Play'} ${escaped(clip.name)}">${svgIcon(playing ? 'pause' : 'play')}</button>
      <button class="clip-main" data-open="${escaped(clip.id)}" type="button"><div class="clip-name">${escaped(clip.name)}</div><div class="clip-meta">${formatDuration(clip.duration)} · ${dateLabel(clip.createdAt)}</div><span class="clip-tag">${hasEnhanced ? 'ENHANCED · ' : ''}${label}<span class="clip-collection">${escaped(clip.collection||'Inbox')}</span></span></button>
      <div class="clip-actions"><button class="clip-action" data-download="${escaped(clip.id)}" type="button" aria-label="Download ${escaped(outputName)}" title="Download audio">${svgIcon('download')}</button><button class="clip-action" data-edit="${escaped(clip.id)}" type="button" aria-label="Edit ${escaped(clip.name)}" title="Edit audio">${svgIcon('edit')}</button></div>
    </article>`;
  }
  async function renderLibrary() {
    try {
      const clips = await allClips();
      const filtered = clips.filter(clip => activeFilter === 'all'
        || (activeFilter === 'enhanced' && Boolean(clip.enhancedBlob))
        || clip.kind === activeFilter).filter(clip => (clip.collection||'Inbox') === activeCollection);
      $('libraryList').innerHTML = filtered.length ? filtered.map(clip => clipMarkup(clip)).join('')
        : '<div class="empty-state">No clips in this view yet. Record or import audio to get started.</div>';
      $('recentList').innerHTML = clips.length ? clips.slice(0, 3).map(clip => clipMarkup(clip, true)).join('')
        : '<div class="empty-state">Your recent clips will appear here.</div>';
      bindClipActions($('libraryList'));
      bindClipActions($('recentList'));
      renderCollections(clips);
      updateSelectionUi(filtered);
    } catch (error) {
      $('libraryStatus').textContent = `Library unavailable: ${error.message || error}`;
    }
  }
  function renderCollections(clips) {
    const names = [...new Set(['Inbox', ...clips.map(clip => clip.collection||'Inbox')])].sort((a,b)=>a==='Inbox'?-1:b==='Inbox'?1:a.localeCompare(b));
    if (!names.includes(activeCollection)) activeCollection='Inbox';
    $('collectionChips').innerHTML = names.map(name => `<button class="collection-chip ${name===activeCollection?'active':''}" data-collection="${escaped(name)}" type="button">${escaped(name)}</button>`).join('');
    $('collectionChips').onclick = event => {
      const chip=event.target.closest('[data-collection]');if(!chip)return;
      activeCollection=chip.dataset.collection;selectedIds.clear();void renderLibrary();
    };
  }
  function updateSelectionUi(visible=[]) {
    document.body.classList.toggle('selection-mode',selectionMode);
    $('librarySelectToggle').textContent=selectionMode?'Done':'Select';
    $('librarySelectToggle').setAttribute('aria-pressed',String(selectionMode));
    $('selectAllRow').classList.toggle('hidden',!selectionMode);
    $('bulkToolbar').classList.toggle('hidden',!selectionMode||selectedIds.size===0);
    $('selectionCount').textContent=`${selectedIds.size} selected`;
    const allSelected=visible.length>0&&visible.every(clip=>selectedIds.has(clip.id));
    $('selectAllClips').checked=allSelected;
    $('selectAllClips').indeterminate=!allSelected&&visible.some(clip=>selectedIds.has(clip.id));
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
      const selectInput = event.target.closest('[data-select]');
      const playButton = event.target.closest('[data-play]');
      const openButton = event.target.closest('[data-open]');
      const editButton = event.target.closest('[data-edit]');
      const downloadButton = event.target.closest('[data-download]');
      try {
        if (selectInput) {
          if (selectInput.checked) selectedIds.add(selectInput.dataset.select); else selectedIds.delete(selectInput.dataset.select);
          await renderLibrary();
          return;
        }
        if (playButton) {
          const clip = await getClip(playButton.dataset.play);
          if (clip) await togglePlayback(clip);
        } else if (openButton) {
          if (selectionMode) {
            if (selectedIds.has(openButton.dataset.open)) selectedIds.delete(openButton.dataset.open); else selectedIds.add(openButton.dataset.open);
            await renderLibrary();return;
          }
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
  async function togglePlayback(clip) {
    if (currentPlayingId===clip.id&&player.src) {
      if (player.paused) await player.play(); else player.pause();
      return;
    }
    currentPlayingId=clip.id;
    window.CenerinoStudio.playBlob(clip.enhancedBlob||clip.originalBlob,clip.id);
    updatePlaybackIcons();
  }
  const safeFileName=name=>String(name||'voice-recording').replace(/[\\/:*?"<>|]+/g,'-');
  function browserDownload(blob,fileName) {
    const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=fileName;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  async function downloadClip(clip) {
    const enhanced=Boolean(clip.enhancedBlob),blob=clip.enhancedBlob||clip.originalBlob;
    const fileName=safeFileName(enhanced?clip.name.replace(/\.[^.]+$/,'')+'-enhanced.wav':clip.name);
    try {
      const save=window.CenerinoNativeSave;
      if(!save)throw new Error('Save tools are still loading. Try again in a moment.');
      await save.saveOrShare({blob,fileName,share:false,webDownload:()=>browserDownload(blob,fileName)});
      $('libraryStatus').textContent=`Downloaded ${fileName}.`;
    } catch(error) { $('libraryStatus').textContent=`Download failed during ${error.stage||'save'}: ${error.message||error}`; }
  }
  async function shareSelected() {
    const clips=await Promise.all([...selectedIds].map(getClip));
    const files=clips.filter(Boolean).map(clip=>({blob:clip.enhancedBlob||clip.originalBlob,fileName:safeFileName(clip.enhancedBlob?clip.name.replace(/\.[^.]+$/,'')+'-enhanced.wav':clip.name)}));
    if(!files.length)return;
    const save=window.CenerinoNativeSave;
    if(!save?.saveManyOrShare){$('libraryStatus').textContent='Multi-file sharing is unavailable. Update Cenerino and try again.';return;}
    try {
      await save.saveManyOrShare({files,title:`${files.length} Cenerino audio clips`,share:true,
        onSaved:()=>{ $('libraryStatus').textContent=`Saved ${files.length} selected ${files.length === 1 ? 'clip' : 'clips'} to Documents. Opening share options…`; },
        webDownload:list=>{list.forEach((file,index)=>setTimeout(()=>browserDownload(file.blob,file.fileName),index*350));$('libraryStatus').textContent=`Downloaded ${list.length} audio files.`;},
        webShare:async list=>{const shareFiles=list.map(file=>new File([file.blob],file.fileName,{type:file.blob.type||'audio/wav'}));if(navigator.share&&navigator.canShare?.({files:shareFiles}))await navigator.share({title:`${list.length} Cenerino audio clips`,files:shareFiles});else{list.forEach((file,index)=>setTimeout(()=>browserDownload(file.blob,file.fileName),index*350));$('libraryStatus').textContent=`This browser can’t share several files together, so ${list.length} downloads were started.`;}}
      });
      $('libraryStatus').textContent=`Shared ${files.length} selected clips.`;
    } catch(error) {
      const saved=error.savedName?` Saved files: ${error.savedName}.`:'';
      $('libraryStatus').textContent=`Share failed during ${error.stage||'share'}: ${error.message||error}.${saved}`;
    }
  }
  async function deleteSelected() {
    const ids=[...selectedIds];if(!ids.length)return;
    if(!window.confirm(`Delete ${ids.length} selected audio ${ids.length===1?'clip':'clips'} from this phone? This can’t be undone.`))return;
    try { await deleteClips(ids);selectedIds.clear();selectionMode=false;$('libraryStatus').textContent=`Deleted ${ids.length} ${ids.length === 1 ? 'clip' : 'clips'} from this phone.`;await renderLibrary(); }
    catch(error){$('libraryStatus').textContent=`Delete failed: ${error.message||error}`;}
  }
  async function openMoveDialog() {
    const clips=await allClips(),names=[...new Set(['Inbox',...clips.map(clip=>clip.collection||'Inbox')])];
    $('moveCollectionSelect').innerHTML=names.map(name=>`<option value="${escaped(name)}">${escaped(name)}</option>`).join('');
    $('newCollectionName').value='';
    $('moveDialog').showModal();
  }
  $('librarySelectToggle').addEventListener('click',()=>{selectionMode=!selectionMode;if(!selectionMode)selectedIds.clear();document.body.classList.toggle('selection-mode',selectionMode);void renderLibrary()});
  $('selectAllClips').addEventListener('change',async()=>{
    const clips=await allClips(),shown=clips.filter(clip=>(activeFilter==='all'||(activeFilter==='enhanced'&&Boolean(clip.enhancedBlob))||clip.kind===activeFilter)&&(clip.collection||'Inbox')===activeCollection);
    if($('selectAllClips').checked)shown.forEach(clip=>selectedIds.add(clip.id));else shown.forEach(clip=>selectedIds.delete(clip.id));
    await renderLibrary();
  });
  $('bulkShareBtn').addEventListener('click',()=>void shareSelected());
  $('bulkDeleteBtn').addEventListener('click',()=>void deleteSelected());
  $('bulkMoveBtn').addEventListener('click',()=>void openMoveDialog());
  $('closeMoveDialog').addEventListener('click',()=>$('moveDialog').close());
  $('confirmMoveBtn').addEventListener('click',async()=>{
    const name=$('newCollectionName').value.trim(),collection=name||$('moveCollectionSelect').value;
    if(!collection){$('libraryStatus').textContent='Choose or name a collection first.';return;}
    try {
      for(const id of selectedIds){const clip=await getClip(id);if(clip){clip.collection=collection;clip.updatedAt=Date.now();await putClip(clip)}}
      $('moveDialog').close();$('libraryStatus').textContent=`Moved ${selectedIds.size} ${selectedIds.size === 1 ? 'clip' : 'clips'} to ${collection}.`;selectedIds.clear();selectionMode=false;await renderLibrary();
    } catch(error){$('libraryStatus').textContent=`Move failed: ${error.message||error}`;}
  });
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
        duration: detail.duration || 0,
        preset: detail.preset || 'studio',
        controls: detail.controls || {},
        originalBlob: detail.originalBlob,
        enhancedBlob: detail.enhancedBlob || (sameEnhancement ? previous.enhancedBlob : null),
        createdAt: previous?.createdAt || Date.now(),
        updatedAt: Date.now(),
      };
      await putClip(row);
      $('libraryStatus').textContent = 'Saved privately in this phone’s Library.';
      await renderLibrary();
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
    if (name === 'library') void renderLibrary();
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
  $('libraryImportBtn').addEventListener('click', () => $('fileInput').click());
  document.querySelectorAll('.filter-chip').forEach(button => button.addEventListener('click', () => {
    activeFilter = button.dataset.filter;
    selectedIds.clear();
    document.querySelectorAll('.filter-chip').forEach(chip => chip.classList.toggle('active', chip === button));
    void renderLibrary();
  }));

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
    const data = editorBuffer.getChannelData(0), bins = Math.max(30, Math.floor(rect.width / 4)), mid = rect.height / 2;
    const start = Math.max(0, Number($('trimStart').value) || 0) / editorDuration;
    const end = Math.min(editorDuration, Number($('trimEnd').value) || editorDuration) / editorDuration;
    for (let i = 0; i < bins; i++) {
      const from = Math.floor(i * data.length / bins), to = Math.max(from + 1, Math.floor((i + 1) * data.length / bins));
      let peak = 0; for (let j = from; j < Math.min(to, data.length); j++) peak = Math.max(peak, Math.abs(data[j]));
      const x = (i + .5) * rect.width / bins, h = Math.max(2, peak * (rect.height * .39));
      const selected = i / bins >= start && i / bins <= end;
      ctx.fillStyle = selected ? '#bd83ff' : '#625678';
      ctx.beginPath(); ctx.roundRect(x - 1.5, mid - h, 3, h * 2, 2); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.beginPath(); ctx.moveTo(0, mid); ctx.lineTo(rect.width, mid); ctx.stroke();
  }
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
    $('selectionReadout').textContent = editorDuration ? `Selected · 00:00 – ${formatDuration(editorDuration)} (${formatDuration(editorDuration)})` : 'Select a clip to see its duration.';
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
    $('selectionReadout').textContent = `Selected · ${start.toFixed(2)} – ${end.toFixed(2)} sec (${formatDuration(selected)})`;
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
  $('previewEditBtn').addEventListener('click', () => {
    try { window.CenerinoStudio.playBlob(window.CenerinoStudio.createWav(makeEditedBuffer())); }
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
  window.addEventListener('load', () => { void renderLibrary(); });
  showScreen('studio');
})();
