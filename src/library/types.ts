// A clip as stored in the app's IndexedDB library (store "clips", key "id").
export type ClipKind = 'recording' | 'imported' | 'video' | 'edit';

export interface Clip {
  id: string;
  name: string;
  kind?: ClipKind;
  collection?: string;
  favorite?: boolean;
  duration?: number;
  preset?: string;
  controls?: Record<string, unknown>;
  originalBlob: Blob;
  enhancedBlob?: Blob | null;
  createdAt: number;
  updatedAt?: number;
}

export type FilterGroup = 'type' | 'prop' | 'collection';
export type Filters = Record<FilterGroup, ReadonlySet<string>>;
