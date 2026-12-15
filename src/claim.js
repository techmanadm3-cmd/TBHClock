'use strict';
const {activeLeaveStaff}=require('./leave');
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
  return uniqueClaims(rows).flatMap(r=>{
    const s=owner(r['Staff Name'],staff);
    if(!s||str(s.Key)===str(self.Key)||status(r.Approval)!=='Pending'||!canProcess(self,s))return [];
    return [item(r,s)];
  });
}
// Basic workflow; claim business conditions are intentionally deferred.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {malaysiaNow}=require('./attendance');
const {attachmentBytes}=require('./leave');
const POLICY='basic-v1';
const IMAGE_SLOTS={certificate:'Medical Certificate',expenses:'Medical Expenses',clinic:'Clinic Image'};
const isWebId=id=>/^C-[a-f0-9]{32}$/.test(str(id));
const serial=d=>(Date.parse(d+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
const stamp=now=>(now.getTime()+8*3600000-Date.UTC(1899,11,30))/86400000;
const fail=(message,statusCode=409)=>Object.assign(Error(message),{statusCode});
function money(v){
  const s=str(v);
  if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(s))return null;
  const [a,b='']=s.split('.');return Number(a)*100+Number(b.padEnd(2,'0'));
}
function medicalMaster(rows){
  const list=types(rows);
  if(list.length!==1||list[0].key!=='Medical'||list[0].name!=='Medical')throw fail('Claim Type mapping requires review.');
  return list;
}
function validateSubmission(body,self,now){
  if(!body||!isWebId(body.id)||body.type!=='Medical')throw fail('Invalid claim fields.',400);
  const date=normalizeDate(body.date);
  if(typeof body.date!=='string'||date!==body.date||!date)throw fail('Enter a valid claim date.',400);
  const amount=body.amount===''?null:money(body.amount),clinic=str(body.clinic),remarks=str(body.remarks);
  if((body.amount!==''&&amount===null)||typeof body.clinic!=='string'||clinic.length>200||typeof body.remarks!=='string'||remarks.length>1000)throw fail('Invalid amount, clinic or remarks.',400);
  const images={};let total=0;
  for(const [slot,input] of Object.entries({certificate:body.certificate,expenses:body.expenses,clinic:body.receipt})){
    if(input===null||input===undefined||input==='')continue;
    let image;
    try{image=attachmentBytes(input)}catch{throw fail(IMAGE_SLOTS[slot]+' must be a valid JPEG or PNG, up to 3 MB.',400)}
    if(!['jpg','png'].includes(image.ext))throw fail(IMAGE_SLOTS[slot]+' must be JPEG or PNG.',400);
    total+=image.bytes.length;
    const filename=body.id+'-'+slot+'-'+crypto.createHash('sha256').update(image.bytes).digest('hex').slice(0,16)+'.'+image.ext;
    images[slot]={...image,filename};
  }
  if(total>6*1024*1024)throw fail('Claim images must be 6 MB or smaller in total.',400);
  return {id:body.id,date,amount,clinic,remarks,images};
}
function canProcess(self,target){return !!self&&!!target&&!!str(self.Key)&&str(target.Key)!==str(self.Key)&&reportingTo(target)===str(self.Key)}
function canOpenClaimApproval(user,staff){
  const self=activeLeaveStaff(user,staff);
  return !!self&&staff.some(target=>canProcess(self,target));
}
function storedReceipt(r,slot='clinic'){
  if(!Object.hasOwn(IMAGE_SLOTS,slot))return '';
  const id=str(r.Key),v=str(r[IMAGE_SLOTS[slot]]);
  if(!isWebId(id)||!v.startsWith('claim-receipts/'+id+'-'))return '';
  const filename=v.slice('claim-receipts/'.length);
  const tag=slot==='clinic'?'(?:clinic-)?':slot+'-';
  return new RegExp('^'+id+'-'+tag+'[a-f0-9]{16}\\.(jpg|png)$').test(filename)?filename:'';
}
function imageFlags(r){return Object.fromEntries(Object.keys(IMAGE_SLOTS).map(slot=>[slot,!!storedReceipt(r,slot)]))}
function imagePath(v,slot){return v.images[slot]?'claim-receipts/'+v.images[slot].filename:''}
function rowFor(raw,id){
  parse('Claim',raw);
  const found=raw.slice(1).map((r,i)=>({r,index:i+2})).filter(x=>str(x.r[0])===id);
  if(found.length!==1)throw fail('Claim not found or duplicate reference.',404);
  return {index:found[0].index,record:Object.fromEntries(HEADERS.Claim.map((h,i)=>[h,found[0].r[i]??'']))};
}
function createClaimReader({sheets,authMode,rowsToObjects,json,policy=POLICY,readJson,lock,audit,uploadRoot,now=()=>new Date()}){
  const enabled=policy===POLICY&&!!readJson&&!!lock&&!!audit&&!!uploadRoot;
  const root=uploadRoot?path.join(uploadRoot,'claim-receipts'):'';
  const loadStaff=async()=>rowsToObjects(await sheets.get('Staff!A:AI'));
  const loadMaster=async()=>parse('Claim_Type',await sheets.get('Claim_Type!A:Z'));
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
        const c=await sheets.get('Claim!A:Z');
        return json(res,200,{items:ownRecords(parse('Claim',c),staff,self),readOnly:!writable,transactionsEnabled:writable});
      }
      if(req.method==='GET'&&url.pathname==='/api/claim/approval'){
        if(!canOpenClaimApproval(user,staff))return json(res,403,{error:'Claim Approval requires a direct reporting relationship.'});
        const rows=parse('Claim',await sheets.get('Claim!A:Z'));
        const items=approvalRecords(rows,staff,self).map(x=>{
          const r=rows.find(y=>str(y.Key)===x.id);
          return enabled&&isWebId(x.id)?{...x,clinic:str(r.Clinic),images:imageFlags(r),remarks:str(r.Remarks),actionable:writable}:x;
        });
        return json(res,200,{items,readOnly:!writable,transactionsEnabled:writable});
      }
      if(req.method==='GET'&&url.pathname==='/api/claim/receipt'&&enabled){
        const id=url.searchParams.get('id'),slot=url.searchParams.get('slot')||'clinic';
        if(!Object.hasOwn(IMAGE_SLOTS,slot))throw fail('Invalid claim image type.',400);
        const {record:r}=rowFor(await sheets.get('Claim!A:Z'),id);
        const target=owner(r['Staff Name'],staff),file=storedReceipt(r,slot);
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
            if(existing.length!==1||str(target?.Key)!==str(actor.Key)||normalizeDate(r.Date)!==v.date||(str(r.Amount)===''?null:money(r.Amount))!==v.amount||str(r.Clinic)!==v.clinic||str(r.Remarks)!==v.remarks||Object.keys(IMAGE_SLOTS).some(slot=>str(r[IMAGE_SLOTS[slot]])!==imagePath(v,slot)))throw fail('Claim reference already exists.');
            return json(res,200,{ok:true,id:v.id,status:status(r.Approval)});
          }
          await audit.run(user,{module:'Claim',action:'Add',recordId:v.id,targetStaffId:str(actor.Key),after:{Date:v.date,Approval:'Pending','Attachment Count':Object.keys(v.images).length}},async()=>{
            for(const image of Object.values(v.images)){
              fs.mkdirSync(root,{recursive:true,mode:0o700});
              const file=path.join(root,image.filename);
              if(!fs.existsSync(file))fs.writeFileSync(file,image.bytes,{mode:0o600,flag:'wx'});
            }
            await sheets.append('Claim!A:P',[v.id,serial(v.date),str(actor.Key),imagePath(v,'certificate'),imagePath(v,'expenses'),v.clinic,v.amount===null?'':v.amount/100,v.remarks,'Pending','',imagePath(v,'clinic'),str(user.email),stamp(current),'','',''],'RAW');
          });
          return json(res,200,{ok:true,id:v.id,status:'Pending'});
        }
        if(url.pathname==='/api/claim/action'){
          if(!body||!isWebId(body.id)||!['approve','reject'].includes(body.action))throw fail('Invalid claim approval.',400);
          const {index,record:r}=rowFor(raw,body.id),target=owner(r['Staff Name'],currentStaff);
          if(!canProcess(actor,target))throw fail('Claim not found or not authorized.',404);
          if(status(r.Approval)!=='Pending')throw fail('Claim is no longer pending.');
          const next=body.action==='approve'?'Approved':'Rejected';
          await audit.run(user,{module:'Claim Approval',action:body.action==='approve'?'Approve':'Reject',recordId:body.id,targetStaffId:str(target.Key),before:{Approval:'Pending'},after:{Approval:next}},()=>sheets.batchUpdateValues([{range:'Claim!I'+index+':J'+index,values:[[next,str(actor.Key)]]},{range:'Claim!L'+index+':M'+index,values:[[str(user.email),stamp(current)]]}],'RAW'));
          return json(res,200,{ok:true,id:body.id,status:next});
        }
        return json(res,404,{error:'Claim route not found.'});
      });
    }catch(e){return json(res,[400,403,404,409].includes(e.statusCode)?e.statusCode:503,{error:[400,403,404,409].includes(e.statusCode)?e.message:'Claim data or transaction is temporarily unavailable.'});}
  };
}
module.exports={HEADERS,parse,owner,types,ownRecords,ownEntitlements,approvalRecords,createClaimReader,money,medicalMaster,canProcess,canOpenClaimApproval,storedReceipt};
