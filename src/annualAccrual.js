const {normalizeDate,malaysiaNow}=require('./attendance');
const {leaveTypeForStaff}=require('./leave');
const HEADERS=['Date','Staff Name','Year of Service','Entitlement','Staff Name Key','Remark'];
const FIRST_YEAR=2027;
const str=v=>String(v??'').trim();
const annual=name=>/^Annual Leave(?:\s|$)/i.test(str(name));
const active=s=>str(s.Status).toUpperCase()==='ACTIVE';
function date(v){
  const d=normalizeDate(v);if(d)return d;
  if(/^\d{5}(?:\.\d+)?$/.test(str(v)))return new Date(Date.UTC(1899,11,30)+Math.floor(Number(v))*86400000).toISOString().slice(0,10);
  return '';
}
const monthIndex=d=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1;
const monthDate=i=>String(Math.floor(i/12))+'-'+String(i%12+1).padStart(2,'0')+'-01';
const serial=d=>(Date.parse(d+'T00:00:00Z')-Date.UTC(1899,11,30))/86400000;
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
function monthlyRate(join,month){
  const d=date(join),m=date(month);if(!d||!m||monthIndex(m)<monthIndex(d))return null;
  const years=Math.floor((monthIndex(m)-monthIndex(d))/12);
  const rate=years<2?8:years<5?12:16;
  return {years,rate,earned:rate/12};
}
function expectedMonths(staff,year,asOf){
  const join=date(staff['Join Date']),y=Number(year);
  if(!join||!date(asOf)||!Number.isInteger(y)||y<FIRST_YEAR||join>asOf)return [];
  const start=Math.max(y*12,monthIndex(join)),end=Math.min(y*12+11,monthIndex(asOf));
  return Array.from({length:Math.max(0,end-start+1)},(_,i)=>monthDate(start+i));
}
function parseLedger(raw){
  if(!HEADERS.every((h,i)=>str(raw[0]?.[i])===h))throw Error('AL Leave Table columns changed. Contact IT.');
  const map=new Map(),errors=new Set();
  for(const row of raw.slice(1)){
    if(!row.some(v=>str(v)))continue;
    const d=date(row[0]),id=str(row[4]),n=Number(row[3]);
    if(!d||!id)throw Error('AL Leave Table contains an invalid date or Staff Name Key. Contact HR.');
    const month=d.slice(0,7)+'-01',key=id+'|'+month;
    if(map.has(key)||!str(row[3])||!Number.isFinite(n)||n<0||n>16/12+1e-8)errors.add(key);
    else map.set(key,{id,month,earned:n});
  }
  return {map,errors};
}
function accrued(ledger,staff,year,asOf){
  const id=str(staff.Key),join=date(staff['Join Date']);
  if(!id||!join)return {issue:'Join Date is missing or invalid. Contact HR.'};
  const prefix=id+'|'+year+'-';
  if([...ledger.errors].some(k=>k.startsWith(prefix)))return {issue:'Duplicate or invalid monthly AL record. Contact HR.'};
  const expected=expectedMonths(staff,year,asOf);
  if(active(staff)&&expected.some(m=>!ledger.map.has(id+'|'+m)))return {issue:'Monthly AL records are incomplete. Contact HR.'};
  let earned=0;
  for(const r of ledger.map.values()){
    if(r.id!==id||r.month.slice(0,4)!==String(year))continue;
    if(monthIndex(r.month)<monthIndex(join))return {issue:'AL record precedes Join Month. Contact HR.'};
    if(monthIndex(r.month)<=monthIndex(asOf))earned+=r.earned;
  }
  return {earned:round(earned)};
}
function eligibleStaff(rows,asOf){
  const counts=new Map();for(const s of rows){const id=str(s.Key);if(id)counts.set(id,(counts.get(id)||0)+1)}
  return rows.filter(s=>active(s)&&str(s.Key)&&str(s['Staff Name'])&&counts.get(str(s.Key))===1&&date(s['Join Date'])&&date(s['Join Date'])<=asOf);
}
function planMonthly(rows,ledger,asOf){
  if(ledger.errors.size)throw Error('Duplicate or invalid AL monthly record; reconcile before generating.');
  const add=[];
  for(const s of eligibleStaff(rows,asOf)){
    const id=str(s.Key);
    for(let year=FIRST_YEAR;year<=Number(asOf.slice(0,4));year++){
      for(const month of expectedMonths(s,year,asOf)){
        const key=id+'|'+month;
        if(ledger.map.has(key))continue;
        const {years,rate,earned}=monthlyRate(s['Join Date'],month);
        add.push([serial(month),str(s['Staff Name']),years,earned,id,'']);
      }
    }
  }
  return add;
}
function yearlyAmount(type,join,year){
  const name=str(type),d=date(join),diff=Number(year)-Number(d.slice(0,4));
  if(!d||!Number.isInteger(diff)||diff<0)return undefined;
  if(annual(name))return '';
  if(/^Sick Leave(?:\s|$)/i.test(name))return diff<2?14:diff<5?18:22;
  if(/^Hospitalization Leave(?:\s|$)/i.test(name))return 60;
  if(/^Compassionate Leave(?:\s|$)/i.test(name))return 3;
  if(/^Marriage Leave(?:\s|$)/i.test(name))return 2;
  if(/^Maternity Leave(?:\s|$)/i.test(name))return 98;
  if(/^Paternity Leave(?:\s|$)/i.test(name))return 7;
  return undefined;
}
// Only creates missing annual master records; migration/recalculation is a separate explicit operation.
function planYearly(rows,types,raw,year,asOf){
  if(!['Year','Staff Name','Leave Type','Day2','BF','Staff ID'].every((h,i)=>str(raw[0]?.[i])===h))throw Error('Leave Entitlement columns changed. Contact IT.');
  const add=[];
  for(const s of eligibleStaff(rows,asOf)){
    const id=str(s.Key),name=str(s['Staff Name']);
    for(const t of types.filter(t=>t.entitlementRequired&&leaveTypeForStaff(t,s))){
      const value=yearlyAmount(t.name,s['Join Date'],year);if(value===undefined)continue;
      const matches=raw.slice(1).filter(r=>str(r[0])===String(year)&&str(r[2])===t.name&&(str(r[5])===id||(!str(r[5])&&str(r[1]).toUpperCase()===name.toUpperCase())));
      if(matches.length>1)throw Error('Duplicate yearly entitlement; reconcile before generating.');
      if(matches.length)continue;
      add.push([Number(year),name,t.name,value,0,id]);
    }
  }
  return add;
}
async function runAccrual({sheets,pool,lock,loadStaff,loadTypes,now=new Date(),requireMigration=false}){
  if(!pool)return {skipped:'SQL lock unavailable'};
  const client=await pool.connect();let locked=false;
  try{
    locked=(await client.query('SELECT pg_try_advisory_lock(20261210, 1201) AS ok')).rows[0]?.ok===true;
    if(!locked)return {skipped:'Another generator is running'};
    return await lock('leave-submit',async()=>{
      const asOf=malaysiaNow(now).date;
      if(Number(asOf.slice(0,4))<FIRST_YEAR)return {skipped:'Before first accrual year'};
      const [staff,types,ledgerRaw,entRaw]=await Promise.all([loadStaff(),loadTypes(),sheets.get("'AL Leave Table'!A:F",'UNFORMATTED_VALUE'),sheets.get("'Leave Entitlement'!A:F")]);
      const ledger=parseLedger(ledgerRaw);
      if(requireMigration&&!entRaw.slice(1).some(r=>annual(r[2])&&!str(r[3])&&Number(r[0])>=FIRST_YEAR))return {skipped:'Awaiting verified migration'};
      const monthly=planMonthly(staff,ledger,asOf),yearly=planYearly(staff,types,entRaw,asOf.slice(0,4),asOf);
      // No retry of ambiguous append in this invocation. Next execution re-reads identities.
      if(monthly.length)await sheets.appendRows("'AL Leave Table'!A:F",monthly,'RAW');
      if(yearly.length)await sheets.appendRows("'Leave Entitlement'!A:F",yearly,'RAW');
      return {monthly:monthly.length,yearly:yearly.length,asOf};
    });
  }finally{
    try{if(locked)await client.query('SELECT pg_advisory_unlock(20261210, 1201)')}finally{client.release()}
  }
}
module.exports={HEADERS,FIRST_YEAR,date,monthlyRate,expectedMonths,parseLedger,accrued,planMonthly,yearlyAmount,planYearly,runAccrual};
