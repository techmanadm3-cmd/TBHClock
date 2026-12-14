const assert=require('assert/strict');
const fs=require('fs'),vm=require('vm');
const app=fs.readFileSync('public/app.js','utf8'),html=fs.readFileSync('public/index.html','utf8');
const els=new Map();
function $(id){
  if(!els.has(id)){const classes=new Set(['hidden']);els.set(id,{textContent:'',open:false,classList:{add:x=>classes.add(x),remove:x=>classes.delete(x),contains:x=>classes.has(x)},showModal(){this.open=true},close(){this.open=false},focus(){this.focused=true}})}
  return els.get(id);
}
const ctx=vm.createContext({$});
vm.runInContext(app.slice(app.indexOf('function locationErrorMessage('),app.indexOf('function clockLocationPermissionState('))+app.slice(app.indexOf('function clockSaveErrorMessage('),app.indexOf('function showClockSuccess(')),ctx);
function message(error,submitted=false){ctx.error=error;ctx.submitted=submitted;return vm.runInContext('clockSaveErrorMessage(error,submitted)',ctx)}
assert.match(message(undefined),/Unable to save Clock/);
assert.match(message({}),/Unable to save Clock/);
assert.match(message({message:'  '}),/Unable to save Clock/);
assert.equal(message(new Error('Remarks is required for Adjustment = Yes')),'Remarks is required for Adjustment = Yes');
assert.match(message({code:'CLOCK_FORM_EXPIRED'}),/Refresh Clock/);
assert.match(message({code:'LOCATION_ACCURACY_LOW'}),/50 m/);
assert.match(message({code:1}),/Location permission/);
assert.match(message({code:2}),/could not obtain a position/);
assert.match(message({code:3}),/timed out/);
assert.match(message({code:'GPS_STALE_SAMPLE'}),/automatic date and time/);
assert.match(message({code:'GPS_UNSUPPORTED'}),/Chrome\/Safari|Chrome or Safari/);
assert.match(message({code:'GPS_CANCELLED'}),/interrupted/);
assert.match(message({code:'GPS_CLOCK_MISMATCH'}),/automatic date and time/);
assert.match(message({code:'GPS_PERMISSION_CONFLICT'}),/conflicting location permission/);
assert.match(message({status:409,message:'You have already recorded In'}),/already recorded/);
assert.match(message({status:503,message:'Activity audit is unavailable. Please contact IT.'},true),/Activity audit is unavailable/);
assert.match(message({status:500,message:'internal database details'},true),/Check your attendance history/);
assert.doesNotMatch(message({status:500,message:'internal database details'},true),/internal database details/);
assert.match(message({name:'TypeError',message:'Failed to fetch'},true),/attendance history/);
assert.match(message({code:'CLOCK_RESPONSE_UNCONFIRMED',message:'Clock save could not be confirmed.'},true),/attendance history/);
ctx.error={};
vm.runInContext('showClockSaveError(error)',ctx);
assert.ok($('#clockErrorDialog').open);
assert.ok(!$('#clockSaveError').classList.contains('hidden'));
assert.ok($('#clockErrorMessage').textContent.length>0);
$('#clockErrorDialog').close();
assert.ok(!$('#clockSaveError').classList.contains('hidden'));
vm.runInContext('clearClockSaveError()',ctx);
assert.ok($('#clockSaveError').classList.contains('hidden'));
$('#clockErrorDialog').showModal=()=>{throw Error('Unsupported dialog')};
vm.runInContext('showClockSaveError(error)',ctx);
assert.ok(!$('#clockSaveError').classList.contains('hidden'));
assert.ok(html.includes('id="clockErrorDialog"')&&html.includes('aria-describedby="clockErrorMessage"')&&html.includes('id="clockSaveError"'));
assert.ok(app.includes('showClockSaveError(e,submitted)')&&app.includes("j?.ok!==true||!j.key||!j.time"));
console.log('Clock save error: nonempty messages, safe HTTP handling, uncertain save, persistent dialog and inline fallback PASS');
