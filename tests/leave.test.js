const assert=require('assert/strict'),fs=require('fs');
const {itStaff,activeLeaveStaff,leaveTypes,leaveLevel,workingLeaveDays,isCalendarLeave,countLeaveDays,validateLeave,attachmentBytes,leaveRow,validHeaders,LEAVE_HEADERS}=require('../src/leave');
const staff={Key:'IT1',Status:'Active',Department1:'IT','Staff Name':'IT Staff','Join Date':'01/01/2025'};
const user={staffCode:'IT1',email:'it@example.test',permission:'STAFF'};
assert.equal(itStaff(user,[staff]),staff);
assert.equal(itStaff({...user,permission:'TOP'},[{...staff,Department1:'HR'}]),null);
assert.equal(itStaff({...user,public:true},[staff]),null);
assert.equal(itStaff(user,[{...staff,Status:'Inactive'}]),null);
assert.equal(itStaff(user,[staff,staff]),null);
const types=leaveTypes([{'Leave Type':'Annual Leave',Document:'N'},{'Leave Type':'Sick Leave',Document:'Y'}]);
const body={requestId:'L-'+'a'.repeat(32),type:'Annual Leave',start:'2026-12-07',end:'2026-12-08',level:'Normal',portion:'Full Day',days:2,broughtForward:'N',reason:'=1+1',attachments:[]};
const v=validateLeave(body,staff,types);
assert.throws(()=>validateLeave({...body,type:'Sick Leave'},staff,types),/document/);
assert.throws(()=>validateLeave({...body,days:3},staff,types),/match the selected dates/);
assert.throws(()=>validateLeave({...body,portion:'Half Day'},staff,types),/Half Day/);
assert.throws(()=>validateLeave({...body,start:'2024-01-01'},staff,types),/Join Date/);
for(const portion of ['Half Day AM','Half Day PM']){
  assert.equal(validateLeave({...body,end:body.start,portion,days:.5},staff,types).days,.5);
  const half=validateLeave({...body,portion,days:1.5},staff,types);
  assert.equal(half.days,1.5);
  assert.equal(leaveRow(half,staff,user,[])[6],portion);
  assert.equal(leaveRow(half,staff,user,[])[7],1.5);
  assert.throws(()=>validateLeave({...body,portion,days:2},staff,types),/match the selected dates/);
}
assert.throws(()=>validateLeave({...body,portion:'',days:2},staff,types),/Half Day/);
assert.throws(()=>attachmentBytes('data:application/pdf;base64,YWJj'),/content/);
assert.equal(attachmentBytes('data:application/pdf;base64,'+Buffer.from('%PDF-1.4').toString('base64')).ext,'pdf');
const row=leaveRow(v,staff,user,[],new Date('2026-12-07T04:00:00Z'));
assert.equal(row.length,24);assert.equal(row[1],46363);assert.equal(row[3],46363);assert.equal(row[4],46364);assert.equal(row[8],'=1+1');assert.equal(row[11],'Pending');assert.equal(row[14],staff.Key);assert.equal(row[20],user.email);assert.equal(row[22],staff['Staff Name']);assert.deepEqual(row.slice(15,20),['','N','','','']);
assert.equal(leaveRow(validateLeave({...body,broughtForward:'Y'},staff,types),staff,user,[])[16],'Y');
for(const bad of [undefined,null,'Yes','No','X',true])assert.throws(()=>validateLeave({...body,broughtForward:bad},staff,types),/Brought Forward/);
assert(validHeaders(LEAVE_HEADERS));assert(!validHeaders(LEAVE_HEADERS.slice().reverse()));
const s=fs.readFileSync('server.js','utf8'),a=fs.readFileSync('public/app.js','utf8'),h=fs.readFileSync('public/index.html','utf8');
assert(s.includes("activeLeaveStaff(user,rowsToObjects(await sheets.get('Staff!A:AI')))"));
assert(s.includes("department:String(staff.Department1||'').trim()"));
for(const department of ['HR','PROD','ACCOUNT','ADM','MANAGEMENT','IT']){
  const target={...staff,Department1:department};
  assert.equal(activeLeaveStaff(user,[target]),target);
}
assert.equal(activeLeaveStaff({...user,public:true},[staff]),null);
assert.equal(activeLeaveStaff(user,[{...staff,Status:'Inactive'}]),null);
assert.equal(activeLeaveStaff(user,[staff,staff]),null);
assert(s.includes("user.canUseHR=AUTH_MODE==='sso'&&!!hrStaff(user,staffRows)"));
assert(s.includes("leaveRow(v,freshSelf,user,files,submittedAt,freshDims),'RAW'"));
assert(a.includes("view==='leave'&&!currentUser?.canUseLeave"));
assert(h.indexOf('data-view="leave"')>h.indexOf('data-view="clock"'));
console.log('All active staff Leave, validation, date serialization, attachment rules and row mapping PASS');

