'use strict';
// Run ONLY with the authorized runtime credential. No Sheet writes, no employee data.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {OTDrive,PREFIX}=require('../src/otDrive');
(async()=>{
  const drive=new OTDrive();
  await drive.ready();
  console.log('OT_DRIVE_FOLDER_ACCESS=PASS');
  // 1x1 PNG, unique to this preflight.
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWZsAAAAASUVORK5CYII=','base64');
  const name='TBH_OT_PREFLIGHT_'+crypto.randomUUID()+'.png';
  if(await drive.find(name))throw Error('Unexpected test filename collision.');
  let created=null;
  try{
    const path=await drive.upload(name,{bytes,mime:'image/png'});
    assert.equal(path,PREFIX+name);
    created=await drive.find(name);
    assert(created?.id);
    const file=await drive.download(path);
    assert.equal(file.mime,'image/png');
    assert(file.bytes.equals(bytes));
    console.log('OT_DRIVE_UPLOAD_READ=PASS');
  }finally{
    // Only trash the unique synthetic file created by this invocation.
    // If upload outcome is unconfirmed, do not delete a guessed file.
    if(created?.id){
      const r=await drive.request('https://www.googleapis.com/drive/v3/files/'+encodeURIComponent(created.id)+'?fields=id,trashed',{method:'PATCH',headers:{'content-type':'application/json'},body:JSON.stringify({trashed:true})});
      const data=await r.json();
      assert.equal(data.id,created.id);
      assert.equal(data.trashed,true);
      console.log('OT_DRIVE_TEST_IMAGE_CLEANUP=PASS');
    }else console.error('OT_DRIVE_TEST_IMAGE_RECONCILE='+name);
  }
})().catch(()=>{console.error('OT_DRIVE_PREFLIGHT=FAIL');process.exitCode=1});
