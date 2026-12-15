import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { allClips, deleteClips, getClip, LIBRARY_CHANGED, notifyLibraryChanged, putClip } from './db.ts';
import { collectionNames, emptyFilters, filterCount, filterLabels, plural, pruneFilters, visibleClips } from './clips.ts';
import { announce, shareClips } from './save.ts';
import type { Clip, Filters } from './types.ts';
import { FilterSheet } from './FilterSheet.tsx';
import { MoveSheet } from './MoveSheet.tsx';
import { TrackRow } from './TrackRow.tsx';
import { Icon } from './Icon.tsx';
import { useLongPress } from './useLongPress.ts';

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// Which clip the shared <audio id="player"> is playing, as studio-app.js tracks it.
function usePlayingId(): string | null {
  const read = () => {
    const player = document.getElementById('player') as HTMLAudioElement | null;
    return player && !player.paused ? window.CenerinoApp?.playingId() ?? null : null;
  };
  const [playing, setPlaying] = useState(read);
  useEffect(() => {
    const player = document.getElementById('player');
    const update = () => setPlaying(read());
    const events = ['play', 'pause', 'ended'];
    events.forEach(type => player?.addEventListener(type, update));
    window.addEventListener('cenerino:playback', update);
    return () => {
      events.forEach(type => player?.removeEventListener(type, update));
      window.removeEventListener('cenerino:playback', update);
    };
  }, []);
  return playing;
}