assert(h.includes('id="leaveBroughtForward"')&&h.includes('<option value="N" selected>No</option><option value="Y">Yes</option>'));
assert(a.includes("broughtForward:$('#leaveBroughtForward').value"));
assert(s.includes("[String(staff.Key||'').trim(),user.email].includes(existing[14])"));
console.log('Log By Staff ID and Brought Forward Y/N mapping PASS');

const pdf='data:application/pdf;base64,'+Buffer.from('%PDF-1.4').toString('base64');
assert.throws(()=>validateLeave({...body,type:'Sick Leave',attachments:[null,pdf]},staff,types),/Attachment-1/);
assert.equal(validateLeave({...body,type:'Sick Leave',attachments:[pdf,null]},staff,types).type,'Sick Leave');
assert.equal(validateLeave({...body,attachments:[null,pdf]},staff,types).type,'Annual Leave');
const secondOnly=leaveRow(v,staff,user,[null,'leave-attachments/second.pdf']);
assert.equal(secondOnly[9],'');assert.equal(secondOnly[10],'leave-attachments/second.pdf');
assert(a.includes("$('#leaveAttachment1').required=required"));
assert(s.includes("files[i]='leave-attachments/'+filename"));
console.log('Document Y requires Attachment-1, attachment positions preserved PASS');

assert.throws(()=>validateLeave({...body,days:1},staff,types),/match the selected dates/);
assert.throws(()=>validateLeave({...body,days:2.5},staff,types),/match the selected dates/);
assert.equal(validateLeave({...body,start:'2026-12-07',end:'2026-12-09',days:3},staff,types).days,3);
assert(h.includes('id="leaveDays" class="control readonly" type="number" min="0.5" step="0.5" readonly'));

const asOf=new Date('2026-12-08T01:00:00Z');
assert.equal(leaveLevel('2026-12-08',asOf),'Emergency');assert.equal(leaveLevel('2026-12-11',asOf),'Normal');assert.equal(leaveLevel('2026-12-14',asOf),'Normal');assert.equal(leaveLevel('2026-12-07',asOf),'Emergency');
assert.equal(leaveLevel('2026-12-11',new Date('2026-12-07T16:00:00Z')),'Normal');
assert.equal(leaveLevel('2026-12-10',asOf),'Emergency');
assert.equal(leaveLevel('2026-12-12',asOf),'Normal');assert.equal(leaveLevel('2026-12-13',asOf),'Normal');
const noticePH=[{Date:'10/12/2026',Day:'PH',PH:'Company holiday'}];
assert.equal(leaveLevel('2026-12-11',asOf,noticePH),'Emergency');
assert.equal(leaveLevel('2026-12-14',asOf,noticePH),'Normal');
assert.equal(validateLeave({...body,start:'2026-12-11',end:'2026-12-11',days:1,level:'Emergency'},staff,types,asOf).level,'Normal');
assert.equal(leaveRow(validateLeave({...body,start:'2026-12-11',end:'2026-12-11',days:1},staff,types,asOf),staff,user,[],asOf)[5],'Normal');
assert.equal(validateLeave({...body,level:'Normal'},staff,types,asOf).level,'Emergency');
assert.equal(leaveRow({...v,level:'Normal'},staff,user,[],asOf)[5],'Emergency');
assert(h.includes('id="leaveLevel" class="control readonly" readonly'));
console.log('Automatic leave level: Malaysia calendar dates, 3 working days is Normal, past dates, server enforcement PASS');

