// Pure helpers for showing and filtering clips. No DOM access, so they run in Node tests.
import type { Clip, FilterGroup, Filters } from './types.ts';

export const TYPE_OPTIONS = [
  { value: 'recording', label: 'Recordings' },
  { value: 'imported', label: 'Imported audio' },
  { value: 'video', label: 'Video' },
  { value: 'edit', label: 'Edited' },
] as const;

export const PROP_OPTIONS = [
  { value: 'enhanced', label: 'Enhanced' },
  { value: 'original', label: 'Not enhanced yet' },
  { value: 'favorite', label: 'Favorites' },
] as const;

export const emptyFilters = (): Filters => ({ type: new Set(), prop: new Set(), collection: new Set() });
export const filterCount = (filters: Filters) => filters.type.size + filters.prop.size + filters.collection.size;

// Inside a group any match counts; across groups every group must match.
export function visibleClips(clips: readonly Clip[], search: string, filters: Filters): Clip[] {
  const q = search.trim().toLowerCase();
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

// Inbox first, then the rest alphabetically.
export function collectionNames(clips: readonly Clip[]): string[] {
  const names = [...new Set(['Inbox', ...clips.map(clip => clip.collection || 'Inbox')])];
  return names.sort((a, b) => (a === 'Inbox' ? -1 : b === 'Inbox' ? 1 : a.localeCompare(b)));
}

// Drops collection filters whose collection no longer exists.
export function pruneFilters(filters: Filters, collections: readonly string[]): Filters {
  const kept = [...filters.collection].filter(name => collections.includes(name));
  return kept.length === filters.collection.size ? filters : { ...filters, collection: new Set(kept) };
}

// Labels for the active-filter line under the search box, in the sheet's order.
export function filterLabels(filters: Filters, collections: readonly string[]): string[] {
  const pick = (group: FilterGroup, options: readonly { value: string; label: string }[]) =>
    options.filter(option => filters[group].has(option.value)).map(option => option.label);
  return [
    ...pick('type', TYPE_OPTIONS),
    ...pick('prop', PROP_OPTIONS),
    ...pick('collection', collections.map(name => ({ value: name, label: name }))),
  ];
}

export const kindLabel = (clip: Clip) =>
  clip.kind === 'imported' ? 'Imported' : clip.kind === 'video' ? 'Video' : clip.kind === 'edit' ? 'Edited' : 'Recording';

export function clipTags(clip: Clip): string[] {
  const collection = clip.collection || 'Inbox';
  return [clip.enhancedBlob ? 'Enhanced' : null, kindLabel(clip), collection === 'Inbox' ? null : collection].filter((tag): tag is string => Boolean(tag));
}

export function formatDuration(seconds: number | undefined): string {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function trackDate(value: number | undefined): string {
  const date = new Date(value || Date.now());
  return `${date.toLocaleDateString('en', { weekday: 'short' })}, ${date.toLocaleDateString('en', { month: 'short', day: 'numeric' })}`;
}

// Bar heights for the small waveform on a clip's play tile, stable per clip id.
export function tileBars(id: string): number[] {
  let seed = 0;
  for (const ch of String(id)) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const bars: number[] = [];
  for (let i = 0; i < 9; i += 1) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    bars.push(6 + (seed % 22));
  }
  return bars;
}

export const safeFileName = (name: string | undefined) => String(name || 'voice-recording').replace(/[\\/:*?"<>|]+/g, '-');

// The file a clip saves as: the enhanced WAV when there is one, else the original.
export function outputFile(clip: Clip): { blob: Blob; fileName: string } {
  const enhanced = Boolean(clip.enhancedBlob);
  return {
    blob: clip.enhancedBlob || clip.originalBlob,
    fileName: safeFileName(enhanced ? clip.name.replace(/\.[^.]+$/, '') + '-enhanced.wav' : clip.name),
  };
}

export const plural = (count: number, word = 'clip') => `${count} ${count === 1 ? word : `${word}s`}`;
