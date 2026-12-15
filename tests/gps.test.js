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
assert.throws(()=>test({...base,capturedAt:'invalid'}),/Invalid Location capture time/);
// Anywhere in the world is eligible if coordinates and accuracy are valid; no company geofence.
assert.match(test({...base,latitude:51.5,longitude:-0.12}),/^GPS\|/);
// The signed form evidence test, rather than the serializer, enforces the three-minute window.
let next={...base},calls=[];
const front=vm.createContext({clockLocation:base,clockLocationLastError:null,captureClockLocation:async opts=>{calls.push(opts);front.clockLocation=next;return next}});
vm.runInContext(section(app,'const GPS_MAX_ACCURACY_M=50;','function positionToClockLocation(')+section(app,'async function ensureFreshClockLocation()','function dataUrlBytes('),front);
const makeSample=(accuracy=5,timestamp=Date.now())=>({coords:{latitude:5.4,longitude:100.3,accuracy},timestamp});
function harness({permission='granted',single=true}={}){
  let id=0,primary,watch,watchStarts=0,cleared=[],timers=new Map(),permissionState=permission;
  const geo={
    watchPosition(ok,fail,opts){watch={ok,fail,opts,id:++id};watchStarts++;return id},
    clearWatch(id){cleared.push(id)}
  };
  if(single)geo.getCurrentPosition=(ok,fail,opts)=>{primary={ok,fail,opts}};
  const ctx=vm.createContext({navigator:{permissions:{query:()=>permissionState==='hang'?new Promise(()=>{}):Promise.resolve({state:permissionState})},geolocation:geo},setTimeout(fn,ms){timers.set(++id,{fn,ms});return id},clearTimeout(id){timers.delete(id)}});
  vm.runInContext(section(app,'const GPS_MAX_ACCURACY_M=50;','function gpsDiagnosticStart('),ctx);
  const fire=ms=>{const found=[...timers.entries()].find(([,v])=>v.ms===ms);assert.ok(found,'timer '+ms);timers.delete(found[0]);found[1].fn()};
  const run=(signal,opts={})=>{ctx.signal=signal;ctx.opts=opts;return vm.runInContext('collectAccuratePosition({signal,...opts})',ctx)};
  return {ctx,run,fire,timers,cleared,get primary(){return primary},get watch(){return watch},get watchStarts(){return watchStarts},set permission(x){permissionState=x}};
}
(async()=>{
 for(const accuracy of [5,50,50.1,3000]){
   next={...base,accuracy};
   const p=vm.runInContext('ensureFreshClockLocation()',front);
   if(accuracy<=50)assert.equal((await p).accuracy,accuracy);
   else await assert.rejects(p,/accuracy is too low/);
 }
 next=null;await assert.rejects(vm.runInContext('ensureFreshClockLocation()',front),/Location access/);
 assert.equal(calls.length,5);assert(calls.every(x=>x.force===true&&x.restart===true&&x.stage==='Save'));
 let h=harness(),p=h.run();
 assert.equal(h.primary.opts.maximumAge,0);
 assert.equal(h.primary.opts.enableHighAccuracy,true);
 h.primary.ok(makeSample(5));assert.equal((await p).coords.accuracy,5);assert.equal(h.watchStarts,0);
 h=harness();p=h.run();
 h.primary.ok(makeSample(80));assert.equal(h.watch.opts.maximumAge,0);
 h.watch.ok(makeSample(5));assert.equal((await p).coords.accuracy,5);assert.equal(h.cleared.length,1);
 h=harness();p=h.run();
 h.fire(8000);assert.equal(h.watchStarts,1);
 h.primary.ok(makeSample(2)); // fresh late primary success still belongs to this request
 assert.equal((await p).coords.accuracy,2);assert.equal(h.cleared.length,1);
 h=harness();p=h.run();h.primary.fail({code:2});h.watch.fail({code:2});h.fire(1000);assert.equal(h.watchStarts,2);
 h.watch.ok(makeSample(10));assert.equal((await p).coords.accuracy,10);
 h=harness();p=h.run();h.primary.ok(makeSample(85));h.watch.ok(makeSample(60));h.fire(30000);assert.equal((await p).coords.accuracy,60);
 h=harness();p=h.run();h.primary.ok(makeSample(5,Date.now()-60000));assert.equal((await p).coords.accuracy,5);
 h=harness();p=h.run();h.primary.ok(makeSample(5,Date.now()+60000));assert.equal((await p).coords.accuracy,5);
 h=harness();p=h.run();h.primary.ok(makeSample(5,Date.now()-3600000));assert.equal((await p).coords.accuracy,5);
 h=harness();p=h.run();h.primary.ok(makeSample(5,Date.now()+3600000));assert.equal((await p).coords.accuracy,5);
 h=harness();p=h.run();h.fire(8000);h.fire(30000);await assert.rejects(p,e=>e.code===3);assert.equal(h.cleared.length,1);
 h=harness();p=h.run();h.primary.fail({code:2});h.watch.fail({code:2});h.fire(1000);h.watch.fail({code:2});h.fire(30000);await assert.rejects(p,e=>e.code===2);
 h=harness();p=h.run();h.primary.fail({code:1});await assert.rejects(p,e=>e.code===1);
 h=harness({permission:'denied'});p=h.run();await new Promise(setImmediate);h.fire(8000);h.fire(30000);await assert.rejects(p,e=>e.code===1);
 h=harness({permission:'hang'});p=h.run();h.fire(800);h.primary.ok(makeSample());assert.equal((await p).coords.accuracy,5);
 h=harness({single:false});p=h.run();h.watch.ok(makeSample());assert.equal((await p).coords.accuracy,5);
 h=harness();const controller=new AbortController();p=h.run(controller.signal);h.primary.fail({code:3});controller.abort();await assert.rejects(p,e=>e.code==='GPS_CANCELLED');assert.equal(h.cleared.length,1);h.watch.ok(makeSample());
 h=harness();const prior=Date.now()-500;p=h.run(undefined,{previousTimestamp:prior});h.primary.ok(makeSample(5,prior));h.watch.ok(makeSample(5,Date.now()));assert.equal((await p).coords.accuracy,5);
 h=harness();p=h.run(undefined,{previousTimestamp:prior});h.primary.ok(makeSample(5,prior));h.watch.ok(makeSample(5,prior));h.fire(30000);await assert.rejects(p,e=>e.code==='GPS_STALE_SAMPLE');
 h=harness();p=h.run(undefined,{previousTimestamp:prior});h.primary.ok(makeSample(5,prior-60000));assert.equal((await p).coords.accuracy,5);
 h=harness();p=h.run();h.primary.ok(makeSample(5,Date.now()-2000));assert.equal((await p).coords.accuracy,5);
 h=harness();h.ctx.sample=makeSample();h.ctx.now=Date.now();
 assert.equal(vm.runInContext('positionToClockLocation({...sample,timestamp:undefined})',h.ctx),null);
 assert.equal(vm.runInContext('positionToClockLocation({...sample,coords:{...sample.coords,latitude:null}})',h.ctx),null);
 assert.ok(vm.runInContext('positionToClockLocation(sample)',h.ctx));
 console.log('GPS: exact 50m, fresh Save, one-shot/watch fallback, retry, bounded permission, cancellation, stale data and no geofence PASS');
})().catch(e=>{console.error(e);process.exitCode=1});

