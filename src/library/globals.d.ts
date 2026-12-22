// Things the older app scripts put on window, used by the React screens.
import type { Clip } from './types.ts';

interface SaveFile { blob: Blob; fileName: string }
interface SaveError extends Error { stage?: string; savedName?: string }

declare global {
  interface Window {
    CenerinoApp?: {
      openClip(clip: Clip, target: 'enhance' | 'edit'): Promise<void>;
      togglePlayback(clip: Clip): Promise<void>;
      playingId(): string | null;
    };
    CenerinoNav?: { show(name: string): void; current(): string };
    CenerinoNativeSave?: {
      saveOrShare(options: { blob: Blob; fileName: string; share: boolean; webDownload: () => void }): Promise<unknown>;
      saveManyOrShare?(options: {
        files: SaveFile[];
        title: string;
        share: boolean;
        onSaved: (saved: { fileName: string; location: string }) => void;
        webDownload: (list: SaveFile[]) => void;
        webShare: (list: SaveFile[]) => Promise<void>;
      }): Promise<unknown>;
    };
    CenerinoBuzz?: (kind?: 'light' | 'medium' | 'success' | 'error') => void;
    CenerinoLibrary?: { handleBack(): boolean };
  }
}

export type { SaveFile, SaveError };
