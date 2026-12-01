const assert=require('assert');
const {buildDailyAttendance,findPreviousScheduledWorkDate,isAutoNightShift,isMissingOutFromPrevious,normalizeJoinDate,isBeforeJoinDate}=require('../src/attendance');
const out=buildDailyAttendance({
 dateYmd:'2026-11-24',
 staffRows:[{Key:'TBH1','Staff Name':'Test','Department1':'PROD',Department:'OPERATOR',Status:'Active'}],
 clockRows:[{Date:'24/11/2026',Time:'08:07:00','Staff Name':'TBH1',Type:'In'},{Date:'24/11/2026',Time:'18:01:00','Staff Name':'TBH1',Type:'Out'}],
 scheduleAssignments:[{'Staff Code':'TBH1','Schedule ID':'PROD_STD','Shift Variant':'NORMAL','Effective From':'2026-01-01',Active:'TRUE',Priority:'10'}],
 scheduleRules:[{'Schedule ID':'PROD_STD','Schedule Name':'Production Standard','Shift Variant':'NORMAL','Day Rule':'MON-FRI','Start Time':'08:00','End Time':'18:00',Active:'TRUE'}],
 dateDimRows:[{Date:'24/11/2026',Day:'WD'}]
});
assert.equal(out.items[0].status,'Late');
assert.equal(out.items[0].lateMinutes,7);
assert.equal(out.kpi.late,1);
console.log('attendance tests PASS');

const staff={Key:'TBH1','Staff Name':'Test','Department1':'PROD',Department:'OPERATOR',Status:'Active'};
const assignments=[{'Staff Code':'TBH1','Schedule ID':'PROD_STD','Shift Variant':'NORMAL','Effective From':'2026-01-01',Active:'TRUE',Priority:'10'}];
const rules=[{'Schedule ID':'PROD_STD','Schedule Name':'Production Standard','Shift Variant':'NORMAL','Day Rule':'MON-FRI','Start Time':'08:00','End Time':'18:00',Active:'TRUE'}];
assert.equal(findPreviousScheduledWorkDate({
 dateYmd:'2026-11-30',staff,assignments,rules,
 dateDimRows:[
  {Date:'27/11/2026',Day:'WD'},{Date:'28/11/2026',Day:'WD'},{Date:'29/11/2026',Day:'SUN'},{Date:'30/11/2026',Day:'WD'}
 ]
}),'2026-11-27');
assert.equal(findPreviousScheduledWorkDate({
 dateYmd:'2026-12-01',staff,assignments,rules,
 dateDimRows:[
  {Date:'27/11/2026',Day:'WD'},{Date:'28/11/2026',Day:'WD'},{Date:'29/11/2026',Day:'SUN'},{Date:'30/11/2026',Day:'PH'},{Date:'1/12/2026',Day:'WD'}
 ]
}),'2026-11-27');
console.log('previous scheduled work date tests PASS');

assert.equal(isAutoNightShift('2026-11-23','18:00:00'),false);
assert.equal(isAutoNightShift('2026-11-23','18:01:00'),true);
assert.equal(isAutoNightShift('2026-11-28','19:00:00'),false);

const nightBase={
  dateYmd:'2026-11-23',
  staffRows:[{Key:'TBH1','Staff Name':'Night Test','Department1':'PROD',Department:'OPERATOR',Status:'Active'}],
  scheduleAssignments:[{'Staff Code':'TBH1','Schedule ID':'PROD_STD','Shift Variant':'NORMAL','Effective From':'2026-01-01',Active:'TRUE',Priority:'10'}],
  scheduleRules:[
    {'Schedule ID':'PROD_STD','Schedule Name':'Production Standard','Shift Variant':'NORMAL','Day Rule':'MON-FRI','Start Time':'08:00','End Time':'18:00',Active:'TRUE'},
    {'Schedule ID':'PROD_STD','Schedule Name':'Production Standard','Shift Variant':'NIGHT','Day Rule':'MON-FRI','Start Time':'20:00','End Time':'06:00','Ends Next Day':'TRUE',Active:'TRUE'}
  ],
  dateDimRows:[{Date:'23/11/2026',Day:'WD'},{Date:'24/11/2026',Day:'WD'}]
};

const nightOnTime=buildDailyAttendance({
  ...nightBase,
  clockRows:[
    {Date:'23/11/2026',Time:'19:30:00','Staff Name':'TBH1',Type:'In'},
    {Date:'24/11/2026',Time:'06:00:00','Staff Name':'TBH1',Type:'Overnight Out'}
  ]
});
assert.equal(nightOnTime.items[0].isNightShift,true);
assert.equal(nightOnTime.items[0].schedule,'Working Hour Night Shift');
assert.equal(nightOnTime.items[0].scheduledStart,'20:00');
assert.equal(nightOnTime.items[0].scheduledEnd,'06:00');
assert.equal(nightOnTime.items[0].clockOut,'06:00:00');
assert.equal(nightOnTime.items[0].clockOutType,'Overnight Out');
assert.equal(nightOnTime.items[0].lateMinutes,0);
assert.equal(nightOnTime.items[0].status,'Complete');