const deviceCases=[
 ['Mozilla/5.0 (Linux; Android 15) Chrome Mobile','Android',false],
 ['Mozilla/5.0 (X11; Linux x86_64) Chrome','Android',false],
 ['Mozilla/5.0 (X11; Linux x86_64) Chrome','Linux',true],
 ['Mozilla/5.0 (X11; Linux x86_64) Chrome','',true],
 ['Mozilla/5.0 (Windows NT 10.0) Chrome','Android',true],
 ['Mozilla/5.0 (Macintosh; Intel Mac OS X) Safari','',true],
 ['Mozilla/5.0 (iPhone) Mobile Safari','',false],
 ['Mozilla/5.0 (CrOS x86_64) Chrome','Chrome OS',true]
];
const clientDevice=vm.createContext({navigator:{}});
vm.runInContext(section(app,'function clockDeviceClassification()','const CLOCK_MAP_PADS'),clientDevice);
const serverDevice=vm.createContext({});
vm.runInContext(section(server,'function isDesktopClockRequest(req)','async function withClockSaveLock('),serverDevice);
for(const [ua,platform,blocked] of deviceCases){
 clientDevice.navigator={userAgent:ua,userAgentData:platform?{platform}:undefined};
 serverDevice.req={headers:{'user-agent':ua,'sec-ch-ua-platform':platform?JSON.stringify(platform):''}};
 assert.equal(vm.runInContext('isDesktopClockDevice()',clientDevice),blocked);
 assert.equal(vm.runInContext('isDesktopClockRequest(req)',serverDevice),blocked);
}
console.log('R3 device identification: Android hint parity and desktop restriction PASS');

const timerContext=vm.createContext({performance:{now:()=>2000},Date:{now:()=>9999999999999}});
vm.runInContext(section(app,'let clockForm=null,clockFormEpoch=0','function syncNormalClockTime()'),timerContext);
vm.runInContext('clockForm={deadlinePerf:181000};',timerContext);
assert.equal(vm.runInContext('clockFormRemaining()',timerContext),179000);
timerContext.Date.now=()=>0;assert.equal(vm.runInContext('clockFormRemaining()',timerContext),179000);
timerContext.performance.now=()=>181000;assert.equal(vm.runInContext('clockFormRemaining()',timerContext),0);
console.log('R6 monotonic expiry independent of phone wall time PASS');
