const assert=require('assert/strict'),fs=require('fs');
const {itStaff,activeLeaveStaff,leaveTypes,leaveLevel,validateLeave,attachmentBytes,leaveRow,validHeaders,LEAVE_HEADERS}=require('../src/leave');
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
assert.equal(validateLeave({...body,end:body.start,portion:'Half Day',days:.5},staff,types).days,.5);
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
assert(s.includes("leaveRow(v,staff,user,files),'RAW'"));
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
assert.equal(leaveLevel('2026-12-08',asOf),'Emergency');assert.equal(leaveLevel('2026-12-15',asOf),'Emergency');assert.equal(leaveLevel('2026-12-16',asOf),'Normal');assert.equal(leaveLevel('2026-12-07',asOf),'Emergency');
assert.equal(leaveLevel('2026-12-15',new Date('2026-12-07T16:00:00Z')),'Emergency');
assert.equal(validateLeave({...body,level:'Normal'},staff,types,asOf).level,'Emergency');
assert.equal(leaveRow({...v,level:'Normal'},staff,user,[],asOf)[5],'Emergency');
assert(h.includes('id="leaveLevel" class="control readonly" readonly'));
console.log('Automatic leave level: Malaysia calendar dates, inclusive day 7, past dates, server enforcement PASS');
