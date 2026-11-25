import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import nativeSaveCore from './native-save-core.cjs';

window.VoiceForgeNativeSave = nativeSaveCore.createNativeSave({
  isNative: () => window.Capacitor?.isNativePlatform?.() === true,
  Filesystem,
  Directory,
  Share,
});
