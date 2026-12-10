const assert=require('assert/strict');
const {normalizeDate,normalizeTime,parseTime,malaysiaNow,isAutoNightShift,buildClockContext,validateClockEvent,buildDailyAttendance,lateForIn,eventsForStaff,pairShifts}=require('../src/attendance');
const staff={Key:'TEST-SHIFT',Status:'Active','Staff Name':'Regression','Join Date':'1/11/2026',Department1:'PROD'};
const assignments=[{'Staff Code':staff.Key,'Schedule ID':'PROD_PREP','Shift Variant':'NORMAL','Effective From':'10/11/2026',Active:'TRUE'}];
const rules=[{'Schedule ID':'PROD_PREP','Schedule Name':'Production Preparation','Shift Variant':'NORMAL','Day Rule':'MON_OR_FIRST','Start Time':'07:00','End Time':'17:00',Active:'TRUE'},{'Schedule ID':'PROD_PREP','Schedule Name':'Production Preparation','Shift Variant':'NORMAL','Day Rule':'TUE-FRI','Start Time':'08:00','End Time':'18:00',Active:'TRUE'}];
const event=(Date,Time,Type)=>({Date,Time,Type,'Staff Name':staff.Key});
const dims=[{Date:'30/11/2026',Day:'WD'},{Date:'1/12/2026',Day:'WD'},{Date:'2/12/2026',Day:'PH',PH:'Test Holiday'}];
const daily=(dateYmd,clockRows)=>buildDailyAttendance({dateYmd,staffRows:[staff],clockRows,scheduleAssignments:assignments,scheduleRules:rules,dateDimRows:dims}).items[0];
const context=(dateYmd,time,clockRows,who=staff)=>buildClockContext({dateYmd,time,staff:who,clockRows,dateDimRows:dims,assignments,rules});
const verdict=(type,dateYmd,time,clockRows,who=staff)=>validateClockEvent({type,dateYmd,time,staff:who,clockRows});
assert.equal(normalizeDate('1/12/2026'),'2026-12-01');
assert.equal(normalizeDate('01/12/2026'),'2026-12-01');
assert.equal(normalizeDate('2026-12-01'),'2026-12-01');
assert.equal(normalizeDate('31/2/2026'),'');
assert.equal(normalizeTime('7:48 PM'),'19:48:00');
assert.equal(normalizeTime('7:48:00 PM'),'19:48:00');
assert.equal(normalizeTime('19:48'),'19:48:00');
assert.equal(normalizeTime('12:00 AM'),'00:00:00');
assert.equal(normalizeTime('12:00 PM'),'12:00:00');
assert.equal(parseTime('25:00'),null);
assert.deepEqual(malaysiaNow(new Date('2026-11-30T16:00:00Z')),{date:'2026-12-01',time:'00:00:00'});
assert.equal(isAutoNightShift('2026-11-29','18:00:00'),false);
assert.equal(isAutoNightShift('2026-11-29','18:00:01'),true);
let rows=[event('30/11/2026','7:45 PM','In')];
for(const [time,type] of [['00:00','Lunch Out'],['01:00','Lunch In'],['05:45','Extra Out'],['05:55','Extra In'],['05:56','Outstation Out'],['05:58','Outstation In'],['06:00','Overnight Out']]){
  assert.equal(verdict(type,'2026-12-01',time,rows).error,'',type);
  rows.push(event('1/12/2026',time,type));
}
let d=daily('2026-11-30',rows);
assert.equal(d.shiftVariant,'NIGHT');assert.equal(d.scheduledStart,'20:00');assert.equal(d.scheduledEnd,'06:00');
assert.equal(d.eventCount,8);assert.equal(d.durationMinutes,555);assert.equal(d.actualOTMinutes,0);assert.equal(d.lateMinutes,0);
assert.equal(daily('2026-12-01',rows).eventCount,0,'night records must not appear as next day shift');
assert.equal(context('2026-12-01','07:30',rows).missingOut,false);
assert.equal(verdict('Overnight Out','2026-12-01','07:00',rows).code,'DUPLICATE_CLOCK_TYPE');
assert.equal(verdict('In','2026-12-01','08:00',rows).error,'');
rows.push(event('2026-12-01','08:00','In'));
assert.equal(verdict('Out','2026-12-01','18:00',rows).error,'');
assert.equal(verdict('Lunch Out','2026-12-01','12:00',rows).code,'DUPLICATE_CLOCK_TYPE','calendar key conflict stays blocked');
rows.push(event('01/12/2026','18:00','Out'));
assert.equal(daily('2026-12-01',rows).shiftVariant,'NORMAL');
assert.equal(daily('2026-12-01',rows).durationMinutes,600);
assert.equal(daily('2026-11-30',rows).durationMinutes,555);
assert.equal(verdict('Overnight Out','2026-12-01','18:01',rows).code,'DUPLICATE_CLOCK_TYPE');
const missingPair=[event('30/11/2026','20:00','In')];
assert.match(verdict('Lunch In','2026-12-01','01:00',missingPair).error,/No Lunch Out/);
assert.match(verdict('Extra In','2026-12-01','05:55',missingPair).error,/No Extra Out/);
assert.match(verdict('Outstation In','2026-12-01','05:55',missingPair).error,/No Outstation Out/);
assert.equal(context('2026-12-01','05:00',missingPair).missingIn,false);
assert.equal(context('2026-12-01','05:00',missingPair).overnightOutAllowed,true);
assert.equal(context('2026-12-01','05:00',missingPair).missingOut,true);
assert.match(verdict('Out','2026-12-01','06:00',missingPair).error,/Overnight Out/);
assert.equal(verdict('Overnight Out','2026-12-01','13:30',missingPair).error,'');
assert.equal(daily('2026-11-30',[...missingPair,event('1/12/2026','13:30','Overnight Out')]).clockOut,'13:30:00','explicit permitted late close must appear in report');
assert.match(verdict('Overnight Out','2026-12-02','06:00',missingPair).error,/No valid Night Shift/);
assert.match(verdict('Overnight Out','2026-12-01','10:00',[...missingPair,event('1/12/2026','08:00','In')]).error,/No valid Night Shift/);
const legacy=[...missingPair,event('01/12/2026','8:01 AM','Out')];
assert.match(verdict('Overnight Out','2026-12-01','08:05',legacy).error,/already been closed/);
assert.equal(daily('2026-11-30',legacy).clockOutType,'Out');
assert.equal(context('2026-12-01','09:00',legacy).missingOut,false);
assert.equal(context('2026-12-01','05:00',legacy).missingOut,true,'future closing event is not yet effective');
assert.equal(daily('2026-11-30',[...legacy,event('1/12/2026','08:05','Overnight Out')]).eventCount,2);
const dates=[['2026-11-20','2026-11-21'],['2026-11-21','2026-11-22'],['2026-11-29','2026-11-30'],['2026-12-02','2026-12-03']];
for(const [start,end] of dates){
  const r=[event(start,'19:46','In')];
  assert.equal(verdict('Overnight Out',end,'08:00',r).error,'');
  assert.equal(context(end,'07:00',r).missingOut,true);
  r.push(event(end,'08:00','Overnight Out'));
  assert.equal(daily(start,r).shiftVariant,'NIGHT');
  assert.equal(daily(start,r).clockOut,'08:00:00');
  assert.equal(context(end,'09:00',r).missingOut,false);
}
const normal=[event('27/11/2026','08:00','In'),event('27/11/2026','18:00','Out')];
assert.equal(daily('2026-11-27',normal).durationMinutes,600);
assert.equal(context('2026-11-30','20:00',normal).missingOut,false);
assert.equal(verdict('In','2026-11-30','20:00',normal).error,'');
assert.equal(daily('2026-11-30',[...normal,event('30/11/2026','20:00','In')]).shiftVariant,'NIGHT');
assert.equal(context('2026-11-30','08:00',[]).missingOut,false,'legacy no attendance does not imply missing Out');
assert.equal(context('2026-11-30','08:00',[event('29/11/2026','20:00','In')]).missingOut,true,'actual Sunday night cannot be ignored');
const newcomer={...staff,'Join Date':'1/12/2026'};
assert.equal(context('2026-12-01','08:00',[],newcomer).missingOut,false);
assert.equal(verdict('In','2026-11-30','08:00',[],newcomer).code,'BEFORE_JOIN_DATE');
assert.match(verdict('Overnight Out','2026-12-01','06:00',missingPair,newcomer).error,/No valid Night Shift/);
assert.equal(lateForIn(staff,event('29/11/2026','20:00:01','In'),assignments,rules).lateMinutes,0);
assert.equal(lateForIn(staff,event('29/11/2026','19:48','In'),assignments,rules).lateMinutes,0);
assert.equal(lateForIn(staff,event('30/11/2026','07:08','In'),assignments,rules).lateMinutes,8);
// Read-only production reference pattern, identifiers anonymized. No source writes.
// Observed 21 Nov 19:46 In / 22 Nov 00:01 Lunch Out / 00:56 Lunch In / 08:01 Out.
const reference=[event('21/11/2026','19:46','In'),event('22/11/2026','00:01','Lunch Out'),event('22/11/2026','00:56','Lunch In'),event('22/11/2026','08:01','Out')];
assert.equal(daily('2026-11-21',reference).durationMinutes,680);
assert.equal(daily('2026-11-21',reference).clockOutType,'Out');
const unfinished=[event('27/11/2026','19:44','In'),event('28/11/2026','01:04','Lunch Out'),event('1/12/2026','07:39','In')];
assert.equal(daily('2026-11-27',unfinished).status,'Missing Out');
assert.equal(daily('2026-12-01',unfinished).clockIn,'07:39:00');
assert.equal(context('2026-12-01','07:38',unfinished).missingOut,true);
assert.equal(pairShifts(eventsForStaff(unfinished,staff)).shifts[0].out,null);
console.log('Dynamic Shift, legacy pairing, durations, transitions, weekend/PH, Join Date and key guards PASS');