const {unpaidEligibility,checkUnpaid}=require('../src/entitlement');
const annual=available=>({type:'Annual Leave 年假',configured:true,available,bfAvailable:0});
assert.equal(unpaidEligibility([annual(0)]).allowed,true);
assert.equal(unpaidEligibility([annual(0.5)]).allowed,false);
assert.equal(unpaidEligibility([{...annual(0),bfAvailable:1}]).allowed,false);
assert.equal(unpaidEligibility([{...annual(0),configured:false}]).allowed,false);
assert.equal(unpaidEligibility([]).allowed,false);
const annualType={name:'Annual Leave 年假',entitlementRequired:true};
const unpaid={type:'Unpaid Leave 无薪假',start:'2026-12-08',end:'2026-12-08',broughtForward:'N'};
const zero=[{year:'2026',name:staff['Staff Name'],staffId:staff.Key,type:annualType.name,entitlement:0,bf:0}];
assert.doesNotThrow(()=>checkUnpaid(unpaid,[annualType],zero,[],staff,[staff]));
assert.throws(()=>checkUnpaid(unpaid,[annualType],[{...zero[0],entitlement:1}],[],staff,[staff]),/available Annual Leave/);
assert.throws(()=>checkUnpaid({...unpaid,broughtForward:'Y'},[annualType],zero,[],staff,[staff]),/cannot use BF/);
assert.throws(()=>checkUnpaid(unpaid,[annualType],[],[],staff,[staff]),/configured/);
console.log('Unpaid Leave: verified exhausted Annual Leave and BF, server-side gate PASS');

const weekendSpan={...body,start:'2026-12-11',end:'2026-12-14',days:2};
const ph=[{Date:'14/12/2026',Day:'PH',PH:'Test PH'},{Date:'13/12/2026',Day:'PH',PH:'Sunday PH'}];
assert.equal(workingLeaveDays(weekendSpan.start,weekendSpan.end),2);
assert.equal(workingLeaveDays(weekendSpan.start,weekendSpan.end,ph),1);
assert.equal(workingLeaveDays('2026-12-11','2026-12-24'),10);
assert.equal(validateLeave(weekendSpan,staff,types,asOf).days,2);
assert.equal(validateLeave({...weekendSpan,days:1},staff,types,asOf,ph).days,1);
assert.throws(()=>validateLeave({...weekendSpan,days:4},staff,types,asOf),/match the selected dates/);
for(const portion of ['Full Day','Half Day AM','Half Day PM']){
  assert.throws(()=>validateLeave({...body,start:'2026-12-12',end:'2026-12-12',portion,days:portion==='Full Day'?1:.5},staff,types,asOf),/at least one working day/);
  assert.throws(()=>validateLeave({...body,start:'2026-12-14',end:'2026-12-14',portion,days:portion==='Full Day'?1:.5},staff,types,asOf,ph),/at least one working day/);
}
assert.throws(()=>validateLeave({...body,start:'2026-12-12',end:'2026-12-13',days:0},staff,types,asOf),/at least one working day/);
assert.equal(leaveRow(validateLeave(weekendSpan,staff,types,asOf),staff,user,[],asOf)[7],2);
const vm=require('vm'),ui=vm.createContext({});
vm.runInContext(a.slice(a.indexOf('function countLeaveWorkingDays('),a.indexOf('function updateLeaveDays(){')),ui);
for(const date of ['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11','2026-12-12','2026-12-13','2026-12-14']){
  assert.equal(ui.calculateLeaveLevel(date,'2026-12-08',[]),leaveLevel(date,asOf));
  assert.equal(ui.calculateLeaveLevel(date,'2026-12-08',['2026-12-10']),leaveLevel(date,asOf,noticePH));
}
assert.equal(ui.calculateLeaveLevel('','2026-12-08',[]),'');
for(const [from,to,dates,dims] of [
 ['2026-12-11','2026-12-14',[],[]],['2026-12-11','2026-12-14',['2026-12-14','2026-12-13'],ph],
 ['2026-12-12','2026-12-13',[],[]],['2026-12-14','2026-12-14',['2026-12-14'],ph],
 ['2026-12-11','2026-12-24',['2026-12-14'],ph],['2026-12-31','2027-01-04',[],[]]
])assert.equal(ui.countLeaveWorkingDays(from,to,dates),workingLeaveDays(from,to,dims));
assert(s.includes('validateLeave(body,staff,types,new Date(),initialDims)'));
assert(s.includes('validateLeave(body,freshSelf,freshTypes,submittedAt,freshDims)'));
assert(h.includes('id="leaveDayHint"'));
console.log('Working leave days: Fri–Mon = 2, PH exclusion, zero-day rejection, frontend/backend parity PASS');

