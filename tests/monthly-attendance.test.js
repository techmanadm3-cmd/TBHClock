const assert=require('assert/strict');
const {monthBounds,visibleStaff,buildMonthlyAttendance,localPhotoName,buildClockEvidenceIndex,clockEvidence}=require('../src/monthlyAttendance');
const staff={Key:'A','Staff Name':'Alice',Department1:'PROD',Status:'Active','Join Date':'01/11/2026'},other={Key:'B','Staff Name':'Bob',Department1:'ADM',Status:'Active'};
const staffRows=[staff,other];
assert.deepEqual(visibleStaff({permission:'STAFF',staffCode:'A'},staffRows),[staff]);
assert.deepEqual(visibleStaff({permission:'HOD',department:'PROD'},staffRows),[staff]);
assert.equal(visibleStaff({permission:'TOP'},staffRows).length,2);
assert.equal(monthBounds('2026-13','2026-12-07'),null);
assert.equal(monthBounds('2027-01','2026-12-07'),null);
assert.equal(monthBounds('2028-02','2028-03-01').last,'2028-02-29');
const event=(Date,Time,Type,extra={})=>({Date,Time,Type,'Staff Name':'A',...extra});
const clockRows=[event('30/11/2026','20:00','In'),event('01/12/2026','06:00','Overnight Out'),event('02/12/2026','08:00','In',{Remarks:'test','Clock Image':'clock-images/a.jpg'}),event('02/12/2026','18:00','Out'),event('04/12/2026','20:00','In'),event('05/12/2026','00:00','Lunch Out'),event('05/12/2026','01:00','Lunch In'),event('05/12/2026','06:00','Overnight Out'),event('07/12/2026','08:00','In'),{...event('02/12/2026','08:00','In',{Remarks:'other staff'}),'Staff Name':'B'}];
const leaveRows=[{'Staff Name':'Alice','Start date':'03/12/2026','End date':'03/12/2026','Leave Type':'Annual Leave','Full/Half Day':'Full Day',Approval:'Approved'}];
const rows=buildMonthlyAttendance({month:'2026-12',current:{date:'2026-12-07',time:'14:00:00'},staff,staffRows,clockRows,leaveRows});
assert.equal(rows.length,7);
assert.equal(rows[0].status,'Overnight Continuation');
assert.equal(rows[1].durationMinutes,600);
assert.equal(rows[1].events[0].remarks,'test');
assert.equal(rows[1].events[0].photo,'a.jpg');
assert.equal(rows[2].status,'Approved Leave');
assert.equal(rows[3].shift,'Night');
assert.equal(rows[3].durationMinutes,540);
assert.equal(rows[3].clockOutDate,'05/12/2026');
assert.equal(rows[3].events.length,4);
assert.equal(rows[4].status,'Overnight Continuation');
assert.equal(rows[6].status,'In Progress');
assert.equal(localPhotoName({'Clock Image':'clock-images/../secret.jpg'}),'');
const lastMonth=buildMonthlyAttendance({month:'2026-11',current:{date:'2026-12-07',time:'14:00:00'},staff,staffRows,clockRows,leaveRows});
assert.equal(lastMonth.at(-1).clockOutDate,'01/12/2026');
assert.equal(lastMonth.at(-1).durationMinutes,600);
const fs=require('fs');
const app=fs.readFileSync('public/app.js','utf8'),html=fs.readFileSync('public/index.html','utf8'),server=fs.readFileSync('server.js','utf8');
assert(html.includes('data-report-panel="attendance"')&&html.includes('id="attendanceMonth"')&&html.includes('id="attendanceStaff"'));
assert(app.includes("String(currentUser?.permission||'').toUpperCase()==='STAFF'")&&app.includes("seq!==reportRequestSeq||reportPanel!=='attendance'"));
assert(server.includes('visibleStaff(user,staffRows)')&&server.includes('localPhotoName(r)===name'));
console.log('Monthly Attendance: permissions, month boundaries, overnight, duration, leave, current day, scoped photo and UI guards PASS');

