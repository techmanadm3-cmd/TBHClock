const assert=require('assert/strict');
const fs=require('fs'),vm=require('vm');
const server=fs.readFileSync('server.js','utf8'),app=fs.readFileSync('public/app.js','utf8');
function section(source,start,end){const a=source.indexOf(start),b=source.indexOf(end,a);assert(a>=0&&b>a);return source.slice(a,b)}
const backend=vm.createContext({});
vm.runInContext(section(server,'const GPS_MAX_ACCURACY_M=50;','function buildClockKey('),backend);
const now=Date.parse('2026-12-01T04:00:00Z');
backend.now=now;
const base={latitude:5.4,longitude:100.3,accuracy:50,capturedAt:new Date(now).toISOString()};
const test=location=>{backend.location=location;return vm.runInContext('serializeClockLocation(location,now)',backend)};
for(const accuracy of [0,5,49.99,50])assert.match(test({...base,accuracy}),/^GPS\|/);
for(const accuracy of [50.001,50.1,51,200,3805])assert.throws(()=>test({...base,accuracy}),e=>e.code==='LOCATION_ACCURACY_LOW');
for(const accuracy of [null,undefined,'5',NaN,Infinity,-1])assert.throws(()=>test({...base,accuracy}),/Invalid GPS accuracy/);
assert.throws(()=>test({...base,latitude:null}),/Invalid latitude/);
assert.throws(()=>test({...base,capturedAt:new Date(now-11*60000).toISOString()}),/outdated/);
// Anywhere in the world is eligible if coordinates and accuracy are valid; no company geofence.
assert.match(test({...base,latitude:51.5,longitude:-0.12}),/^GPS\|/);
let next={...base},calls=[];
const front=vm.createContext({clockLocation:base,captureClockLocation:async opts=>{calls.push(opts);front.clockLocation=next;return next}});
vm.runInContext(section(app,'const GPS_MAX_ACCURACY_M=50;','function positionToClockLocation(')+section(app,'async function ensureFreshClockLocation()','function dataUrlBytes('),front);
(async()=>{
 for(const accuracy of [5,50,50.1,3000]){
   next={...base,accuracy};
   const p=vm.runInContext('ensureFreshClockLocation()',front);
   if(accuracy<=50)assert.equal((await p).accuracy,accuracy);
   else await assert.rejects(p,/accuracy is too low/);
 }
 next=null;await assert.rejects(vm.runInContext('ensureFreshClockLocation()',front),/Location access/);
 assert.equal(calls.length,5);assert(calls.every(x=>x.force===true));
 console.log('GPS exact 50m boundary, backend rejection, fresh Save capture and no geofence PASS');
})().catch(e=>{console.error(e);process.exitCode=1});

assert.throws(()=>test({...base,capturedAt:new Date(now-121000).toISOString()}),/outdated/);
const liveNow=Date.now();
const sample={coords:{latitude:5.4,longitude:100.3,accuracy:5},timestamp:liveNow};
const timerFns=[];
let callback,failCallback,options,cleared=[],permissionState='granted';
const geo=vm.createContext({
  navigator:{permissions:{query:async()=>({state:permissionState})},geolocation:{
    watchPosition:(ok,fail,opts)=>{callback=ok;failCallback=fail;options=opts;return 1},
    clearWatch:id=>cleared.push(id)
  }},
  setTimeout:fn=>{timerFns.push(fn);return timerFns.length},clearTimeout:()=>{}
});
vm.runInContext(section(app,'const GPS_MAX_ACCURACY_M=50;','async function captureClockLocation('),geo);
geo.sample=sample;geo.liveNow=liveNow;
assert.equal(vm.runInContext('positionToClockLocation({...sample,timestamp:undefined},liveNow)',geo),null);
assert.equal(vm.runInContext('positionToClockLocation({...sample,timestamp:liveNow-15000},liveNow)',geo),null);
assert.ok(vm.runInContext('positionToClockLocation(sample,liveNow)',geo));
(async()=>{
  let result=vm.runInContext('collectAccuratePosition()',geo);
  assert.equal(options.maximumAge,0);
  callback({...sample,timestamp:Date.now()-15000});
  callback({...sample,timestamp:Date.now()});
  assert.equal((await result).coords.accuracy,5);
  permissionState='denied';
  result=vm.runInContext('collectAccuratePosition()',geo);
  await assert.rejects(result,e=>e.code===1);
  permissionState='granted';
  result=vm.runInContext('collectAccuratePosition()',geo);
  failCallback({code:1});
  await assert.rejects(result,e=>e.code===1);
  assert(cleared.length>=3);
  console.log('GPS cache, missing timestamp and denied permission rejection PASS');
})().catch(e=>{console.error(e);process.exitCode=1});
