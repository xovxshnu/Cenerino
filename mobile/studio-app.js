(() => {
  const $ = id => document.getElementById(id);
  const dbName = 'cenerino-local-library';
  let dbPromise;
  // Library view state: free-text search plus the filter sheet's three groups.
  // Inside a group any match counts; across groups every group must match.
  let searchText = '';
  const filters = { type: new Set(), prop: new Set(), collection: new Set() };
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
      ${compact ? `<button class="clip-more" data-menu="${escaped(clip.id)}" type="button" aria-label="More actions for ${escaped(clip.name)}"><svg class="icon" aria-hidden="true"><use href="assets/icons.svg#more"/></svg></button>` : ''}
      <div class="clip-actions"><button class="clip-action" data-download="${escaped(clip.id)}" type="button" aria-label="Download ${escaped(outputName)}" title="Download audio">${svgIcon('download')}</button><button class="clip-action" data-edit="${escaped(clip.id)}" type="button" aria-label="Edit ${escaped(clip.name)}" title="Edit audio">${svgIcon('edit')}</button></div>
    </article>`;
  }
  const kindLabel = clip => clip.kind === 'imported' ? 'Imported' : clip.kind === 'video' ? 'Video' : clip.kind === 'edit' ? 'Edited' : 'Recording';
  const trackDate = value => {
    const date = new Date(value || Date.now());
    return `${date.toLocaleDateString('en', { weekday: 'short' })}, ${date.toLocaleDateString('en', { month: 'short', day: 'numeric' })}`;
  };
  // Small waveform art for the play tile, stable per clip.
  function tileArt(id) {
    let seed = 0;
    for (const ch of String(id)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const bars = [];
    for (let i = 0; i < 9; i += 1) {
      seed = (seed * 1103515245 + 12345) >>> 0;
      const h = 6 + (seed % 22);
      bars.push(`<rect x="${4 + i * 6}" y="${20 - h / 2}" width="3" height="${h}" rx="1.5"/>`);
    }
    return `<svg class="track-art" viewBox="0 0 60 40" aria-hidden="true">${bars.join('')}</svg>`;
  }
  function trackMarkup(clip) {
    const playing = currentPlayingId === clip.id && player && !player.paused;
    const selected = selectedIds.has(clip.id);
    const tags = [clip.enhancedBlob ? 'Enhanced' : null, kindLabel(clip), (clip.collection || 'Inbox') === 'Inbox' ? null : clip.collection].filter(Boolean);
    return `<article class="track ${selected ? 'selected' : ''}" data-clip-row="${escaped(clip.id)}">
      <button class="track-play ${playing ? 'is-playing' : ''}" data-play="${escaped(clip.id)}" type="button" aria-label="${playing ? 'Pause' : 'Play'} ${escaped(clip.name)}">${tileArt(clip.id)}<span class="track-play-icon">${svgIcon(playing ? 'pause' : 'play')}</span></button>
      <button class="track-main" data-open="${escaped(clip.id)}" type="button">
        <span class="track-meta">${trackDate(clip.createdAt)} <b>|</b> ${formatDuration(clip.duration)}</span>
        <span class="track-name">${escaped(clip.name)}</span>
        <span class="track-tags">${tags.map(escaped).join(' · ')}</span>
      </button>
      <div class="track-end">
        <button class="track-fav ${clip.favorite ? 'on' : ''}" data-fav="${escaped(clip.id)}" type="button" aria-pressed="${clip.favorite ? 'true' : 'false'}" aria-label="${clip.favorite ? 'Remove from favorites' : 'Add to favorites'}"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.12 2.12 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.12 2.12 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.12 2.12 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.12 2.12 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.12 2.12 0 0 0 1.597-1.16z"/></svg></button>
        <label class="track-check" aria-label="Select ${escaped(clip.name)}"><input type="checkbox" data-select="${escaped(clip.id)}" ${selected ? 'checked' : ''} /><i aria-hidden="true"></i></label>
      </div>
    </article>`;
  }
  function visibleClips(clips) {
    const q = searchText.trim().toLowerCase();
    return clips.filter(clip => {
      if (q && !String(clip.name || '').toLowerCase().includes(q)) return false;
      if (filters.type.size && !filters.type.has(clip.kind || 'recording')) return false;
      if (filters.collection.size && !filters.collection.has(clip.collection || 'Inbox')) return false;
      for (const prop of filters.prop) {
        if (prop === 'enhanced' && !clip.enhancedBlob) return false;
        if (prop === 'original' && clip.enhancedBlob) return false;
        if (prop === 'favorite' && !clip.favorite) return false;
      }
      return true;
    });
  }
  const filterCount = () => filters.type.size + filters.prop.size + filters.collection.size;
  async function renderLibrary() {
    try {
      const clips = await allClips();
      const filtered = visibleClips(clips);
      const narrowed = searchText.trim() || filterCount();
      $('libraryList').innerHTML = filtered.length ? filtered.map(trackMarkup).join('')
        : `<div class="empty-state">${clips.length && narrowed ? 'No clips match your search or filters.' : 'No clips yet. Record or import audio to get started.'}</div>`;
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
    for (const name of [...filters.collection]) if (!names.includes(name)) filters.collection.delete(name);
    $('filterCollections').innerHTML = names.map(name => `<label class="filter-option"><input type="checkbox" value="${escaped(name)}" /><span>${escaped(name)}</span><i aria-hidden="true"></i></label>`).join('');
    // Active-filter summary under the search box, and a dot on the filter button.
    const labels = [];
    document.querySelectorAll('#filterSheet .filter-group').forEach(group => {
      const set = filters[group.dataset.group];
      group.querySelectorAll('input').forEach(input => { if (set.has(input.value)) labels.push(input.nextElementSibling.textContent); });
    });
    $('libraryFilterSummary').textContent = labels.join(' · ');
    $('libraryActiveFilters').classList.toggle('hidden', labels.length === 0);
    $('libraryFilterDot').classList.toggle('hidden', labels.length === 0);
  }
  function updateSelectionUi(visible=[]) {
    document.body.classList.toggle('selection-mode',selectionMode);
    $('librarySelectToggle').classList.toggle('active',selectionMode);
    $('librarySelectToggle').setAttribute('aria-pressed',String(selectionMode));
    $('librarySelectToggle').setAttribute('aria-label',selectionMode?'Finish selecting':'Select clips');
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
  // Long-press a Library row to start selecting, with that clip already selected.
  let suppressClick = false;
  function bindLongPress(container) {
    let timer = null, startX = 0, startY = 0;
    const cancel = () => { clearTimeout(timer); timer = null; };
    container.addEventListener('pointerdown', event => {
      const row = event.target.closest('[data-clip-row]');
      if (!row || selectionMode || event.target.closest('[data-fav]')) return;
      startX = event.clientX; startY = event.clientY;
      cancel();
      timer = setTimeout(async () => {
        timer = null;
        suppressClick = true;
        setTimeout(() => { suppressClick = false; }, 700);
        selectionMode = true;
        selectedIds.add(row.dataset.clipRow);
        window.CenerinoBuzz?.('medium');
        await renderLibrary();
      }, 450);
    });
    container.addEventListener('pointermove', event => { if (timer && Math.hypot(event.clientX - startX, event.clientY - startY) > 10) cancel(); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(type => container.addEventListener(type, cancel));
    container.addEventListener('contextmenu', event => { if (event.target.closest('[data-clip-row]')) event.preventDefault(); });
  }
  bindLongPress($('libraryList'));
  function bindClipActions(container) {
    container.onclick = async event => {
      if (suppressClick) { suppressClick = false; event.preventDefault(); return; }
      const selectInput = event.target.closest('[data-select]');
      const playButton = event.target.closest('[data-play]');
      const openButton = event.target.closest('[data-open]');
      const editButton = event.target.closest('[data-edit]');
      const downloadButton = event.target.closest('[data-download]');
      const favButton = event.target.closest('[data-fav]');
      const menuButton = event.target.closest('[data-menu]');
      try {
        if (menuButton) { await openClipMenu(menuButton.dataset.menu); return; }
        if (favButton) {
          const clip = await getClip(favButton.dataset.fav);
          if (clip) { clip.favorite = !clip.favorite; await putClip(clip); await renderLibrary(); }
          return;
        }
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
        await renderLibrary();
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
    const shown=visibleClips(await allClips());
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
        favorite: Boolean(previous?.favorite),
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
  // Search and the filter sheet.
  let searchTimer = null;
  $('librarySearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { searchText = $('librarySearch').value; void renderLibrary(); }, 120);
  });
  const sheet = $('filterSheet');
  function openFilterSheet() {
    sheet.querySelectorAll('.filter-group').forEach(group => {
      const set = filters[group.dataset.group];
      group.querySelectorAll('input').forEach(input => { input.checked = set.has(input.value); });
    });
    sheet.classList.remove('hidden');
    requestAnimationFrame(() => sheet.classList.add('open'));
  }
  function closeFilterSheet() { sheet.classList.remove('open'); setTimeout(() => sheet.classList.add('hidden'), 200); }
  window.CenerinoLibrary = { filterSheetOpen: () => !sheet.classList.contains('hidden'), closeFilterSheet };
  $('libraryFilterBtn').addEventListener('click', openFilterSheet);
  $('filterClose').addEventListener('click', closeFilterSheet);
  $('filterApply').addEventListener('click', () => {
    sheet.querySelectorAll('.filter-group').forEach(group => {
      const set = filters[group.dataset.group];
      set.clear();
      group.querySelectorAll('input:checked').forEach(input => set.add(input.value));
    });
    selectedIds.clear();
    closeFilterSheet();
    void renderLibrary();
  });
  $('filterClearAll').addEventListener('click', () => { sheet.querySelectorAll('.filter-group input').forEach(input => { input.checked = false; }); });
  $('libraryClearFilters').addEventListener('click', () => { Object.values(filters).forEach(set => set.clear()); void renderLibrary(); });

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
  window.addEventListener('load', () => { void renderLibrary(); });
  showScreen('studio');
})();
