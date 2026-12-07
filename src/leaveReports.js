const {canViewStaff}=require('./access');
const {activeLeaveStaff,leaveTypeForStaff}=require('./leave');
const {balance,requestDate,active}=require('./entitlement');
const str=v=>String(v??'').trim();
function visibleLeaveStaff(user,rows){
  if(!activeLeaveStaff(user,rows))return [];
  return rows.filter(s=>str(s.Key)&&rows.filter(r=>str(r.Key)===str(s.Key)).length===1&&canViewStaff(user,s));
}
function ownerOfRequest(r,staffRows){
  const id=str(r['Log By']),name=str(r['Staff Name']).toUpperCase();
  if(/^L-[a-f0-9]{32}$/.test(str(r['Request id']))){
    const keyed=staffRows.filter(s=>str(s.Key)&&str(s.Key)===id);
    if(keyed.length)return keyed.length===1?keyed[0]:null;
  }
  if(!name)return null;
  const named=staffRows.filter(s=>str(s['Staff Name']).toUpperCase()===name);
  return named.length===1&&str(named[0].Key)?named[0]:null;
}
function staffOption(s){return {staffId:str(s.Key),name:str(s['Staff Name']||s.Key),department:str(s.Department1),active:active(s)}}
function statusLabel(value){
  const s=str(value),lower=s.toLowerCase();
  return ({approve:'Approved',approved:'Approved',reject:'Rejected',rejected:'Rejected',pending:'Pending',cancel:'Cancelled',cancelled:'Cancelled',canceled:'Cancelled'})[lower]||s||'Not Set';
}
function leaveHistory(requests,staffRows,visible,year){
  const allowed=new Set(visible.map(s=>str(s.Key)));
  return requests.flatMap(r=>{
    if(!str(r['Request id']))return [];
    const owner=ownerOfRequest(r,staffRows);
    if(!owner||!allowed.has(str(owner.Key)))return [];
    const start=requestDate(r['Start date']),end=requestDate(r['End date']);
    if(!start||!end||end<start||start.slice(0,4)>year||end.slice(0,4)<year)return [];
    const n=Number(r.Day),days=str(r.Day)&&Number.isFinite(n)&&n>=0?n:null;
    return [{...staffOption(owner),id:str(r['Request id']),created:requestDate(r['Date Created']),type:str(r['Leave Type']),start,end,days,portion:str(r['Full/Half Day']),level:str(r.Level),bf:str(r['Brought Forward Leave']).toUpperCase()==='Y'?'Yes':'No',status:statusLabel(r.Approval)}];
  }).sort((a,b)=>b.created.localeCompare(a.created)||b.start.localeCompare(a.start)||a.name.localeCompare(b.name,undefined,{sensitivity:'base'})||a.id.localeCompare(b.id));
}
function entitlementReport(ent,requests,staffRows,visible,types,year){
  return visible.flatMap(s=>types.filter(t=>t.entitlementRequired&&leaveTypeForStaff(t,s)).map(t=>({...staffOption(s),type:t.name,...balance(ent,requests,s,staffRows,year,t.name)}))).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'})||a.staffId.localeCompare(b.staffId));
}
module.exports={visibleLeaveStaff,ownerOfRequest,staffOption,leaveHistory,entitlementReport,statusLabel};