assert.equal(verdict('Lunch Out','2026-12-01','01:00',[...missingPair,event('1/12/2026','invalid-time','Lunch Out')]).code,'DUPLICATE_CLOCK_TYPE','malformed time cannot bypass existing calendar key');
assert.equal(daily('2026-12-01',[event('1/12/2026','06:00','Overnight Out')]).status,'Missing In','orphan closing record remains visible');
assert.equal(context('2026-12-01','09:00',legacy).missingIn,true,'closed previous shift is not a new open shift');
console.log('Invalid historical time duplicate and orphan guards PASS');

assert.equal(context('2026-12-01','09:00',legacy).overnightInPresent,true,'existing overnight In remains identifiable after closing');
assert.equal(context('2026-12-01','09:00',[]).overnightInPresent,false);


// Default shift transition: finish the previous night on Friday, rest Saturday,
// resume a new independently classified shift on Sunday (no same-day overlap).
const restGap=[event('26/11/2026','19:45','In'),event('27/11/2026','06:00','Overnight Out')];
assert.equal(context('2026-11-29','08:00',restGap).missingOut,false,'27 Nov closing satisfies previous scheduled attendance; 29 Nov In may proceed');
assert.equal(context('2026-11-29','08:00',restGap).previousWorkDate,'2026-11-26');
assert.equal(verdict('In','2026-11-29','08:00',restGap).error,'');
assert.equal(daily('2026-11-27',restGap).status,'Overnight Continuation');
assert.equal(daily('2026-11-27',restGap).eventCount,0,'closing remains grouped under original In date');
assert.equal(daily('2026-11-26',restGap).clockOut,'06:00:00');
assert.equal(context('2026-11-29','08:00',[restGap[0]]).missingOut,true,'missing actual closure is not excused by rest day');
const resumed=[...restGap,event('29/11/2026','08:00','In'),event('29/11/2026','18:00','Out')];
assert.equal(daily('2026-11-29',resumed).shiftVariant,'NORMAL');
assert.equal(daily('2026-11-29',resumed).durationMinutes,600);
assert.equal(context('2026-11-30','08:00',resumed).missingOut,false);
const liveRows=[event('26/11/2026','19:45','In'),event('27/11/2026','01:00','Lunch Out'),event('27/11/2026','01:30','Lunch In'),event('27/11/2026','06:00','Overnight Out')];
const liveAt=asOfTime=>buildDailyAttendance({dateYmd:'2026-11-27',staffRows:[staff],clockRows:liveRows,scheduleAssignments:assignments,scheduleRules:rules,dateDimRows:dims,asOfTime});
assert.equal(liveAt('00:59').currentWorkingItems[0].currentStatus,'In Time');
assert.equal(liveAt('01:10').currentWorkingItems[0].currentStatus,'Lunch Time');
assert.equal(liveAt('01:40').currentWorkingItems[0].currentStatus,'Back from Lunch');
assert.equal(liveAt('01:40').currentWorkingItems[0].shiftDate,'2026-11-26');
assert.equal(liveAt('06:01').currentWorkingItems.length,0);
console.log('27 Nov Overnight Out -> 29 Nov In and overnight live attendance PASS');

assert.equal(daily('2026-11-29',resumed).actualOTMinutes,600);assert.equal(daily('2026-11-28',[]).status,'Rest Day');
console.log('Weekend: rest day, actual clock shift preserved, full net duration as OT PASS');
