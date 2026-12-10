const {normalizeDate,malaysiaNow}=require('./attendance');
const {parseLedger,accrued,FIRST_YEAR}=require('./annualAccrual');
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
  if(!type||Number(year)!==Number(currentYear)+1)return type;
  if(isAdvance(type.name))return types.find(t=>isAnnual(t.name)&&t.entitlementRequired)||null;
  return type;
}
function usage(requestRows,staff,staffRows,year,type){
  const result={approved:0,pending:0,bfApproved:0,bfPending:0,issue:''};
  const id=str(staff.Key),name=str(staff['Staff Name']).toUpperCase(),un=uniqueName(staff,staffRows);
  for(const r of requestRows){
    const requestType=str(r['Leave Type']);
    const created=requestDate(r['Date Created']),startDate=requestDate(r['Start date']);
    const futureAdvance=isAdvance(requestType)&&created&&startDate&&Number(startDate.slice(0,4))===Number(created.slice(0,4))+1;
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
  const eligibility=unpaidEligibility(types.filter(t=>isAnnual(t.name)&&t.entitlementRequired).map(t=>({type:t.name,...balance(ent,requests,staff,staffRows,year,t.name)})));
  if(!eligibility.allowed)throw Error(eligibility.reason);
}
function checkBalance(v,type,ent,requests,staff,staffRows,currentYear=malaysiaNow().date.slice(0,4)){
  if(!type.entitlementRequired)return;
  const year=v.start.slice(0,4);
  if(year!==v.end.slice(0,4))throw Error('Please submit separate leave applications for each year.');
  const b=balance(ent,requests,staff,staffRows,year,type.name);
  // Next-year annual leave can be reserved before HR sets the allowance. Never borrow BF.
  if((b.missing||(b.configured&&b.monthlyAccrual&&b.entitlement===0))&&isAnnual(type.name)&&Number(year)===Number(currentYear)+1&&v.broughtForward==='N')return;
  if(!b.configured)throw Error(b.issue||'Leave entitlement has not been set. Please contact HR.');
  const available=v.broughtForward==='Y'?b.bfAvailable:b.available;
  if(v.days>available+1e-8)throw Error('Insufficient leave balance. Available: '+Math.max(0,available)+' day(s).');
}
module.exports={hrStaff,yearValue,amount,requestDate,isAnnual,isAdvance,isUnpaid,unpaidEligibility,checkUnpaid,futureAnnualType,parseEntitlements,matchingEntitlements,balance,checkBalance,ENT_HEADERS,active};
