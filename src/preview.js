// The original authenticated actor is never replaced in the trusted-device cookie.
const PREVIEW_EMAIL='techmanstudies@gmail.com';
const PREVIEW_HEADER='x-tbh-preview-email';
const READ_ROUTES=new Set(['/api/auth/me','/api/me','/api/clock/context','/api/staff-list','/api/attendance/daily','/api/attendance/monthly','/api/attendance/photo','/api/report/day','/api/approval-center','/api/approval-center/leave','/api/approval-center/leave-attachment','/api/leave/form','/api/leave/calendar','/api/leave/balance','/api/hr/entitlements','/api/hr/calendar','/api/report/leave','/api/report/entitlement','/api/login-log','/api/activity-log','/api/ot/form','/api/ot/list','/api/ot/approval','/api/ot/image','/api/claim/form','/api/claim/report','/api/claim/approval','/api/claim/receipt','/api/hr/claim-entitlements']);
const emailOf=value=>String(value||'').trim().toLowerCase();
function canPreview(actor,authMode){return authMode==='sso'&&!!actor&&!actor.public&&emailOf(actor.email)===PREVIEW_EMAIL}
async function resolvePreview({actor,authMode,requested,method,path,loadMatches,makeUser}){
  const allowed=canPreview(actor,authMode);
  if(requested===undefined)return {user:actor?{...actor,canPreview:allowed,preview:false}:null};
  const fail=(status,error)=>({status,error});
  if(!allowed)return fail(403,'Staff preview is not available for this account.');
  if(method!=='GET'||!READ_ROUTES.has(path))return fail(403,'Preview is read-only.');
  if(typeof requested!=='string'||requested.length>254||!requested.trim())return fail(400,'Enter a valid active Staff email.');
  const email=emailOf(requested);
  if(email===emailOf(actor.email))return {user:{...actor,canPreview:true,preview:false}};
  const matches=await loadMatches(email);
  if(matches.length!==1)return fail(403,'Preview requires exactly one active Staff record for that email.');
  const user=makeUser(matches[0],email);
  if(!user.staffCode||!['TOP','HOD','STAFF'].includes(user.permission))return fail(403,'The Staff record has an invalid identity or permission.');
  return {user:{...user,canPreview:true,preview:true}};
}
module.exports={PREVIEW_HEADER,canPreview,resolvePreview};
