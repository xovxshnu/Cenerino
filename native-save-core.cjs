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

function createNativeSave({isNative,Filesystem,Directory,Share,FileReaderClass}) {
  async function findAvailableName(fileName) {
    const timestamp=Date.now();
    for(let attempt=0;attempt<100;attempt++) {
      const candidate=deduplicateFileName(fileName,attempt>0,timestamp,attempt===0?0:attempt-1);
      try { await Filesystem.stat({path:candidate,directory:Directory.Documents}); }
      catch(error) { if(isMissingFileError(error))return candidate; throw makeStageError('write',error); }
    }
    throw makeStageError('write',new Error('Could not find an unused file name'));
  }

  async function saveOrShare({blob,fileName,title=fileName,share=false,webDownload,webShare,onSaved=()=>{}}) {
    if(!isNative()) {
      if(share)return webShare?.();
      return webDownload?.();
    }
    // Large files (videos) are sent to the native side in chunks: one huge base64 string
    // can exhaust WebView memory. Chunk size is a multiple of 3, so each piece is valid base64.
    const chunked=blob.size>NATIVE_CHUNK_BYTES&&typeof Filesystem.appendFile==='function'&&typeof blob.slice==='function';
    let base64;
    try { base64=await blobToBase64(chunked?blob.slice(0,NATIVE_CHUNK_BYTES):blob,FileReaderClass); }
    catch(error) { throw makeStageError('encode',error); }

    let savedName,uri;
    try {
      savedName=await findAvailableName(fileName);
      const result=await Filesystem.writeFile({path:savedName,data:base64,directory:Directory.Documents,recursive:true});
      base64=null;
      for(let offset=NATIVE_CHUNK_BYTES;chunked&&offset<blob.size;offset+=NATIVE_CHUNK_BYTES) {
        let piece;
        try { piece=await blobToBase64(blob.slice(offset,offset+NATIVE_CHUNK_BYTES),FileReaderClass); }
        catch(error) { throw makeStageError('encode',error); }
        await Filesystem.appendFile({path:savedName,data:piece,directory:Directory.Documents});
      }
      uri=result?.uri||(await Filesystem.getUri({path:savedName,directory:Directory.Documents})).uri;
      if(!uri)throw new Error('Filesystem did not return a saved file URI');
    } catch(error) { if(error?.stage==='write'||error?.stage==='encode')throw error; throw makeStageError('write',error); }

    onSaved({fileName:savedName,uri});
    if(share) {
      try { await Share.share({title,files:[uri],dialogTitle:'Save or share Cenerino audio'}); }
      catch(error) { throw makeStageError('share',error,savedName); }
    }
    return {native:true,fileName:savedName,uri,shared:!!share};
  }

  async function saveManyOrShare({files,title='Cenerino audio',share=true,webDownload,webShare,onSaved=()=>{}}) {
    if(!Array.isArray(files)||files.length===0)throw makeStageError('encode',new Error('Select at least one audio file'));
    if(!isNative()) {
      if(share)return webShare?.(files);
      return webDownload?.(files);
    }
    const saved=[];
    for(const file of files) {
      let base64;
      try { base64=await blobToBase64(file.blob,FileReaderClass); }
      catch(error) { throw makeStageError('encode',error,saved.map(item=>item.fileName).join(', ')); }
      try {
        const savedName=await findAvailableName(file.fileName);
        const result=await Filesystem.writeFile({path:savedName,data:base64,directory:Directory.Documents,recursive:true});
        const uri=result?.uri||(await Filesystem.getUri({path:savedName,directory:Directory.Documents})).uri;
        if(!uri)throw new Error('Filesystem did not return a saved file URI');
        const item={fileName:savedName,uri};saved.push(item);onSaved(item);
      } catch(error) {
        if(error?.stage==='write')throw makeStageError('write',error,saved.map(item=>item.fileName).join(', '));
        throw makeStageError('write',error,saved.map(item=>item.fileName).join(', '));
      }
    }
    if(share) {
      try { await Share.share({title,files:saved.map(item=>item.uri),dialogTitle:'Save or share Cenerino audio'}); }
      catch(error) { throw makeStageError('share',error,saved.map(item=>item.fileName).join(', ')); }
    }
    return {native:true,files:saved,shared:!!share};
  }

  return {saveOrShare,saveManyOrShare,isNative};
}

module.exports={blobToBase64,timestampedFileName,deduplicateFileName,isMissingFileError,createNativeSave};
