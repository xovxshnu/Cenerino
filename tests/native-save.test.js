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
