const assert=require('assert');
const fs=require('fs');
const vm=require('vm');
const source=fs.readFileSync('public/app.js','utf8').replace(/\r\n/g,'\n');
const between=(start,end)=>{
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert(a>=0&&b>a,'Expected source section '+start);
  return source.slice(a,b);
};
let now=Date.parse('2026-11-30T15:59:59.000Z');
class FakeDate extends Date{
  constructor(...args){super(...(args.length?args:[now]))}
  static now(){return now}
}
const elements=new Map();
function $(id){
  if(!elements.has(id))elements.set(id,{
    value:'',textContent:'',innerHTML:'',
    classList:{contains:()=>false,toggle:()=>{}}
  });
  return elements.get(id);
}
let timer,delay,renderCount=0,errors=[],requests=[];
const ctx=vm.createContext({
  Date:FakeDate,Intl,$,
  reportPanel:'',data:null,reportData:{workingHours:[]},workingDetailRows:[],
  clearTimeout:()=>{},setTimeout:(fn,ms)=>{timer=fn;delay=ms;return 1},
  renderReport:()=>{renderCount++},toast:(message)=>errors.push(message),
  api:(url)=>new Promise((resolve,reject)=>requests.push({url,resolve,reject}))
});
vm.runInContext(between('function todayMY(','function timeMY(')+between('function syncReportDate(','function showReportMenu('),ctx);
const evalIn=s=>vm.runInContext(s,ctx);
function finish(pair){
  const date=new URL('https://test.local'+pair[0].url).searchParams.get('date');
  for(const r of pair)r.resolve({date,workingHours:[]});
}
(async()=>{
  assert.equal(evalIn('refreshTodayDate()'),'2026-11-30');
  assert.equal($('#todayModuleDay').textContent,'30');
  assert.equal(delay,1050,'Malaysia midnight timer must run immediately after local midnight');
  now=Date.parse('2026-11-30T16:00:00.050Z');
  timer();
  assert.equal($('#todayModuleDay').textContent,'1','month rollover updates icon without any API');
  assert.equal(requests.length,0);
  evalIn("reportPanel='working';syncReportDate('2026-11-24')");
  const historical=evalIn("loadReport('2026-11-24')");
  const old=requests.splice(0);
  assert.equal($('#todayModuleDay').textContent,'1','slow historical request cannot change Today icon');
  finish(old);await historical;
  assert.equal($('#todayModuleDay').textContent,'1');
  assert.equal($('#detailDateInput').value,'2026-11-24');
  evalIn("reportPanel='today'");
  const today=evalIn("loadReport('2026-11-24')");
  const todayPair=requests.splice(0);
  assert(todayPair.every(r=>r.url.endsWith('date=2026-12-01')),'Today must ignore historical filter');
  assert.equal($('#detailDateInput').value,'2026-11-24','Today does not overwrite Working Hours filter');
  finish(todayPair);await today;
  assert.equal(ctx.data.date,'2026-12-01');
  evalIn("reportPanel='working'");
  const slow=evalIn("loadReport('2026-11-25')");
  const slowPair=requests.splice(0);
  const fast=evalIn("loadReport('2026-11-26')");
  const fastPair=requests.splice(0);
  finish(fastPair);await fast;
  finish(slowPair);await slow;
  assert.equal(ctx.data.date,'2026-11-26','late API response cannot overwrite a newer selected date');
  const fail=evalIn("loadReport('2026-11-27')");
  const failPair=requests.splice(0);
  failPair[0].reject(new Error('API unavailable'));failPair[1].resolve({});
  await fail;
  assert.equal($('#todayModuleDay').textContent,'1','API failure cannot affect Today icon');
  assert.equal(errors.at(-1),'API unavailable');
  assert.equal(ctx.data,null,'do not show stale historical records under failed new date');
  now=Date.parse('2026-12-31T16:00:00.000Z');
  evalIn('refreshTodayDate()');
  assert.equal($('#todayModuleDay').textContent,'1');
  assert.equal(evalIn('todayMY()'),'2027-01-01','year rollover in Malaysia');
  evalIn("reportPanel='today'");
  now=Date.parse('2027-01-01T16:00:00.000Z');
  evalIn('refreshTodayDate()');
  assert.equal($('#todayModuleDay').textContent,'2');
  const rollover=requests.splice(0);
  assert.equal(rollover.length,2,'open Today report refreshes at midnight');
  assert(rollover.every(r=>r.url.endsWith('date=2027-01-02')));
  finish(rollover);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(ctx.data.date,'2027-01-02');
  assert(renderCount>0);
  console.log('Today icon, Malaysia midnight, history isolation, and API race tests PASS');
})().catch(e=>{console.error(e);process.exitCode=1});
