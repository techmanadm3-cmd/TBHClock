'use strict';
// Use a dedicated authorized Google user credential, not the Sheets service account.
// My Drive uploads require a user with storage quota. Keep tokens in VPS2 secrets.
const crypto=require('crypto');
const FOLDER='1c63oLl5Ck13EOnFAI7ApqMRc1UiPzHRR';
const PREFIX='OT_Image_Images/';
const ROOT='https://www.googleapis.com/drive/v3';
const safeName=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]{0,199}\.(jpg|jpeg|png)$/i.test(s)&&!s.includes('..');
function unavailable(){return Object.assign(Error('OT image storage is unavailable. Contact IT.'),{statusCode:503})}
class OTDrive {
  constructor(env=process.env,fetcher=fetch){this.env=env;this.fetch=fetcher;this.token=null;this.until=0;}
  configured(){return !!(this.env.OT_DRIVE_CLIENT_ID&&this.env.OT_DRIVE_CLIENT_SECRET&&this.env.OT_DRIVE_REFRESH_TOKEN)}
  async accessToken(){
    if(!this.configured())throw unavailable();
    if(this.token&&this.until>Date.now()+60000)return this.token;
    const r=await this.fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:this.env.OT_DRIVE_CLIENT_ID,client_secret:this.env.OT_DRIVE_CLIENT_SECRET,refresh_token:this.env.OT_DRIVE_REFRESH_TOKEN,grant_type:'refresh_token'}),signal:AbortSignal.timeout(20000)});
    if(!r.ok)throw unavailable();
    const data=await r.json();if(!data.access_token)throw unavailable();
    this.token=data.access_token;this.until=Date.now()+Number(data.expires_in||3600)*1000;return this.token;
  }
  async request(url,opts={}){
    const token=await this.accessToken();
    const r=await this.fetch(url,{...opts,headers:{...opts.headers,authorization:'Bearer '+token},signal:AbortSignal.timeout(30000)});
    if(!r.ok)throw unavailable();return r;
  }
  async ready(){
    const q=new URLSearchParams({fields:'id,name,mimeType,trashed,capabilities(canAddChildren)'});
    const f=await (await this.request(ROOT+'/files/'+FOLDER+'?'+q)).json();
    if(f.id!==FOLDER||f.name!=='OT_Image_Images'||f.trashed||f.mimeType!=='application/vnd.google-apps.folder'||!f.capabilities?.canAddChildren)throw unavailable();
    return true;
  }
  async find(name){
    if(!safeName(name))throw Object.assign(Error('Image not available.'),{statusCode:404});
    const q=new URLSearchParams({q:"'"+FOLDER+"' in parents and trashed = false and name = '"+name+"'",fields:'nextPageToken,files(id,name,mimeType,size,md5Checksum)',pageSize:'2'});
    const data=await (await this.request(ROOT+'/files?'+q)).json();
    if(data.nextPageToken||data.files?.length>1)throw unavailable();
    return data.files?.[0]||null;
  }
  async upload(name,image){
    if(!safeName(name)||!['image/jpeg','image/png'].includes(image.mime))throw unavailable();
    const existing=await this.find(name);
    const md5=crypto.createHash('md5').update(image.bytes).digest('hex');
    if(existing){if(existing.md5Checksum!==md5||existing.mimeType!==image.mime)throw unavailable();return PREFIX+name;}
    const boundary='tbh_'+crypto.randomBytes(20).toString('hex');
    const meta=JSON.stringify({name,parents:[FOLDER],mimeType:image.mime});
    const body=Buffer.concat([Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+meta+'\r\n--'+boundary+'\r\nContent-Type: '+image.mime+'\r\n\r\n'),image.bytes,Buffer.from('\r\n--'+boundary+'--\r\n')]);
    const q=new URLSearchParams({uploadType:'multipart',fields:'id,name,parents,md5Checksum'});
    const f=await (await this.request('https://www.googleapis.com/upload/drive/v3/files?'+q,{method:'POST',headers:{'content-type':'multipart/related; boundary='+boundary},body})).json();
    if(f.name!==name||!f.parents?.includes(FOLDER)||f.md5Checksum!==md5)throw unavailable();
    return PREFIX+name;
  }
  async download(path){
    if(typeof path!=='string'||!path.startsWith(PREFIX))throw Object.assign(Error('Legacy image location not supported.'),{statusCode:404});
    const f=await this.find(path.slice(PREFIX.length));
    if(!f||!['image/jpeg','image/png'].includes(f.mimeType)||!Number.isFinite(Number(f.size))||Number(f.size)>10*1024*1024)throw Object.assign(Error('Image not available.'),{statusCode:404});
    const r=await this.request(ROOT+'/files/'+encodeURIComponent(f.id)+'?alt=media');
    const bytes=Buffer.from(await r.arrayBuffer());
    if(bytes.length>10*1024*1024)throw unavailable();
    return {bytes,mime:f.mimeType};
  }
}
module.exports={OTDrive,FOLDER,PREFIX,safeName};
