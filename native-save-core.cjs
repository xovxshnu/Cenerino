function blobToBase64(blob, FileReaderClass=globalThis.FileReader) {
  return new Promise((resolve,reject)=>{
    if(typeof FileReaderClass!=='function')return reject(new Error('FileReader is unavailable'));
    const reader=new FileReaderClass();
    reader.onerror=()=>reject(reader.error||new Error('Could not read audio data'));
    reader.onabort=()=>reject(new Error('Reading audio data was cancelled'));
    reader.onload=()=>{
      const result=reader.result;
      if(typeof result!=='string')return reject(new Error('FileReader returned invalid data'));
      const comma=result.indexOf(',');
      if(comma<0||!result.slice(0,comma).startsWith('data:'))return reject(new Error('FileReader returned an invalid data URL'));
      resolve(result.slice(comma+1));
    };
    reader.readAsDataURL(blob);
  });
}

function timestampedFileName(fileName,timestamp=Date.now(),attempt=0) {
  const dot=fileName.lastIndexOf('.');
  const hasExtension=dot>0;
  const base=hasExtension?fileName.slice(0,dot):fileName;
  const extension=hasExtension?fileName.slice(dot):'';
  return `${base}-${timestamp}${attempt?`-${attempt}`:''}${extension}`;
}

function deduplicateFileName(fileName,exists,timestamp=Date.now(),attempt=0) {
  return exists?timestampedFileName(fileName,timestamp,attempt):fileName;
}

function isMissingFileError(error) {
  return /not found|no such file|does not exist|enoent|unable to stat/i.test(String(error?.message||error));
}

function makeStageError(stage,error,savedName) {
  const result=new Error(error?.message||String(error));
  result.name=error?.name||'NativeSaveError';
  result.stage=stage;
  if(savedName)result.savedName=savedName;
  result.cause=error;
  return result;
}

const NATIVE_CHUNK_BYTES=3*1024*1024;

function createNativeSave({isNative,Filesystem,Directory,Share,Folder,FileReaderClass}) {
  async function findAvailableName(fileName,directory) {
    const timestamp=Date.now();
    for(let attempt=0;attempt<100;attempt++) {
      const candidate=deduplicateFileName(fileName,attempt>0,timestamp,attempt===0?0:attempt-1);
      try { await Filesystem.stat({path:candidate,directory}); }
      catch(error) { if(isMissingFileError(error))return candidate; throw makeStageError('write',error); }
    }
    throw makeStageError('write',new Error('Could not find an unused file name'));
  }

  async function encode(blob) {
    try { return await blobToBase64(blob,FileReaderClass); }
    catch(error) { throw makeStageError('encode',error); }
  }

  // Large files (videos) are sent to the native side in chunks: one huge base64 string
  // can exhaust WebView memory. Chunk size is a multiple of 3, so each piece is valid base64.
  async function eachPiece(blob,send) {
    if(blob.size<=NATIVE_CHUNK_BYTES||typeof blob.slice!=='function')return send(await encode(blob),0);
    for(let offset=0,index=0;offset<blob.size;offset+=NATIVE_CHUNK_BYTES,index++)await send(await encode(blob.slice(offset,offset+NATIVE_CHUNK_BYTES)),index);
  }

  async function writeTo(blob,fileName,directory) {
    try {
      const savedName=await findAvailableName(fileName,directory);
      let uri;
      await eachPiece(blob,async(data,index)=>{
        if(index===0)uri=(await Filesystem.writeFile({path:savedName,data,directory,recursive:true}))?.uri;
        else await Filesystem.appendFile({path:savedName,data,directory});
      });
      uri=uri||(await Filesystem.getUri({path:savedName,directory})).uri;
      if(!uri)throw new Error('Filesystem did not return a saved file URI');
      return {fileName:savedName,uri};
    } catch(error) { throw error?.stage?error:makeStageError('write',error); }
  }

  async function writeToFolder(blob,fileName) {
    const file=await Folder.begin({name:fileName});
    try {
      await eachPiece(blob,data=>Folder.write({id:file.id,data}));
      await Folder.end({id:file.id});
      return {fileName:file.name||fileName};
    } catch(error) { await Promise.resolve(Folder.abort({id:file.id})).catch(()=>{}); throw error; }
  }

  // Saves to the folder chosen in Settings. If that folder is gone or full, the file still
  // lands in Documents, and `location` says so.
  async function store(blob,fileName) {
    let folder=null;
    try { folder=await Folder?.get(); } catch { /* use Documents */ }
    if(!folder?.chosen)return {...await writeTo(blob,fileName,Directory.Documents),location:'Documents'};
    try { return {...await writeToFolder(blob,fileName),location:folder.name}; }
    catch(error) {
      if(error?.stage==='encode')throw error;
      return {...await writeTo(blob,fileName,Directory.Documents),location:`Documents, because the chosen folder could not be used`};
    }
  }

  // Sharing needs a plain file. A file in a chosen folder has none, so share a temporary copy.
  const shareUri=async(blob,saved)=>saved.uri||(await writeTo(blob,saved.fileName,Directory.Cache)).uri;

  async function saveOrShare({blob,fileName,title=fileName,share=false,webDownload,webShare,onSaved=()=>{}}) {
    if(!isNative()) {
      if(share)return webShare?.();
      return webDownload?.();
    }
    const saved=await store(blob,fileName);
    onSaved(saved);
    if(share) {
      try { await Share.share({title,files:[await shareUri(blob,saved)],dialogTitle:'Save or share Cenerino audio'}); }
      catch(error) { throw makeStageError('share',error,saved.fileName); }
    }
    return {native:true,...saved,shared:!!share};
  }

  async function saveManyOrShare({files,title='Cenerino audio',share=true,webDownload,webShare,onSaved=()=>{}}) {
    if(!Array.isArray(files)||files.length===0)throw makeStageError('encode',new Error('Select at least one audio file'));
    if(!isNative()) {
      if(share)return webShare?.(files);
      return webDownload?.(files);
    }
    const saved=[],names=()=>saved.map(item=>item.fileName).join(', ');
    for(const file of files) {
      try { const item=await store(file.blob,file.fileName);saved.push(item);onSaved(item); }
      catch(error) { throw makeStageError(error?.stage||'write',error,names()); }
    }
    if(share) {
      try {
        const uris=[];
        for(let i=0;i<files.length;i++)uris.push(await shareUri(files[i].blob,saved[i]));
        await Share.share({title,files:uris,dialogTitle:'Save or share Cenerino audio'});
      } catch(error) { throw makeStageError('share',error,names()); }
    }
    return {native:true,files:saved,shared:!!share};
  }

  return {saveOrShare,saveManyOrShare,isNative};
}

module.exports={blobToBase64,timestampedFileName,deduplicateFileName,isMissingFileError,createNativeSave};
