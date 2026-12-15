// Filter, collection and file-name rules of the React Library screen (src/library/clips.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipTags, collectionNames, emptyFilters, filterLabels, outputFile, pruneFilters, tileBars, visibleClips } from '../src/library/clips.ts';
import type { Clip, Filters } from '../src/library/types.ts';

const blob = new Blob(['x']);
const clip = (id: string, extra: Partial<Clip> = {}): Clip => ({ id, name: `${id}.wav`, originalBlob: blob, createdAt: 1, ...extra });
const clips = [
  clip('street', { kind: 'recording', enhancedBlob: blob, favorite: true }),
  clip('beach', { kind: 'video', collection: 'Vlogs' }),
  clip('talk', { kind: 'imported', collection: 'Podcast', enhancedBlob: blob }),
  clip('cut', { kind: 'edit' }),
];
const ids = (list: Clip[]) => list.map(c => c.id);
const filters = (parts: Partial<Record<keyof Filters, string[]>>): Filters => ({
  type: new Set(parts.type), prop: new Set(parts.prop), collection: new Set(parts.collection),
});

test('search matches the name, ignoring case and spaces around it', () => {
  assert.deepEqual(ids(visibleClips(clips, '  BEA ', emptyFilters())), ['beach']);
  assert.deepEqual(ids(visibleClips(clips, '', emptyFilters())), ['street', 'beach', 'talk', 'cut']);
});

test('any option inside a group matches; every group must match', () => {
  assert.deepEqual(ids(visibleClips(clips, '', filters({ type: ['video', 'edit'] }))), ['beach', 'cut']);
  assert.deepEqual(ids(visibleClips(clips, '', filters({ prop: ['enhanced'] }))), ['street', 'talk']);
  assert.deepEqual(ids(visibleClips(clips, '', filters({ prop: ['original'] }))), ['beach', 'cut']);
  assert.deepEqual(ids(visibleClips(clips, '', filters({ prop: ['enhanced', 'favorite'] }))), ['street']);
  assert.deepEqual(ids(visibleClips(clips, '', filters({ type: ['recording', 'imported'], collection: ['Podcast'] }))), ['talk']);
  assert.deepEqual(ids(visibleClips(clips, '', filters({ collection: ['Inbox'] }))), ['street', 'cut']);
});

test('collections list Inbox first, then the rest alphabetically', () => {
  assert.deepEqual(collectionNames(clips), ['Inbox', 'Podcast', 'Vlogs']);
  assert.deepEqual(collectionNames([]), ['Inbox']);
});

test('filters on removed collections are dropped', () => {
  const kept = filters({ collection: ['Vlogs', 'Old'] });
  assert.deepEqual([...pruneFilters(kept, ['Inbox', 'Vlogs']).collection], ['Vlogs']);
  const unchanged = filters({ collection: ['Vlogs'] });
  assert.equal(pruneFilters(unchanged, ['Inbox', 'Vlogs']), unchanged);
});

test('active-filter labels follow the sheet order', () => {
  assert.deepEqual(filterLabels(filters({ prop: ['favorite'], type: ['video'], collection: ['Vlogs'] }), ['Inbox', 'Vlogs']), ['Video', 'Favorites', 'Vlogs']);
});

test('tags and saved file names', () => {
  assert.deepEqual(clipTags(clips[0]), ['Enhanced', 'Recording']);
  assert.deepEqual(clipTags(clips[1]), ['Video', 'Vlogs']);
  assert.equal(outputFile(clips[2]).fileName, 'talk-enhanced.wav');
  assert.equal(outputFile(clip('a/b:c')).fileName, 'a-b-c.wav');
});

test('tile waveform is stable per clip', () => {
  assert.deepEqual(tileBars('street'), tileBars('street'));
  assert.equal(tileBars('street').length, 9);
  assert.ok(tileBars('street').every(h => h >= 6 && h < 28));
});
