'use strict';
const {activeLeaveStaff}=require('./leave');
const {canOpenLeaveApproval}=require('./leaveApproval');
const {reportingTo}=require('./hierarchy');
const {normalizeDate}=require('./attendance');
const str=v=>String(v??'').trim();
const HEADERS={
  Claim:['Key','Date','Staff Name','Medical Certificate','Medical Expenses','Clinic','Amount','Remarks','Approval','Process By','Clinic Image','Last User Update','Last Date Update','Extra_0','Extra_1','Extra_2'],
  Claim_Entitlement:['Year','Staff Name','Claim Type','Total','Permission'],
  Claim_Type:['Key','Claim Type','Staff Benefits','Claim Period','Limit','Account']
};
function parse(name,raw){
  const headers=HEADERS[name];
  if(!headers||!Array.isArray(raw)||!Array.isArray(raw[0])||headers.some((h,i)=>raw[0][i]!==h)||raw[0].slice(headers.length).some(v=>str(v)))throw Object.assign(Error('Claim worksheet headers changed. Contact IT.'),{statusCode:409});
  return raw.slice(1).filter(row=>row.some(v=>str(v))).map(row=>Object.fromEntries(headers.map((h,i)=>[h,row[i]??''])));
}
function owner(value,staff){
  const ref=str(value);
  if(!ref)return null;
  const matches=staff.filter(s=>str(s.Key)===ref||str(s['Staff Name']).toLowerCase()===ref.toLowerCase());
  if(matches.length!==1||!str(matches[0].Key)||staff.filter(s=>str(s.Key)===str(matches[0].Key)).length!==1)return null;
  return matches[0];
}
function uniqueClaims(rows){
  const counts=new Map();
  for(const r of rows){const id=str(r.Key);if(id)counts.set(id,(counts.get(id)||0)+1)}
  return rows.filter(r=>counts.get(str(r.Key))===1);
}
function status(value){const v=str(value).toLowerCase();return ({pending:'Pending',approved:'Approved',approve:'Approved',rejected:'Rejected',reject:'Rejected',cancelled:'Cancelled',canceled:'Cancelled'})[v]||'Unverified'}
function item(r,staff){
  return {id:str(r.Key),date:normalizeDate(r.Date)||'',name:str(staff['Staff Name']),department:str(staff.Department1),amount:str(r.Amount),status:status(r.Approval)};
}
function types(rows){
  const counts=new Map();for(const r of rows){const id=str(r.Key);if(id)counts.set(id,(counts.get(id)||0)+1)}
  return rows.filter(r=>counts.get(str(r.Key))===1&&str(r['Claim Type'])).map(r=>({key:str(r.Key),name:str(r['Claim Type']),staffBenefits:str(r['Staff Benefits']),period:str(r['Claim Period']),limit:str(r.Limit)}));
}
function ownRecords(rows,staff,self){
  return uniqueClaims(rows).flatMap(r=>{const s=owner(r['Staff Name'],staff);return s&&str(s.Key)===str(self.Key)?[item(r,s)]:[]});
}
function ownEntitlements(rows,staff,self){
  return rows.flatMap(r=>{const s=owner(r['Staff Name'],staff);return s&&str(s.Key)===str(self.Key)?[{year:str(r.Year),type:str(r['Claim Type']),total:str(r.Total)}]:[]});
}
function approvalRecords(rows,staff,self){
  const hr=str(self.Department1).toUpperCase()==='HR';
  return uniqueClaims(rows).flatMap(r=>{
    const s=owner(r['Staff Name'],staff);
    if(!s||str(s.Key)===str(self.Key)||status(r.Approval)!=='Pending'||(!hr&&reportingTo(s)!==str(self.Key)))return [];
    return [item(r,s)];
  });
}
// Candidate policy: explicitly enabled only after business rules and storage compatibility are signed off.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {malaysiaNow}=require('./attendance');
const {attachmentBytes}=require('./leave');
const POLICY='medical-annual-v1';
const isWebId=id=>/^C-[a-f0-9]{32}$/.test(str(id));
const serial=d=>(Date.parse(d+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
const stamp=now=>(now.getTime()+8*3600000-Date.UTC(1899,11,30))/86400000;
const fail=(message,statusCode=409)=>Object.assign(Error(message),{statusCode});
const yes=v=>/^(true|yes|y)$/i.test(str(v));
function money(v){
  const s=str(v);
  if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(s))return null;
  const [a,b='']=s.split('.');return Number(a)*100+Number(b.padEnd(2,'0'));
}
function medicalMaster(rows){
  const list=types(rows);
  if(list.length!==1||list[0].key!=='Medical'||list[0].name!=='Medical'||!yes(list[0].staffBenefits)||list[0].period||list[0].limit)throw fail('Medical Claim Type configuration requires review.');
}
function validateSubmission(body,self,now){
  if(!body||!isWebId(body.id)||body.type!=='Medical'||!['Yes','No'].includes(body.certificate)||body.expenses!=='Yes')throw fail('Invalid medical claim. This policy supports expense claims only.',400);
  const date=normalizeDate(body.date),join=normalizeDate(self['Join Date']);
  if(typeof body.date!=='string'||date!==body.date||!date||date>malaysiaNow(now).date||(join&&date<join))throw fail('Invalid claim date.',400);
  const amount=money(body.amount),clinic=str(body.clinic),remarks=str(body.remarks);
  if(!amount||typeof body.clinic!=='string'||!clinic||clinic.length>200||typeof body.remarks!=='string'||remarks.length>1000)throw fail('Enter a positive amount, clinic and valid remarks.',400);
  let receipt;try{receipt=attachmentBytes(body.receipt)}catch{throw fail('A valid JPEG or PNG clinic receipt, up to 3 MB, is required.',400)}
  if(!['jpg','png'].includes(receipt.ext))throw fail('Clinic receipt must be JPEG or PNG.',400);
  const filename=body.id+'-'+crypto.createHash('sha256').update(receipt.bytes).digest('hex').slice(0,16)+'.'+receipt.ext;
  return {id:body.id,date,amount,clinic,remarks,certificate:body.certificate,receipt,filename};
}
function availableCents(ent,claims,staff,self,year,excludeId=''){
  const rows=ent.filter(r=>str(r.Year)===year&&str(r['Claim Type'])==='Medical'&&owner(r['Staff Name'],staff)?.Key===self.Key);
  if(rows.length!==1||!yes(rows[0].Permission))throw fail('No unique enabled Medical entitlement for this year. Contact HR.');
  const total=money(rows[0].Total);if(total===null)throw fail('Invalid Medical entitlement. Contact HR.');
  const seen=new Set();let used=0;
  for(const r of claims){
    const target=owner(r['Staff Name'],staff);
    if(!target)throw fail('Unresolved Claim staff reference. Contact HR.');
    if(str(target.Key)!==str(self.Key))continue;
    const id=str(r.Key),date=normalizeDate(r.Date),state=status(r.Approval);
    if(!id||seen.has(id)||!date||state==='Unverified')throw fail('Unverified Claim history. Contact HR.');
    seen.add(id);
    if(date.slice(0,4)!==year||id===excludeId||['Rejected','Cancelled'].includes(state))continue;
    // The sheet has no Claim Type field; only the verified single Medical master is supported.
    const amount=money(r.Amount);
    if(amount===null)throw fail('Invalid historical Claim amount. Contact HR.');
    used+=amount;
  }
  return total-used;
}
function canProcess(self,target){return !!target&&str(target.Key)!==str(self.Key)&&(str(self.Department1).toUpperCase()==='HR'||reportingTo(target)===str(self.Key))}
function storedReceipt(r){
  const id=str(r.Key),v=str(r['Clinic Image']);
  if(!isWebId(id)||!v.startsWith('claim-receipts/'+id+'-'))return '';
  const filename=v.slice('claim-receipts/'.length);
  return /^[A-Za-z0-9-]+\.(jpg|png)$/.test(filename)&&new RegExp('^'+id+'-[a-f0-9]{16}\\.(jpg|png)$').test(filename)?filename:'';
}
function rowFor(raw,id){
  parse('Claim',raw);
  const found=raw.slice(1).map((r,i)=>({r,index:i+2})).filter(x=>str(x.r[0])===id);
  if(found.length!==1)throw fail('Claim not found or duplicate reference.',404);
  return {index:found[0].index,record:Object.fromEntries(HEADERS.Claim.map((h,i)=>[h,found[0].r[i]??'']))};
}
function createClaimReader({sheets,authMode,rowsToObjects,json,policy='',readJson,lock,audit,uploadRoot,now=()=>new Date()}){
  const enabled=policy===POLICY&&!!readJson&&!!lock&&!!audit&&!!uploadRoot;
  const root=uploadRoot?path.join(uploadRoot,'claim-receipts'):'';
  const loadStaff=async()=>rowsToObjects(await sheets.get('Staff!A:AI'));
  const loadMaster=async()=>parse('Claim_Type',await sheets.get('Claim_Type!A:Z'));
  const loadEnt=async()=>parse('Claim_Entitlement',await sheets.get('Claim_Entitlement!A:Z'));
  return async function routeClaim(req,res,url,user){
    if(authMode!=='sso'||!user||user.public)return json(res,403,{error:'Claim requires an active staff account.'});
    if(req.method!=='GET'&&(!enabled||req.method!=='POST'))return json(res,405,{error:'Claim transactions are not enabled.'});
    try{
      const staff=await loadStaff(),self=activeLeaveStaff(user,staff);
      if(!self)return json(res,403,{error:'Claim requires an active staff account.'});
      const writable=enabled&&!user.preview&&!!str(user.email);
      if(req.method==='GET'&&url.pathname==='/api/claim/form'){
        const master=await loadMaster();let ready=false;
        if(writable){try{medicalMaster(master);ready=true}catch{}}
        return json(res,200,{staffName:str(self['Staff Name']),department:str(self.Department1),types:types(master),requestId:ready?'C-'+crypto.randomBytes(16).toString('hex'):'',readOnly:!ready,transactionsEnabled:ready});
      }
      if(req.method==='GET'&&url.pathname==='/api/claim/report'){
        const [c,e]=await Promise.all([sheets.get('Claim!A:Z'),loadEnt()]);
        return json(res,200,{items:ownRecords(parse('Claim',c),staff,self),entitlements:ownEntitlements(e,staff,self),readOnly:!writable,transactionsEnabled:writable});
      }
      if(req.method==='GET'&&url.pathname==='/api/claim/approval'){
        if(!canOpenLeaveApproval(user,staff))return json(res,403,{error:'Claim approval view requires an assigned approver or HR.'});
        const rows=parse('Claim',await sheets.get('Claim!A:Z'));
        const items=approvalRecords(rows,staff,self).map(x=>{
          const r=rows.find(y=>str(y.Key)===x.id);
          return enabled&&isWebId(x.id)?{...x,clinic:str(r.Clinic),certificate:str(r['Medical Certificate']),expenses:str(r['Medical Expenses']),remarks:str(r.Remarks),receipt:!!storedReceipt(r),actionable:writable}:x;
        });
        return json(res,200,{items,readOnly:!writable,transactionsEnabled:writable});
      }
      if(req.method==='GET'&&url.pathname==='/api/claim/receipt'&&enabled){
        const id=url.searchParams.get('id');
        const {record:r}=rowFor(await sheets.get('Claim!A:Z'),id);
        const target=owner(r['Staff Name'],staff),file=storedReceipt(r);
        if(!target||!file||(str(target.Key)!==str(self.Key)&&!(status(r.Approval)==='Pending'&&canProcess(self,target))))throw fail('Claim receipt not found.',404);
        const bytes=fs.readFileSync(path.join(root,file));
        if(bytes.length>3*1024*1024)throw fail('Claim receipt unavailable.',404);
        return json(res,200,{mime:file.endsWith('.png')?'image/png':'image/jpeg',data:bytes.toString('base64')});
      }
      if(req.method!=='POST')return json(res,404,{error:'Claim route not found.'});
      if(!writable)return json(res,403,{error:'Claim is read-only.'});
      const body=await readJson(req);
      return await lock('claim-write',async()=>{
        const currentStaff=await loadStaff(),actor=activeLeaveStaff(user,currentStaff);
        if(!actor)throw fail('Active staff account required.',403);
        const current=now(),raw=await sheets.get('Claim!A:Z'),claims=parse('Claim',raw);
        if(url.pathname==='/api/claim/submit'){
          medicalMaster(await loadMaster());
          const v=validateSubmission(body,actor,current),existing=claims.filter(r=>str(r.Key)===v.id);
          if(existing.length){
            const r=existing[0],target=owner(r['Staff Name'],currentStaff);
            if(existing.length!==1||str(target?.Key)!==str(actor.Key)||normalizeDate(r.Date)!==v.date||money(r.Amount)!==v.amount||str(r.Clinic)!==v.clinic||str(r.Remarks)!==v.remarks||str(r['Medical Certificate'])!==v.certificate||str(r['Medical Expenses'])!=='Yes'||storedReceipt(r)!==v.filename)throw fail('Claim reference already exists.');
            return json(res,200,{ok:true,id:v.id,status:status(r.Approval)});
          }
          if(availableCents(await loadEnt(),claims,currentStaff,actor,v.date.slice(0,4))<v.amount)throw fail('Insufficient Medical entitlement.');
          await audit.run(user,{module:'Claim',action:'Add',recordId:v.id,targetStaffId:str(actor.Key),after:{Date:v.date,Approval:'Pending','Attachment Count':1}},async()=>{
            fs.mkdirSync(root,{recursive:true,mode:0o700});
            const file=path.join(root,v.filename);
            if(!fs.existsSync(file))fs.writeFileSync(file,v.receipt.bytes,{mode:0o600,flag:'wx'});
            await sheets.append('Claim!A:P',[v.id,serial(v.date),str(actor.Key),v.certificate,'Yes',v.clinic,v.amount/100,v.remarks,'Pending','','claim-receipts/'+v.filename,str(user.email),stamp(current),'','',''],'RAW');
          });
          return json(res,200,{ok:true,id:v.id,status:'Pending'});
        }
        if(url.pathname==='/api/claim/action'){
          if(!body||!isWebId(body.id)||!['approve','reject'].includes(body.action))throw fail('Invalid claim approval.',400);
          const {index,record:r}=rowFor(raw,body.id),target=owner(r['Staff Name'],currentStaff);
          if(!canProcess(actor,target))throw fail('Claim not found or not authorized.',404);
          if(status(r.Approval)!=='Pending')throw fail('Claim is no longer pending.');
          const next=body.action==='approve'?'Approved':'Rejected';
          if(next==='Approved'){
            medicalMaster(await loadMaster());
            const date=normalizeDate(r.Date),amount=money(r.Amount),file=storedReceipt(r);
            if(!date||!amount||!file||!fs.existsSync(path.join(root,file))||!['Yes','No'].includes(str(r['Medical Certificate']))||str(r['Medical Expenses'])!=='Yes'||!str(r.Clinic))throw fail('Claim evidence or fields require review.');
            if(availableCents(await loadEnt(),claims,currentStaff,target,date.slice(0,4),body.id)<amount)throw fail('Insufficient Medical entitlement.');
          }
          await audit.run(user,{module:'Claim Approval',action:body.action==='approve'?'Approve':'Reject',recordId:body.id,targetStaffId:str(target.Key),before:{Approval:'Pending'},after:{Approval:next}},()=>sheets.batchUpdateValues([{range:'Claim!I'+index+':J'+index,values:[[next,str(actor.Key)]]},{range:'Claim!L'+index+':M'+index,values:[[str(user.email),stamp(current)]]}],'RAW'));
          return json(res,200,{ok:true,id:body.id,status:next});
        }
        return json(res,404,{error:'Claim route not found.'});
      });
    }catch(e){return json(res,[400,403,404,409].includes(e.statusCode)?e.statusCode:503,{error:[400,403,404,409].includes(e.statusCode)?e.message:'Claim data or transaction is temporarily unavailable.'});}
  };
}
module.exports={HEADERS,parse,owner,types,ownRecords,ownEntitlements,approvalRecords,createClaimReader,availableCents,money,medicalMaster,canProcess,storedReceipt};
