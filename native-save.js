import { registerPlugin } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import nativeSaveCore from './native-save-core.cjs';

const isNative = () => window.Capacitor?.isNativePlatform?.() === true;
// The folder chosen in Settings (SaveFolderPlugin.java). Without one, files go to Documents.
const Folder = isNative() ? registerPlugin('SaveFolder') : null;

window.CenerinoNativeSave = nativeSaveCore.createNativeSave({ isNative, Filesystem, Directory, Share, Folder });
window.CenerinoNativeSave.folder = Folder;