const {rowsToObjects,isExplicitNonWorkingDay,normalizeDate}=require('../src/attendance');
const crossYearDims=rowsToObjects([['Date','Daynum','Day','PH'],['31/12/2026','4','WD',''],['1/1/2027','5','PH','New Year'],['2/1/2027','6','WD',''],['3/1/2027','7','SUN',''],['4/1/2027','1','WD','']]);
const excluded=crossYearDims.filter(isExplicitNonWorkingDay).map(r=>normalizeDate(r.Date));
assert.deepEqual(excluded,['2027-01-01']);
assert.equal(workingLeaveDays('2026-12-31','2027-01-04',crossYearDims),2);
assert.equal(ui.countLeaveWorkingDays('2026-12-31','2027-01-04',excluded),2);
assert.equal(validateLeave({...body,start:'2026-12-31',end:'2027-01-04',days:2},staff,types,asOf,crossYearDims).days,2);
assert.throws(()=>validateLeave({...body,start:'2026-12-31',end:'2027-01-04',days:3},staff,types,asOf,crossYearDims),/match the selected dates/);
assert(s.includes("if(req.method==='GET'&&url.pathname==='/api/leave/calendar')"));
assert(/if\(req\.method==='GET'&&url\.pathname==='\/api\/leave\/form'\)\{\s*const dims=rowsToObjects\(await sheets\.get\('DateDim!A:D'\)\);/.test(s),'Leave form must read live full DateDim, independent of CRLF/LF');
assert(a.includes("api('/api/leave/calendar',{cache:'no-store'})"));
assert(a.includes("$('#leaveEnd').onchange=refreshLeaveCalendar;"));
assert(a.includes('!leaveCalendarLoading&&!leaveCalendarError'));
assert(require('../src/preview')&&fs.readFileSync('src/preview.js','utf8').includes("'/api/leave/calendar'"));
console.log('Live calendar: actual DateDim New Year 2027 format, cross-year PH excluded, fresh form and date-change refresh guards PASS');


const calendarTypes=leaveTypes([
 {'Leave Type':'Hospitalization Leave 住院假',Document:'Y',Entitlement:'Y'},
 {'Leave Type':'Maternity Leave 产假',Document:'Y',Entitlement:'Y'},
 {'Leave Type':'Paternity Leave 陪产假',Document:'Y',Entitlement:'Y'}
]);
for(const t of calendarTypes){
 const member={...staff,Gender:t.name.startsWith('Paternity')?'MALE':'FEMALE'};
 const attachment='data:application/pdf;base64,'+Buffer.from('%PDF-1.4').toString('base64');
 const req={...body,type:t.name,start:'2026-12-11',end:'2026-12-14',days:4,attachments:[attachment]};
 assert.equal(isCalendarLeave(t.name),true);
 assert.equal(countLeaveDays(t.name,req.start,req.end,ph),4);
 assert.equal(ui.countLeaveDays(t.name,req.start,req.end,['2026-12-14','2026-12-13']),4);
 const result=validateLeave(req,member,calendarTypes,asOf,ph);
 assert.equal(result.days,4);
 assert.equal(leaveRow(result,member,user,[],asOf,ph)[7],4);
 assert.throws(()=>validateLeave({...req,days:2},member,calendarTypes,asOf,ph),/match the selected dates/);
 assert.equal(validateLeave({...req,start:'2026-12-12',end:'2026-12-13',days:2},member,calendarTypes,asOf,ph).days,2);
 assert.equal(validateLeave({...req,start:'2026-12-14',end:'2026-12-14',days:1},member,calendarTypes,asOf,ph).days,1);
 for(const portion of ['Half Day AM','Half Day PM']){
  assert.equal(validateLeave({...req,start:'2026-12-13',end:'2026-12-13',portion,days:.5},member,calendarTypes,asOf,ph).days,.5);
  assert.equal(validateLeave({...req,portion,days:3.5},member,calendarTypes,asOf,ph).days,3.5);
 }
 assert.equal(countLeaveDays(t.name,'2026-12-31','2027-01-04',crossYearDims),5);
 assert.equal(ui.countLeaveDays(t.name,'2026-12-31','2027-01-04',excluded),5);
 const {checkBalance}=require('../src/entitlement');
 const allowance=[{year:'2026',name:member['Staff Name'],staffId:member.Key,type:t.name,entitlement:4,bf:0}];
 assert.doesNotThrow(()=>checkBalance(result,t,allowance,[],member,[member],'2026'));
 assert.throws(()=>checkBalance(result,t,[{...allowance[0],entitlement:3}],[],member,[member],'2026'),/Insufficient leave balance/);
}
for(const type of ['Annual Leave 年假','Sick Leave 病假','Compassionate Leave 丧假','Marriage Leave 婚假','Unpaid Leave 无薪假','Advance Leave 预支年假']){
 assert.equal(isCalendarLeave(type),false);
 assert.equal(countLeaveDays(type,'2026-12-11','2026-12-14',ph),1);
 assert.equal(ui.countLeaveDays(type,'2026-12-11','2026-12-14',['2026-12-14','2026-12-13']),1);
}
assert(a.includes("const span=valid?countLeaveDays(type,a,b,leaveFormData?.nonWorkingDates||[]):0;"));
assert(/function updateLeaveDocument\(\)\{[\s\S]*?updateLeaveDays\(\);\s*\}/.test(a));
console.log('Calendar leave: three types, weekend and PH inclusive, stored Day, balance enforcement, client parity PASS');

for(const portion of ['Half Day AM','Half Day PM']){
  assert.equal(validateLeave({...weekendSpan,portion,days:1.5},staff,types,asOf).days,1.5);
  assert.equal(validateLeave({...weekendSpan,portion,days:.5},staff,types,asOf,ph).days,.5);
  assert.equal(ui.leaveDaysForPortion(2,portion),1.5);
  assert.equal(ui.leaveDaysForPortion(1,portion),.5);
  assert.equal(ui.leaveDaysForPortion(0,portion),0);
}
assert.equal(ui.leaveDaysForPortion(2,'Full Day'),2);
assert.equal(ui.leaveDaysForPortion(2,''),0);
assert(h.includes('<option>Full Day</option><option>Half Day AM</option><option>Half Day PM</option>'));
assert(a.includes("$('#leavePortion').onchange=updateLeaveDays;"));
console.log('AM/PM leave: compulsory selection, saved existing column, multi-day, PH/weekend, calendar and frontend calculation PASS');

// Date ordering is independent of the full/half-day selection.
for(const portion of ['Full Day','Half Day AM','Half Day PM']){
 const half=portion!=='Full Day';
 assert.throws(()=>validateLeave({...body,start:'2026-12-08',end:'2026-12-07',portion,days:half?.5:1},staff,types,asOf),/End Date must be on or after Start Date/);
 assert.equal(validateLeave({...body,start:'2026-12-07',end:'2026-12-07',portion,days:half?.5:1},staff,types,asOf).days,half?.5:1);
 assert.equal(validateLeave({...body,portion,days:half?1.5:2},staff,types,asOf).days,half?1.5:2);
}
const dateFields=new Map();
const dateNode=id=>{if(!dateFields.has(id))dateFields.set(id,{value:'',textContent:'',disabled:false});return dateFields.get(id)};
const dateUI=vm.createContext({$:dateNode,todayMY:()=> '2026-12-08',leaveFormData:{nonWorkingDates:[]},leaveCalendarLoading:false,leaveCalendarError:'',refreshLeaveBalance(){}});
vm.runInContext(a.slice(a.indexOf('function countLeaveWorkingDays('),a.indexOf('async function refreshLeaveCalendar(){')),dateUI);
dateNode('#leaveStart').value='2026-12-08';dateNode('#leaveEnd').value='2026-12-07';dateNode('#leaveType').value='Annual Leave';dateNode('#leavePortion').value='Half Day AM';
dateUI.updateLeaveDays();
assert.equal(dateNode('#leaveEnd').min,'2026-12-08');assert.equal(dateNode('#leaveDays').value,'');assert.equal(dateNode('#leaveEndDateHint').textContent,'End Date must be on or after Start Date.');
dateNode('#leaveEnd').value='2026-12-08';dateUI.updateLeaveDays();assert.equal(dateNode('#leaveDays').value,.5);
dateNode('#leaveEnd').value='2026-12-09';dateUI.updateLeaveDays();assert.equal(dateNode('#leaveDays').value,1.5);
assert(a.includes("if(!start||!end||end<start){"));
console.log('Leave date order: equal/greater allowed, reverse rejected, frontend min and feedback PASS');

const dateWarnings=[];
dateUI.toast=(message,type)=>dateWarnings.push({message,type});
dateUI.refreshLeaveCalendar=()=>dateUI.updateLeaveDays();
const dateHandlers=a.split(/\r?\n/).filter(l=>/^\$\('#leave(?:Start|End)'\)\.on(?:change|input|blur)=/.test(l)).join('\n');
vm.runInContext(dateHandlers,dateUI);
for(const portion of ['Full Day','Half Day AM','Half Day PM']){
 dateNode('#leavePortion').value=portion;
 dateNode('#leaveStart').value='2026-12-14';dateNode('#leaveEnd').value='2026-12-05';
 dateNode('#leaveEnd').oninput();
 assert.equal(dateNode('#leaveEnd').value,'2026-12-05');
 assert.equal(dateNode('#leaveStart').value,'2026-12-14');
 assert.equal(dateNode('#leaveDays').value,'');
 assert.equal(dateNode('#leaveEndDateHint').textContent,'End Date must be on or after Start Date.');
 dateNode('#leaveEnd').onchange();dateNode('#leaveEnd').onblur();
 assert.equal(dateWarnings.length,0);
 dateNode('#leaveEnd').value='2026-12-14';dateNode('#leaveEnd').oninput();
 assert.equal(dateNode('#leaveEndDateHint').textContent,'');
 assert.equal(dateNode('#leaveDays').value,portion==='Full Day'?1:.5);
 dateNode('#leaveEnd').value='2026-12-15';dateNode('#leaveEnd').onchange();
 assert.equal(dateNode('#leaveDays').value,portion==='Full Day'?2:1.5);
}
dateNode('#leaveStart').value='2026-12-16';dateNode('#leaveStart').onchange();
assert.equal(dateNode('#leaveEnd').value,'2026-12-15');
assert.equal(dateNode('#leaveEndDateHint').textContent,'End Date must be on or after Start Date.');
dateNode('#leaveEnd').value='';dateNode('#leaveEnd').onchange();
assert.equal(dateNode('#leaveEnd').value,'');assert.equal(dateNode('#leaveEndDateHint').textContent,'');assert.equal(dateWarnings.length,0);
assert(h.includes('aria-describedby="leaveEndDateHint"'));
assert(fs.readFileSync('public/styles.css','utf8').includes('#leaveView .leave-date-error{color:#b42318}'));
console.log('Date picker: inline red warning, no pop-up or automatic date changes, valid range preserved PASS');

assert(h.includes('id="leaveStart" type="hidden"')&&h.includes('id="leaveEnd" type="hidden"'));
assert(h.includes('id="leaveStartPicker" type="button"')&&h.includes('id="leaveEndPicker" type="button"')&&h.includes('id="leaveDateDialog"'));
assert.equal(dateUI.leaveDateCells(2026,12).filter(Boolean).length,31);
assert.equal(dateUI.leaveDateCells(2026,12)[0],'');
assert.equal(dateUI.leaveDateCells(2026,12)[1],'2026-12-01');
assert.equal(dateUI.leaveDateCells(2028,2).filter(Boolean).length,29);
assert.equal(dateUI.leaveDateDisplay('2026-12-14'),'12/14/2026');
dateUI.leaveSaving=false;
const dialog=dateNode('#leaveDateDialog');
dialog.showModal=()=>{dialog.open=true};dialog.close=()=>{dialog.open=false};
dateNode('#leaveStart').value='2026-12-14';dateNode('#leaveEnd').value='2026-12-15';
dateUI.openLeaveDateCalendar('leaveEnd');assert.equal(dialog.open,true);
assert(dateNode('#leaveDateDays').innerHTML.includes('data-leave-date="2026-12-05"'));
dateUI.chooseLeaveDate('2026-12-05');
assert.equal(dialog.open,false);assert.equal(dateNode('#leaveEnd').value,'2026-12-05');assert.equal(dateNode('#leaveStart').value,'2026-12-14');
assert.equal(dateNode('#leaveEndDateHint').textContent,'End Date must be on or after Start Date.');
assert.equal(dateNode('#leaveEndPicker').textContent,'12/05/2026');
dateUI.openLeaveDateCalendar('leaveEnd');dateUI.chooseLeaveDate('2026-12-14');
assert.equal(dateNode('#leaveEndDateHint').textContent,'');assert.equal(dateNode('#leaveDays').value,.5);
dateUI.openLeaveDateCalendar('leaveStart');dateUI.shiftLeaveDateMonth(1);
assert(dateNode('#leaveDateDays').innerHTML.includes('data-leave-date="2027-01-01"'));
dateUI.chooseLeaveDate('2027-01-05');assert.equal(dateNode('#leaveStart').value,'2027-01-05');assert.equal(dateNode('#leaveEnd').value,'2026-12-14');
console.log('Leave calendar-only buttons, month navigation, leap year, date selection and no auto-correction PASS');