const evidenceRows=[
 {...event('04/12/2026','20:00','In'),'Clock Image':'clock-images/in-a.jpg'},
 {...event('05/12/2026','00:00','Lunch Out'),'Clock Image':'clock-images/lunch-a.jpg'},
 {...event('05/12/2026','06:00','Overnight Out'),'Clock Image':'clock-images/out-a.jpg'},
 {...event('04/12/2026','20:00','In'),'Staff Name':'B','Clock Image':'clock-images/in-b.jpg'},
];
const scoped=buildClockEvidenceIndex(evidenceRows,new Set(['A']));
const both=buildClockEvidenceIndex(evidenceRows,new Set(['A','B']));
const startEvent={date:'04/12/2026',type:'In',time:'20:00:00'};
const outEvent={date:'05/12/2026',type:'Overnight Out',time:'06:00:00'};
assert.equal(localPhotoName(clockEvidence(scoped,'A',startEvent)),'in-a.jpg');
assert.equal(localPhotoName(clockEvidence(scoped,'A',outEvent)),'out-a.jpg');
assert.equal(localPhotoName(clockEvidence(scoped,'B',startEvent)),'');
assert.equal(localPhotoName(clockEvidence(both,'B',startEvent)),'in-b.jpg');
assert.equal(localPhotoName(clockEvidence(scoped,'A',{...outEvent,date:'04/12/2026'})),'');
assert.equal(localPhotoName(clockEvidence(scoped,'A',{...outEvent,time:'06:01:00'})),'');
const ambiguous=buildClockEvidenceIndex([...evidenceRows,{...evidenceRows[0],'Clock Image':'clock-images/other.jpg'}]);
assert.equal(localPhotoName(clockEvidence(ambiguous,'A',startEvent)),'');
assert.equal(localPhotoName(clockEvidence(ambiguous,'B',startEvent)),'in-b.jpg');
assert(server.includes('const evidence=buildClockEvidenceIndex(clockRows,visibleKeys)'));
assert(server.includes('photo:localPhotoName(clockEvidence(evidence,x.staffCode,event))'));
assert(app.includes("bindClockEvidencePhotos(events,x.staffCode,'working')"));
assert(app.includes("bindClockEvidencePhotos(row.events,staff.staffCode,'attendance')"));
assert(app.includes("currentUser===identity&&previewEmail===preview"));
assert(app.includes("if(!isCurrent())return;"));
assert(app.includes('No clock photo'));
console.log('Working Hours photos: event-level identity, cross-midnight evidence, duplicate and scope isolation, shared secure photo viewer PASS');

// Multi-date half-day requests only mark the correct eligible boundary.
for(const portion of ['Half Day AM','Half Day PM']){
 const request={...leaveRows[0],'Start date':'11/12/2026','End date':'15/12/2026','Full/Half Day':portion};
 const report=buildMonthlyAttendance({month:'2026-12',current:{date:'2026-12-16',time:'14:00:00'},staff,staffRows,clockRows:[],leaveRows:[request],dateDimRows:[{Date:'14/12/2026',Day:'PH',PH:'Test holiday'}]});
 const get=d=>report.find(r=>r.date===d);
 assert.equal(get('2026-12-11').status,portion==='Half Day PM'?'Half-day Leave / No Clock':'Approved Leave');
 assert.equal(get('2026-12-15').status,portion==='Half Day AM'?'Half-day Leave / No Clock':'Approved Leave');
 assert.equal(get(portion==='Half Day PM'?'2026-12-11':'2026-12-15').leave,'Annual Leave ('+portion+')');
 for(const date of ['2026-12-12','2026-12-13','2026-12-14'])assert.equal(get(date).leave,'');
}
console.log('Monthly attendance: multi-day AM/PM allocation across weekend and PH PASS');
