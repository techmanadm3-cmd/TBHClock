const assert=require('node:assert/strict');
const {HEADERS,parse,owner,types,ownRecords,ownEntitlements,approvalRecords,createClaimReader,canOpenClaimApproval,money}=require('../src/claim');
const staff=[{Key:'A','Staff Name':'Alice',Status:'Active',Department1:'HR','Reporting To':'A'},{Key:'B','Staff Name':'Bob',Status:'Active',Department1:'Ops','Reporting To':'A'},{Key:'C','Staff Name':'Carol',Status:'Active',Department1:'Ops','Reporting To':'B'}];
const row=(id,who,approval)=>({Key:id,'Staff Name':who,Approval:approval,Amount:'10',Date:'15/12/2026','Medical Certificate':'private','Clinic Image':'private'});
const claims=[row('1','A','Pending'),row('2','Bob','Pending'),row('3','C','Approved'),row('4','unknown','Pending'),row('5','B','Pending'),row('5','A','Pending')];
assert.deepEqual(parse('Claim',[HEADERS.Claim]),[]);
assert.throws(()=>parse('Claim',[['wrong']]),/headers changed/);
assert.deepEqual(types([{Key:'Medical','Claim Type':'Medical','Staff Benefits':'TRUE'}]).map(x=>x.key),['Medical']);
assert.equal(owner('Bob',staff).Key,'B');
assert.equal(owner('Bob',[...staff,{Key:'D','Staff Name':'Bob'}]),null);
assert.deepEqual(ownRecords(claims,staff,staff[1]).map(x=>x.id),['2']);
assert.deepEqual(approvalRecords(claims,staff,staff[0]).map(x=>x.id),['2']);
assert.deepEqual(approvalRecords(claims,staff,staff[1]),[]);
assert(!JSON.stringify(approvalRecords(claims,staff,staff[0])).includes('private'));
assert.deepEqual(ownEntitlements([{Year:2026,'Staff Name':'Bob','Claim Type':'Medical',Total:100,Permission:'x'}],staff,staff[1]),[{year:'2026',type:'Medical',total:'100'}]);
(async()=>{
 const reply=(res,status,body)=>({status,body});
 const route=createClaimReader({sheets:{get:async()=>{throw Error('unexpected read')}},authMode:'sso',rowsToObjects:x=>x,json:reply});
 assert.equal((await route({method:'POST'},null,{pathname:'/api/claim/submit'},{staffCode:'A'})).status,405);
 assert.equal((await route({method:'GET'},null,{pathname:'/api/claim/report'},null)).status,403);
 const reads={'Staff!A:AI':staff,'Claim_Type!A:Z':[HEADERS.Claim_Type,['Medical','Medical',true]],'Claim!A:Z':[HEADERS.Claim],'Claim_Entitlement!A:Z':[HEADERS.Claim_Entitlement]};
 const reader=createClaimReader({sheets:{get:async range=>reads[range]},authMode:'sso',rowsToObjects:x=>x,json:reply});
 assert.equal((await reader({method:'GET'},null,{pathname:'/api/claim/form'},{staffCode:'B'})).body.types[0].key,'Medical');
 assert.deepEqual((await reader({method:'GET'},null,{pathname:'/api/claim/report'},{staffCode:'B'})).body.items,[]);
 assert.equal((await reader({method:'GET'},null,{pathname:'/api/claim/approval'},{staffCode:'C'})).status,403);
 console.log('Claim: verified headers, identity, own records, approval scope, sensitive data exclusion and blocked writes PASS');
})().catch(e=>{console.error(e);process.exitCode=1});