const nightLate=buildDailyAttendance({
  ...nightBase,
  clockRows:[
    {Date:'23/11/2026',Time:'20:15:00','Staff Name':'TBH1',Type:'In'},
    {Date:'24/11/2026',Time:'06:10:00','Staff Name':'TBH1',Type:'Overnight Out'}
  ]
});
assert.equal(nightLate.items[0].lateMinutes,15);
assert.equal(nightLate.items[0].status,'Late');

const nightCrossDay=buildDailyAttendance({
  ...nightBase,
  clockRows:[
    {Date:'23/11/2026',Time:'20:00:00','Staff Name':'TBH1',Type:'In'},
    {Date:'24/11/2026',Time:'01:00:00','Staff Name':'TBH1',Type:'Lunch Out'},
    {Date:'24/11/2026',Time:'01:30:00','Staff Name':'TBH1',Type:'Lunch In'},
    {Date:'24/11/2026',Time:'06:05:00','Staff Name':'TBH1',Type:'Out'}
  ]
});
assert.equal(nightCrossDay.items[0].lunchOut,'01:00:00');
assert.equal(nightCrossDay.items[0].clockInDate,'23/11/2026');
assert.equal(nightCrossDay.items[0].lunchOutDate,'24/11/2026');
assert.equal(nightCrossDay.items[0].lunchInDate,'24/11/2026');
assert.equal(nightCrossDay.items[0].lunchIn,'01:30:00');
assert.equal(nightCrossDay.items[0].clockOut,'06:05:00');
assert.equal(nightCrossDay.items[0].clockOutType,'Out');
assert.equal(nightCrossDay.items[0].clockOutDate,'24/11/2026');
assert.equal(nightCrossDay.items[0].status,'Complete');
assert.equal(nightCrossDay.items[0].eventCount,4);

const nightIgnoresNextEveningOut=buildDailyAttendance({
  ...nightBase,
  clockRows:[
    {Date:'23/11/2026',Time:'20:00:00','Staff Name':'TBH1',Type:'In'},
    {Date:'24/11/2026',Time:'06:00:00','Staff Name':'TBH1',Type:'Overnight Out'},
    {Date:'24/11/2026',Time:'18:00:00','Staff Name':'TBH1',Type:'Out'}
  ]
});
assert.equal(nightIgnoresNextEveningOut.items[0].clockOut,'06:00:00');
assert.equal(nightIgnoresNextEveningOut.items[0].clockOutType,'Overnight Out');

console.log('night shift tests PASS');


const techmanLikeStaff={Key:'TECHMAN','Staff Name':'Techman','Department1':'IT',Status:'Active'};
const defaultNormalWorkday=findPreviousScheduledWorkDate({
  dateYmd:'2026-11-25',
  staff:techmanLikeStaff,
  assignments:[],
  rules:[],
  dateDimRows:[
    {Date:'24/11/2026',Day:'TUE'},
    {Date:'25/11/2026',Day:'WED'}
  ]
});
assert.equal(defaultNormalWorkday,'2026-11-24','active unassigned staff must still have a normal Mon-Fri workday');
assert.equal(isMissingOutFromPrevious({clockIn:'08:00:00',clockOut:''}),true,'normal workday In without Out must be Missing Out');
assert.equal(isMissingOutFromPrevious({clockIn:'08:00:00',clockOut:'17:45:00'}),false,'normal workday with Out must not be Missing Out');
assert.equal(isMissingOutFromPrevious({clockIn:'',clockOut:''}),true,'normal workday without In and Out still requires Out; In must be corrected first');
console.log('missing out condition tests PASS');


