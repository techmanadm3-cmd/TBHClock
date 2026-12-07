const assert=require('assert/strict');
const fs=require('fs'),vm=require('vm');
const source=fs.readFileSync('public/app.js','utf8').replace(/\r\n/g,'\n');
function section(a,b){const start=source.indexOf(a),end=source.indexOf(b,start);assert(start>=0&&end>start);return source.slice(start,end)}
const rows=[
  {staffCode:'A',name:'Alice',email:'alice@example.test',status:'Active'},
  {staffCode:'B',name:'Bob',email:'bob@example.test',status:'Inactive'},
  {staffCode:'C',name:'Cara',email:'cara@example.test',status:'ACTIVE'},
  {staffCode:'D',name:'Dan',email:'',status:'Inactive'}
];
const elements=new Map();
function $(key){if(!elements.has(key))elements.set(key,{value:'',innerHTML:'',textContent:'',classList:{add(){}}});return elements.get(key)}
const ctx=vm.createContext({$,staffData:rows,reportPanel:'staff',esc:s=>String(s),reportData:{workingHours:[]}});
vm.runInContext(section('const reportTableState=','const $=')+section('function reportPanelState()','function cycleReportSort(')+section('function reportFilterSourceRows(','function openReportFilter(')+section('function renderStaff()','function canEditStaffClient(')+section('function resetStaffFilters()',"$('#staffSearch').oninput=renderStaff;"),ctx);
ctx.closeReportFilter=()=>{};
const run=s=>vm.runInContext(s,ctx);
run('renderStaff()');
assert.equal($('#staffMeta').textContent,'2 staff records');
assert.match($('#staffRows').innerHTML,/alice@example.test/);
assert.doesNotMatch($('#staffHead').innerHTML,/Staff ID/);
assert.match($('#staffRows').innerHTML,/data-staff-edit="A"/);
assert.doesNotMatch($('#staffRows').innerHTML,/<td>A<\/td>/);
assert.equal(($('#staffHead').innerHTML.match(/<th>/g)||[]).length,8);
$('#staffSearch').value='C';run('renderStaff()');
$('#staffSearch').value='';run('renderStaff()');
assert.doesNotMatch($('#staffRows').innerHTML,/bob@example.test/);
assert.ok($('#staffHead').innerHTML.indexOf('Staff Name')<$('#staffHead').innerHTML.indexOf('Email'));
assert.ok($('#staffHead').innerHTML.indexOf('Email')<$('#staffHead').innerHTML.indexOf('Department'));
assert.deepEqual(Array.from(run("reportFilterOptions('status').map(x=>x.value)")),['Active','Inactive']);
run("reportTableState.staff.filters.status='Inactive';renderStaff()");
assert.equal($('#staffMeta').textContent,'2 staff records');
assert.match($('#staffRows').innerHTML,/bob@example.test/);
run("delete reportTableState.staff.filters.status;renderStaff()");
assert.equal($('#staffMeta').textContent,'4 staff records');
$('#staffSearch').value='bob@example.test';run('renderStaff()');
assert.equal($('#staffMeta').textContent,'1 staff records');
assert.match($('#staffRows').innerHTML,/bob@example.test/);
run('resetStaffFilters()');
assert.equal($('#staffMeta').textContent,'2 staff records');
assert.equal($('#staffSearch').value,'');
$('#staffSearch').value='not-found';run('renderStaff()');
assert.match($('#staffRows').innerHTML,/colspan="8"/);
console.log('Staff email column/search, Active default, Inactive and All filters, counts, Reset and empty state PASS');

const html=fs.readFileSync('public/index.html','utf8'),server=fs.readFileSync('server.js','utf8');
assert(html.includes('id="staffEditGender" class="control"')&&html.includes('<option value="MALE">Male</option>'));
assert(source.includes("$('#staffEditGender').value=String(item.gender||'').trim().toUpperCase()"));
assert(server.includes("gender:String(s.Gender||'').trim()"));
assert.doesNotMatch($('#staffHead').innerHTML,/Gender/);
console.log('Gender visible only in Staff details, existing table columns unchanged PASS');

assert(source.includes("gender:$('#staffEditGender').value"));
assert(server.includes("updates.push(['Gender',gender])"));
assert(server.includes("Gender:gender"));
