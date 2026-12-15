// Saving and sharing clips. Messages go to the #libraryStatus line, which app-shell.js turns into toasts.
import type { Clip } from './types.ts';
import type { SaveError, SaveFile } from './globals.d.ts';
import { outputFile, plural } from './clips.ts';

export function announce(message: string) {
  const status = document.getElementById('libraryStatus');
  if (status) status.textContent = message;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function browserDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

const downloadAll = (list: SaveFile[]) => list.forEach((file, index) => setTimeout(() => browserDownload(file.blob, file.fileName), index * 350));

export async function downloadClip(clip: Clip) {
  const { blob, fileName } = outputFile(clip);
  try {
    const save = window.CenerinoNativeSave;
    if (!save) throw new Error('Save tools are still loading. Try again in a moment.');
    await save.saveOrShare({ blob, fileName, share: false, webDownload: () => browserDownload(blob, fileName) });
    announce(`Downloaded ${fileName}.`);
  } catch (error) {
    announce(`Download failed during ${(error as SaveError).stage || 'save'}: ${errorText(error)}`);
  }
}

export async function shareClips(clips: readonly Clip[]) {
  const files = clips.map(outputFile);
  if (!files.length) return;
  const save = window.CenerinoNativeSave;
  if (!save?.saveManyOrShare) { announce('Multi-file sharing is unavailable. Update Cenerino and try again.'); return; }
  try {
    await save.saveManyOrShare({
      files,
      title: `${files.length} Cenerino audio clips`,
      share: true,
      onSaved: () => announce(`Saved ${files.length} selected ${files.length === 1 ? 'clip' : 'clips'} to Documents. Opening share options…`),
      webDownload: list => { downloadAll(list); announce(`Downloaded ${list.length} audio files.`); },
      webShare: async list => {
        const shareFiles = list.map(file => new File([file.blob], file.fileName, { type: file.blob.type || 'audio/wav' }));
        if (navigator.share && navigator.canShare?.({ files: shareFiles })) {
          await navigator.share({ title: `${list.length} Cenerino audio clips`, files: shareFiles });
        } else {
          downloadAll(list);
          announce(`This browser can’t share several files together, so ${list.length} downloads were started.`);
        }
      },
    });
    announce(`Shared ${plural(files.length)}.`);
  } catch (error) {
    const saved = (error as SaveError).savedName ? ` Saved files: ${(error as SaveError).savedName}.` : '';
    announce(`Share failed during ${(error as SaveError).stage || 'share'}: ${errorText(error)}.${saved}`);
  }
}
