const {buildDailyAttendance,normalizeDate,normalizeTime,shiftYmd,isBeforeJoinDate,leavePortionOnDate}=require('./attendance');
const {isCalendarLeave}=require('./leave');
const {canViewStaff}=require('./access');
const {requestDate}=require('./entitlement');
const str=v=>String(v??'').trim();
const norm=v=>str(v).toUpperCase();
function monthBounds(month,today){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month>today.slice(0,7)||!normalizeDate(month+'-01'))return null;
  const first=month+'-01',next=shiftYmd(first,32).slice(0,7)+'-01',last=shiftYmd(next,-1);
  return {first,last,lastVisible:last>today?today:last};
}
function visibleStaff(user,staffRows){
  return staffRows.filter(s=>str(s.Key)&&canViewStaff(user,s));
}
function localPhotoName(row){
  const m=str(row?.['Clock Image']).match(/^clock-images\/([A-Za-z0-9_.-]+\.(?:jpe?g|png|webp))$/i);
  return m?m[1]:'';
}
// Shared evidence index for both attendance reports. Match actual event date,
 // staff ID, type and normalized time, never infer from the shift's report date.
function clockEvidenceKey(staffCode,date,type,time){
  return JSON.stringify([str(staffCode),normalizeDate(date),norm(type),normalizeTime(time)]);
}
function buildClockEvidenceIndex(rows,allowedKeys){
  const index=new Map();
  for(const r of rows){
    const code=str(r['Staff Name']);
    if(!code||(allowedKeys&&!allowedKeys.has(code))||!normalizeDate(r.Date)||!normalizeTime(r.Time)||!norm(r.Type))continue;
    const key=clockEvidenceKey(code,r.Date,r.Type,r.Time);
    index.set(key,index.has(key)?null:r);
  }
  return index;
}
function clockEvidence(index,staffCode,event){
  return index.get(clockEvidenceKey(staffCode,event.date,event.type,event.time))||{};
}
function approvedLeaveForStaff(staff,staffRows,leaveRows){
  const key=norm(staff.Key),name=norm(staff['Staff Name']);
  const uniqueName=name&&staffRows.filter(s=>norm(s['Staff Name'])===name).length===1;
  return leaveRows.filter(r=>{
    const person=norm(r['Staff Name']);
    const modern=/^L-[a-f0-9]{32}$/.test(str(r['Request id']));
    const owner=modern?str(r['Log By'])===str(staff.Key)&&staffRows.filter(s=>str(s.Key)===str(staff.Key)).length===1:person===key||(uniqueName&&person===name);
    return owner&&['APPROVED','APPROVE','YES','TRUE','1'].includes(norm(r.Approval));
  }).map(r=>({start:requestDate(r['Start date']),end:requestDate(r['End date']),type:str(r['Leave Type']),portion:str(r['Full/Half Day']),half:['HALF DAY','HALF DAY AM','HALF DAY PM'].includes(norm(r['Full/Half Day'])),calendarDays:isCalendarLeave(r['Leave Type'])})).filter(r=>r.start&&r.end&&r.start<=r.end);
}
function buildMonthlyAttendance({month,current,staff,staffRows,clockRows,leaveRows=[],scheduleAssignments=[],scheduleRules=[],dateDimRows=[]}){
  const bounds=monthBounds(month,current.date);
  if(!bounds)throw Error('Invalid attendance month');
  const key=str(staff.Key),from=shiftYmd(bounds.first,-1),to=shiftYmd(bounds.lastVisible,1);
  const relevant=clockRows.filter(r=>str(r['Staff Name'])===key&&normalizeDate(r.Date)>=from&&normalizeDate(r.Date)<=to);
  const eventIndex=buildClockEvidenceIndex(relevant,new Set([key]));
  const leaves=approvedLeaveForStaff(staff,staffRows,leaveRows),rows=[];
  const inactive=norm(staff.Status)!=='ACTIVE';
  // Reuse the daily engine including the adjacent-day window and night-shift ownership.
  // Inactive employees' historical clock events are retained; no termination date is available.
  const dailyStaff={...staff,Status:'Active'};
  for(let date=bounds.first;date<=bounds.lastVisible;date=shiftYmd(date,1)){
    if(isBeforeJoinDate(staff,date))continue;
    const result=buildDailyAttendance({dateYmd:date,staffRows:[dailyStaff],clockRows:relevant,scheduleAssignments,scheduleRules,dateDimRows});
    const x=result.items[0];if(!x)continue;
    const leave=leaves.map(r=>({...r,dayPortion:leavePortionOnDate(r,date,dateDimRows)})).filter(r=>r.dayPortion);
    let status=x.status==='Complete'?'Present':x.status;
    if(status==='Missing Out'&&date===current.date)status='In Progress';
    if(status==='Missing Out'&&x.isNightShift&&shiftYmd(date,1)===current.date&&current.time<'06:00:00')status='In Progress';
    if(status==='Absent'){
      if(leave.some(l=>l.dayPortion==='Full Day'))status='Approved Leave';
      else if(leave.length)status='Half-day Leave / No Clock';
      else if(inactive)status='No Clock (Inactive)';
      else if(date===current.date)status='Not Clocked In';
      else if(x.scheduleSource==='Unassigned')status='No Clock';
    }
    const events=x.events.map(e=>{
      const r=clockEvidence(eventIndex,key,e);
      return {...e,location:str(r.Location),remarks:str(r.Remarks),adjustment:str(r.Adjustment),approval:str(r.Approval),approvalBy:str(r['Approvel By']),photo:localPhotoName(r)};
    });
    rows.push({date,shift:x.clockIn?(x.isNightShift?'Night':'Normal'):'',clockIn:x.clockIn,clockOut:x.clockOut,clockOutDate:x.clockOutDate,durationMinutes:x.durationMinutes,status,leave:leave.map(l=>l.type+(l.dayPortion==='Full Day'?'':' ('+l.dayPortion+')')).join(', '),events});
  }
  return rows;
}
module.exports={monthBounds,visibleStaff,localPhotoName,buildClockEvidenceIndex,clockEvidence,approvedLeaveForStaff,buildMonthlyAttendance};
