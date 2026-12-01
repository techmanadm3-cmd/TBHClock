const assert=require('assert/strict');
const fs=require('fs');
const vm=require('vm');
const src=fs.readFileSync('public/app.js','utf8').replace(/\r\n/g,'\n');
const start=src.indexOf('async function loadClockContext('),end=src.indexOf('function updateClockStatus(',start);
assert(start>=0&&end>start);
let date='2026-11-30',time='23:59',requests=[],shown=[],used=[];
const elements=new Map();
function $(id){
  if(!elements.has(id))elements.set(id,{value:'',textContent:'',max:'',open:false,classList:{contains:()=>false}});
  return elements.get(id);
}
$('#clockStaffName').value='TEST-SHIFT';
$('#clockDate').value=date;
$('#clockTime').value=time;
const ctx=vm.createContext({
  $,clockContext:null,clockContextRequestSeq:0,adjustment:'No',currentUser:{staffCode:'TEST-SHIFT'},clockSaveInFlight:false,
  todayMY:()=>date,timeMY:()=>time,applyUsedTypes:o=>used.push(o),updateClockStatus:()=>shown.push(ctx.clockContext),
  toast:()=>{},api:url=>new Promise((resolve,reject)=>requests.push({url,resolve,reject}))
});
const helperStart=src.indexOf('function clockServerNow()'),helperEnd=src.indexOf('function clearClockFormEvidence()',helperStart);
assert(helperStart>=0&&helperEnd>helperStart);
ctx.clockFormActive=()=>false;
vm.runInContext(src.slice(helperStart,helperEnd)+src.slice(start,end),ctx);
const run=s=>vm.runInContext(s,ctx);
const drain=()=>new Promise(r=>setImmediate(r));
(async()=>{
  const old=run('loadClockContext({preserveSelection:true})');
  date='2026-12-01';time='00:00';
  const fresh=run('loadClockContext({preserveSelection:true})');
  assert.equal(requests.length,2);
  assert(requests[1].url.includes('date=2026-12-01'));
  requests[1].resolve({date:'2026-12-01',department:'PROD',usedTypes:[],overnightOutAllowed:true});
  await fresh;
  requests[0].resolve({date:'2026-11-30',department:'OLD',usedTypes:['In'],overnightOutAllowed:false});
  await old;
  assert.equal(ctx.clockContext.date,'2026-12-01','late yesterday response must not overwrite current context');
  assert.equal(ctx.clockContext.overnightOutAllowed,true);
  assert.equal($('#clockDepartment').value,'PROD');
  requests=[];
  run('refreshClockOnResume()');run('refreshClockOnResume()');
  assert.equal(requests.length,1,'same resume request may coalesce');
  date='2026-12-02';time='00:00';
  run('refreshClockOnResume()');
  assert.equal(requests.length,2,'midnight must launch new request even if previous refresh is pending');
  requests[1].resolve({date:'2026-12-02',department:'PROD',usedTypes:[],overnightOutAllowed:true});
  await drain();
  requests[0].resolve({date:'2026-12-01',department:'OLD',usedTypes:['Out']});
  await drain();
  assert.equal(ctx.clockContext.date,'2026-12-02');
  requests=[];
  ctx.adjustment='Yes';
  $('#clockDate').value='2026-11-30';$('#clockTime').value='19:45';
  const adjustmentA=run('loadClockContext({preserveSelection:true})');
  $('#clockTime').value='20:10';
  const adjustmentB=run('loadClockContext({preserveSelection:true})');
  assert(requests[0].url.includes('adjustment=Yes')&&requests[0].url.includes('time=19%3A45'));
  requests[1].resolve({date:'2026-11-30',contextTime:'20:10:00',department:'PROD',usedTypes:[]});
  await adjustmentB;
  requests[0].resolve({date:'2026-11-30',contextTime:'19:45:00',department:'OLD',usedTypes:['In']});
  await adjustmentA;
  assert.equal(ctx.clockContext.contextTime,'20:10:00');
  assert.equal($('#clockDepartment').value,'PROD');
  requests=[];
  const failure=run('loadClockContext({preserveSelection:true,quiet:true})');
  requests[0].reject(new Error('temporary read error'));
  await failure;
  assert.equal(ctx.clockContext,null,'failed context must not reuse stale validation');
  console.log('Clock context async race, resume, midnight, adjustment and failure tests PASS');
})().catch(e=>{console.error(e);process.exitCode=1});
