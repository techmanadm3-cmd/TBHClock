function role(user){return String(user?.permission||'').trim().toUpperCase()}
function department(value){return String(value||'').trim().toUpperCase()}
function canViewStaff(user,target){
  if(role(user)==='TOP')return true;
  if(role(user)==='HOD'){
    const own=department(user?.department);
    return !!own && own===department(target?.Department1);
  }
  if(role(user)==='STAFF'){
    const own=String(user?.staffCode||'').trim();
    return !!own && own===String(target?.Key||'').trim();
  }
  return false;
}
function canUseApproval(user){return ['TOP','HOD'].includes(role(user))}
function canApproveDepartment(user,targetDepartment){
  if(role(user)==='TOP')return true;
  const own=department(user?.department);
  return role(user)==='HOD' && !!own && own===department(targetDepartment);
}
module.exports={canViewStaff,canUseApproval,canApproveDepartment};
