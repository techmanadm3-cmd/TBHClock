'use strict';
const crypto=require('crypto');
const {normalizeDate,malaysiaNow,buildDailyAttendance,isExplicitNonWorkingDay}=require('./attendance');
const {activeLeaveStaff}=require('./leave');
const {reportingTo,webRole,canOpenApproval}=require('./hierarchy');
const OT_HEADERS=['Key','Date','Staff Name','Estimated Hours of OT','OT Purpose','Approval','Approved By','Processed by','Remarks','Last Update User','Last Update Date','Before Image-1','Before Image-2','Before Image-3','After Image-1','After Image-2','After Image-3','After Image-4','After Image-5','Before Image-4','Before Image-5','After Approval','After Approved By','Before Reason','After Reason'];
const IMAGE_HEADERS=['Key','Ref Key','Type','Image_1','Image_2','Image_3','Image_4','Image_5','Last User Update','Last Date Update'];
const str=v=>String(v??'').trim();
const upper=v=>str(v).toUpperCase();
const fail=(statusCode,message)=>{throw Object.assign(Error(message),{statusCode})};
function parse(raw,headers){
  if(!raw[0]||headers.some((h,i)=>str(raw[0][i])!==h)||raw[0].slice(headers.length).some(str))fail(409,'OT sheet columns changed. Contact IT.');
  return raw.slice(1).map((r,i)=>({row:i+2,record:Object.fromEntries(headers.map((h,j)=>[h,r[j]??'']))}));
}
function uniqueRows(rows){const counts=new Map();for(const {record} of rows){const k=str(record.Key);counts.set(k,(counts.get(k)||0)+1)}return rows.filter(x=>str(x.record.Key)&&counts.get(str(x.record.Key))===1)}
function owner(record,staff){const a=staff.filter(s=>str(s.Key)&&str(s.Key)===str(record['Staff Name']));return a.length===1?a[0]:null}
function hr(actor){return upper(actor?.Department1)==='HR'}
function canView(actor,target){return !!actor&&!!target&&(str(actor.Key)===str(target.Key)||hr(actor)||upper(actor.Department1)==='IT'||webRole(actor)==='TOP'||reportingTo(target)===str(actor.Key))}
function canApprove(actor,target){return !!actor&&!!target&&str(actor.Key)!==str(target.Key)&&(hr(actor)||reportingTo(target)===str(actor.Key))}
// Existing clock approvers may open the OT queues even if they have no eligible OT records. This grants no additional action authority.
function canOpen(user,staff){const actor=activeLeaveStaff(user,staff);return !!actor&&(canOpenApproval(user,staff)||hr(actor)||staff.some(s=>canApprove(actor,s)))}
function approval(v){const s=upper(v);return !s?'Pending':['APPROVE','APPROVED'].includes(s)?'Approve':['REJECT','REJECTED'].includes(s)?'Reject':'Review'}
function imagesFor(record,images){
  const id=str(record.Key),out=[];
  for(const type of ['Before','After']){
    for(const {record:r} of images){if(str(r['Ref Key'])!==id||upper(r.Type)!==upper(type))continue;
      for(let n=1;n<=5;n++){const path=str(r['Image_'+n]);if(path)out.push({type,key:str(r.Key),slot:n,path,legacy:false})}
    }
    for(let n=1;n<=5;n++){const path=str(record[type+' Image-'+n]);if(path)out.push({type,key:'legacy',slot:n,path,legacy:true})}
  }
  return out;
}
// Opaque version of the exact record and its evidence; never return storage paths.
function revision(record,images){
  const evidence=images.map(x=>JSON.stringify([x.type,x.key,x.slot,x.path])).sort();
  return crypto.createHash('sha256').update(JSON.stringify([OT_HEADERS.map(h=>String(record[h]??'')),evidence])).digest('hex');
}
function requireRevision(record,images,expected){
  if(typeof expected!=='string'||! /^[a-f0-9]{64}$/.test(expected)||revision(record,images)!==expected)
    fail(409,'OT changed in AppSheet or another session. Refresh and review again.');
}
function hasEvidence(images,type){return images.some(x=>x.type===type&&str(x.path))}
function approvalEvidenceType(stage){return stage==='before'?'Before':'After'}
function requireApprovalEvidence(images,stage){
  const type=approvalEvidenceType(stage);
  if(!hasEvidence(images,type))fail(409,type+' OT Image is required before approval.');
}
function pendingStage(record,images){const before=approval(record.Approval),after=approval(record['After Approval']);
  if(before==='Pending'&&after==='Pending')return 'before';
  if(before==='Approve'&&after==='Pending'&&hasEvidence(images,'After'))return 'after';
  return '';
}
function status(record,images){const b=approval(record.Approval),a=approval(record['After Approval']);
  if(b==='Review'||a==='Review'||(b!=='Approve'&&a!=='Pending'))return 'Review';
  if(b==='Reject'||a==='Reject')return 'Rejected';
  if(b==='Pending')return hasEvidence(images,'Before')?'Pending Before':'Awaiting Before Images';
  if(a==='Approve')return 'Completed';
  return hasEvidence(images,'After')?'Pending After':'Awaiting After Images';
}
function duration(v){if(typeof v==='number'&&Number.isFinite(v))return Math.round(v*1440);const m=str(v).match(/^(\d+):([0-5]\d)(?::([0-5]\d))?$/);return m?Number(m[1])*60+Number(m[2])+Math.round(Number(m[3]||0)/60):null}
// Sheets may return raw numeric serials for newly appended, unformatted date cells.
function otDate(value){
  const formatted=normalizeDate(value);if(formatted)return formatted;
  if(typeof value!=='number'||!Number.isInteger(value)||value<1||value>2958465)return '';
  return new Date(Date.UTC(1899,11,30)+value*86400000).toISOString().slice(0,10);
}
function serial(date){return (Date.parse(date+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000}
function stamp(now){return (now.getTime()+8*3600000-Date.UTC(1899,11,30))/86400000}
function validateApplication(body,actor,now=new Date()){
  if(!body||!/^OT-[a-f0-9]{32}$/.test(str(body.id)))fail(400,'Invalid OT request ID.');
  const date=normalizeDate(body.date),today=malaysiaNow(now).date;
  if(!date||date!==body.date||!Number.isFinite(serial(date))||new Date(Date.parse(date+'T00:00:00Z')).toISOString().slice(0,10)!==date)fail(400,'Invalid OT date.');
  if(date<today)fail(400,'OT applications must be for today or a future date.');
  const join=normalizeDate(actor['Join Date']);if(join&&date<join)fail(400,'OT date is before join date.');
  const minutes=body.minutes,purpose=str(body.purpose),remarks=str(body.remarks);
  if(!Number.isInteger(minutes)||minutes<1||minutes>1440||!purpose||purpose.length>1000||remarks.length>2000)fail(400,'Enter valid estimated OT hours and purpose.');
  return {id:body.id,date,minutes,purpose,remarks};
}
function makeRow(v,actor,user,now){const x={Key:v.id,Date:serial(v.date),'Staff Name':str(actor.Key),'Estimated Hours of OT':v.minutes/1440,'OT Purpose':v.purpose,Remarks:v.remarks,'Last Update User':str(user.email),'Last Update Date':stamp(now)};return OT_HEADERS.map(h=>x[h]??'')}
function actualMinutes(record,target,attendance){
  if(!attendance||!target)return null;
  const date=otDate(record.Date);
  if(!date||attendance.date!==date)return null;
  const row=attendance.items.find(x=>str(x.staffCode)===str(target.Key));
  if(!row||row.durationMinutes==null)return null;
  // Use the current attendance engine. Public holidays and unassigned schedules are
  // intentionally not guessed; the separate payable OT policy is not part of V1.
  if(attendance.dayType==='PH'||attendance.holiday||row.scheduleSource==='Unassigned')return null;
  return Number.isFinite(row.actualOTMinutes)?row.actualOTMinutes:null;
}
function makeItems({raw,imageRaw,staff,user,clockRows=[],dateDimRows=[],scheduleAssignments=[],scheduleRules=[],month='',pendingOnly=false}){
  const actor=activeLeaveStaff(user,staff);if(!actor)fail(403,'Active staff account required.');
  const imageRows=uniqueRows(parse(imageRaw,IMAGE_HEADERS)),records=uniqueRows(parse(raw,OT_HEADERS));
  const imageIndex=new Map();for(const x of imageRows){const id=str(x.record['Ref Key']);if(!imageIndex.has(id))imageIndex.set(id,[]);imageIndex.get(id).push(x);}
  const visible=records.flatMap(({record})=>{
    const target=owner(record,staff);if(!canView(actor,target))return [];
    const images=imagesFor(record,imageIndex.get(str(record.Key))||[]);
    if(month&&!otDate(record.Date).startsWith(arguments[0].month))return [];
    if(pendingOnly&&(!canApprove(actor,target)||!pendingStage(record,images)))return [];
    return [{record,target,images}];
  });
  const byDate=new Map();
  for(const {record,target} of visible){const date=otDate(record.Date);if(!date)continue;if(!byDate.has(date))byDate.set(date,new Map());byDate.get(date).set(str(target.Key),target)}
  const attendance=new Map();
  for(const [date,targets] of byDate)attendance.set(date,buildDailyAttendance({dateYmd:date,staffRows:[...targets.values()],clockRows,dateDimRows,scheduleAssignments,scheduleRules}));
  return visible.map(({record,target,images})=>{
    const id=str(record.Key),date=otDate(record.Date)||str(record.Date);
    const stage=pendingStage(record,images),own=str(actor.Key)===str(target.Key),before=approval(record.Approval),after=approval(record['After Approval']);
    return {id,date,revision:revision(record,images),staffCode:str(target.Key),name:str(target['Staff Name']),department:str(target.Department1),minutes:duration(record['Estimated Hours of OT']),actualMinutes:actualMinutes(record,target,attendance.get(date)),purpose:str(record['OT Purpose']),remarks:str(record.Remarks),before,after,status:status(record,images),beforeBy:str(record['Approved By']),afterBy:str(record['After Approved By']),beforeReason:before==='Reject'?str(record['Before Reason']):'',afterReason:after==='Reject'?str(record['After Reason']):'',images:images.map(({path,...x})=>x),stage:canApprove(actor,target)?stage:'',canApproveStage:!!stage&&canApprove(actor,target)&&hasEvidence(images,approvalEvidenceType(stage))&&!user.preview,uploadBefore:own&&before==='Pending'&&after==='Pending'&&!user.preview,uploadAfter:own&&before==='Approve'&&after==='Pending'&&!user.preview,readOnly:!!user.preview};
  }).sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
}
function findRecord(raw,id){const rows=uniqueRows(parse(raw,OT_HEADERS)),r=rows.find(x=>str(x.record.Key)===str(id));if(!r)fail(404,'OT record not found.');return r}
function approvalChange(record,images,actor,target,body,user,now){
  if(user.preview||!canApprove(actor,target))fail(403,'OT approval not authorized.');
  if(!['before','after'].includes(body.stage)||!['approve','reject'].includes(body.action)||pendingStage(record,images)!==body.stage)fail(409,'OT approval stage changed. Refresh.');
  if(body.action==='approve')requireApprovalEvidence(images,body.stage);
  const reason=str(body.reason);if(reason.length>1000||(body.action==='reject'&&!reason))fail(400,'Rejection reason is required.');
  const before=body.stage==='before',label=body.action==='approve'?'Approve':'Reject';
  return {[before?'Approval':'After Approval']:label,[before?'Approved By':'After Approved By']:label+' by '+str(user.email)+' '+now.toISOString(),[before?'Before Reason':'After Reason']:body.action==='reject'?reason:'','Last Update User':str(user.email),'Last Update Date':stamp(now)};
}
function imageBytes(input){
  if(typeof input!=='string'||input.length>4*1024*1024)fail(400,'Image must be JPEG or PNG, maximum 2 MB.');
  const m=input.match(/^data:image\/(jpeg|png);base64,([A-Za-z0-9+/]+={0,2})$/);if(!m)fail(400,'Invalid image format.');
  const b=Buffer.from(m[2],'base64');if(!b.length||b.length>2*1024*1024)fail(400,'Image exceeds 2 MB.');
  const png=b.length>=8&&b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'));
  const jpg=b.length>=4&&b[0]===255&&b[1]===216&&b[2]===255&&b[b.length-2]===255&&b[b.length-1]===217;
  if(m[1]==='png'?!png:!jpg)fail(400,'Invalid image bytes.');
  return {bytes:b,mime:'image/'+m[1],ext:m[1]==='png'?'png':'jpg'};
}
function imageKey(id,type,images){const h=crypto.createHash('sha256').update(id+'|'+type);for(const im of images)h.update(crypto.createHash('sha256').update(im.bytes).digest());return 'OTI-'+h.digest('hex').slice(0,32)}
module.exports={otDate,hasEvidence,approvalEvidenceType,requireApprovalEvidence,revision,requireRevision,OT_HEADERS,IMAGE_HEADERS,parse,uniqueRows,owner,canView,canApprove,canOpen,approval,imagesFor,pendingStage,status,duration,validateApplication,makeRow,makeItems,findRecord,approvalChange,imageBytes,imageKey,stamp,fail,str};
