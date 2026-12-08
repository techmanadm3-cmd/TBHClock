const assert=require('assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const {makeEvent,deviceInfo,realAccessAllowed,canReadAudit,LoginAudit}=require('../src/loginAudit');
const user={staffCode:'S1',name:'Sample',email:'sample@example.test',department:'IT'};
const now=new Date('2026-12-07T16:00:00Z');
const opts={event:'Access',user,deviceId:'abc',now,ip:'127.0.0.1',ua:'Mozilla/5.0 (iPhone) Safari'};
const a=makeEvent(opts);
assert.equal(a.day,'2026-12-08');assert.equal(a.deviceType,'Mobile');assert.equal(a.os,'iOS');assert.equal(a.result,'Success');
assert.equal(a.id,makeEvent({...opts,now:new Date('2026-12-07T17:00:00Z')}).id);
assert.notEqual(a.id,makeEvent({...opts,deviceId:'def'}).id);
assert.notEqual(a.id,makeEvent({...opts,now:new Date('2026-12-08T16:00:00Z')}).id);
assert.equal(makeEvent({...opts,user:{...user,preview:true}}),null);
assert.equal(makeEvent({...opts,event:'Preview'}),null);
assert.equal(makeEvent({...opts,user:null}),null);
assert.equal(makeEvent({...opts,event:'Failed Login',user:{email:'verified@example.test'}}).result,'Failed');
assert.equal(makeEvent({...opts,ip:'invalid'}).ip,null);
assert.equal(realAccessAllowed(user,undefined,{}),true);
assert.equal(realAccessAllowed(user,'target@example.test',{}),false);
assert.equal(realAccessAllowed({...user,preview:true},undefined,{}),false);
assert.equal(realAccessAllowed(user,undefined,{preview:true}),false);
assert.equal(realAccessAllowed(null,undefined,{}),false);
assert.equal(deviceInfo('Mozilla Windows NT Chrome Edg/130').browser,'Edge');
const server=fs.readFileSync('server.js','utf8'),app=fs.readFileSync('public/app.js','utf8'),html=fs.readFileSync('public/index.html','utf8');
assert(server.includes("logAuth(req,'Login',staffUser(staff,email),deviceId)"));
assert(server.includes("realAccessAllowed(actor,req.headers[PREVIEW_HEADER],await readJson(req))"));
const auditStaff={Key:'S1',Status:'Active',Department1:'HR'};
for(const department of ['HR','IT',' hr ']){
  assert.equal(canReadAudit(user,[{...auditStaff,Department1:department}],undefined),true);
}
for(const department of ['PROD','ADM','ACCOUNT','MANAGEMENT','']){
  assert.equal(canReadAudit({...user,permission:'TOP'},[{...auditStaff,Department1:department}],undefined),false);
}
assert.equal(canReadAudit(user,[{...auditStaff,Status:'Inactive'}],undefined),false);
assert.equal(canReadAudit(user,[auditStaff,auditStaff],undefined),false);
assert.equal(canReadAudit(user,[],undefined),false);
assert.equal(canReadAudit(null,[auditStaff],undefined),false);
assert.equal(canReadAudit({...user,preview:true},[auditStaff],undefined),false);
assert.equal(canReadAudit({...user,public:true},[auditStaff],undefined),false);
assert.equal(canReadAudit(user,[auditStaff],'other@example.test'),false);
assert.equal(canReadAudit(user,[auditStaff],''),false);
assert(server.includes("user.canViewLoginLog=AUTH_MODE==='sso'&&canReadAudit(user,staffRows,req.headers[PREVIEW_HEADER])"));
assert.equal((server.match(/user\.preview\|\|!canReadAudit\(actor,rowsToObjects\(await sheets\.get\('Staff!A:AI'\)\),req\.headers\[PREVIEW_HEADER\]\)/g)||[]).length,2);
assert(app.includes("sessionStorage.setItem('tbhhr-audit-skip-boot','1')"));
assert(app.includes('currentUser.preview||previewEmail||previewSwitching'));
assert(html.indexOf('data-view="loginlog"')>html.indexOf('data-view="staff"'));
const sql=fs.readFileSync('ops/vps2/login-audit.sql','utf8');
assert(sql.includes("WHERE event='Access'")&&sql.includes('GRANT SELECT, INSERT')&&!sql.includes('GRANT DELETE'));
const root=fs.mkdtempSync(path.join(os.tmpdir(),'tbh-audit-'));
(async()=>{
  let fail=true,inserted=0;
  const pool={query:async(q)=>{if(fail)throw Error('offline');if(q.startsWith('INSERT'))inserted++;return {rows:[]}}};
  const audit=new LoginAudit({root,pool});
  audit.record(makeEvent({...opts,now:new Date()}));
  while(audit.flushing)await new Promise(r=>setTimeout(r,5));
  assert.equal(fs.readdirSync(root).filter(n=>n.endsWith('.json')).length,1);
  fail=false;await audit.flush();assert.equal(inserted,1);assert.equal(fs.readdirSync(root).length,0);
  clearInterval(audit.timer);fs.rmSync(root,{recursive:true,force:true});
  console.log('Real login-only event, daily dedup, device, preview exclusion, HR/IT read-only API, durable SQL retry PASS');
})().catch(e=>{console.error(e);process.exitCode=1});
