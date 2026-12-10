const {normalizeDate,malaysiaNow}=require('./attendance');
const {parseLedger,accrued,monthlyRate,date:accrualDate,FIRST_YEAR}=require('./annualAccrual');
const str=v=>String(v??'').trim();
const ENT_HEADERS=['Year','Staff Name','Leave Type','Day2','BF','Staff ID'];
const active=s=>str(s.Status).toUpperCase()==='ACTIVE';
function hrStaff(user,rows){
  if(!user||user.public||!str(user.staffCode))return null;
  const found=rows.filter(s=>str(s.Key)===str(user.staffCode));
  return found.length===1&&active(found[0])&&['IT','HR'].includes(str(found[0].Department1).toUpperCase())?found[0]:null;
}
function yearValue(v){const y=str(v);return /^(19|20|21)\d{2}$/.test(y)?y:''}
function amount(v){if(v===''||v==null||typeof v==='boolean'||!(/^\d+(?:\.\d+)?$/.test(str(v))))return null;const n=Number(v);return Number.isFinite(n)&&n>=0&&n<=366&&Math.abs(n*100-Math.round(n*100))<1e-7?n:null}
const round=n=>Math.round(n*100)/100;
function parseEntitlements(raw,ledgerRaw,asOf=malaysiaNow().date){
  if(!ENT_HEADERS.slice(0,5).every((h,i)=>str(raw[0]?.[i])===h)||!['','Staff ID'].includes(str(raw[0]?.[5])))throw Error('Leave Entitlement columns changed. Contact IT.');
  if(!str(raw[0]?.[5])&&raw.slice(1).some(r=>str(r[5])))throw Error('Staff ID column has data but no header. Contact IT.');
  const rows=raw.slice(1).map((r,i)=>({row:i+2,year:yearValue(r[0]),name:str(r[1]),type:str(r[2]),entitlement:amount(r[3]),bf:amount(r[4]),staffId:str(r[5])})).filter(r=>r.year||r.name||r.type||r.staffId);
  if(ledgerRaw!==undefined)Object.defineProperty(rows,'annualLedger',{value:{ledger:parseLedger(ledgerRaw),asOf}});
  return rows;
}
function uniqueName(staff,staffRows){return !!str(staff['Staff Name'])&&staffRows.filter(s=>str(s['Staff Name']).toUpperCase()===str(staff['Staff Name']).toUpperCase()).length===1}
function matchingEntitlements(ent,staff,staffRows,year,type){
  const id=str(staff.Key),name=str(staff['Staff Name']).toUpperCase();
  return ent.filter(r=>r.year===year&&r.type===type&&(r.staffId?r.staffId===id:uniqueName(staff,staffRows)&&r.name.toUpperCase()===name));
}
function requestDate(v){const d=normalizeDate(v);if(d)return d;if(/^\d{5}(?:\.\d+)?$/.test(str(v))){return new Date(Date.UTC(1899,11,30)+Math.floor(Number(v))*86400000).toISOString().slice(0,10)}return ''}
const isAnnual=name=>/^Annual Leave(?:\s|$)/i.test(str(name));
const isUnpaid=name=>/^Unpaid Leave(?:\s|$)/i.test(str(name));
const isAdvance=name=>/^Advance Leave(?:\s|$)/i.test(str(name));
function futureAnnualType(type,year,types,currentYear=malaysiaNow().date.slice(0,4)){
  if(!type||(Number(year)<FIRST_YEAR&&Number(year)!==Number(currentYear)+1))return type;
  if(isAdvance(type.name))return types.find(t=>isAnnual(t.name)&&t.entitlementRequired)||null;
  return type;
}
function usage(requestRows,staff,staffRows,year,type){
  const result={approved:0,pending:0,bfApproved:0,bfPending:0,issue:''};
  const id=str(staff.Key),name=str(staff['Staff Name']).toUpperCase(),un=uniqueName(staff,staffRows);
  for(const r of requestRows){
    const requestType=str(r['Leave Type']);
    const created=requestDate(r['Date Created']),startDate=requestDate(r['Start date']);
    const futureAdvance=isAdvance(requestType)&&startDate&&(Number(startDate.slice(0,4))>=FIRST_YEAR||(created&&Number(startDate.slice(0,4))===Number(created.slice(0,4))+1));
    if(futureAdvance?!isAnnual(type):requestType!==type)continue;
    const status=str(r.Approval).toLowerCase();
    if(!['approved','approve','pending'].includes(status))continue;
    const by=str(r['Log By']),sameName=!!name&&str(r['Staff Name']).toUpperCase()===name;
    // New self-service requests use Staff ID in Log By. Legacy entries use unique Staff Name.
    const selfService=/^L-[a-f0-9]{32}$/.test(str(r['Request id']))&&staffRows.some(s=>str(s.Key)===by);
    if(selfService&&by!==id)continue;
    const selfId=selfService&&by===id;
    if(!selfId&&!sameName)continue;
    if(!selfId&&!un){result.issue='Ambiguous historical leave staff name. Contact HR.';continue}
    const start=requestDate(r['Start date']),end=requestDate(r['End date']);
    if(!start||!end){result.issue='Historical leave has invalid dates. Contact HR.';continue}
    if(start.slice(0,4)!==year&&end.slice(0,4)!==year&&!(start.slice(0,4)<year&&end.slice(0,4)>year))continue;
    if(start.slice(0,4)!==end.slice(0,4)){result.issue='Historical cross-year leave requires HR reconciliation.';continue}
    const days=amount(r.Day);
    if(days===null||days<=0){result.issue='Historical leave has invalid days. Contact HR.';continue}
    const flag=str(r['Brought Forward Leave']).toUpperCase();
    if(!['','N','Y'].includes(flag)){result.issue='Historical leave has invalid BF flag. Contact HR.';continue}
    const field=flag==='Y'?(status==='pending'?'bfPending':'bfApproved'):(status==='pending'?'pending':'approved');
    result[field]=round(result[field]+days);
  }
  return result;
}
function balance(ent,requests,staff,staffRows,year,type){
  const matches=matchingEntitlements(ent,staff,staffRows,year,type);
  const u=usage(requests,staff,staffRows,year,type);
  // An unkeyed same-name row is not safe to assign when names are duplicated.
  const ambiguous=!uniqueName(staff,staffRows)&&ent.some(r=>r.year===year&&r.type===type&&!r.staffId&&r.name.toUpperCase()===str(staff['Staff Name']).toUpperCase());
  if(ambiguous||matches.length>1)return {...u,configured:false,issue:'Duplicate or ambiguous entitlement. Contact HR.'};
  if(!matches.length)return {...u,configured:false,missing:!u.issue,entitlement:0,bf:0,available:round(-u.approved-u.pending)||0,bfAvailable:round(-u.bfApproved-u.bfPending)||0,issue:u.issue||'Leave entitlement has not been set. Please contact HR.'};
  const e=matches[0];
  const managed=!!ent.annualLedger&&isAnnual(type)&&Number(year)>=FIRST_YEAR&&e.entitlement===null;
  const al=managed?accrued(ent.annualLedger.ledger,staff,year,ent.annualLedger.asOf):null;
  if(al?.issue)return {...u,configured:false,issue:al.issue,bf:e.bf,monthlyAccrual:true};
  const entitlement=managed?al.earned:e.entitlement;
  if(entitlement===null||e.bf===null)return {...u,configured:false,issue:'Invalid entitlement or BF. Contact HR.'};
  return {...u,configured:!u.issue,entitlement,bf:e.bf,available:round(entitlement-u.approved-u.pending),bfAvailable:round(e.bf-u.bfApproved-u.bfPending),...(managed?{monthlyAccrual:true}:{})};
}
// Forecast is read-only. Actual accrued amounts remain sourced from AL Leave Table.
// All approved and pending annual reservations in the target year count against the cap.
function advanceEligibility(ent,requests,staff,staffRows,year,type,start,asOf=ent.annualLedger?.asOf||malaysiaNow().date){
  const base={allowed:false,available:0,projected:0,used:0,reason:''};
  const fail=reason=>({...base,reason});
  if(!ent.annualLedger||!isAnnual(type)||Number(year)<FIRST_YEAR)return fail('Advance Leave is available from 2027.');
  const target=requestDate(start),today=requestDate(asOf),join=accrualDate(staff['Join Date']);
  if(!target||!today||target.slice(0,4)!==year||!join||target<join)return fail('Select an eligible leave date and verify Join Date.');
  if(target.slice(0,7)<=today.slice(0,7))return fail('Advance Leave is only for future months.');
  if(Number(year)>Number(today.slice(0,4))+1)return fail('Advance Leave is limited to this year and next year.');
  const b=balance(ent,requests,staff,staffRows,year,type);
  if(!b.configured||!b.monthlyAccrual)return fail(b.issue||'Monthly Annual Leave entitlement must be configured.');
  let projected=0;
  // Actual ledger values for elapsed months, forecast rates only for future months.
  for(let m=1;m<=Number(target.slice(5,7));m++){
    const month=year+'-'+String(m).padStart(2,'0')+'-01';
    if(month.slice(0,7)<=today.slice(0,7)){
      const row=ent.annualLedger.ledger.map.get(str(staff.Key)+'|'+month);
      if(row)projected+=row.earned;
    }else{
      const rate=monthlyRate(join,month);
      if(rate)projected+=rate.earned;
    }
  }
  const used=round(b.approved+b.pending),available=round(projected-used);
  // Full/Half Day is the existing form granularity. Do not round a 0.67 credit up to a full day.
  const usable=Math.max(0,Math.floor((available+1e-8)*2)/2);
  return {allowed:usable>=0.5,available,usable,projected:round(projected),used,reason:usable>=0.5?'':'No usable Advance Leave balance remains for this month.'};
}
function datedLeaveControls(items,ent,requests,staff,staffRows,year,start){
  const annual=items.filter(x=>isAnnual(x.type)),today=ent.annualLedger?.asOf||malaysiaNow().date;
  const future=!!start&&start.slice(0,7)>today.slice(0,7);
  const nextYear=Number(year)>Number(today.slice(0,4));
  const managed=Number(year)>=FIRST_YEAR&&!!ent.annualLedger;
  if(!managed||!future){
    const a=annual[0],verified=managed&&annual.length===1&&a.configured&&a.monthlyAccrual&&Number.isFinite(a.available)&&Number.isFinite(a.bfAvailable);
    const unpaid=verified?{allowed:a.available<0.5&&a.bfAvailable<0.5,reason:a.available<0.5&&a.bfAvailable<0.5?'':'Use your available Annual Leave and BF before applying Unpaid Leave.'}:unpaidEligibility(items);
    return {advance:{allowed:false,reason:'Advance Leave is only for future months.'},unpaid,future:false,nextYear:false};
  }
  if(annual.length!==1)return {advance:{allowed:false,reason:'Annual Leave must be configured.'},unpaid:{allowed:false,reason:'Annual Leave must be configured.'},future:true,nextYear};
  const a=annual[0],adv=advanceEligibility(ent,requests,staff,staffRows,year,a.type,start,today);
  // A calculation failure is not proof of exhausted entitlement.
  const verified=Number.isFinite(adv.usable)&&a.configured;
  const bf=nextYear?0:a.bfAvailable;
  const unpaid=verified&&Number.isFinite(bf)&&adv.usable<0.5&&bf<0.5;
  return {advance:adv,unpaid:{allowed:unpaid,reason:unpaid?'':verified?'Use your available Annual Leave / Advance Leave and confirmed BF before applying Unpaid Leave.':adv.reason},future:true,nextYear};
}
function unpaidEligibility(items){
  const annual=items.filter(x=>isAnnual(x.type));
  if(annual.length!==1||!annual[0].configured||!Number.isFinite(annual[0].available)||!Number.isFinite(annual[0].bfAvailable))return {allowed:false,reason:'Annual Leave balance must be configured and verified by HR.'};
  const a=annual[0];
  return a.available<=0&&a.bfAvailable<=0?{allowed:true,reason:''}:{allowed:false,reason:'Use your available Annual Leave and BF before applying Unpaid Leave.'};
}
function checkUnpaid(v,types,ent,requests,staff,staffRows){
  if(!isUnpaid(v.type))return;
  if(v.start.slice(0,4)!==v.end.slice(0,4))throw Error('Please submit separate leave applications for each year.');
  if(v.broughtForward!=='N')throw Error('Unpaid Leave cannot use BF.');
  const year=v.start.slice(0,4);
  const items=types.filter(t=>isAnnual(t.name)&&t.entitlementRequired).map(t=>({type:t.name,...balance(ent,requests,staff,staffRows,year,t.name)}));
  const eligibility=datedLeaveControls(items,ent,requests,staff,staffRows,year,v.start).unpaid;
  if(!eligibility.allowed)throw Error(eligibility.reason);
}
function checkBalance(v,type,ent,requests,staff,staffRows,currentYear=malaysiaNow().date.slice(0,4)){
  if(!type.entitlementRequired)return;
  const year=v.start.slice(0,4);
  if(year!==v.end.slice(0,4))throw Error('Please submit separate leave applications for each year.');
  const b=balance(ent,requests,staff,staffRows,year,type.name);
  if(isAdvance(v.type)&&Number(year)>=FIRST_YEAR){
    if(v.broughtForward!=='N')throw Error('Advance Leave cannot use BF.');
    const adv=advanceEligibility(ent,requests,staff,staffRows,year,type.name,v.start);
    if(!adv.allowed||v.days>adv.usable+1e-8)throw Error('Insufficient Advance Leave balance. Available: '+(adv.usable??0)+' day(s). '+adv.reason);
    return;
  }
  if(ent.annualLedger&&isAnnual(type.name)&&Number(year)>=FIRST_YEAR&&Number(year)>Number(currentYear)&&v.broughtForward==='Y')throw Error('Next-year BF is not available until January 1.');
  // Legacy exception only; managed years require actual earned AL or bounded Advance Leave.
  if((!ent.annualLedger||Number(year)<FIRST_YEAR)&&b.missing&&isAnnual(type.name)&&Number(year)===Number(currentYear)+1&&v.broughtForward==='N')return;
  if(!b.configured)throw Error(b.issue||'Leave entitlement has not been set. Please contact HR.');
  const available=v.broughtForward==='Y'?b.bfAvailable:b.available;
  if(v.days>available+1e-8)throw Error('Insufficient leave balance. Available: '+Math.max(0,available)+' day(s).');
}
module.exports={hrStaff,yearValue,amount,requestDate,isAnnual,isAdvance,isUnpaid,unpaidEligibility,datedLeaveControls,advanceEligibility,checkUnpaid,futureAnnualType,parseEntitlements,matchingEntitlements,balance,checkBalance,ENT_HEADERS,active};