export function LibraryScreen() {
  const [clips, setClips] = useState<Clip[] | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [filterOpen, setFilterOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const playingId = usePlayingId();

  const reload = useCallback(async () => {
    try { setClips(await allClips()); } catch (error) { announce(`Library unavailable: ${errorText(error)}`); }
  }, []);

  useEffect(() => {
    void reload();
    const onScreen = (event: Event) => { if ((event as CustomEvent).detail?.name === 'library') void reload(); };
    window.addEventListener(LIBRARY_CHANGED, reload);
    window.addEventListener('cenerino:screen', onScreen);
    return () => {
      window.removeEventListener(LIBRARY_CHANGED, reload);
      window.removeEventListener('cenerino:screen', onScreen);
    };
  }, [reload]);

  // Search waits 120 ms after the last key press.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput), 120);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const all = clips ?? [];
  const collections = useMemo(() => collectionNames(all), [all]);
  const activeFilters = useMemo(() => pruneFilters(filters, collections), [filters, collections]);
  const shown = useMemo(() => visibleClips(all, search, activeFilters), [all, search, activeFilters]);
  const labels = filterLabels(activeFilters, collections);
  const narrowed = Boolean(search.trim()) || filterCount(activeFilters) > 0;

  const stopSelecting = useCallback(() => { setSelecting(false); setSelected(new Set()); }, []);
  const toggleSelected = (id: string) => setSelected(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // CSS and the Android back button read selection mode from the body class.
  useEffect(() => {
    document.body.classList.toggle('selection-mode', selecting);
    return () => document.body.classList.remove('selection-mode');
  }, [selecting]);

  // The Android back button closes the move sheet, then the filter sheet, then selection mode.
  const back = useRef<() => boolean>(() => false);
  back.current = () => {
    if (moveOpen) { setMoveOpen(false); return true; }
    if (filterOpen) { setFilterOpen(false); return true; }
    if (selecting) { stopSelecting(); return true; }
    return false;
  };
  useEffect(() => {
    window.CenerinoLibrary = { handleBack: () => back.current() };
    return () => { delete window.CenerinoLibrary; };
  }, []);

  const { pointerDown, listHandlers } = useLongPress(id => {
    setSelecting(true);
    setSelected(current => new Set(current).add(id));
    window.CenerinoBuzz?.('medium');
  }, !selecting);

  const run = async (action: () => Promise<void>, failure = 'Could not open this clip') => {
    try { await action(); } catch (error) { announce(`${failure}: ${errorText(error)}`); }
  };

  const openClip = (clip: Clip) => {
    if (selecting) { toggleSelected(clip.id); return; }
    void run(async () => { await window.CenerinoApp?.openClip(clip, 'enhance'); });
  };

  const toggleFavorite = (clip: Clip) => run(async () => {
    const fresh = await getClip(clip.id);
    if (!fresh) return;
    await putClip({ ...fresh, favorite: !fresh.favorite });
    notifyLibraryChanged();
  });

  const allShownSelected = shown.length > 0 && shown.every(clip => selected.has(clip.id));
  const someShownSelected = !allShownSelected && shown.some(clip => selected.has(clip.id));
  const selectAll = useRef<HTMLInputElement>(null);
  useEffect(() => { if (selectAll.current) selectAll.current.indeterminate = someShownSelected; }, [someShownSelected]);
  const toggleAllShown = (checked: boolean) => setSelected(current => {
    const next = new Set(current);
    shown.forEach(clip => (checked ? next.add(clip.id) : next.delete(clip.id)));
    return next;
  });

  const selectedClips = () => all.filter(clip => selected.has(clip.id));

  const deleteSelected = () => run(async () => {
    const ids = [...selected];
    if (!ids.length) return;
    if (!window.confirm(`Delete ${ids.length} selected audio ${ids.length === 1 ? 'clip' : 'clips'} from this phone? This can’t be undone.`)) return;
    await deleteClips(ids);
    stopSelecting();
    announce(`Deleted ${plural(ids.length)} from this phone.`);
    notifyLibraryChanged();
  }, 'Delete failed');

  const moveSelected = (collection: string) => run(async () => {
    if (!collection) { announce('Choose or name a collection first.'); return; }
    const ids = [...selected];
    for (const id of ids) {
      const clip = await getClip(id);
      if (clip) await putClip({ ...clip, collection, updatedAt: Date.now() });
    }
    setMoveOpen(false);
    announce(`Moved ${plural(ids.length)} to ${collection}.`);
    stopSelecting();
    notifyLibraryChanged();
  }, 'Move failed');

  return (
    <>
      <div className="lib-toolbar">
        <button className="btn-icon lib-tool" id="libraryImportBtn" type="button" aria-label="Import audio or video" onClick={() => document.getElementById('fileInput')?.click()}>
          <Icon name="import" />
        </button>
        <div className="lib-toolbar-end">
          <button className="btn-icon lib-tool" id="libraryFilterBtn" type="button" aria-label="Filter clips" onClick={() => setFilterOpen(true)}>
            <Icon name="filter" />
            {labels.length > 0 && <span className="lib-dot" />}
          </button>
          <button className={`btn-icon lib-tool${selecting ? ' active' : ''}`} id="librarySelectToggle" type="button" aria-pressed={selecting}
            aria-label={selecting ? 'Finish selecting' : 'Select clips'} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
            <Icon name="select" />
          </button>
        </div>
      </div>

      <label className="lib-search">
        <Icon name="search" />
        <input id="librarySearch" type="search" placeholder="Search" autoComplete="off" enterKeyHint="search" value={searchInput} onChange={event => setSearchInput(event.target.value)} />
      </label>

      {labels.length > 0 && (
        <div className="lib-active-filters">
          <span>{labels.join(' · ')}</span>
          <button type="button" onClick={() => setFilters(emptyFilters())}>Clear</button>
        </div>
      )}

      {selecting && (
        <div className="select-all-row">
          <span>{selected.size} selected</span>
          <label>Select all shown <input ref={selectAll} type="checkbox" checked={allShownSelected} onChange={event => toggleAllShown(event.target.checked)} /></label>
        </div>
      )}

      <div id="libraryList" className="track-list" {...listHandlers}>
        {clips === null ? null : shown.length ? shown.map(clip => (
          <TrackRow
            key={clip.id}
            clip={clip}
            playing={playingId === clip.id}
            selected={selected.has(clip.id)}
            onPlay={() => void run(async () => { await window.CenerinoApp?.togglePlayback(clip); })}
            onOpen={() => openClip(clip)}
            onFavorite={() => void toggleFavorite(clip)}
            onSelect={() => toggleSelected(clip.id)}
            onPointerDown={pointerDown(clip.id)}
          />
        )) : (
          <div className="empty-state">{all.length && narrowed ? 'No clips match your search or filters.' : 'No clips yet. Record or import audio to get started.'}</div>
        )}
      </div>

      {selecting && selected.size > 0 && createPortal(
        <div className="bulk-bar" id="bulkToolbar" role="toolbar" aria-label="Selected clip actions">
          <button type="button" onClick={() => void shareClips(selectedClips())}><Icon name="share" />Share</button>
          <button type="button" onClick={() => setMoveOpen(true)}><Icon name="move" />Move</button>
          <button type="button" className="danger" onClick={() => void deleteSelected()}><Icon name="trash" />Delete</button>
        </div>,
        document.body,
      )}

      <FilterSheet
        open={filterOpen}
        filters={activeFilters}
        collections={collections}
        onClose={() => setFilterOpen(false)}
        onApply={next => { setFilters(next); setSelected(new Set()); setFilterOpen(false); }}
      />
      <MoveSheet open={moveOpen} collections={collections} onClose={() => setMoveOpen(false)} onMove={collection => void moveSelected(collection)} />
    </>
  );
}