const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
assert.equal(money('10.23'),1023);
assert.equal(money('10.234'),null);
assert.equal(canOpenClaimApproval({staffCode:'A'},staff),true);
assert.equal(canOpenClaimApproval({staffCode:'C'},staff),false);
assert.deepEqual(approvalRecords([row('other','C','Pending')],staff,staff[0]),[]);
(async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'tbhclaim-test-'));
 try{
  const records=[HEADERS.Claim],auditEvents=[];
  const sheet={
   async get(r){
    if(r==='Staff!A:AI')return staff;
    if(r==='Claim!A:Z')return records;
    if(r==='Claim_Type!A:Z')return [HEADERS.Claim_Type,['Medical','Medical','TRUE','','','']];
    if(r==='Claim_Entitlement!A:Z')throw Error('Entitlement must not be read in basic workflow');
    throw Error('Unexpected read '+r);
   },
   async append(range,values,mode){
    assert.equal(range,'Claim!A:P');assert.equal(mode,'RAW');
    const copy=values.slice();copy[1]='15/12/2026';records.push(copy);
   },
   async batchUpdateValues(data,mode){
    assert.equal(mode,'RAW');const idx=Number(data[0].range.match(/^Claim!I(\d+):J\d+$/)[1]);
    assert.equal(data[1].range,'Claim!L'+idx+':M'+idx);
    records[idx-1][8]=data[0].values[0][0];records[idx-1][9]=data[0].values[0][1];
   }
  };
  const reader=createClaimReader({sheets:sheet,authMode:'sso',rowsToObjects:x=>x,json:(res,status,body)=>({status,body}),policy:'basic-v1',readJson:async req=>req.body,lock:async(k,fn)=>fn(),audit:{run:async(u,meta,fn)=>{auditEvents.push(meta);return fn()}},uploadRoot:root,now:()=>new Date('2026-12-15T04:00:00Z')});
  const alice={staffCode:'A',email:'alice@example.test'},bob={staffCode:'B',email:'bob@example.test'},carol={staffCode:'C',email:'carol@example.test'};
  const get=(route,u,query='')=>reader({method:'GET'},null,new URL('https://example.test/api/claim/'+route+query),u);
  const post=(route,u,body)=>reader({method:'POST',body},null,new URL('https://example.test/api/claim/'+route),u);
  const form=await get('form',bob);assert.equal(form.body.transactionsEnabled,true);
  const id=form.body.requestId;
  const body={id,type:'Medical',date:'2026-12-15',certificate:'data:image/jpeg;base64,/9j/2Q==',expenses:'data:image/jpeg;base64,/9j/2Q==',clinic:'Test Clinic',amount:'20.50',remarks:'Test',receipt:'data:image/jpeg;base64,/9j/2Q=='};
  assert.equal((await post('submit',{...bob,preview:true},body)).status,403);
  assert.equal((await post('submit',bob,body)).body.status,'Pending');
  assert.equal((await post('submit',bob,body)).status,200);assert.equal(records.length,2);
  assert.match(records[1][3],/-certificate-[a-f0-9]{16}\.jpg$/);
  assert.match(records[1][4],/-expenses-[a-f0-9]{16}\.jpg$/);
  assert.match(records[1][10],/-clinic-[a-f0-9]{16}\.jpg$/);
  assert.notEqual(records[1][3],records[1][4]);
  assert.equal(auditEvents[0].after['Attachment Count'],3);
  assert.equal((await get('receipt',alice,'?id='+id+'&slot=certificate')).status,200);
  assert.equal((await get('receipt',alice,'?id='+id+'&slot=expenses')).status,200);
  assert.equal((await get('receipt',carol,'?id='+id+'&slot=certificate')).status,404);
  assert.equal((await get('receipt',alice,'?id='+id+'&slot=invalid')).status,400);
  assert.deepEqual((await get('approval',alice)).body.items[0].images,{certificate:true,expenses:true,clinic:true});
  assert(!JSON.stringify((await get('approval',alice)).body).includes('claim-receipts/'));
  assert.equal((await post('submit',bob,{...body,amount:'21'})).status,409);
  assert.equal((await get('receipt',carol,'?id='+id)).status,404);
  assert.equal((await get('receipt',alice,'?id='+id)).status,200);
  assert.equal((await get('receipt',bob,'?id='+id)).status,200);
  assert.equal((await post('action',bob,{id,action:'approve'})).status,404);
  assert.equal((await post('action',carol,{id,action:'approve'})).status,404);
  assert.equal((await get('approval',alice)).body.items[0].id,id);
  assert.equal((await get('approval',bob)).body.items.length,0);
  assert.equal((await post('action',alice,{id,action:'approve'})).body.status,'Approved');
  assert.equal((await post('action',alice,{id,action:'approve'})).status,409);
  assert.equal((await get('report',bob)).body.items[0].status,'Approved');
  assert.equal((await get('approval',alice)).body.items.length,0);
  assert.equal(auditEvents.length,2);assert.equal(auditEvents[0].module,'Claim');assert.equal(auditEvents[1].module,'Claim Approval');
  assert(!JSON.stringify(auditEvents).includes('Test Clinic'));
  const second='C-'+'c'.repeat(32);
  assert.equal((await post('submit',bob,{...body,id:second,amount:'',certificate:'',expenses:'',clinic:'',remarks:'',receipt:null})).body.status,'Pending');
  assert.equal((await post('action',alice,{id:second,action:'reject'})).body.status,'Rejected');
  const third='C-'+'d'.repeat(32);
  assert.equal((await post('submit',bob,{...body,id:third,amount:'15000',certificate:null,expenses:null,receipt:null})).body.status,'Pending');
  assert.equal((await post('action',alice,{id:third,action:'approve'})).body.status,'Approved');
  assert.equal((await get('report',bob)).body.items.length,3);
  const fourth='C-'+'e'.repeat(32);
  assert.equal((await post('submit',bob,{...body,id:fourth,certificate:'Yes'})).status,400);
  assert.equal((await post('submit',bob,{...body,id:fourth,expenses:'data:image/jpeg;base64,YWJj'})).status,400);
  assert.equal(records.length,4);
  console.log('Basic Claim workflow: separate MC/receipt/clinic images, optional fields, direct approver, approve/reject, attachment scope, idempotency and audit PASS');
 }finally{fs.rmSync(root,{recursive:true,force:true})}
})().catch(e=>{console.error(e);process.exitCode=1});
