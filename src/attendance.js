// Dynamic attendance engine. All event timestamps use Malaysia calendar dates.
// The sheet's existing calendar Date + Staff Code + Type identity is unchanged.
const CLOCK_TYPES=['In','Out','Lunch Out','Lunch In','Extra Out','Extra In','Outstation Out','Outstation In','Overnight Out'];
const PAIRS={'Lunch In':'Lunch Out','Extra In':'Extra Out','Outstation In':'Outstation Out'};
const TYPE_MAP=new Map(CLOCK_TYPES.map(t=>[t.toLowerCase(),t]));
function rowsToObjects(rows) {
  if (!rows.length) return [];
  const headers=rows[0].map(v=>String(v||'').trim());
  return rows.slice(1).filter(r=>r.some(v=>String(v||'').trim()!=='')).map(r=>{
    const o={};headers.forEach((h,i)=>{if(h)o[h]=r[i]??''});return o;
  });
}
function normalizeDate(value){
  const raw=String(value??'').trim();
  const iso=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/),dmy=raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(!iso&&!dmy)return '';
  const [year,month,day]=iso?iso.slice(1):[dmy[3],dmy[2],dmy[1]];
  const ymd=year+'-'+month.padStart(2,'0')+'-'+day.padStart(2,'0');
  const check=new Date(ymd+'T00:00:00Z');
  return Number.isFinite(check.getTime())&&check.toISOString().slice(0,10)===ymd?ymd:'';
}
const normalizeJoinDate=normalizeDate;
function ymdToDmy(value){const ymd=normalizeDate(value);return ymd?ymd.slice(8,10)+'/'+ymd.slice(5,7)+'/'+ymd.slice(0,4):''}
function parseTime(value){
  const m=String(value??'').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if(!m)return null;
  let h=Number(m[1]);const min=Number(m[2]),sec=Number(m[3]||0),period=m[4]?.toUpperCase();
  if(min>59||sec>59||(period?(h<1||h>12):h>23))return null;
  if(period)h=h%12+(period==='PM'?12:0);
  return h*60+min+sec/60;
}
function normalizeTime(value){
  const mins=parseTime(value);if(mins==null)return '';
  const seconds=Math.round(mins*60);
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(v=>String(v).padStart(2,'0')).join(':');
}
function shiftYmd(ymd,days){
  const d=new Date(normalizeDate(ymd)+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);
}
function stamp(date,time){const ymd=normalizeDate(date),t=normalizeTime(time);return ymd&&t?Date.parse(ymd+'T'+t+'+08:00'):NaN}
function malaysiaNow(now=new Date()){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
  return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute+':'+p.second};
}
function weekday(dateYmd){return new Date(dateYmd+'T00:00:00Z').getUTCDay()}
function minutesLabel(mins){
  if(mins==null||!Number.isFinite(mins))return '';
  const n=Math.round(mins),h=Math.floor(n/60),m=n%60;
  return h?h+'h '+m+'m':m+'m';
}
function matchesDayRule(rule,dateYmd){
  const day=weekday(dateYmd);
  if(rule==='MON-FRI')return day>=1&&day<=5;
  if(rule==='TUE-FRI')return day>=2&&day<=5;
  if(rule==='MON_OR_FIRST')return day===1;
  if(rule==='SAT')return day===6;
  if(rule==='SUN')return day===0;
  return true;
}
function activeAssignments(staff,dateYmd,assignments){
  return assignments.filter(a=>String(a['Staff Code']).trim()===String(staff.Key).trim()&&String(a.Active).toUpperCase()!=='FALSE'&&
    (!a['Effective From']||normalizeDate(a['Effective From'])<=dateYmd)&&(!a['Effective To']||normalizeDate(a['Effective To'])>=dateYmd))
    .sort((a,b)=>Number(b.Priority||0)-Number(a.Priority||0));
}
function resolveAssignedSchedule(staff,dateYmd,assignments,rules,actualVariant){
  for(const a of activeAssignments(staff,dateYmd,assignments)){
    const variant=actualVariant||(a['Shift Variant']||'NORMAL');
    const rule=rules.find(r=>r['Schedule ID']===a['Schedule ID']&&(r['Shift Variant']||'NORMAL')===variant&&String(r.Active).toUpperCase()!=='FALSE'&&
      (!r['Effective From']||normalizeDate(r['Effective From'])<=dateYmd)&&matchesDayRule(r['Day Rule'],dateYmd));
    if(rule)return {source:'HR_StaffSchedule',assignment:a,rule};
  }
  return null;
}
function isAutoNightShift(dateYmd,inTime){const mins=parseTime(inTime);return mins!=null&&mins>18*60}
function shiftSchedule(staff,dateYmd,inRow,assignments=[],rules=[]){
  if(inRow&&isAutoNightShift(dateYmd,inRow.Time))return {source:'Auto Night Shift',assignment:null,rule:{
    'Schedule Name':'Working Hour Night Shift','Shift Variant':'NIGHT','Day Rule':'ALL','Start Time':'20:00','End Time':'06:00','Ends Next Day':'TRUE'
  }};
  const assigned=resolveAssignedSchedule(staff,dateYmd,assignments,rules,inRow?'NORMAL':undefined);
  if(assigned)return assigned;
  // Legacy normal-shift start is a fallback only, not a replacement for an actual night shift.
  if(inRow&&parseTime(inRow['Late Time'])!=null)return {source:'Clock Late Time',assignment:null,rule:{'Start Time':inRow['Late Time'],'End Time':'','Schedule Name':'Legacy Clock Rule','Shift Variant':'NORMAL'}};
  return null;
}
function lateForIn(staff,inRow,assignments=[],rules=[]){
  const dateYmd=normalizeDate(inRow?.Date);
  if(!dateYmd)return {schedule:null,lateMinutes:null};
  const schedule=shiftSchedule(staff,dateYmd,inRow,assignments,rules);
  const actual=parseTime(inRow.Time),start=parseTime(schedule?.rule?.['Start Time']);
  if(isWeekend(dateYmd))return {schedule,lateMinutes:actual!=null?0:null};
  return {schedule,lateMinutes:actual!=null&&start!=null?Math.max(0,Math.ceil(actual-start-1e-9)):null};
}
function isBeforeJoinDate(staff,dateYmd){const join=normalizeJoinDate(staff?.['Join Date']);return !!join&&normalizeDate(dateYmd)<join}
function isWeekend(date){return [0,6].includes(weekday(date))}
function isExplicitNonWorkingDay(dim){
  const day=String(dim?.Day||'').trim().toUpperCase(),holiday=String(dim?.PH||'').trim().toUpperCase();
  return ['PH','PUBLIC HOLIDAY','REST DAY','OFF','OFF DAY'].includes(day)||!!holiday&&!['FALSE','NO','0'].includes(holiday);
}
function findPreviousScheduledWorkDate({dateYmd,staff,assignments=[],rules=[],dateDimRows=[],maxDays=21}){
  const dims=new Map(dateDimRows.map(r=>[normalizeDate(r.Date),r]));
  for(let i=1;i<=maxDays;i++){
    const candidate=shiftYmd(dateYmd,-i);
    if(isBeforeJoinDate(staff,candidate))break;
    if(isWeekend(candidate)||isExplicitNonWorkingDay(dims.get(candidate)))continue;
    if(activeAssignments(staff,candidate,assignments).length){
      if(resolveAssignedSchedule(staff,candidate,assignments,rules))return candidate;
    }else if(weekday(candidate)>=1&&weekday(candidate)<=5)return candidate;
  }
  return '';
}
function isMissingOutFromPrevious(item){return !item?.clockOut}
function normalizeEvent(row,index=0){
  const date=normalizeDate(row.Date),time=normalizeTime(row.Time),type=TYPE_MAP.get(String(row.Type||'').trim().toLowerCase());
  const staffCode=String(row['Staff Name']||'').trim();
  if(!date||!time||!type||!staffCode)return null;
  return {date,time,type,staffCode,at:stamp(date,time),index,row};
}
function eventsForStaff(clockRows,staff){
  const key=String(staff.Key||'').trim();
  return clockRows.map((r,i)=>String(r['Staff Name']||'').trim()===key?normalizeEvent(r,i):null)
    .filter(e=>e&&!isBeforeJoinDate(staff,e.date)).sort((a,b)=>a.at-b.at||a.index-b.index);
}
function isWithinShift(shift,event){
  return event.at>=shift.in.at&&(event.date===shift.date||(shift.night&&event.date===shiftYmd(shift.date,1)));
}
function canClose(shift,event){
  return shift.night?event.date===shiftYmd(shift.date,1)&&['Out','Overnight Out'].includes(event.type):
    event.date===shift.date&&event.type==='Out';
}
function pairShifts(events){
  const shifts=[],orphans=[],duplicateClosings=[];
  let active=null;
  for(const e of events){
    if(e.type==='In'){
      // A real new In is a hard pairing boundary, never an artificial closing record.
      active={date:e.date,night:isAutoNightShift(e.date,e.time),in:e,out:null,events:[e],nextInAt:null};
      if(shifts.length)shifts[shifts.length-1].nextInAt=e.at;
      shifts.push(active);continue;
    }
    if(active&&isWithinShift(active,e)&&!active.out){
      if(e.type==='Out'||e.type==='Overnight Out'){
        if(canClose(active,e)){active.out=e;active.events.push(e)}
        else orphans.push(e);
      }else active.events.push(e);
      continue;
    }
    if(active?.out&&active.night&&e.date===active.out.date&&(e.type==='Overnight Out'||(e.type==='Out'&&parseTime(e.time)<=12*60))){
      duplicateClosings.push(e);continue;
    }
    orphans.push(e);
  }
  return {shifts,orphans,duplicateClosings};
}
function shiftAt(shifts,date,time){
  const at=stamp(date,time);
  if(!Number.isFinite(at))return null;
  const shift=shifts.findLast(s=>s.in.at<=at);
  return shift&&isWithinShift(shift,{date,at})?shift:null;
}
function clockIdentityRows(clockRows,staff){
  const key=String(staff.Key||'').trim();
  return clockRows.filter(r=>String(r['Staff Name']||'').trim()===key).map(r=>({date:normalizeDate(r.Date),type:TYPE_MAP.get(String(r.Type||'').trim().toLowerCase())})).filter(r=>r.date&&r.type);
}
function decision({type,date,time,identities,paired,staff}){
  const fail=(error,code='INVALID_CLOCK_SEQUENCE')=>({error,code});
  if(!CLOCK_TYPES.includes(type)||!date||!time)return fail('Invalid attendance date, time or type.');
  if(isBeforeJoinDate(staff,date))return fail('Clock date cannot be before your Join Date.','BEFORE_JOIN_DATE');
  const same=identities.find(e=>e.date===date&&e.type===type);
  if(same)return fail('You have already recorded '+type+' for '+date+'. The existing calendar-date key permits only one of each Type.','DUPLICATE_CLOCK_TYPE');
  if(type==='In')return {error:'',code:''}; // historical Missing Out remains advisory; never fabricate a close.
  const target=shiftAt(paired.shifts,date,time);
  const at=stamp(date,time);
  if(!target)return fail(type==='Overnight Out'?'No valid Night Shift In found for the previous day. Overnight Out is not allowed.':'No eligible In record for this working shift. Please clock In first.');
  if(type==='Overnight Out'&&(!target.night||date!==shiftYmd(target.date,1)))return fail('No valid Night Shift In found for the previous day. Overnight Out is not allowed.');
  if(type==='Out'&&target.night)return fail('Night Shift must use Overnight Out on the next day.');
  if(type==='Out'||type==='Overnight Out'){
    if(target.out)return fail('This working shift has already been closed by '+target.out.type+'.');
    if(!canClose(target,{date,type}))return fail('This closing type does not match the working shift.');
    if(target.events.some(e=>e.at>at))return fail('Closing time is earlier than an existing attendance event in this shift.');
    return {error:'',code:''};
  }
  if(target.out&&at>=target.out.at)return fail('This working shift is already closed. Please clock In first.');
  if(PAIRS[type]&&!target.events.some(e=>e.type===PAIRS[type]&&e.at<=at))return fail('No '+PAIRS[type]+' record for this working shift. '+type+' is not allowed.');
  // Preserve the existing paired-type rules, including across midnight. Do not
  // require lunch/extra/outstation records as a prerequisite for the final Out.
  return {error:'',code:''};
}
function validateClockEvent({type,dateYmd,time,staff,clockRows}){
  const date=normalizeDate(dateYmd),t=normalizeTime(time),events=eventsForStaff(clockRows,staff);
  return decision({type,date,time:t,identities:clockIdentityRows(clockRows,staff),paired:pairShifts(events),staff});
}
// Date-specific allocation for AM/PM requests. Legacy unspecific Half Day
// retains its original half-day treatment; no historical records are rewritten.
function leavePortionOnDate(leave,date,dateDimRows=[]){
  if(!date||date<leave.start||date>leave.end)return '';
  const portion=String(leave.portion||'').trim().toUpperCase();
  if(!['HALF DAY AM','HALF DAY PM'].includes(portion))return leave.half||portion==='HALF DAY'?'Half Day':'Full Day';
  const excluded=new Set(dateDimRows.filter(isExplicitNonWorkingDay).map(r=>normalizeDate(r.Date)));
  const eligible=d=>leave.calendarDays||(!isWeekend(d)&&!excluded.has(d));
  if(!eligible(date))return '';
  // PM leave starts on the first eligible afternoon; AM leave ends on the
  // last eligible morning. Other eligible dates are full days of leave.
  const am=portion==='HALF DAY AM',step=am?-1:1;
  let boundary=am?leave.end:leave.start;
  while(boundary!==date&&!eligible(boundary))boundary=shiftYmd(boundary,step);
  return boundary===date?(am?'Half Day AM':'Half Day PM'):'Full Day';
}
const LEAVE_CUTOVER='2027-01-01';
function buildClockContext({dateYmd,time,staff,clockRows,dateDimRows=[],assignments=[],rules=[],approvedLeaves=[],leaveDataAvailable=false}){
  const date=normalizeDate(dateYmd),t=normalizeTime(time)||'23:59:59',at=stamp(date,t);
  const events=eventsForStaff(clockRows,staff),paired=pairShifts(events);
  const target=shiftAt(paired.shifts,date,t);
  const scheduled=findPreviousScheduledWorkDate({dateYmd:date,staff,assignments,rules,dateDimRows});
  const actual=paired.shifts.findLast(s=>s.date<date);
  // An actual weekend/PH shift takes precedence over an older scheduled day.
  let previousWorkDate=actual&&actual.date>scheduled?actual.date:scheduled;
  let previous=paired.shifts.findLast(s=>s.date===previousWorkDate);
  // A night shift closing on a scheduled date is attendance on that date,
  // not a requirement for another In/Out on the same calendar date.
  if(!previous&&actual?.night&&actual.out?.date===previousWorkDate&&actual.out.at<=at){
    previous=actual;
    previousWorkDate=actual.date;
  }
  // A gap in attendance or approved leave cannot hide the latest actual unfinished shift.
  if(!previous&&actual&&(!actual.out||actual.out.at>at)){
    previous=actual;previousWorkDate=actual.date;
  }
  const identities=clockIdentityRows(clockRows,staff);
  const orphanOut=paired.orphans.find(e=>e.date===previousWorkDate&&e.type==='Out'&&e.at<=at);
  const previousOut=previous?(previous.out&&previous.out.at<=at?previous.out.time:''):(orphanOut?.time||'');
  const previousRecords=identities.filter(e=>e.date===previousWorkDate);
  const previousInRecorded=!!previous||previousRecords.some(e=>e.type==='In');
  const missingOut=!!previousWorkDate&&!previousOut&&previousInRecorded;
  const approvedFullLeave=approvedLeaves.some(l=>leavePortionOnDate(l,previousWorkDate,dateDimRows)==='Full Day');
  // Apply cutover to the attendance date, not the date the employee returns.
  // Do not classify unknown legacy leave as approved or invent attendance.
  let previousAttendanceStatus='Not Required';
  if(previousWorkDate){
    if(missingOut)previousAttendanceStatus='Missing Out';
    else if(previousOut)previousAttendanceStatus='Closed';
    else if(previousRecords.length)previousAttendanceStatus='Missing Attendance';
    else if(previousWorkDate<LEAVE_CUTOVER)previousAttendanceStatus='Legacy Transition';
    else if(approvedFullLeave)previousAttendanceStatus='Approved Leave';
    else previousAttendanceStatus=leaveDataAvailable?'Missing Attendance':'Leave Verification Unavailable';
  }
  const typeErrors=Object.fromEntries(CLOCK_TYPES.map(type=>[type,decision({type,date,time:t,identities,paired,staff})]));
  const usedTypes=[...new Set(identities.filter(e=>e.date===date).map(e=>e.type))];
  return {date,contextTime:t,staffCode:staff.Key,staffName:staff['Staff Name']||'',department:staff.Department1||'',joinDate:normalizeJoinDate(staff['Join Date']),
    beforeJoinDate:isBeforeJoinDate(staff,date),previousWorkDate,previousIn:previous?.in.time||'',previousOut,missingOut,previousAttendanceStatus,
    missingIn:!target||!!(target.date!==date&&target.out&&target.out.at<=at),currentIn:target?.in.time||'',shiftDate:target?.date||'',shiftVariant:target?.night?'NIGHT':target?'NORMAL':'',
    usedTypes,typeErrors,overnightSourceDate:shiftYmd(date,-1),
    overnightInPresent:paired.shifts.some(s=>s.date===shiftYmd(date,-1)&&s.night&&s.in.at<=at),
    overnightOutAllowed:!typeErrors['Overnight Out'].error};
}
function buildDailyAttendance({dateYmd,staffRows,clockRows,scheduleAssignments=[],scheduleRules=[],dateDimRows=[],asOfTime=null}){
  dateYmd=normalizeDate(dateYmd);
  const dateDim=dateDimRows.find(r=>normalizeDate(r.Date)===dateYmd)||null;
  const activeStaff=staffRows.filter(s=>String(s.Status).trim().toLowerCase()==='active'&&!isBeforeJoinDate(s,dateYmd));
  // Only three calendar days can affect one report day. Index once, not once per employee.
  const relevant=new Set([shiftYmd(dateYmd,-1),dateYmd,shiftYmd(dateYmd,1)]);
  const byStaff=new Map();
  for(const [index,row] of clockRows.entries()){
    if(!relevant.has(normalizeDate(row.Date)))continue;
    const e=normalizeEvent(row,index);if(!e)continue;
    if(!byStaff.has(e.staffCode))byStaff.set(e.staffCode,[]);
    byStaff.get(e.staffCode).push(e);
  }
  const currentWorkingItems=[],asOfAt=asOfTime?stamp(dateYmd,asOfTime):NaN;
  const items=activeStaff.map(staff=>{
    const staffKey=String(staff.Key).trim();
    const events=(byStaff.get(staffKey)||[]).filter(e=>!isBeforeJoinDate(staff,e.date)).sort((a,b)=>a.at-b.at||a.index-b.index);
    const paired=pairShifts(events);
    if(Number.isFinite(asOfAt)){
      const live=shiftAt(paired.shifts,dateYmd,asOfTime);
      if(live&&(!live.out||live.out.at>asOfAt)){
        const lastLunch=live.events.findLast(e=>e.at<=asOfAt&&['Lunch Out','Lunch In'].includes(e.type));
        currentWorkingItems.push({staffCode:staff.Key,name:staff['Staff Name'],department:staff.Department1||'',
          shiftDate:live.date,shiftVariant:live.night?'NIGHT':'NORMAL',
          currentStatus:lastLunch?(lastLunch.type==='Lunch In'?'Back from Lunch':'Lunch Time'):'In Time',
          currentStatusTime:lastLunch?.time||live.in.time});
      }
    }
    const shift=paired.shifts.find(s=>s.date===dateYmd);
    const continuation=paired.shifts.find(s=>s.night&&s.date===shiftYmd(dateYmd,-1)&&s.events.some(e=>e.date===dateYmd));
    const orphan=paired.orphans.filter(e=>e.date===dateYmd);
    const owned=shift?shift.events:orphan;
    const firstIn=shift?.in||null;
    const selectedOut=shift?shift.out:(orphan.find(e=>e.type==='Out'||e.type==='Overnight Out')||null);
    const find=t=>owned.find(e=>e.type===t)||null;
    const lunchOut=find('Lunch Out'),lunchIn=owned.find(e=>e.type==='Lunch In'&&lunchOut&&e.at>=lunchOut.at)||null;
    const night=!!shift?.night;
    const {schedule,lateMinutes}=firstIn?lateForIn(staff,firstIn.row,scheduleAssignments,scheduleRules):{schedule:shiftSchedule(staff,dateYmd,null,scheduleAssignments,scheduleRules),lateMinutes:null};
    const scheduledStart=schedule?.rule?.['Start Time']||'',scheduledEnd=schedule?.rule?.['End Time']||'';
    const lunch=lunchOut&&lunchIn?(lunchIn.at-lunchOut.at)/60000:0;
    const durationMinutes=firstIn&&selectedOut?Math.max(0,(selectedOut.at-firstIn.at)/60000-lunch):null;
    const endAt=scheduledEnd?stamp(night?shiftYmd(dateYmd,1):dateYmd,scheduledEnd):NaN;
    const actualOTMinutes=isWeekend(dateYmd)?durationMinutes:selectedOut&&Number.isFinite(endAt)?Math.max(0,(selectedOut.at-endAt)/60000):null;
    let status='Absent';
    if(firstIn&&selectedOut)status=lateMinutes>0?'Late':'Complete';
    else if(firstIn)status='Missing Out';
    else if(owned.length)status='Missing In';
    else if(continuation)status='Overnight Continuation';
    else if(isExplicitNonWorkingDay(dateDim))status=String(dateDim?.Day||'').toUpperCase()==='PH'||dateDim?.PH?'Public Holiday':'Rest Day';
    else if(isWeekend(dateYmd))status='Rest Day';
    return {
      staffCode:staff.Key,name:staff['Staff Name'],department:staff.Department1||'',position:staff['Job Title']||staff.Department||'',
      schedule:schedule?.rule?.['Schedule Name']||'',scheduleSource:schedule?.source||'Unassigned',
      shiftVariant:night?'NIGHT':'NORMAL',isNightShift:night,scheduledStart,scheduledEnd,
      clockIn:firstIn?.time||'',clockInDate:firstIn?ymdToDmy(firstIn.date):'',
      lunchOut:lunchOut?.time||'',lunchOutDate:lunchOut?ymdToDmy(lunchOut.date):'',
      lunchIn:lunchIn?.time||'',lunchInDate:lunchIn?ymdToDmy(lunchIn.date):'',
      clockOut:selectedOut?.time||'',clockOutType:selectedOut?.type||'',clockOutDate:selectedOut?ymdToDmy(selectedOut.date):'',
      overnightOut:selectedOut?.type==='Overnight Out'?selectedOut.time:'',
      lateMinutes,late:lateMinutes==null?'':minutesLabel(lateMinutes),status,eventCount:owned.length,
      durationMinutes,actualOTMinutes,unpairedEventCount:shift?orphan.length:0,
      events:owned.map(e=>({date:ymdToDmy(e.date),type:e.type,time:e.time}))
    };
  });
  const kpi={total:items.length,present:items.filter(x=>['Complete','Late','Missing Out'].includes(x.status)).length,
    late:items.filter(x=>x.status==='Late').length,missing:items.filter(x=>['Missing In','Missing Out'].includes(x.status)).length,
    absent:items.filter(x=>x.status==='Absent').length,unassignedSchedule:items.filter(x=>x.scheduleSource==='Unassigned').length};
  return {date:dateYmd,dayType:dateDim?.PH||['PH','PUBLIC HOLIDAY'].includes(String(dateDim?.Day||'').toUpperCase())?'PH':isWeekend(dateYmd)?'Rest Day':dateDim?.Day||'',holiday:dateDim?.PH||'',kpi,items,...(Number.isFinite(asOfAt)?{currentWorkingItems}:{})};
}
module.exports={CLOCK_TYPES,rowsToObjects,normalizeDate,normalizeTime,parseTime,ymdToDmy,shiftYmd,malaysiaNow,normalizeJoinDate,isBeforeJoinDate,
  LEAVE_CUTOVER,leavePortionOnDate,findPreviousScheduledWorkDate,isMissingOutFromPrevious,isAutoNightShift,isWeekend,isExplicitNonWorkingDay,lateForIn,eventsForStaff,pairShifts,validateClockEvent,buildClockContext,buildDailyAttendance};
