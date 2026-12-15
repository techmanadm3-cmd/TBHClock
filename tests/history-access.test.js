const assert=require('assert/strict'),fs=require('fs');
const {historyScope}=require('../src/historyAccess');
const {ActivityAudit}=require('../src/activityAudit');
const row=(Key,Department1='PROD',Permission1='STAFF',parent='',Status='Active')=>({Key,Department1,Permission1,'Reporting To':parent,Status});
const rows=[row('A'),row('B','PROD','STAFF','A'),row('C','PROD','STAFF','B'),row('D'),row('HR','HR'),row('IT','IT'),row('M','MANAGEMENT'),row('TOP','PROD','TOP'),row('X','PROD','STAFF','', 'Inactive')];
const u=staffCode=>({staffCode,email:staffCode+'@example.test'});
assert.deepEqual(historyScope(u('A'),rows).ids,['A','B','C']);
assert.deepEqual(historyScope(u('B'),rows).ids,['B','C']);
assert.deepEqual(historyScope(u('D'),rows).ids,['D']);
for(const id of ['HR','IT','M','TOP'])assert.deepEqual(historyScope(u(id),rows),{ids:null});
assert.equal(historyScope(u('X'),rows),null);
assert.equal(historyScope(u('D'),[...rows,row('D')]),null);
assert.deepEqual(historyScope(u('A'),[...rows,row('B')]).ids,['A']);
assert.equal(historyScope({...u('A'),public:true},rows),null);
assert.equal(historyScope(u('A'),rows,'D@example.test',{...u('D'),preview:true}),null);
const it={...u('IT'),email:'techmanstudies@gmail.com'};
assert.deepEqual(historyScope(it,rows,'D@example.test',{...u('D'),preview:true}).ids,['D']);
assert.equal(historyScope(it,rows,'D@example.test',{...u('A'),preview:true}),null);
assert.deepEqual(historyScope(u('A'),[row('A','PROD','STAFF','B'),row('B','PROD','STAFF','A')]).ids,['A','B']);
const html=fs.readFileSync('public/index.html','utf8'),app=fs.readFileSync('public/app.js','utf8');
assert(html.indexOf('data-view="staff"')<html.indexOf('data-view="history"'));
assert(html.indexOf('data-view="history"')<html.indexOf('data-view="hr"'));
assert(html.indexOf('id="historyView"')<html.indexOf('id="auditActivityPanel"'));
assert(!html.includes('auditActivityTab')&&!app.includes('auditActivityTab'));
(async()=>{
 const calls=[];
 const audit=new ActivityAudit({root:'.',enabled:true,pool:{query:async(q,p)=>{calls.push([q,p]);return {rows:[{total:0}]}}}});
 try{
  await audit.list({day:'2026-12-08',scopeIds:['D'],staffId:'A'});
  assert.equal(calls.length,3);
  for(const [q,p] of calls){assert(q.includes("COALESCE(NULLIF(target_staff_id,''),staff_id)=ANY("));assert(p.some(v=>Array.isArray(v)&&v.length===1&&v[0]==='D'));}
  assert(calls[1][0].includes('OFFSET $8'));
  assert(calls[0][0].includes('submit_matches=1 AND image_matches=1'));
  assert(calls[0][0].includes("a.result='Success' AND b.result='Success'"));
  assert(calls[0][0].includes("interval '5 seconds'"));
  assert(calls[0][0].includes('display_action=$3'));
  assert(calls[1][0].includes('related_operations'));
  assert(app.includes('r.combined_after_data||r.after_data')&&app.includes('r.display_action||r.action'));
  calls.length=0;await audit.list({day:'2026-12-08',action:'Before Approve',scopeIds:['D']});assert.equal(calls[0][1][2],'Before Approve');
  calls.length=0;await audit.list({day:'2026-12-08'});assert(calls.every(([,p])=>p.some(v=>Array.isArray(v)&&!v.length)));
  console.log('History: role scopes, recursive hierarchy, duplicate identity, preview, SQL scope in count/rows/options, separate menu PASS');
 }finally{clearInterval(audit.timer)}
})().catch(e=>{console.error(e);process.exitCode=1});
