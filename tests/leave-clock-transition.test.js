const assert=require('assert/strict');
const {buildClockContext,buildDailyAttendance,validateClockEvent,LEAVE_CUTOVER}=require('../src/attendance');
const {approvedLeaveForStaff}=require('../src/monthlyAttendance');
const staff={Key:'A','Staff Name':'Alice',Status:'Active','Join Date':'01/01/2026'};
const other={Key:'B','Staff Name':'Bob',Status:'Active'};
const e=(Date,Type,Time='08:00')=>({Date,Type,Time,'Staff Name':'A'});
const approved=(start,end,portion='Full Day',Approval='Approved')=>({'Staff Name':'Alice','Start date':start,'End date':end,'Full/Half Day':portion,Approval,'Leave Type':'Annual Leave'});
const ctx=(date,clockRows=[],leaves=[],available=true,extra={})=>buildClockContext({dateYmd:date,time:'08:00',staff,clockRows,approvedLeaves:approvedLeaveForStaff(staff,[staff,other],leaves),leaveDataAvailable:available,...extra});
const check=(c,missing,status)=>{assert.equal(c.missingOut,missing);assert.equal(c.previousAttendanceStatus,status);assert.equal(c.typeErrors.In.error,'')};
assert.equal(LEAVE_CUTOVER,'2027-01-01');
check(ctx('2026-12-10'),false,'Legacy Transition');
check(ctx('2026-12-10',[e('2026-12-08','In'),e('2026-12-08','Out','18:00')]),false,'Legacy Transition');
check(ctx('2026-12-10',[e('2026-12-09','In')]),true,'Missing Out');
check(ctx('2026-12-10',[e('2026-12-08','In')]),true,'Missing Out');
check(ctx('2026-12-10',[e('2026-12-09','In'),e('2026-12-09','Out','18:00')]),false,'Closed');
check(ctx('2027-01-04',[],[],false,{dateDimRows:[{Date:'01/01/2027',Day:'PH'}]}),false,'Legacy Transition');
check(ctx('2027-01-05',[],[approved('04/01/2027','04/01/2027')]),false,'Approved Leave');
check(ctx('2027-01-05',[],[approved('04/01/2027','04/01/2027','Half Day')]),false,'Missing Attendance');
check(ctx('2027-01-05',[],[approved('04/01/2027','04/01/2027','Full Day','Pending')]),false,'Missing Attendance');
check(ctx('2027-01-05',[],[approved('04/01/2027','04/01/2027','Full Day','Rejected')]),false,'Missing Attendance');
check(ctx('2027-01-05',[],[{...approved('04/01/2027','04/01/2027'),'Staff Name':'Bob'}]),false,'Missing Attendance');
check(ctx('2027-01-05',[e('2027-01-04','In')],[approved('04/01/2027','04/01/2027')]),true,'Missing Out');
check(ctx('2027-01-05',[e('2027-01-03','In','20:00')],[approved('04/01/2027','04/01/2027')]),true,'Missing Out');
check(ctx('2027-01-05',[],[],false),false,'Leave Verification Unavailable');
check(ctx('2026-12-10',[e('2026-12-09','In','20:00'),e('2026-12-10','Overnight Out','06:00')]),false,'Closed');
check(ctx('2026-12-10',[],[],true,{staff:{...staff,'Join Date':'10/12/2026'}}),false,'Not Required');
assert.equal(ctx('2026-12-10',[e('2026-12-10','In')]).typeErrors.In.code,'DUPLICATE_CLOCK_TYPE');
assert.match(validateClockEvent({type:'Out',dateYmd:'2026-12-10',time:'18:00',staff,clockRows:[]}).error,/In/);
assert.equal(buildDailyAttendance({dateYmd:'2026-12-09',staffRows:[staff],clockRows:[]}).items[0].status,'Absent');
console.log('Legacy leave transition, 2027 full/half/pending/rejected leave, actual missing Out, weekend/PH, Join Date and duplicate guards PASS');

for(const portion of ['Half Day AM','Half Day PM']){
 const leave=approved('04/01/2027','05/01/2027',portion);
 check(ctx('2027-01-05',[],[leave]),false,portion==='Half Day PM'?'Missing Attendance':'Approved Leave');
 check(ctx('2027-01-06',[],[leave]),false,portion==='Half Day AM'?'Missing Attendance':'Approved Leave');
}
console.log('Clock context: multi-day AM/PM full days excuse absence; half days do not PASS');
