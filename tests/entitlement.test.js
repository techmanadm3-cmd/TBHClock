const assert=require('assert/strict'),fs=require('fs');
const {hrStaff,yearValue,amount,parseEntitlements,balance,checkBalance,ENT_HEADERS}=require('../src/entitlement');
const {leaveTypes}=require('../src/leave');
const staff={Key:'IT1','Staff Name':'Alice',Status:'Active',Department1:'IT'},hr={Key:'HR1','Staff Name':'HR',Status:'Active',Department1:'HR'},all=[staff,hr];
assert(hrStaff({staffCode:'IT1',permission:'STAFF'},all));assert(hrStaff({staffCode:'IT1',permission:'TOP'},all));assert(hrStaff({staffCode:'HR1',permission:'TOP'},all));assert(hrStaff({staffCode:'HR1',permission:'STAFF'},all));assert.equal(hrStaff({staffCode:'HR1'},[{...hr,Status:'Inactive'},staff]),null);assert.equal(hrStaff({staffCode:'HR1',public:true},all),null);assert.equal(hrStaff({staffCode:'HR1',permission:'TOP'},[{...hr,Department1:'PROD'},staff]),null);assert.equal(hrStaff({staffCode:'HR1'},[hr,hr,staff]),null);assert.equal(hrStaff({staffCode:'IT1',public:true},all),null);assert.equal(hrStaff({staffCode:'IT1'},[{...staff,Status:'Inactive'},hr]),null);assert.equal(hrStaff({staffCode:'IT1'},[staff,staff,hr]),null);
assert.equal(yearValue('2026'),'2026');assert.equal(amount(''),null);assert.equal(amount(-1),null);assert.equal(amount(0),0);
const type=leaveTypes([{'Leave Type':'AL',Document:'N',Entitlement:'Y'}])[0];assert(type.entitlementRequired);
const ent=parseEntitlements([ENT_HEADERS,[2026,'Alice','AL',12,3,'IT1']]);
const row=(id,status,day,bf='N')=>({'Request id':id,'Staff Name':'Alice','Log By':'IT1','Leave Type':'AL','Start date':'07/12/2026','End date':'07/12/2026',Day:day,Approval:status,'Brought Forward Leave':bf});
const req=[row('a','Approved',4),row('b','Pending',1),row('c','Rejected',8),row('d','Pending',1,'Y'),row('e','Cancelled',3)];
const b=balance(ent,req,staff,all,'2026','AL');assert.equal(b.available,7);assert.equal(b.bfAvailable,2);assert.equal(b.approved,4);assert.equal(b.pending,1);
const v={start:'2026-12-07',end:'2026-12-07',days:2,broughtForward:'Y'};
checkBalance(v,type,ent,req,staff,all);assert.throws(()=>checkBalance({...v,days:3},type,ent,req,staff,all),/Insufficient/);
assert.throws(()=>checkBalance(v,type,[],req,staff,all),/not been set/);
assert.throws(()=>checkBalance({...v,end:'2027-01-01'},type,ent,req,staff,all),/separate/);
checkBalance(v,{...type,entitlementRequired:false},[],req,staff,all);
assert.equal(balance([...ent,...ent],req,staff,all,'2026','AL').configured,false);
assert.equal(balance(ent,[{...req[0],'Brought Forward Leave':''}],staff,all,'2026','AL').available,8);
const legacy=parseEntitlements([ENT_HEADERS.slice(0,5),[2026,'Alice','AL',12,0]]);
assert.equal(balance(legacy,[],staff,all,'2026','AL').available,12);
assert.equal(balance(legacy,[],staff,[...all,{...staff,Key:'IT2'}],'2026','AL').configured,false);
const s=fs.readFileSync('server.js','utf8'),a=fs.readFileSync('public/app.js','utf8'),h=fs.readFileSync('public/index.html','utf8');
assert(s.includes("!hrStaff(user,staffRows)"));assert(s.includes("withClockSaveLock('leave-submit'"));assert(s.includes('checkUnpaid(v,freshTypes,ent,requests,freshSelf,freshStaff)'));assert(s.includes('checkBalance(v,chargeType,ent,requests,freshSelf,freshStaff,malaysiaNow(submittedAt).date.slice(0,4))'));assert(s.includes('if(chargeType.entitlementRequired||isUnpaid(v.type))'));
assert(a.includes("view==='hr'&&!canOpenHRSettingsClient()"));
assert(a.includes("function canOpenHRSettingsClient(){return !!currentUser?.canUseHR||!!currentUser?.canUseClaimEntitlement}"));
assert(a.includes("if(['entitlement','calendar'].includes(panel)&&!currentUser?.canUseHR)return"));
assert(a.includes("if(panel==='claim-entitlement'&&!currentUser?.canUseClaimEntitlement)return"));
assert(a.includes("$('#hrOpenEntitlement').classList.toggle('hidden',!currentUser?.canUseHR)"));
assert(a.includes("$('#hrOpenCalendar').classList.toggle('hidden',!currentUser?.canUseHR)"));assert(h.indexOf('data-view="hr"')>h.indexOf('data-view="leave"'));
console.log('HR and IT HR Settings, year, pending reservation, BF, legacy identity, and fail-closed balance validation PASS');

assert.equal(balance(ent,[{...req[0],'Request id':'L-'+'b'.repeat(32),'Log By':'HR1'}],staff,all,'2026','AL').available,12);

