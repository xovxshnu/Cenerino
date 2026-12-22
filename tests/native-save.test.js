const test=require('node:test');
const assert=require('node:assert/strict');
const {createNativeSave}=require('../native-save-core.cjs');

class FakeReader{readAsDataURL(blob){blob.arrayBuffer().then(b=>{this.result='data:application/octet-stream;base64,'+Buffer.from(b).toString('base64');this.onload()},e=>{this.error=e;this.onerror()})}}
function fakeFs(){
  const files=new Map(),calls=[];
  return{files,calls,Directory:{Documents:'DOCUMENTS'},Filesystem:{
    async stat({path}){if(!files.has(path))throw new Error('File does not exist');return{}},
    async writeFile({path,data}){calls.push('write');files.set(path,Buffer.from(data,'base64'));return{uri:'file:///'+path}},
    async appendFile({path,data}){calls.push('append');files.set(path,Buffer.concat([files.get(path),Buffer.from(data,'base64')]))},
    async getUri({path}){return{uri:'file:///'+path}}}};
}

test('native save writes large files in base64 chunks and keeps every byte',async()=>{
  const fs=fakeFs(),bytes=Buffer.alloc(7*1024*1024+12345);for(let i=0;i<bytes.length;i++)bytes[i]=(i*31+7)&255;
  const save=createNativeSave({isNative:()=>true,Filesystem:fs.Filesystem,Directory:fs.Directory,Share:{},FileReaderClass:FakeReader});
  const r=await save.saveOrShare({blob:new Blob([bytes],{type:'video/mp4'}),fileName:'clip-enhanced.mp4'});
  assert.equal(r.fileName,'clip-enhanced.mp4');
  assert.deepEqual(fs.calls,['write','append','append']);
  assert.ok(fs.files.get('clip-enhanced.mp4').equals(bytes));
});

test('native save sends small files in one write',async()=>{
  const fs=fakeFs(),bytes=Buffer.from('RIFF small wav');
  const save=createNativeSave({isNative:()=>true,Filesystem:fs.Filesystem,Directory:fs.Directory,Share:{},FileReaderClass:FakeReader});
  await save.saveOrShare({blob:new Blob([bytes]),fileName:'a.wav'});
  assert.deepEqual(fs.calls,['write']);assert.ok(fs.files.get('a.wav').equals(bytes));
});

function fakeFolder({name='Voice clips',failAt=null}={}){
  const files=new Map(),aborted=[];let next=0;
  return{files,aborted,Folder:{
    async get(){return{chosen:true,available:true,name}},
    async begin({name:file}){if(failAt==='begin')throw new Error('gone');const id=String(next++);files.set(id,{name:file,data:Buffer.alloc(0)});return{id,name:file}},
    async write({id,data}){if(failAt==='write')throw new Error('No space left');const f=files.get(id);f.data=Buffer.concat([f.data,Buffer.from(data,'base64')])},
    async end(){},
    async abort({id}){aborted.push(id);files.delete(id)}}};
}

test('files go to the chosen folder, whole, and Documents stays untouched',async()=>{
  const fs=fakeFs(),folder=fakeFolder(),bytes=Buffer.alloc(3*1024*1024+77,9),seen=[];
  const save=createNativeSave({isNative:()=>true,Filesystem:fs.Filesystem,Directory:fs.Directory,Share:{},Folder:folder.Folder,FileReaderClass:FakeReader});
  await save.saveOrShare({blob:new Blob([bytes]),fileName:'a.wav',onSaved:item=>seen.push(item.location)});
  assert.ok(folder.files.get('0').data.equals(bytes));
  assert.deepEqual(seen,['Voice clips']);assert.equal(fs.files.size,0);
});

test('a chosen folder that fails falls back to Documents and leaves no half file',async()=>{
  for(const failAt of ['begin','write']){
    const fs=fakeFs(),folder=fakeFolder({failAt}),bytes=Buffer.from('RIFF small wav');
    const save=createNativeSave({isNative:()=>true,Filesystem:fs.Filesystem,Directory:fs.Directory,Share:{},Folder:folder.Folder,FileReaderClass:FakeReader});
    const r=await save.saveOrShare({blob:new Blob([bytes]),fileName:'a.wav'});
    assert.match(r.location,/^Documents, because the chosen folder/);
    assert.ok(fs.files.get('a.wav').equals(bytes));
    assert.equal(folder.files.size,0);assert.equal(folder.aborted.length,failAt==='write'?1:0);
  }
});

test('sharing several clips from a chosen folder shares temporary copies',async()=>{
  const fs=fakeFs(),folder=fakeFolder();let shared;
  const save=createNativeSave({isNative:()=>true,Filesystem:fs.Filesystem,Directory:{Documents:'DOCUMENTS',Cache:'CACHE'},Share:{async share(o){shared=o.files}},Folder:folder.Folder,FileReaderClass:FakeReader});
  await save.saveManyOrShare({files:[{blob:new Blob(['one']),fileName:'1.wav'},{blob:new Blob(['two']),fileName:'2.wav'}]});
  assert.deepEqual(shared,['file:///1.wav','file:///2.wav']);assert.equal(folder.files.size,2);
});
