'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const {permissions,staffOptions,entitlementRows,savePlan,createHandler}=require('../src/claimEntitlement');
const staff=[{Key:'A','Staff Name':'Alice',Department1:'HR',Status:'Active'},{Key:'B','Staff Name':'Bob',Department1:'Ops',Status:'Active'},{Key:'C','Staff Name':'Carol',Department1:'IT',Status:'Active'},{Key:'D','Staff Name':'Disabled',Department1:'HR',Status:'Inactive'}];
const editor={staffCode:'B',email:'pengkeeapps@gmail.com'},other={staffCode:'A',email:'hr@example.test'},it={staffCode:'C',email:'it@example.test'};
assert.deepEqual(permissions(editor,staff),{view:true,edit:true});
assert.deepEqual(permissions({...editor,email:'BB16PNG@gmail.com'},staff),{view:true,edit:true});
assert.deepEqual(permissions(other,staff),{view:true,edit:false});
assert.deepEqual(permissions(it,staff),{view:true,edit:false});
assert.deepEqual(permissions({...editor,email:'ops@example.test'},staff),{view:false,edit:false});
assert.deepEqual(permissions({...editor,preview:true},staff),{view:true,edit:false});
assert.deepEqual(permissions({...editor,staffCode:'D'},staff),{view:false,edit:false});
assert.deepEqual(permissions({...editor,public:true},staff),{view:false,edit:false});
assert.deepEqual(staffOptions(staff).map(x=>x.id),['A','B','C']);
const headers=['Year','Staff Name','Claim Type','Total','Permission'],master=[{key:'Medical',name:'Medical'}];
const raw=[headers,['2026','Alice','Medical','500','HR'],['2025','B','Medical','300','']];
const items=entitlementRows(raw,staff,master,'2026');
assert.equal(items.length,1);assert.equal(items[0].staffId,'A');assert.equal(items[0].total,'500');
const body={year:'2026',staffId:'A',typeKey:'Medical',total:'650.50',permission:'HR',revision:items[0].revision};
assert.deepEqual(savePlan(raw,staff,master,body).row,[2026,'Alice','Medical',650.5,'HR']);
assert.throws(()=>savePlan(raw,staff,master,{...body,revision:''}),/changed/);
assert.throws(()=>savePlan([...raw,raw[1]],staff,master,body),/Duplicate/);
assert.throws(()=>savePlan([...raw,['2026','Unresolved','Medical','5','']],staff,master,body),/unresolved/);
assert.throws(()=>savePlan(raw,staff,master,{...body,total:'-1'}),/valid/);
assert.deepEqual(savePlan(raw,staff,master,{...body,staffId:'B',revision:'',total:'0',permission:''}).row,[2026,'B','Medical',0,'']);
assert.throws(()=>entitlementRows([['bad']],staff,master,'2026'),/headers changed/);
(async()=>{
  const data=[headers],events=[],writes=[];
  const client={
    async get(range){
      if(range==='Staff!A:AI')return staff;
      if(range==='Claim_Type!A:Z')return [['Key','Claim Type','Staff Benefits','Claim Period','Limit','Account'],['Medical','Medical','TRUE','','','']];
      if(range==='Claim_Entitlement!A:Z')return data.map(r=>r.slice());
      throw Error('Unexpected worksheet '+range);
    },
    async append(range,row,mode){assert.equal(range,'Claim_Entitlement!A:E');assert.equal(mode,'RAW');data.push(row);writes.push('add')},
    async update(range,row,mode){assert.equal(range,'Claim_Entitlement!A2:E2');assert.equal(mode,'RAW');data[1]=row;writes.push('edit')}
  };
  const route=createHandler({sheets:client,authMode:'sso',rowsToObjects:x=>x,json:(res,status,body)=>({status,body}),readJson:async req=>req.body,lock:async(k,fn)=>fn(),audit:{run:async(u,m,fn)=>{events.push(m);return fn()}}});
  const get=u=>route({method:'GET'},null,new URL('https://example.test/api/hr/claim-entitlements?year=2026'),u);
  const post=(u,b)=>route({method:'POST',body:b},null,new URL('https://example.test/api/hr/claim-entitlements/save'),u);
  assert.equal((await get(other)).body.readOnly,true);
  assert.equal((await get(editor)).body.readOnly,false);
  const add={year:'2026',staffId:'A',typeKey:'Medical',total:'500',permission:'',revision:''};
  assert.equal((await post(other,add)).status,403);
  assert.equal((await post({...editor,preview:true},add)).status,403);
  assert.equal((await post(editor,add)).status,200);
  assert.equal((await post(editor,add)).status,409);
  const item=(await get(editor)).body.items[0];
  assert.equal(item.total,'500');
  assert.equal((await post(editor,{...add,total:'600',revision:item.revision})).status,200);
  assert.deepEqual(writes,['add','edit']);
  assert.equal(events[0].module,'Claim Entitlement');assert.equal(events[1].action,'Edit');
  assert.equal((await get(editor)).body.items[0].total,'600');
  console.log('Claim Entitlement: editor allowlist, HR read-only, preview, validation, add/edit, stale/duplicate safeguards, audit PASS');
})().catch(e=>{console.error(e);process.exitCode=1});
const h=fs.readFileSync('public/index.html','utf8'),j=fs.readFileSync('public/app.js','utf8'),s=fs.readFileSync('server.js','utf8');
assert(h.indexOf('id="hrOpenEntitlement"')<h.indexOf('id="hrOpenClaimEntitlement"'));
assert(h.indexOf('id="hrOpenClaimEntitlement"')<h.indexOf('id="hrOpenCalendar"'));
assert(h.includes('id="hrClaimEditPermission"'));assert(j.includes("rows.slice(hrClaimPage*10,hrClaimPage*10+10)"));
assert(j.includes("if(panel==='claim-entitlement'&&!currentUser?.canUseClaimEntitlement)return"));
assert(s.includes("'/api/hr/claim-entitlements/save'"));
