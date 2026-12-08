const {validHeaders}=require('./leave');
const {requestDate}=require('./entitlement');
const {activeLeaveStaff}=require('./leave');
const {reportingTo}=require('./hierarchy');
const {ownerOfRequest,statusLabel}=require('./leaveReports');
const str=v=>String(v??'').trim();
function approvalOwner(record,staffRows){
  if(/^L-[a-f0-9]{32}$/.test(str(record['Request id']))){
    const matches=staffRows.filter(s=>str(s.Key)&&str(s.Key)===str(record['Log By']));
    return matches.length===1?matches[0]:null;
  }
  return ownerOfRequest(record,staffRows);
}
function parseRequests(raw){
  if(!validHeaders(raw[0]))throw Object.assign(Error('Leave Request columns changed. Contact IT.'),{statusCode:409});
  const headers=raw[0],rows=raw.slice(1).map((r,i)=>({row:i+2,record:Object.fromEntries(headers.map((h,j)=>[h,r[j]??'']))}));
  const counts=new Map();
  for(const {record} of rows){const id=str(record['Request id']);if(id)counts.set(id,(counts.get(id)||0)+1)}
  return rows.filter(({record})=>counts.get(str(record['Request id']))===1);
}
function isHR(staff){return str(staff?.Department1).toUpperCase()==='HR'}
function canOpenLeaveApproval(user,staffRows){
  const actor=activeLeaveStaff(user,staffRows);
  if(!actor)return false;
  const id=str(actor.Key);
  return isHR(actor)||staffRows.some(s=>str(s.Key)&&str(s.Key)!==id&&reportingTo(s)===id);
}
function permitted(user,staffRows,record){
  const actor=activeLeaveStaff(user,staffRows);
  if(!actor)return null;
  const owner=approvalOwner(record,staffRows);
  if(!owner||!str(owner.Key)||str(owner.Key)===str(actor.Key)||staffRows.filter(s=>str(s.Key)===str(owner.Key)).length!==1)return null;
  return isHR(actor)||reportingTo(owner)===str(actor.Key)?owner:null;
}
function attachmentName(record,slot){
  const id=str(record['Request id']);
  if(!/^L-[a-f0-9]{32}$/.test(id)||![1,2].includes(slot))return '';
  const v=str(record['Attachment-'+slot]),prefix='leave-attachments/'+id+'-'+slot+'-';
  return v.startsWith(prefix)&&/^[a-f0-9]{16}\.(pdf|jpg|png)$/.test(v.slice(prefix.length))?v.slice('leave-attachments/'.length):'';
}
function pendingItems(raw,staffRows,user){
  return parseRequests(raw).flatMap(({record})=>{
    if(statusLabel(record.Approval)!=='Pending')return [];
    const owner=permitted(user,staffRows,record);if(!owner)return [];
    const start=requestDate(record['Start date']),end=requestDate(record['End date']);
    return [{id:str(record['Request id']),staffCode:str(owner.Key),name:str(owner['Staff Name']),department:str(owner.Department1),created:requestDate(record['Date Created']),start,end,type:str(record['Leave Type']),days:str(record.Day),portion:str(record['Full/Half Day']),level:str(record.Level),bf:str(record['Brought Forward Leave']).toUpperCase()==='Y'?'Yes':'No',reason:str(record['Leave Reason']),attachments:[1,2].map(slot=>({slot,available:!!attachmentName(record,slot),present:!!str(record['Attachment-'+slot])}))}];
  }).sort((a,b)=>b.created.localeCompare(a.created)||b.start.localeCompare(a.start)||a.id.localeCompare(b.id));
}
function resolvePending(raw,staffRows,user,id){
  const found=parseRequests(raw).find(x=>str(x.record['Request id'])===str(id));
  if(!found||!permitted(user,staffRows,found.record))throw Object.assign(Error('Leave request not found or not authorized.'),{statusCode:404});
  if(statusLabel(found.record.Approval)!=='Pending')throw Object.assign(Error('This leave request is no longer pending. Refresh Approval Center.'),{statusCode:409});
  return found;
}
function approvalUpdate(raw,staffRows,user,body,now=new Date()){
  if(user?.preview||user?.public)throw Object.assign(Error('Read-only session.'),{statusCode:403});
  if(!body||typeof body.id!=='string'||!body.id.trim()||!['approve','reject'].includes(body.action)||typeof body.remark!=='string'||body.remark.length>1000)throw Object.assign(Error('Invalid leave approval action.'),{statusCode:400});
  const {row,record}=resolvePending(raw,staffRows,user,body.id);
  if(str(body.staffCode)!==str(approvalOwner(record,staffRows).Key))throw Object.assign(Error('Leave request identity changed. Refresh Approval Center.'),{statusCode:409});
  const actor=staffRows.filter(s=>str(s.Key)===str(user.staffCode));
  if(actor.length!==1)throw Object.assign(Error('Approver identity is ambiguous.'),{statusCode:403});
  const status=body.action==='approve'?'Approved':'Rejected',remark=body.remark.trim()||str(record.Remark);
  const timestamp=(now.getTime()+8*3600000-Date.UTC(1899,11,30))/86400000;
  return {row,status,remark,approver:str(actor[0]['Staff Name'])||str(user.staffCode),email:str(user.email),timestamp};
}
module.exports={canOpenLeaveApproval,approvalOwner,attachmentName,pendingItems,resolvePending,approvalUpdate};