const saturdayAssignedStaff={Key:'SAT1','Staff Name':'Saturday Staff','Department1':'OPS',Status:'Active'};
const saturdayAssignments=[{'Staff Code':'SAT1','Schedule ID':'SAT_STD','Shift Variant':'NORMAL','Effective From':'2026-01-01',Active:'TRUE',Priority:'10'}];
const saturdayRules=[
  {'Schedule ID':'SAT_STD','Schedule Name':'Saturday Ops','Shift Variant':'NORMAL','Day Rule':'SAT','Start Time':'08:00','End Time':'16:30',Active:'TRUE'}
];
assert.equal(findPreviousScheduledWorkDate({
  dateYmd:'2026-11-30',
  staff:saturdayAssignedStaff,
  assignments:saturdayAssignments,
  rules:saturdayRules,
  dateDimRows:[
    {Date:'28/11/2026',Day:'SAT'},
    {Date:'29/11/2026',Day:'SUN'},
    {Date:'30/11/2026',Day:'MON'}
  ]
}),'2026-11-28','explicit Saturday schedule must override Mon-Fri fallback');
console.log('schedule-driven previous workday tests PASS');

 
// Join Date regression: previous scheduled day can never precede employment.
const joinStaff={...staff,'Join Date':'1/12/2026'};
const previousForJoin=(dateYmd,s=joinStaff,dateDimRows=[])=>findPreviousScheduledWorkDate({dateYmd,staff:s,assignments,rules,dateDimRows});
assert.equal(normalizeJoinDate('1/12/2026'),'2026-12-01');
assert.equal(normalizeJoinDate('01/12/2026'),'2026-12-01');
assert.equal(normalizeJoinDate('2026-12-01'),'2026-12-01');
assert.equal(normalizeJoinDate('31/02/2026'),'');
assert.equal(normalizeJoinDate(''),'');
assert.equal(isBeforeJoinDate(joinStaff,'2026-11-30'),true);
assert.equal(isBeforeJoinDate(joinStaff,'2026-12-01'),false);
assert.equal(previousForJoin('2026-12-01'),'','first day must not have a previous workday');
assert.equal(previousForJoin('2026-12-02'),'2026-12-01','second day restores previous workday check');
assert.equal(previousForJoin('2026-11-30'),'','future join date must not have previous workday');
assert.equal(previousForJoin('2026-11-30',{...staff,'Join Date':'29/11/2026'}),'','weekend join must not look back to pre-employment Friday');
assert.equal(previousForJoin('2026-12-02',joinStaff,[{Date:'01/12/2026',Day:'PH'}]),'','holiday join must not look back before employment');
assert.equal(previousForJoin('2026-12-01',{...staff,'Join Date':''}),'2026-11-30','missing join date preserves legacy rule');
assert.equal(previousForJoin('2026-12-01',{...staff,'Join Date':'invalid'}),'2026-11-30','invalid join date preserves legacy rule');
const joinDaily=(dateYmd,clockRows=[])=>buildDailyAttendance({dateYmd,staffRows:[joinStaff],clockRows,scheduleAssignments:assignments,scheduleRules:rules,dateDimRows:[]});
assert.equal(joinDaily('2026-11-30').items.length,0,'pre-join staff excluded from historical attendance');
assert.equal(joinDaily('2026-11-30').kpi.absent,0);
assert.equal(joinDaily('2026-12-01').items[0].status,'Absent','join day has normal attendance rules');
assert.equal(joinDaily('2026-12-01',[{Date:'01/12/2026',Time:'08:00:00','Staff Name':'TBH1',Type:'In'}]).items[0].status,'Missing Out');
assert.equal(joinDaily('2026-12-01',[{Date:'01/12/2026',Time:'20:00:00','Staff Name':'TBH1',Type:'In'},{Date:'02/12/2026',Time:'06:00:00','Staff Name':'TBH1',Type:'Overnight Out'}]).items[0].status,'Complete');
console.log('Join Date attendance regression tests PASS');

const {canViewStaff,canUseApproval,canApproveDepartment}=require('../src/access');
const topUser={permission:'TOP',staffCode:'T',department:'Admin'};
const hodUser={permission:'HOD',staffCode:'H',department:'Production'};
const staffUserScope={permission:'STAFF',staffCode:'S',department:'Production'};
const staffScopeRows=[{Key:'T',Department1:'Admin'},{Key:'H',Department1:'Production'},{Key:'S',Department1:' production '},{Key:'X',Department1:'Sales'},{Key:'B',Department1:''}];
assert.equal(staffScopeRows.filter(s=>canViewStaff(topUser,s)).length,5);
assert.deepEqual(staffScopeRows.filter(s=>canViewStaff(hodUser,s)).map(s=>s.Key),['H','S']);
assert.deepEqual(staffScopeRows.filter(s=>canViewStaff(staffUserScope,s)).map(s=>s.Key),['S']);
assert.equal(canViewStaff({...hodUser,department:''},staffScopeRows[4]),false);
assert.equal(canViewStaff({permission:'UNKNOWN'},staffScopeRows[0]),false);
assert.equal(canUseApproval(topUser),true);
assert.equal(canUseApproval(hodUser),true);
assert.equal(canUseApproval(staffUserScope),false);
assert.equal(canApproveDepartment(hodUser,'Production'),true);
assert.equal(canApproveDepartment(hodUser,'Sales'),false);
assert.equal(canApproveDepartment(staffUserScope,'Production'),false);
assert.equal(canApproveDepartment(topUser,'Sales'),true);
assert.equal(canApproveDepartment({...hodUser,department:''},''),false);
console.log('Department and staff permission tests PASS');
