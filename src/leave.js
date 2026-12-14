const {normalizeDate,malaysiaNow,shiftYmd,isWeekend,isExplicitNonWorkingDay}=require('./attendance');
const LEAVE_HEADERS=['Request id','Date Created','Leave Type','Start date','End date','Level','Full/Half Day','Day','Leave Reason','Attachment-1','Attachment-2','Approval','Remark','Approve By','Log By','YearX','Brought Forward Leave','Leave Ref Year','Leave Earn','Leave Balance','Last User Update','Last Date Update','Staff Name','Deduction'];
const str=v=>String(v??'').trim();
function activeLeaveStaff(user,rows){
  if(!user||user.public||!str(user.staffCode))return null;
  const matches=rows.filter(r=>str(r.Key)===str(user.staffCode));
  return matches.length===1&&str(matches[0].Status).toUpperCase()==='ACTIVE'?matches[0]:null;
}
function itStaff(user,rows){
  const staff=activeLeaveStaff(user,rows);
  return staff&&str(staff.Department1).toUpperCase()==='IT'?staff:null;
}
function leaveTypes(rows){
  return rows.filter(r=>str(r['Leave Type'])).map(r=>({name:str(r['Leave Type']),documentRequired:str(r.Document).toUpperCase()==='Y',entitlementRequired:str(r.Entitlement).toUpperCase()==='Y'}));
}
function leaveTypeForStaff(type,staff){
  const name=str(type?.name),gender=str(staff?.Gender).toUpperCase();
  if(/^Paternity Leave(?:\s|$)/i.test(name))return gender==='MALE';
  if(/^Maternity Leave(?:\s|$)/i.test(name))return gender==='FEMALE';
  return true;
}
function dateSerial(date){return (Date.parse(date+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000}
function leaveLevel(start,now=new Date(),dateDimRows=[]){
  const date=normalizeDate(start);
  if(!date)throw Error('Select a valid Start Date.');
  const today=malaysiaNow(now).date;
  if(date<=today)return 'Emergency';
  const dims=new Map(dateDimRows.map(r=>[normalizeDate(r.Date),r]));
  let working=0;
  for(let d=shiftYmd(today,1);d<=date;d=shiftYmd(d,1)){
    if(!isWeekend(d)&&!isExplicitNonWorkingDay(dims.get(d))&&++working>=3)return 'Normal';
  }
  return 'Emergency';
}
function workingLeaveDays(start,end,dateDimRows=[]){
  const a=normalizeDate(start),b=normalizeDate(end);
  if(!a||!b||b<a)return 0;
  const dims=new Map(dateDimRows.map(r=>[normalizeDate(r.Date),r]));
  const span=dateSerial(b)-dateSerial(a)+1;
  let count=Math.floor(span/7)*5;
  for(let i=0;i<span%7;i++)if(!isWeekend(shiftYmd(a,i)))count++;
  for(const [d,r] of dims)if(d&&d>=a&&d<=b&&!isWeekend(d)&&isExplicitNonWorkingDay(r))count--;
  return count;
}
function isCalendarLeave(type){return /^(Hospitalization Leave|Maternity Leave|Paternity Leave)(?:\s|$)/i.test(String(type||'').trim())}
function countLeaveDays(type,start,end,dateDimRows=[]){
  if(!isCalendarLeave(type))return workingLeaveDays(start,end,dateDimRows);
  const a=normalizeDate(start),b=normalizeDate(end);
  return a&&b&&b>=a?dateSerial(b)-dateSerial(a)+1:0;
}
function validateLeave(body,staff,types,now=new Date(),dateDimRows=[]){
  if(!body||typeof body!=='object')throw Error('Invalid leave request.');
  const type=types.find(t=>t.name===body.type);
  if(!type||!leaveTypeForStaff(type,staff))throw Error('Select an applicable Leave Type.');
  const start=normalizeDate(body.start),end=normalizeDate(body.end);
  if(!start||!end)throw Error('Select a valid Start and End Date.');
  if(end<start)throw Error('End Date must be on or after Start Date.');
  const join=normalizeDate(staff['Join Date']);
  if(join&&start<join)throw Error('Leave cannot start before your Join Date.');
  const span=countLeaveDays(type.name,start,end,dateDimRows);
  const portion=body.portion;
  if(!['Full Day','Half Day AM','Half Day PM'].includes(portion))throw Error('Select Full Day, Half Day AM or Half Day PM.');
  const level=leaveLevel(start,now,dateDimRows);
  if(span<=0)throw Error('Leave must include at least one working day. Rest days and company public holidays cannot be taken as leave.');
  const days=span-(portion==='Full Day'?0:0.5);
  if(body.days!==days)throw Error('Leave Days must match the selected dates and Full/Half Day.');
  const reason=str(body.reason);
  if(!reason||reason.length>2000)throw Error('Leave Reason is required (maximum 2000 characters).');
  if(!Array.isArray(body.attachments)||body.attachments.length>2)throw Error('Maximum 2 attachments.');
  if(type.documentRequired&&!body.attachments[0])throw Error('Attachment-1 supporting document is required for this Leave Type.');
  if(typeof body.requestId!=='string'||!/^L-[a-f0-9]{32}$/.test(body.requestId))throw Error('Invalid request reference. Reopen the form.');
  if(!['Y','N'].includes(body.broughtForward))throw Error('Select Yes or No for Brought Forward Leave.');
  return {id:body.requestId,type:type.name,start,end,portion,days,level,reason,broughtForward:body.broughtForward};
}
function attachmentBytes(input){
  const m=typeof input==='string'&&input.match(/^data:(application\/pdf|image\/jpeg|image\/png);base64,([A-Za-z0-9+/]+={0,2})$/);
  if(!m)throw Error('Attachments must be PDF, JPEG or PNG.');
  const bytes=Buffer.from(m[2],'base64'),mime=m[1];
  if(!bytes.length||bytes.length>3*1024*1024)throw Error('Each attachment must be 3 MB or smaller.');
  const valid=mime==='application/pdf'?bytes.subarray(0,5).toString()==='%PDF-':mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if(!valid)throw Error('Attachment content does not match its file type.');
  return {bytes,ext:({'application/pdf':'pdf','image/jpeg':'jpg','image/png':'png'})[mime]};
}
function leaveRow(v,staff,user,files,now=new Date(),dateDimRows=[]){
  const my=malaysiaNow(now);
  const timestamp=dateSerial(my.date)+my.time.split(':').map(Number).reduce((sum,n,i)=>sum+n*[3600,60,1][i],0)/86400;
  return [v.id,dateSerial(my.date),v.type,dateSerial(v.start),dateSerial(v.end),leaveLevel(v.start,now,dateDimRows),v.portion,v.days,v.reason,files[0]||'',files[1]||'','Pending','','',str(staff.Key),'',v.broughtForward,'','','',str(user.email),timestamp,str(staff['Staff Name']),''];
}
function validHeaders(row){return LEAVE_HEADERS.every((h,i)=>str(row?.[i])===h)}
module.exports={itStaff,activeLeaveStaff,leaveTypes,leaveTypeForStaff,leaveLevel,workingLeaveDays,isCalendarLeave,countLeaveDays,validateLeave,attachmentBytes,leaveRow,validHeaders,LEAVE_HEADERS};