const vm=require('vm');
const hrHelperStart=a.indexOf('function hrSortValue('),hrHelperEnd=a.indexOf('function updateHRStaffFilter(',hrHelperStart);
assert(hrHelperStart>=0&&hrHelperEnd>hrHelperStart);
const ui=vm.createContext({});
vm.runInContext(a.slice(hrHelperStart,hrHelperEnd),ui);
const sample=[{name:'Zoe',staffId:'2',department:'IT',type:'AL',entitlement:14,approved:1,bfApproved:2,configured:true},{name:'alice',staffId:'1',department:'HR',type:'SL',entitlement:2,approved:0,bfApproved:0,configured:false},{name:'Bob',staffId:'3',department:'IT',type:'AL',entitlement:null,approved:3,bfApproved:1,configured:false}];
const ids=rows=>Array.from(rows,r=>r.staffId);
assert.deepEqual(ids(ui.sortHRRows(sample,'name','asc')),['1','3','2']);
assert.deepEqual(ids(ui.sortHRRows(sample,'name','desc')),['2','3','1']);
assert.deepEqual(ids(ui.sortHRRows(sample,'entitlement','asc')),['1','2','3']);
assert.deepEqual(ids(ui.sortHRRows(sample,'entitlement','desc')),['2','1','3']);
assert.deepEqual(ids(ui.sortHRRows(sample,'approved','desc')),['3','2','1']);
assert.deepEqual(ids(ui.filterHRRows(sample,'IT','3','al')),['3']);
assert.deepEqual(ids(ui.filterHRRows(sample,'HR','3','')),[]);
assert.equal((h.match(/data-hr-sort=/g)||[]).length,10);
assert(h.includes('id="hrStaffFilter"'));
assert(h.includes('data-view="hr" title="HR Settings"'));
assert(h.indexOf('data-view="leave"')<h.indexOf('data-view="staff"')&&h.indexOf('data-view="staff"')<h.indexOf('data-view="hr"')&&h.indexOf('data-view="hr"')<h.indexOf('class="sidebar-footer"'));
assert(h.includes('id="hrAdd" class="btn primary" type="button" disabled>+ Add</button>'));
console.log('Leave Entitlement UI sorting, staff filter, pagination order and menu PASS');

const {leaveTypeForStaff,validateLeave}=require('../src/leave');
const paternity={name:'Paternity Leave 陪产假'},maternity={name:'Maternity Leave 产假'},annual={name:'Annual Leave 年假'};
for(const gender of ['MALE','Male',' male ']){
  assert(leaveTypeForStaff(paternity,{Gender:gender}));
  assert(!leaveTypeForStaff(maternity,{Gender:gender}));
}
for(const gender of ['FEMALE','Female',' female ']){
  assert(leaveTypeForStaff(maternity,{Gender:gender}));
  assert(!leaveTypeForStaff(paternity,{Gender:gender}));
}
for(const gender of ['',undefined,'unknown']){
  assert(!leaveTypeForStaff(paternity,{Gender:gender}));
  assert(!leaveTypeForStaff(maternity,{Gender:gender}));
  assert(leaveTypeForStaff(annual,{Gender:gender}));
}
assert.throws(()=>validateLeave({type:paternity.name},{Gender:'FEMALE'},[paternity]),/applicable/);
assert.throws(()=>validateLeave({type:maternity.name},{Gender:'MALE'},[maternity]),/applicable/);
assert(s.includes('types.filter(t=>leaveTypeForStaff(t,record))'));
assert(s.includes('t.name===body?.type&&leaveTypeForStaff(t,targets[0])'));
assert(a.includes("hrSortKey='name',hrSortDir='asc'"));
assert(a.includes("$('#hrEditStaff').onchange=()=>updateHREditTypes()"));
console.log('Gender-specific parental leave and default Staff Name ascending PASS');

const {futureAnnualType}=require('../src/entitlement');
const al={name:'Annual Leave 年假',entitlementRequired:true},adv={name:'Advance Leave 预支年假',entitlementRequired:false};
const next={start:'2027-01-03',end:'2027-01-03',days:1,broughtForward:'N'};
assert.equal(futureAnnualType(adv,'2027',[al,adv],'2026'),al);
assert.equal(futureAnnualType(adv,'2026',[al,adv],'2026'),adv);
assert.equal(futureAnnualType(adv,'2027',[adv],'2026'),null);
checkBalance(next,al,[],[],staff,all,'2026');
assert.throws(()=>checkBalance({...next,broughtForward:'Y'},al,[],[],staff,all,'2026'),/not been set/);
assert.throws(()=>checkBalance(next,al,[],[],staff,all,'2027'),/not been set/);
const futureRow={...row('future','Pending',1),'Date Created':'07/12/2026','Start date':'03/01/2027','End date':'03/01/2027','Leave Type':adv.name};
let future=balance([], [futureRow],staff,all,'2027',al.name);
assert.equal(future.pending,1);assert.equal(future.approved,0);assert.equal(future.available,-1);assert.equal(future.missing,true);
future=balance([], [{...futureRow,Approval:'Approved'}],staff,all,'2027',al.name);
assert.equal(future.approved,1);assert.equal(future.available,-1);
assert.equal(balance([], [futureRow],staff,all,'2026',al.name).available,0);
const newEnt=parseEntitlements([ENT_HEADERS,[2027,'Alice',al.name,8,0,'IT1']]);
assert.equal(balance(newEnt,[futureRow],staff,all,'2027',al.name).available,7);
assert.equal(balance(newEnt,[{...futureRow,Approval:'Rejected'}],staff,all,'2027',al.name).available,8);
assert.throws(()=>checkBalance({...next,days:9},al,newEnt,[],staff,all,'2026'),/Insufficient/);
console.log('Next-year annual and advance leave reservations, negative balances and approval transition PASS');
