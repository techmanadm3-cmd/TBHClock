const key=v=>String(v||'').trim();
const active=s=>String(s?.Status||'').trim().toUpperCase()==='ACTIVE';
const role=v=>String(v||'').trim().toUpperCase();
const reportingTo=s=>key(s?.['Reporting To']);
function hasDirectReports(user,rows){
  const id=key(user?.staffCode);
  return !!id&&rows.some(s=>active(s)&&key(s.Key)!==id&&reportingTo(s)===id);
}
function canOpenApproval(user,rows){
  return !!user&&(role(user.permission)==='TOP'||(['HOD','STAFF'].includes(role(user.permission))&&hasDirectReports(user,rows)));
}
function canApproveStaff(user,staffCode,rows){
  const actor=key(user?.staffCode),target=key(staffCode);
  if(!actor||!target||actor===target)return false;
  const staff=rows.find(s=>key(s.Key)===target);
  if(role(user.permission)==='TOP')return true;
  return ['HOD','STAFF'].includes(role(user.permission))&&!!staff&&reportingTo(staff)===actor;
}
function validateReportingTo(staffCode,superior,rows){
  const id=key(staffCode),parent=key(superior);
  if(!parent)return '';
  if(!id||parent===id)return 'Reporting To cannot be the employee themself.';
  const byId=new Map(rows.map(s=>[key(s.Key),s]));
  if(!active(byId.get(parent)))return 'Reporting To must be an active Staff record.';
  const seen=new Set([id]);
  let current=parent;
  while(current){
    if(seen.has(current))return 'Reporting To would create a circular reporting relationship.';
    seen.add(current);
    const row=byId.get(current);
    if(!row)break;
    current=reportingTo(row);
  }
  return '';
}
module.exports={reportingTo,hasDirectReports,canOpenApproval,canApproveStaff,validateReportingTo};
