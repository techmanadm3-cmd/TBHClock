const assert=require('assert/strict');
const {resolvePreview,canPreview}=require('../src/preview');
const {canViewStaff,canUseApproval}=require('../src/access');
const admin={email:'techmanstudies@gmail.com',staffCode:'ADMIN',permission:'TOP',public:false};
const other={email:'other@example.test',staffCode:'OTHER',permission:'TOP',public:false};
const records=[{Key:'S',Email:'staff@example.test',Department1:'PROD',Permission:'STAFF',Status:'Active'},{Key:'H',Email:'hod@example.test',Department1:'PROD',Permission:'HOD',Status:'Active'},{Key:'T',Email:'top@example.test',Department1:'HR',Permission:'TOP',Status:'Active'},{Key:'X',Email:'inactive@example.test',Department1:'HR',Permission:'STAFF',Status:'Inactive'},{Key:'B',Email:'staff2@example.test',Department1:'PROD',Permission:'STAFF',Status:'Active'}];
const args={actor:admin,authMode:'sso',method:'GET',path:'/api/auth/me',loadMatches:async e=>records.filter(r=>r.Email===e&&r.Status==='Active'),makeUser:(r,e)=>({email:e,staffCode:r.Key,department:r.Department1,permission:r.Permission,public:false})};
const run=o=>resolvePreview({...args,...o});
(async()=>{
  assert.equal(canPreview(admin,'sso'),true);
  assert.equal(canPreview(other,'sso'),false);
  assert.equal(canPreview({...admin,public:true},'sso'),false);
  assert.equal(canPreview(admin,'public'),false);
  assert.equal((await run({actor:null,requested:'staff@example.test'})).status,403);
  assert.equal((await run({actor:other,requested:'staff@example.test'})).status,403);
  const own=await run({});assert.equal(own.user.preview,false);assert.equal(own.user.canPreview,true);
  const staff=(await run({requested:' STAFF@example.test '})).user;
  assert.equal(staff.preview,true);assert.equal(staff.staffCode,'S');assert.equal(staff.canPreview,true);
  assert.deepEqual(records.filter(r=>canViewStaff(staff,r)).map(r=>r.Key),['S']);
  assert.equal(canUseApproval(staff),false);
  const hod=(await run({requested:'hod@example.test'})).user;
  assert.deepEqual(records.filter(r=>canViewStaff(hod,r)).map(r=>r.Key),['S','H','B']);assert.equal(canUseApproval(hod),true);
  const top=(await run({requested:'top@example.test'})).user;assert.equal(records.filter(r=>canViewStaff(top,r)).length,records.length);
  assert.equal((await run({requested:'inactive@example.test'})).status,403);
  assert.equal((await run({requested:'missing@example.test'})).status,403);
  assert.equal((await run({requested:'staff@example.test',loadMatches:async()=>[records[0],records[0]]})).status,403);
  assert.equal((await run({requested:'staff@example.test',makeUser:()=>({staffCode:'S',permission:'UNKNOWN'})})).status,403);
  for(const path of ['/api/clock','/api/staff-list/update','/api/staff-list/create','/api/approval-center/late-action','/api/approval-center/adjustment-action','/api/auth/logout','/api/future-write']){
    for(const method of ['POST','PUT','DELETE','PATCH'])assert.equal((await run({requested:'top@example.test',path,method})).status,403);
  }
  for(const path of ['/api/staff-list','/api/attendance/daily','/api/report/day','/api/clock/context','/api/approval-center'])assert.equal((await run({requested:'staff@example.test',path})).user.staffCode,'S');
  assert.equal((await run({requested:'staff@example.test',path:'/api/clock-image/private.jpg'})).status,403);
  assert.equal((await run({requested:'staff@example.test',path:'/api/unknown'})).status,403);
  for(const path of ['/api/login-log','/api/activity-log']){
    assert.equal((await run({requested:'top@example.test',path})).user.staffCode,'T');
    assert.equal((await run({requested:'top@example.test',path,method:'POST'})).status,403);
    assert.equal((await run({actor:other,requested:'top@example.test',path})).status,403);
  }
  const exit=await run({requested:admin.email});assert.equal(exit.user.staffCode,'ADMIN');assert.equal(exit.user.preview,false);
  assert.equal(admin.staffCode,'ADMIN');assert.equal(admin.email,'techmanstudies@gmail.com');
  console.log('Preview authorization, role scope, read-only route allowlist and exit PASS');
})().catch(e=>{console.error(e);process.exitCode=1});

// Execute the actual frontend role/preview functions against each selected role.
const fs=require('fs'),vm=require('vm');
const source=fs.readFileSync(require('path').join(__dirname,'../public/app.js'),'utf8').replace(/\r\n/g,'\n');
const start=source.indexOf('function canEditStaffClient('),end=source.indexOf('function openStaffEditor(',start);
assert.ok(start>=0&&end>start);
const elements=new Map();
const ctx=vm.createContext({currentUser:{permission:'TOP',preview:true},$:id=>{if(!elements.has(id))elements.set(id,{classList:{toggle(name,value){this[name]=value}},disabled:false,title:'',textContent:''});return elements.get(id)}});
vm.runInContext(source.slice(start,end),ctx);
for(const role of ['TOP','HOD','STAFF']){
  for(const preview of [true,false]){
    ctx.currentUser={permission:role,preview};
    assert.equal(vm.runInContext('canEditStaffClient()',ctx),role==='TOP');
    assert.equal(vm.runInContext('canWriteStaffClient()',ctx),role==='TOP'&&!preview);
    vm.runInContext('setStaffEditorEnabled(canEditStaffClient())',ctx);
    assert.equal(elements.get('#saveStaffEditBtn').classList.hidden,role!=='TOP');
    assert.equal(elements.get('#saveStaffEditBtn').disabled,preview);
  }
}
console.log('TOP preview Add/Edit UI parity and disabled Save PASS');
