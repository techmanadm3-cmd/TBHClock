const key=v=>String(v||'').trim();
const active=s=>String(s?.Status||'').trim().toUpperCase()==='ACTIVE';
const role=v=>String(v||'').trim().toUpperCase();
const reportingTo=s=>key(s?.['Reporting To']);
function hasDirectReports(user,rows){
  const id=key(user?.staffCode);
  return !!id&&rows.some(s=>active(s)&&key(s.Key)!==id&&reportingTo(s)===id);
}
// Column I alone controls the web role; a blank/unknown role never grants privilege.
function webRole(staff){
  const value=role(staff?.Permission1);
  return ['TOP','HOD','STAFF'].includes(value)?value:'STAFF';
}
// Column H alone controls approval authority, from the current Staff Master.
function approvalRole(user,rows){
  const id=key(user?.staffCode);
  if(!id)return 'STAFF';
  const matches=rows.filter(s=>key(s.Key)===id&&active(s));
  if(matches.length!==1)return 'STAFF';
  const value=role(matches[0].Permission);
  return ['TOP','HOD'].includes(value)?value:'STAFF';
}
function canOpenApproval(user,rows){
  return ['TOP','HOD'].includes(approvalRole(user,rows));
}
function canApproveStaff(user,staffCode,rows){
  const actor=key(user?.staffCode),target=key(staffCode);
  if(!actor||!target||actor===target)return false;
  const authority=approvalRole(user,rows);
  if(authority==='TOP')return true;
  if(authority!=='HOD')return false;
  const matches=rows.filter(s=>key(s.Key)===target);
  return matches.length===1&&reportingTo(matches[0])===actor;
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
module.exports={reportingTo,hasDirectReports,webRole,approvalRole,canOpenApproval,canApproveStaff,validateReportingTo};
