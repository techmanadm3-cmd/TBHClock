const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {issueClockForm,verifyClockForm,clockFormEvidenceValid}=require('./src/clockForm');
const {itStaff,activeLeaveStaff,leaveTypes,leaveTypeForStaff,validateLeave,attachmentBytes,leaveRow,validHeaders}=require('./src/leave');
const {hrStaff,yearValue,amount,futureAnnualType,isAnnual,isAdvance,isUnpaid,unpaidEligibility,datedLeaveControls,checkUnpaid,parseEntitlements,matchingEntitlements,balance,checkBalance,ENT_HEADERS,active}=require('./src/entitlement');
const { GoogleSheetsClient } = require('./src/googleSheets');
const {runAccrual,FIRST_YEAR}=require('./src/annualAccrual');
const {LoginAudit,makeEvent,realAccessAllowed,canReadAudit}=require('./src/loginAudit');
const {ActivityAudit}=require('./src/activityAudit');
const {historyScope}=require('./src/historyAccess');
const {yearCalendar,holidayChange}=require('./src/companyCalendar');
const {visibleLeaveStaff,staffOption,leaveHistory,entitlementReport}=require('./src/leaveReports');
const {canOpenLeaveApproval,pendingItems,resolvePending,approvalUpdate,attachmentName}=require('./src/leaveApproval');
const { CLOCK_TYPES, LEAVE_CUTOVER, rowsToObjects, buildDailyAttendance, buildClockContext, validateClockEvent, lateForIn, normalizeDate, normalizeTime, parseTime, malaysiaNow, ymdToDmy, isBeforeJoinDate, isExplicitNonWorkingDay } = require('./src/attendance');

const PORT = Number(process.env.PORT || 8080);
const APP_SECRET = process.env.APP_SECRET || 'dev-secret-change-me';
const SPREADSHEET_ID = process.env.GOOGLE_SPREADSHEET_ID || '1VY4ZK4Upd6XBT-gdXxfd2ZbgfAlr5MdveDVoIeAGhTI';
const CACHE_SECONDS = Number(process.env.CLOCK_CACHE_SECONDS || 120);
const AUTH_MODE = String(process.env.AUTH_MODE || 'public').trim().toLowerCase();
const TRUSTED_DEVICE_DAYS = Math.max(1, Number(process.env.TRUSTED_DEVICE_DAYS || 180));
const APP_BASE_URL = String(process.env.APP_BASE_URL || 'https://tbhhr.techman.my').trim().replace(/\/+$/,'');
const GOOGLE_OAUTH_CLIENT_ID = String(process.env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
const GOOGLE_OAUTH_CLIENT_SECRET = String(process.env.GOOGLE_OAUTH_CLIENT_SECRET || '');
const UPLOAD_ROOT = process.env.UPLOAD_ROOT || path.join(__dirname,'uploads');
const CLOCK_IMAGE_ROOT = path.join(UPLOAD_ROOT,'clock-images');
const loginAudit=new LoginAudit({root:path.join(UPLOAD_ROOT,'login-audit-spool'),password:process.env.TBH_LOGIN_DB_PASSWORD});
const activityAudit=new ActivityAudit({root:path.join(UPLOAD_ROOT,'activity-audit-spool'),pool:loginAudit.pool,enabled:loginAudit.enabled});
const credentialsJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON ? JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON) : null;
const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || path.join(__dirname, 'secrets/google-service-account.json');
const sheets = new GoogleSheetsClient({ spreadsheetId: SPREADSHEET_ID, credentialsPath, credentialsJson });

const cache = new Map();
async function liveEntitlements(raw){return parseEntitlements(raw,await sheets.get("'AL Leave Table'!A:F",'UNFORMATTED_VALUE'));}
const clockSaveLocks = new Map();

function isDesktopClockRequest(req) {
  const ua = String(req.headers['user-agent'] || '');
  const mobileUa = /(Android|iPhone|iPad|iPod|Mobile)/i.test(ua);
  const desktopUa = /(Windows NT|Macintosh|X11|CrOS)/i.test(ua);
  const platform=String(req.headers['sec-ch-ua-platform']||'').trim().replace(/^"|"$/g,'');
  const androidHint=/^Android$/i.test(platform)&&!/(Windows NT|Macintosh|CrOS)/i.test(ua);
  return desktopUa && !mobileUa && !androidHint;
}
async function withClockSaveLock(key, fn) {
  const previous = clockSaveLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  const tail = previous.then(() => current);
  clockSaveLocks.set(key, tail);
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (clockSaveLocks.get(key) === tail) clockSaveLocks.delete(key);
  }
}

async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() < hit.exp) return hit.value;
  const value = await fn();
  cache.set(key, { value, exp: Date.now() + ttl * 1000 });
  return value;
}

function signSession(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', APP_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}
function verifySession(token) {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', APP_SECRET).update(body).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!data.exp || Date.now() > data.exp) return null;
  return data;
}
function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').filter(Boolean).map(x => { const i=x.indexOf('='); return [x.slice(0,i).trim(), decodeURIComponent(x.slice(i+1))]; }));
}
function json(res, code, body, headers={}) {
  res.writeHead(code, {'content-type':'application/json; charset=utf-8','cache-control':'no-store', ...headers});
  res.end(JSON.stringify(body));
}
async function readJson(req) {
  let body='',bytes=0;
  for await (const chunk of req) {
    bytes+=chunk.length;
    if(bytes>12*1024*1024){const e=new Error('Request too large');e.statusCode=413;throw e}
    body+=chunk;
  }
  return body ? JSON.parse(body) : {};
}
const PUBLIC_USER={staffCode:'',name:'Public Access',department:'',permission:'TOP',email:'',public:true};

function normalizeEmail(value){ return String(value||'').trim().toLowerCase(); }
function staffEmails(staff){
  return [staff?.Email,staff?.['Company Email']].map(normalizeEmail).filter(Boolean);
}
function staffUser(staff,email=''){
  return {
    staffCode:String(staff?.Key||'').trim(),
    name:String(staff?.['Staff Name']||staff?.Key||'').trim(),
    department:String(staff?.Department1||'').trim(),
    permission:webRole(staff),
    email:normalizeEmail(email||staff?.Email||staff?.['Company Email']),
    public:false
  };
}
function findActiveStaffByEmail(staffRows,email){
  const wanted=normalizeEmail(email);
  return staffRows.filter(staff=>
    String(staff?.Status||'').trim().toLowerCase()==='active' &&
    staffEmails(staff).includes(wanted)
  );
}
function providerReady(provider){
  if(provider==='google') return !!(GOOGLE_OAUTH_CLIENT_ID&&GOOGLE_OAUTH_CLIENT_SECRET);
  return false;
}
function oauthProvider(provider){
  if(provider==='google'){
    return {
      clientId:GOOGLE_OAUTH_CLIENT_ID,
      clientSecret:GOOGLE_OAUTH_CLIENT_SECRET,
      authorizeUrl:'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl:'https://oauth2.googleapis.com/token',
      userInfoUrl:'https://openidconnect.googleapis.com/v1/userinfo',
      scope:'openid email profile'
    };
  }
  return null;
}
function oauthCallbackUrl(provider){
  return `${APP_BASE_URL}/api/auth/callback/${provider}`;
}
function base64urlSha256(value){
  return crypto.createHash('sha256').update(value).digest('base64url');
}
function trustedCookie(token,maxAge){
  return `tbh_device=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
function clearTrustedCookie(){
  return 'tbh_device=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0';
}
function oauthCookie(token,maxAge=600){
  return `tbh_oauth=${encodeURIComponent(token)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`;
}
function clearOauthCookie(){
  return 'tbh_oauth=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0';
}
function redirect(res,location,headers={}){
  res.writeHead(302,{location,...headers});
  res.end();
}
function auditDevice(req){
  const c=cookies(req),saved=verifySession(c.tbh_audit_device);
  if(saved?.kind==='audit_device'&&/^[a-f0-9-]{32,64}$/.test(saved.id||''))return saved.id;
  return verifySession(c.tbh_device)?.staffCode?crypto.createHmac('sha256',APP_SECRET).update('audit-device:'+c.tbh_device).digest('hex'):crypto.randomUUID();
}
function auditDeviceCookie(id){
  const age=180*86400,token=signSession({kind:'audit_device',id,exp:Date.now()+age*1000});
  return 'tbh_audit_device='+encodeURIComponent(token)+'; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age='+age;
}
function logAuth(req,event,user,deviceId,remark=''){
  try{
    loginAudit.record(makeEvent({event,user,deviceId,remark,ua:req.headers['user-agent'],ip:String(req.headers['x-real-ip']||'')}));
  }catch{console.error('LOGIN_AUDIT_EVENT_ERROR')}
}
function authErrorRedirect(res,message){
  return redirect(res,`/?auth_error=${encodeURIComponent(String(message||'Sign-in failed.'))}`,{'set-cookie':clearOauthCookie()});
}
function buildOauthStart(provider){
  const cfg=oauthProvider(provider);
  if(!cfg||!providerReady(provider)){
    const e=new Error('Google Sign-In is not configured.');
    e.statusCode=503;
    throw e;
  }
  const state=crypto.randomBytes(24).toString('base64url');
  const verifier=crypto.randomBytes(48).toString('base64url');
  const params=new URLSearchParams({
    client_id:cfg.clientId,
    redirect_uri:oauthCallbackUrl(provider),
    response_type:'code',
    scope:cfg.scope,
    state,
    code_challenge:base64urlSha256(verifier),
    code_challenge_method:'S256'
  });
  if(provider==='google') params.set('prompt','select_account');
  const temp=signSession({provider,state,verifier,exp:Date.now()+10*60*1000});
  return {url:cfg.authorizeUrl+'?'+params.toString(),cookie:oauthCookie(temp)};
}
async function exchangeOauthCode(provider,code,verifier){
  const cfg=oauthProvider(provider);
  const body=new URLSearchParams({
    client_id:cfg.clientId,
    client_secret:cfg.clientSecret,
    code:String(code||''),
    redirect_uri:oauthCallbackUrl(provider),
    grant_type:'authorization_code',
    code_verifier:String(verifier||'')
  });
  const response=await fetch(cfg.tokenUrl,{
    method:'POST',
    headers:{'content-type':'application/x-www-form-urlencoded'},
    body
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok||!data.access_token){
    throw Object.assign(new Error('Identity provider token exchange failed.'),{statusCode:401});
  }
  return data.access_token;
}
async function oauthEmail(provider,accessToken){
  const cfg=oauthProvider(provider);
  const response=await fetch(cfg.userInfoUrl,{headers:{authorization:`Bearer ${accessToken}`}});
  const data=await response.json().catch(()=>({}));
  if(!response.ok) throw Object.assign(new Error('Unable to read the signed-in account.'),{statusCode:401});
  if(provider!=='google'||data.email_verified!==true) throw Object.assign(new Error('Google email is not verified.'),{statusCode:403});
  return normalizeEmail(data.email);
}
async function resolveUser(req){
  if(AUTH_MODE!=='sso') return PUBLIC_USER;
  const session=verifySession(cookies(req).tbh_device);
  if(!session?.staffCode||!session?.email) return null;
  const staffRows=await loadStaff();
  const staff=staffRows.find(s=>String(s.Key||'').trim()===String(session.staffCode||'').trim());
  if(!staff||String(staff.Status||'').trim().toLowerCase()!=='active') return null;
  if(!staffEmails(staff).includes(normalizeEmail(session.email))) return null;
  return staffUser(staff,session.email);
}

async function loadStaff() { return rowsToObjects(await cached('staff', 60, () => sheets.get('Staff!A:AI'))); }
async function loadClock() { return rowsToObjects(await cached('clock', CACHE_SECONDS, () => sheets.get('Clock!A:T'))); }
async function loadOT() { return rowsToObjects(await cached('ot', CACHE_SECONDS, () => sheets.get('OT!A:Y'))); }
async function loadDateDim() { return rowsToObjects(await cached('datedim', 3600, () => sheets.get('DateDim!A:D'))); }
async function loadScheduleRules() { return rowsToObjects(await cached('schedrules', 60, () => sheets.get('HR_ScheduleRules!A1:N500'))); }
async function loadStaffSchedule() { return rowsToObjects(await cached('staffsched', 60, () => sheets.get('HR_StaffSchedule!A1:J1000'))); }

function ymdToDmyLocal(ymd){return ymdToDmy(ymd)}
const GPS_MAX_ACCURACY_M=50;
function normalizeClockLocation(location) {
  if(!location || typeof location!=='object') throw new Error('Location is required. Please enable Location permission.');
  const latitude=Number(location.latitude);
  const longitude=Number(location.longitude);
  const accuracy=Number(location.accuracy);
  const capturedAt=String(location.capturedAt||'').trim();
  const capturedMs=Date.parse(capturedAt);
  if(typeof location.latitude!=='number'||!Number.isFinite(latitude)||latitude < -90||latitude > 90) throw new Error('Invalid latitude received from device.');
  if(typeof location.longitude!=='number'||!Number.isFinite(longitude)||longitude < -180||longitude > 180) throw new Error('Invalid longitude received from device.');
  if(typeof location.accuracy!=='number'||!Number.isFinite(accuracy)||accuracy < 0) throw new Error('Invalid GPS accuracy received from device.');
  if(accuracy>GPS_MAX_ACCURACY_M){const e=new Error('GPS accuracy is too low for Clock. Enable Precise Location and retry (maximum 50 m).');e.code='LOCATION_ACCURACY_LOW';throw e}
  if(!Number.isFinite(capturedMs)) throw new Error('Invalid Location capture time.');
  // Capture receipt belongs to the signed form window, checked by clockFormEvidenceValid.
  return {latitude,longitude,accuracy,capturedAt:new Date(capturedMs).toISOString()};
}
function serializeClockLocation(location) {
  const p=normalizeClockLocation(location);
  return ['GPS',p.latitude.toFixed(6),p.longitude.toFixed(6),Math.round(p.accuracy),p.capturedAt].join('|');
}
function buildClockKey(date,staffName,type) {
  return String(date||'')+String(staffName||'').trim()+String(type||'').trim();
}
function clockMinutes(value) {
  if(!value) return null;
  const m=String(value).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if(!m) return null;
  return Number(m[1])*60+Number(m[2])+Number(m[3]||0)/60;
}
function durationMinutesLabel(value) {
  if(value==null || !Number.isFinite(value)) return '';
  const mins=Math.max(0,Math.round(value));
  return `${String(Math.floor(mins/60)).padStart(2,'0')}:${String(mins%60).padStart(2,'0')}`;
}
function approvedValue(value) {
  const v=String(value||'').trim().toLowerCase();
  return !!v && !['no','false','rejected','reject','declined','pending'].includes(v) && (v.includes('approv') || ['yes','true','1'].includes(v));
}
function sumOtMinutes(rows) {
  return rows.reduce((sum,r)=>sum+(clockMinutes(r['Estimated Hours of OT'])||0),0);
}
function time12(value) {
  const mins=parseTime(value);
  if(mins==null) return String(value||'');
  let hour=Math.floor(mins/60)%24;
  const minute=Math.floor(mins%60);
  const suffix=hour>=12?'PM':'AM';
  hour=hour%12||12;
  return `${hour}:${String(minute).padStart(2,'0')} ${suffix}`;
}
function approvalActor(staff,user){
  return String(
    staff?.Email ||
    staff?.['Email Address'] ||
    staff?.['Work Email'] ||
    staff?.Username ||
    user?.name ||
    user?.staffCode ||
    'Approver'
  ).trim();
}
function approvalByText(action,actor,now=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{
    timeZone:'Asia/Kuala_Lumpur',
    year:'numeric',month:'2-digit',day:'2-digit',
    hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true
  }).formatToParts(now).map(x=>[x.type,x.value]));
  const prefix=action==='approve'?'Approve by':'Reject by';
  return `${prefix} ${actor} ${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second} ${String(parts.dayPeriod||'').toUpperCase()}`;
}

const {canViewStaff}=require('./src/access');
const {monthBounds,visibleStaff,localPhotoName,buildClockEvidenceIndex,clockEvidence,approvedLeaveForStaff,buildMonthlyAttendance}=require('./src/monthlyAttendance');
const {reportingTo,webRole,approvalRole,canOpenApproval,canApproveStaff,validateReportingTo}=require('./src/hierarchy');
const {PREVIEW_HEADER,resolvePreview}=require('./src/preview');

function approvalPermission(value){
  return String(value||'').trim().toUpperCase();
}
function sheetColumnLetter(index){
  let n=Number(index)+1,out='';
  while(n>0){const r=(n-1)%26;out=String.fromCharCode(65+r)+out;n=Math.floor((n-1)/26)}
  return out;
}
function canEditStaffRecord(user,editorStaff,targetStaff){
  return !user?.preview&&(user?.public?user.permission==='TOP':String(editorStaff?.Status||'').trim().toUpperCase()==='ACTIVE'&&webRole(editorStaff)==='TOP');
}
function normalizeApprovalItem(r,staffByKey,sheetRow=null,assignments=[],rules=[]){
  const staffCode=String(r['Staff Name']||'');
  const s=staffByKey.get(staffCode)||{};
  const computed=String(r.Type||'').trim().toUpperCase()==='IN'?lateForIn(s,r,assignments,rules):null;
  const knownLate=computed?.lateMinutes!=null;
  return {
    key:r.Key||'',
    sheetRow,
    date:r.Date||'',
    time:r.Time||'',
    staffCode,
    name:r.Name||s['Staff Name']||staffCode,
    department:r.Department||s.Department1||s.Department||'',
    approvalDepartment:s.Department1||r.Department||'',
    type:r.Type||'',
    remarks:r.Remarks||'',
    adjustment:r.Adjustment||'',
    approval:r.Approval||'',
    approvalBy:r['Approvel By']||'',
    position:r.Position||s.Position||s['Job Title']||s.Department||'',
    permission:r.Permission||s.Permission||'',
    lateTime:knownLate?(computed.schedule?.rule?.['Start Time']||''):(r['Late Time']||''),
    lateResult:knownLate?(computed.lateMinutes>0?'Late':''):(r['Late Result']||''),
    totalLate:knownLate?computed.lateMinutes:(r['Total Late']||'')
  };
}
function isLateApprovalCandidate(item){
  const type=String(item.type||'').trim().toUpperCase();
  const lateResult=String(item.lateResult||'').trim().toUpperCase();
  const approval=String(item.approval||'').trim();
  const position=approvalPermission(item.position);
  return type==='IN' &&
    lateResult==='LATE' &&
    !approval &&
    position!=='HOD' &&
    position!=='TOP';
}
function isAdjustmentApprovalCandidate(item){
  const adjustment=String(item.adjustment||'').trim().toUpperCase();
  const approval=String(item.approval||'').trim().toUpperCase();
  return adjustment==='YES' && (!approval || approval==='PENDING');
}
function canAccessAdjustmentApproval(user,approverStaff,item,staffRows){
  return canApproveStaff(user,item.staffCode,staffRows);
}
function canAccessLateApproval(user,approverStaff,item,staffRows){
  return canAccessAdjustmentApproval(user,approverStaff,item,staffRows);
}

function saveClockImage(image,staffCode,dateYmd,time){
  if(!image||!image.dataUrl) throw new Error('Clock Image is required');
  const mime=String(image.type||'').toLowerCase();
  const extByMime={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
  const ext=extByMime[mime];
  if(!ext) throw new Error('Clock Image must be JPEG, PNG or WebP');
  const m=String(image.dataUrl).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if(!m||m[1].toLowerCase()!==mime) throw new Error('Invalid Clock Image');
  const buffer=Buffer.from(m[2],'base64');
  if(!buffer.length) throw new Error('Clock Image is required');
  if(buffer.length>8*1024*1024) throw new Error('Clock Image must be 8 MB or smaller');
  fs.mkdirSync(CLOCK_IMAGE_ROOT,{recursive:true});
  const safeStaff=String(staffCode||'staff').replace(/[^A-Za-z0-9_-]/g,'_');
  const name=`${String(dateYmd).replace(/-/g,'')}_${String(time).replace(/:/g,'')}_${safeStaff}_${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(CLOCK_IMAGE_ROOT,name),buffer,{mode:0o600});
  return `clock-images/${name}`;
}
const routeOT=require('./src/otRoutes').createOTHandler({sheets,lock:withClockSaveLock,audit:activityAudit,cache,readJson,json,loadClock,loadDateDim,loadStaffSchedule,loadScheduleRules,authMode:AUTH_MODE});
async function routeApi(req, res, url) {
  // All preview mutations are denied, including future routes and auth actions.
  if(req.headers[PREVIEW_HEADER]!==undefined&&req.method!=='GET')return json(res,403,{error:'Preview is read-only.'});
  if(req.method==='GET'&&url.pathname==='/api/health/activity-audit'){
    const ok=await activityAudit.health();return json(res,ok?200:503,{activityAudit:ok});
  }
  if(req.method==='GET'&&url.pathname==='/api/health/login-audit'){
    const ok=await loginAudit.health();return json(res,ok?200:503,{loginAudit:ok});
  }
  if (req.method === 'GET' && url.pathname === '/api/health') {
    if (url.searchParams.get('deep') === '1') {
      const rows = await sheets.get('HR_Settings!A1:D20');
      const sourceOk = rows.some(r => String(r[0] || '').trim() === 'SOURCE_OF_TRUTH' && String(r[1] || '').trim() === 'GOOGLE_SHEETS');
      if (!sourceOk) return json(res, 503, {ok:false, service:'tbh-hr-webapp', googleSheets:false});
      return json(res, 200, {ok:true, service:'tbh-hr-webapp', googleSheets:true});
    }
    return json(res, 200, {ok:true, service:'tbh-hr-webapp'});
  }
  if(req.method==='GET'&&url.pathname==='/api/auth/config'){
    return json(res,200,{
      mode:AUTH_MODE,
      trustedDeviceDays:TRUSTED_DEVICE_DAYS,
      providers:{
        google:providerReady('google')
      }
    });
  }

  if(req.method==='GET'&&url.pathname.startsWith('/api/auth/login/')){
    if(AUTH_MODE!=='sso') return json(res,400,{error:'SSO login is not enabled.'});
    const provider=String(url.pathname.slice('/api/auth/login/'.length)||'').trim().toLowerCase();
    if(provider!=='google') return json(res,404,{error:'Unknown sign-in provider.'});
    const start=buildOauthStart(provider);
    return redirect(res,start.url,{'set-cookie':start.cookie});
  }

  if(req.method==='GET'&&url.pathname.startsWith('/api/auth/callback/')){
    if(AUTH_MODE!=='sso') return authErrorRedirect(res,'SSO login is not enabled.');
    const provider=String(url.pathname.slice('/api/auth/callback/'.length)||'').trim().toLowerCase();
    if(provider!=='google') return authErrorRedirect(res,'Unknown sign-in provider.');
    const state=String(url.searchParams.get('state')||'');
    const code=String(url.searchParams.get('code')||'');
    const temp=verifySession(cookies(req).tbh_oauth);
    if(!temp||temp.provider!==provider||!state||state!==temp.state){
      return authErrorRedirect(res,'Sign-in session expired. Please try again.');
    }
    const deviceId=auditDevice(req);
    let verifiedEmail='';
    const fail=(message,reason)=>{
      logAuth(req,'Failed Login',{email:verifiedEmail},deviceId,reason);
      return authErrorRedirect(res,message);
    };
    if(url.searchParams.get('error'))return fail('Sign-in was cancelled or denied.','Cancelled or denied');
    if(!code)return fail('Sign-in session expired. Please try again.','Missing authorization code');

    try{
      const accessToken=await exchangeOauthCode(provider,code,temp.verifier);
      const email=await oauthEmail(provider,accessToken);
      verifiedEmail=email;
      if(!email)return fail('The signed-in account did not provide an email address.','Verified email unavailable');

      const matches=findActiveStaffByEmail(await loadStaff(),email);
      if(matches.length===0)return fail('This email is not registered as an active staff.','No active staff match');
      if(matches.length>1)return fail('This email is linked to more than one active staff record.','Multiple active staff matches');

      const staff=matches[0];
      const maxAge=Math.floor(TRUSTED_DEVICE_DAYS*24*60*60);
      const token=signSession({
        staffCode:String(staff.Key||'').trim(),
        email,
        provider,
        exp:Date.now()+maxAge*1000
      });
      logAuth(req,'Login',staffUser(staff,email),deviceId);
      return redirect(res,'/',{
        'set-cookie':[trustedCookie(token,maxAge),clearOauthCookie(),auditDeviceCookie(deviceId)]
      });
    }catch(err){
      return fail(err?.message||'Sign-in failed.','Authentication exchange or staff lookup failed');
    }
  }

  if(req.method==='POST'&&url.pathname==='/api/auth/logout'){
    // Failure to resolve or log must never prevent clearing a real session.
    if(AUTH_MODE==='sso')try{const real=await resolveUser(req);if(realAccessAllowed(real,req.headers[PREVIEW_HEADER],{}))logAuth(req,'Logout',real,auditDevice(req))}catch{}
    return json(res,200,{ok:true},{'set-cookie':clearTrustedCookie()});
  }

  const actor = await resolveUser(req);
  if(!actor)return json(res,401,{error:'Device setup required.'},{'set-cookie':clearTrustedCookie()});
  const preview=await resolvePreview({actor,authMode:AUTH_MODE,requested:req.headers[PREVIEW_HEADER],method:req.method,path:url.pathname,
    loadMatches:async email=>findActiveStaffByEmail(await loadStaff(),email),makeUser:staffUser});
  if(preview.error)return json(res,preview.status,{error:preview.error},{'cache-control':'no-store'});
  const user=preview.user;
  if(user){
    const staffRows=await loadStaff();
    user.approvalPermission=approvalRole(user,staffRows);
    user.canOpenApproval=canOpenApproval(user,staffRows);
    user.canOpenLeaveApproval=AUTH_MODE==='sso'&&canOpenLeaveApproval(user,staffRows);
    user.canUseLeave=AUTH_MODE==='sso'&&!!activeLeaveStaff(user,staffRows);
    user.canOpenClaimApproval=AUTH_MODE==='sso'&&require('./src/claim').canOpenClaimApproval(user,staffRows);
    user.canUseOT=user.canUseLeave;
    user.canOpenOTApproval=AUTH_MODE==='sso'&&require('./src/overtime').canOpen(user,staffRows);
    user.canUseHR=AUTH_MODE==='sso'&&!!hrStaff(user,staffRows);
    user.canUseClaimEntitlement=AUTH_MODE==='sso'&&require('./src/claimEntitlement').permissions(user,staffRows).view;
    user.canViewLoginLog=AUTH_MODE==='sso'&&canReadAudit(actor,staffRows,req.headers[PREVIEW_HEADER],user);
    user.canViewHistory=AUTH_MODE==='sso'&&!!historyScope(actor,staffRows,req.headers[PREVIEW_HEADER],user);
  }
  if(req.method==='GET'&&url.pathname==='/api/auth/me'){
    if(!user) return json(res,401,{error:'Device setup required.'},{'set-cookie':clearTrustedCookie()});
    return json(res,200,{user},{'cache-control':'no-store'});
  }
  if(req.method==='GET'&&url.pathname==='/api/me'){
    if(!user) return json(res,401,{error:'Device setup required.'},{'set-cookie':clearTrustedCookie()});
    return json(res,200,{user},{'cache-control':'no-store'});
  }
  if(!user) return json(res,401,{error:'Device setup required.'},{'set-cookie':clearTrustedCookie()});
  if(['/api/hr/claim-entitlements','/api/hr/claim-entitlements/save'].includes(url.pathname))return await require('./src/claimEntitlement').createHandler({sheets,authMode:AUTH_MODE,rowsToObjects,json,readJson,lock:withClockSaveLock,audit:activityAudit})(req,res,url,user);
  if(url.pathname.startsWith('/api/claim/'))return await require('./src/claim').createClaimReader({sheets,authMode:AUTH_MODE,rowsToObjects,json,policy:process.env.TBH_CLAIM_POLICY,readJson,lock:withClockSaveLock,audit:activityAudit,uploadRoot:UPLOAD_ROOT})(req,res,url,user);
  if(url.pathname.startsWith('/api/ot/'))return await routeOT(req,res,url,user);
  if(req.method==='POST'&&url.pathname==='/api/auth/access'){
    if(AUTH_MODE!=='sso'||!realAccessAllowed(actor,req.headers[PREVIEW_HEADER],await readJson(req)))return json(res,403,{error:'Real authenticated session required.'});
    const deviceId=auditDevice(req);
    logAuth(req,'Access',actor,deviceId);
    return json(res,200,{ok:true},{'set-cookie':auditDeviceCookie(deviceId)});
  }
  if(req.method==='GET'&&url.pathname==='/api/activity-log'){
    const scope=AUTH_MODE==='sso'&&historyScope(actor,rowsToObjects(await sheets.get('Staff!A:AI')),req.headers[PREVIEW_HEADER],user);
    if(!scope)return json(res,403,{error:'History requires an active authenticated staff identity.'});
    try{return json(res,200,await activityAudit.list({scopeIds:scope.ids,day:url.searchParams.get('day')||malaysiaNow().date,module:url.searchParams.get('module')||'',action:url.searchParams.get('action')||'',staffId:url.searchParams.get('staffId')||'',search:url.searchParams.get('search')||'',result:url.searchParams.get('result')||'',page:url.searchParams.get('page')}),{'cache-control':'private, no-store'})}
    catch{return json(res,503,{error:'Activity log is temporarily unavailable or the filter is invalid.'})}
  }
  if(req.method==='GET'&&url.pathname==='/api/login-log'){
    if(AUTH_MODE!=='sso'||!canReadAudit(actor,rowsToObjects(await sheets.get('Staff!A:AI')),req.headers[PREVIEW_HEADER],user))return json(res,403,{error:'Login log is restricted to active authenticated IT staff.'});
    try{return json(res,200,await loginAudit.list({day:url.searchParams.get('day')||malaysiaNow().date,department:url.searchParams.get('department')||'',staffId:url.searchParams.get('staffId')||'',event:url.searchParams.get('event')||'',page:url.searchParams.get('page')}),{'cache-control':'private, no-store'})}
    catch{return json(res,503,{error:'Login log is temporarily unavailable or the filter is invalid.'})}
  }
  if (req.method === 'GET' && url.pathname.startsWith('/api/clock-image/')) {
    const name=path.basename(url.pathname.slice('/api/clock-image/'.length));
    const file=path.join(CLOCK_IMAGE_ROOT,name);
    if(!name||!file.startsWith(CLOCK_IMAGE_ROOT)||!fs.existsSync(file)) return json(res,404,{error:'Clock Image not found'});
    const ext=path.extname(file).toLowerCase();
    const types={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'};
    res.writeHead(200,{'content-type':types[ext]||'application/octet-stream','cache-control':'private, max-age=300'});
    return fs.createReadStream(file).pipe(res);
  }

  if(req.method==='GET'&&url.pathname==='/api/clock/form'){
    if(user.preview||isDesktopClockRequest(req))return json(res,403,{error:'Clock Form is only available on your mobile device.'});
    return json(res,200,issueClockForm(user,APP_SECRET));
  }

  if (req.method === 'GET' && url.pathname === '/api/clock/context') {
    const now=malaysiaNow();
    const requested=url.searchParams.get('date');
    const date=normalizeDate(requested||now.date);
    const adjustment=url.searchParams.get('adjustment')==='Yes';
    const time=adjustment?normalizeTime(url.searchParams.get('time')):now.time;
    const staffCode=AUTH_MODE==='sso'?String(user.staffCode||'').trim():String(url.searchParams.get('staffCode')||'').trim();
    if(!date||!time||date>now.date)return json(res,400,{error:'Invalid date or time'});
    if(!staffCode)return json(res,400,{error:'Please select Staff Name.'});
    const [staffRows,rawClock,dateDimRows,scheduleRules,scheduleAssignments]=await Promise.all([
      loadStaff(),sheets.get('Clock!A:T'),loadDateDim(),loadScheduleRules(),loadStaffSchedule()
    ]);
    const staff=staffRows.find(s=>String(s.Key||'').trim()===staffCode&&String(s.Status||'').trim().toLowerCase()==='active');
    if(!staff)return json(res,404,{error:'Active staff record not found'});
    let approvedLeaves=[],leaveDataAvailable=false;
    // No Leave Request dependency during the 2026 legacy transition. In 2027,
    // use current approved requests and the same ownership/date logic as Attendance.
    if(date>=LEAVE_CUTOVER){
      try{
        const raw=await sheets.get("'Leave Request'!A:X");
        if(validHeaders(raw[0])){
          approvedLeaves=approvedLeaveForStaff(staff,staffRows,rowsToObjects(raw));
          leaveDataAvailable=true;
        }
      }catch(e){console.warn('Clock context: leave verification unavailable');}
    }
    return json(res,200,buildClockContext({dateYmd:date,time,staff,clockRows:rowsToObjects(rawClock),dateDimRows,assignments:scheduleAssignments,rules:scheduleRules,approvedLeaves,leaveDataAvailable}));
  }

  // HR Settings Calendar: existing entitlement-management permission; only PH column is editable.
  if(['/api/hr/calendar','/api/hr/calendar/save'].includes(url.pathname)){
    const staffRows=rowsToObjects(await sheets.get('Staff!A:AI'));
    if(AUTH_MODE!=='sso'||!hrStaff(user,staffRows))return json(res,403,{error:'HR Settings is available only to active HR and IT staff.'});
    if(req.method==='GET'&&url.pathname==='/api/hr/calendar'){
      const year=yearValue(url.searchParams.get('year'));
      if(!year)return json(res,400,{error:'Select a valid year.'});
      return json(res,200,{...yearCalendar(await sheets.get('DateDim!A:D'),year),readOnly:!!user.preview});
    }
    if(req.method!=='POST'||url.pathname!=='/api/hr/calendar/save')return json(res,405,{error:'Method not allowed.'});
    if(user.preview)return json(res,403,{error:'Preview is read-only.'});
    const body=await readJson(req);
    return await withClockSaveLock('company-calendar-write',async()=>{
      let change;
      try{change=holidayChange(await sheets.get('DateDim!A:D'),body)}catch(e){return json(res,409,{error:e.message})}
      await activityAudit.run(user,{module:'Calendar',action:change.holiday?(body.previous?'Edit':'Add'):'Remove',recordId:body.date,before:{Holiday:body.previous},after:{Holiday:change.holiday}},async()=>{
        await sheets.update('DateDim!D'+change.row+':D'+change.row,[change.holiday],'RAW');
      });
      cache.delete('datedim');
      return json(res,200,{ok:true});
    });
  }

  // HR Settings is restricted to active HR and IT staff, regardless of web role.
  if(url.pathname==='/api/hr/entitlements'||url.pathname==='/api/hr/entitlements/save'){
    const staffRows=rowsToObjects(await sheets.get('Staff!A:AI'));
    if(AUTH_MODE!=='sso'||!hrStaff(user,staffRows))return json(res,403,{error:'HR Settings is available only to active HR and IT staff.'});
    const types=leaveTypes(rowsToObjects(await sheets.get("'Leave Type'!A:C"))).filter(t=>t.entitlementRequired);
    if(req.method==='GET'&&url.pathname==='/api/hr/entitlements'){
      const year=yearValue(url.searchParams.get('year'));
      if(!year)return json(res,400,{error:'Select a valid year.'});
      const [raw,requestRaw]=await Promise.all([sheets.get("'Leave Entitlement'!A:F"),sheets.get("'Leave Request'!A:X")]);
      if(!validHeaders(requestRaw[0]))return json(res,409,{error:'Leave Request columns changed. Contact IT.'});
      const ent=await liveEntitlements(raw),requests=rowsToObjects(requestRaw);
      const staff=staffRows.filter(s=>active(s)&&String(s.Key||'').trim()).map(s=>({staffId:String(s.Key).trim(),name:s['Staff Name'],department:s.Department1}));
      const items=staff.flatMap(s=>{
        const record=staffRows.find(r=>String(r.Key).trim()===s.staffId);
        return types.filter(t=>leaveTypeForStaff(t,record)).map(t=>({...s,type:t.name,...balance(ent,requests,record,staffRows,year,t.name)}));
      });
      return json(res,200,{year,staff,types,items,readOnly:!!user.preview});
    }
    if(req.method!=='POST'||url.pathname!=='/api/hr/entitlements/save')return json(res,405,{error:'Method not allowed.'});
    if(user.preview)return json(res,403,{error:'Preview is read-only.'});
    const body=await readJson(req),year=yearValue(body?.year),managed=isAnnual(body?.type)&&Number(year)>=FIRST_YEAR,entitlement=managed?'':amount(body?.entitlement),bf=amount(body?.bf);
    const targets=staffRows.filter(s=>active(s)&&String(s.Key||'').trim()===body?.staffId);
    if(!year||targets.length!==1||!types.some(t=>t.name===body?.type&&leaveTypeForStaff(t,targets[0]))||entitlement===null||bf===null)return json(res,400,{error:'Select valid staff, year, leave type and non-negative entitlement/BF.'});
    const target=targets[0];
    return await withClockSaveLock('leave-submit',async()=>{
      const [raw,requestRaw]=await Promise.all([sheets.get("'Leave Entitlement'!A:F"),sheets.get("'Leave Request'!A:X")]);
      if(!validHeaders(requestRaw[0]))return json(res,409,{error:'Leave Request columns changed. Contact IT.'});
      const ent=await liveEntitlements(raw),matches=matchingEntitlements(ent,target,staffRows,year,body.type);
      const sameName=staffRows.filter(s=>String(s['Staff Name']||'').trim().toUpperCase()===String(target['Staff Name']||'').trim().toUpperCase()).length;
      if(matches.length>1||(sameName!==1&&ent.some(r=>r.year===year&&r.type===body.type&&!r.staffId&&r.name.toUpperCase()===String(target['Staff Name']||'').trim().toUpperCase())))return json(res,409,{error:'Duplicate or ambiguous entitlement. Contact IT.'});
      const current=balance(ent,rowsToObjects(requestRaw),target,staffRows,year,body.type);
      // Never silently reduce an allowance below existing approved + pending use.
      if((!managed&&entitlement+1e-8<current.approved+current.pending)||bf+1e-8<current.bfApproved+current.bfPending)return json(res,409,{error:'Entitlement cannot be lower than existing approved and pending leave.'});
      const row=[Number(year),target['Staff Name'],body.type,entitlement,bf,String(target.Key).trim()];
      await activityAudit.run(user,{module:'Leave Entitlement',action:matches.length?'Edit':'Add',recordId:[target.Key,year,body.type].join(' | '),targetStaffId:target.Key,before:matches.length?{Year:year,'Leave Type':body.type,Entitlement:matches[0].entitlement,BF:matches[0].bf}:{},after:{Year:year,'Leave Type':body.type,Entitlement:entitlement,BF:bf}},async()=>{
        if(!String(raw[0]?.[5]||'').trim())await sheets.update("'Leave Entitlement'!F1:F1",[ENT_HEADERS[5]],'RAW');
        if(matches.length)await sheets.update("'Leave Entitlement'!A"+matches[0].row+":F"+matches[0].row,row,'RAW');
        else await sheets.append("'Leave Entitlement'!A:F",row,'RAW');
      });
      return json(res,200,{ok:true});
    });
  }

  // Read-only leave reports for active staff; existing Staff/HOD/TOP data scope remains enforced.
  if(req.method==='GET'&&['/api/report/leave','/api/report/entitlement'].includes(url.pathname)){
    const staffRows=rowsToObjects(await sheets.get('Staff!A:AI'));
    if(AUTH_MODE!=='sso'||!activeLeaveStaff(user,staffRows))return json(res,403,{error:'Leave reports require an active staff account.'});
    const year=yearValue(url.searchParams.get('year'));
    if(!year)return json(res,400,{error:'Select a valid year.'});
    const visible=visibleLeaveStaff(user,staffRows);
    const raw=await sheets.get("'Leave Request'!A:X");
    if(!validHeaders(raw[0]))return json(res,409,{error:'Leave Request columns changed. Contact IT.'});
    const requests=rowsToObjects(raw);
    if(url.pathname==='/api/report/leave')return json(res,200,{year,staff:visible.map(staffOption),items:leaveHistory(requests,staffRows,visible,year)});
    const [typeRaw,entRaw]=await Promise.all([sheets.get("'Leave Type'!A:C"),sheets.get("'Leave Entitlement'!A:F")]);
    const activeVisible=visible.filter(active);
    return json(res,200,{year,staff:activeVisible.map(staffOption),items:entitlementReport(await liveEntitlements(entRaw),requests,staffRows,activeVisible,leaveTypes(rowsToObjects(typeRaw)),year)});
  }

  if(req.method==='GET'&&url.pathname==='/api/leave/balance'){
    const staffRows=rowsToObjects(await sheets.get('Staff!A:AI'));
    const staff=AUTH_MODE==='sso'&&activeLeaveStaff(user,staffRows);
    if(!staff)return json(res,403,{error:'Leave requires an active staff account.'});
    const year=yearValue(url.searchParams.get('year'));
    if(!year)return json(res,400,{error:'Select a valid year.'});
    const [typeRaw,raw,requestRaw]=await Promise.all([sheets.get("'Leave Type'!A:C"),sheets.get("'Leave Entitlement'!A:F"),sheets.get("'Leave Request'!A:X")]);
    if(!validHeaders(requestRaw[0]))return json(res,409,{error:'Leave Request columns changed. Contact IT.'});
    const ent=await liveEntitlements(raw),requests=rowsToObjects(requestRaw);
    const items=leaveTypes(rowsToObjects(typeRaw)).filter(t=>t.entitlementRequired&&leaveTypeForStaff(t,staff)).map(t=>({type:t.name,...balance(ent,requests,staff,staffRows,year,t.name)}));
    const start=normalizeDate(url.searchParams.get('start'));
    if(start&&start.slice(0,4)!==year)return json(res,400,{error:'Leave date and year must match.'});
    return json(res,200,{year,start,items,...datedLeaveControls(items,ent,requests,staff,staffRows,year,start)});
  }

  // Read the full live calendar on date changes, independently of the attendance cache.
  if(req.method==='GET'&&url.pathname==='/api/leave/calendar'){
    if(AUTH_MODE!=='sso'||!activeLeaveStaff(user,rowsToObjects(await sheets.get('Staff!A:AI'))))return json(res,403,{error:'Leave requires an active staff account.'});
    const dims=rowsToObjects(await sheets.get('DateDim!A:D'));
    return json(res,200,{nonWorkingDates:dims.filter(isExplicitNonWorkingDay).map(r=>normalizeDate(r.Date)).filter(Boolean)});
  }

  // Leave applications are open to all active authenticated staff; submission is always for self.
  if(url.pathname==='/api/leave/form'||url.pathname==='/api/leave/submit'){
    if(AUTH_MODE!=='sso')return json(res,403,{error:'Leave requires an active staff account.'});
    const staff=activeLeaveStaff(user,rowsToObjects(await sheets.get('Staff!A:AI')));
    if(!staff)return json(res,403,{error:'Leave requires an active staff account.'});
    const types=leaveTypes(rowsToObjects(await sheets.get("'Leave Type'!A:C")));
    if(req.method==='GET'&&url.pathname==='/api/leave/form'){
      const dims=rowsToObjects(await sheets.get('DateDim!A:D'));
      return json(res,200,{staffName:staff['Staff Name'],department:String(staff.Department1||'').trim(),types:types.filter(t=>leaveTypeForStaff(t,staff)),nonWorkingDates:dims.filter(isExplicitNonWorkingDay).map(r=>normalizeDate(r.Date)).filter(Boolean),requestId:'L-'+crypto.randomBytes(16).toString('hex'),readOnly:!!user.preview});
    }
    if(req.method!=='POST'||url.pathname!=='/api/leave/submit')return json(res,405,{error:'Method not allowed.'});
    if(user.preview)return json(res,403,{error:'Preview is read-only.'});
    const body=await readJson(req);
    let v,attachments;
    const initialDims=rowsToObjects(await sheets.get('DateDim!A:D'));
    try{v=validateLeave(body,staff,types,new Date(),initialDims);attachments=body.attachments.map(a=>a===null?null:attachmentBytes(a))}
    catch(e){return json(res,400,{error:e.message})}
    return await withClockSaveLock('leave-submit',async()=>{
      const rows=await sheets.get("'Leave Request'!A:X");
      if(!validHeaders(rows[0]))return json(res,409,{error:'Leave Request columns changed. Contact IT.'});
      const existing=rows.slice(1).find(r=>r[0]===v.id);
      if(existing){
        if(![String(staff.Key||'').trim(),user.email].includes(existing[14])||existing[22]!==staff['Staff Name'])return json(res,409,{error:'Request reference already exists.'});
        return json(res,200,{ok:true,id:v.id,approval:existing[11]||'Pending'});
      }
      // Re-read entitlement and master data inside the same lock used by HR edits and other applications.
      const freshStaff=rowsToObjects(await sheets.get('Staff!A:AI'));
      const freshSelf=activeLeaveStaff(user,freshStaff);
      if(!freshSelf)return json(res,403,{error:'Leave requires an active staff account.'});
      const freshTypes=leaveTypes(rowsToObjects(await sheets.get("'Leave Type'!A:C")));
      const submittedAt=new Date();
      const freshDims=rowsToObjects(await sheets.get('DateDim!A:D'));
      try{
        v=validateLeave(body,freshSelf,freshTypes,submittedAt,freshDims);
        const type=freshTypes.find(t=>t.name===v.type);
        const chargeType=futureAnnualType(type,v.start.slice(0,4),freshTypes);
        if(!chargeType)throw Error('Next-year Annual Leave is not configured in Leave Type Master. Contact HR.');
        if(isAdvance(type.name)&&chargeType!==type&&v.broughtForward==='Y')throw Error('Advance Leave cannot use BF.');
        if(isAdvance(type.name)&&Number(v.start.slice(0,4))<FIRST_YEAR)throw Error('Advance Leave is available from 2027.');
        if(chargeType.entitlementRequired||isUnpaid(v.type)){
          const ent=await liveEntitlements(await sheets.get("'Leave Entitlement'!A:F")),requests=rowsToObjects(rows);
          checkUnpaid(v,freshTypes,ent,requests,freshSelf,freshStaff);
          if(chargeType.entitlementRequired)checkBalance(v,chargeType,ent,requests,freshSelf,freshStaff,malaysiaNow(submittedAt).date.slice(0,4));
        }
      }catch(e){return json(res,409,{error:e.message})}
      const root=path.join(UPLOAD_ROOT,'leave-attachments');
      const files=[];
      if(attachments.some(Boolean))fs.mkdirSync(root,{recursive:true,mode:0o700});
      for(const [i,attachment] of attachments.entries()){
        if(!attachment)continue;
        const filename=v.id+'-'+(i+1)+'-'+crypto.createHash('sha256').update(attachment.bytes).digest('hex').slice(0,16)+'.'+attachment.ext;
        const dest=path.join(root,filename);
        if(!fs.existsSync(dest))fs.writeFileSync(dest,attachment.bytes,{mode:0o600,flag:'wx'});
        files[i]='leave-attachments/'+filename;
      }
      // RAW protects reasons from formula injection; date fields are native Sheets serial values.
      await activityAudit.run(user,{module:'Leave',action:'Add',recordId:v.id,targetStaffId:freshSelf.Key,after:{'Leave Type':v.type,'Start Date':v.start,'End Date':v.end,Day:v.days,Level:v.level,'Full/Half Day':v.portion,BF:v.broughtForward,Approval:'Pending','Attachment Count':files.filter(Boolean).length}},async()=>{
        await sheets.append("'Leave Request'!A:X",leaveRow(v,freshSelf,user,files,submittedAt,freshDims),'RAW');
      });
      return json(res,200,{ok:true,id:v.id,approval:'Pending'});
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/staff-list') {
    const staffRows=await loadStaff();
    const managerNames=new Map(staffRows.map(s=>[String(s.Key||'').trim(),String(s['Staff Name']||'').trim()]));
    const staffList=staffRows
      .filter(s=>canViewStaff(user,s))
      .filter(s=>String(s.Key||'').trim()||String(s['Staff Name']||'').trim())
      .map(s=>({
        staffCode:String(s.Key||'').trim(),
        name:String(s['Staff Name']||s.Key||'').trim(),
        email:String(s.Email||'').trim(),
        gender:String(s.Gender||'').trim(),
        department:String(s.Department1||'').trim(),
        position:String(s['Job Title']||s.Department||'').trim(),
        reportingTo:reportingTo(s),
        reportingToName:managerNames.get(reportingTo(s))||reportingTo(s),
        permission:webRole(s),
        status:String(s.Status||'').trim(),
        joinDate:String(s['Join Date']||'').trim()
      }))
      .sort((a,b)=>(a.name||'').localeCompare(b.name||'',undefined,{numeric:true,sensitivity:'base'}));
    const reportingOptions=String(user.permission||'').trim().toUpperCase()==='TOP'?staffRows.filter(s=>String(s.Status||'').trim().toUpperCase()==='ACTIVE'&&String(s.Key||'').trim()).map(s=>({staffCode:String(s.Key).trim(),name:String(s['Staff Name']||s.Key).trim()})):[];
    return json(res,200,{items:staffList,reportingOptions});
  }

  if (req.method === 'POST' && url.pathname === '/api/staff-list/update') {
    const body=await readJson(req);
    return await withClockSaveLock('staff-hierarchy-write',async()=>{
    const staffCode=String(body.staffCode||'').trim();
    const name=String(body.name||'').trim();
    const department=String(body.department||'').trim();
    const position=String(body.position||'').trim();
    const permission=String(body.permission||'').trim().toUpperCase();
    const status=String(body.status||'').trim();
    const joinDate=String(body.joinDate||'').trim();

    if(!staffCode) return json(res,400,{error:'Staff ID is required.'});
    if(!name) return json(res,400,{error:'Staff Name is required.'});
    if(!department) return json(res,400,{error:'Department is required.'});
    if(!position) return json(res,400,{error:'Position is required.'});
    if(!permission) return json(res,400,{error:'Permission is required.'});
    if(!['TOP','HOD','STAFF'].includes(permission)) return json(res,400,{error:'Permission must be TOP, HOD or STAFF.'});
    if(!status) return json(res,400,{error:'Status is required.'});
    if(!['ACTIVE','INACTIVE'].includes(status.toUpperCase())) return json(res,400,{error:'Status must be Active or Inactive.'});
    if(!joinDate) return json(res,400,{error:'Join Date is required.'});
    if(!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(joinDate)&&!/^\d{4}-\d{2}-\d{2}$/.test(joinDate)){
      return json(res,400,{error:'Join Date must use DD/MM/YYYY or YYYY-MM-DD.'});
    }

    const rawRows=await sheets.get('Staff!A:AI');
    const headers=rawRows[0]||[];
    const keyIndex=headers.indexOf('Key');
    const rowIndex=rawRows.findIndex((row,index)=>index>0&&String(row[keyIndex]||'').trim()===staffCode);
    if(keyIndex<0||rowIndex<1) return json(res,404,{error:'Staff record not found.'});

    const record=Object.fromEntries(headers.map((header,index)=>[String(header||''),rawRows[rowIndex]?.[index]||'']));
    const editorRows=rowsToObjects(rawRows);
    const editorStaff=editorRows.find(s=>String(s.Key||'').trim()===String(user.staffCode||'').trim())||{};
    if(!canEditStaffRecord(user,editorStaff,record)){
      return json(res,403,{error:'You are not allowed to edit this staff record.'});
    }

    const requiredHeaders=['Staff Name','Department1','Permission1','Status','Join Date','Job Title','Reporting To'];
    if(body.gender!==undefined)requiredHeaders.push('Gender');
    const gender=String(body.gender===undefined?record.Gender||'':body.gender||'').trim().toUpperCase();
    if(body.gender!==undefined&&!['','MALE','FEMALE'].includes(gender))return json(res,400,{error:'Gender must be Male or Female.'});
    const missing=requiredHeaders.filter(header=>headers.indexOf(header)<0);
    if(missing.length) return json(res,500,{error:'Staff sheet is missing required column(s): '+missing.join(', ')});

    const manager=body.reportingTo===undefined?reportingTo(record):String(body.reportingTo||'').trim();
    const hierarchyError=validateReportingTo(staffCode,manager,editorRows);
    if(hierarchyError)return json(res,400,{error:hierarchyError});
    const sheetRow=rowIndex+1;
    const updates=[
      ['Staff Name',name],
      ['Department1',department],
      ['Permission1',permission],
      ['Status',status[0].toUpperCase()+status.slice(1).toLowerCase()],
      ['Join Date',joinDate],
      ['Job Title',position],
      ['Reporting To',manager]
    ];
    if(body.gender!==undefined)updates.push(['Gender',gender]);
    await activityAudit.run(user,{module:'Staff',action:'Edit',recordId:staffCode,targetStaffId:staffCode,before:Object.fromEntries(updates.map(([h])=>[h,record[h]??''])),after:Object.fromEntries(updates)},async()=>{
      for(const [header,value] of updates){
        const column=sheetColumnLetter(headers.indexOf(header));
        await sheets.update(`Staff!${column}${sheetRow}`,[value]);
      }
    });
    cache.delete('staff');

    return json(res,200,{
      ok:true,
      item:{
        staffCode,
        name,
        department,
        position,
        permission,
        status:status[0].toUpperCase()+status.slice(1).toLowerCase(),
        gender,joinDate,reportingTo:manager,reportingToName:editorRows.find(s=>String(s.Key||'').trim()===manager)?.['Staff Name']||manager
      }
    });
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/staff-list/create') {
    const body=await readJson(req);
    return await withClockSaveLock('staff-hierarchy-write',async()=>{
    const staffCode=String(body.staffCode||'').trim();
    const name=String(body.name||'').trim();
    const department=String(body.department||'').trim();
    const position=String(body.position||'').trim();
    const permission=String(body.permission||'STAFF').trim().toUpperCase();
    const status=String(body.status||'Active').trim();
    const joinDate=String(body.joinDate||'').trim();

    const rawRows=await sheets.get('Staff!A:AI');
    const staffRows=rowsToObjects(rawRows);
    const editorStaff=staffRows.find(s=>String(s.Key||'').trim()===String(user.staffCode||'').trim())||{};
    if(!canEditStaffRecord(user,editorStaff,null)){
      return json(res,403,{error:'Only TOP staff can add a new staff record.'});
    }
    if(!staffCode) return json(res,400,{error:'Staff ID is required.'});
    if(!name) return json(res,400,{error:'Staff Name is required.'});
    if(!department) return json(res,400,{error:'Department is required.'});
    if(!position) return json(res,400,{error:'Position is required.'});
    if(!permission) return json(res,400,{error:'Permission is required.'});
    if(!['TOP','HOD','STAFF'].includes(permission)) return json(res,400,{error:'Permission must be TOP, HOD or STAFF.'});
    if(!status) return json(res,400,{error:'Status is required.'});
    if(!['ACTIVE','INACTIVE'].includes(status.toUpperCase())) return json(res,400,{error:'Status must be Active or Inactive.'});
    if(!joinDate) return json(res,400,{error:'Join Date is required.'});
    if(!/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(joinDate)&&!/^\d{4}-\d{2}-\d{2}$/.test(joinDate)){
      return json(res,400,{error:'Join Date must use DD/MM/YYYY or YYYY-MM-DD.'});
    }

    const headers=rawRows[0]||[];
    const requiredHeaders=['Key','Staff Name','Department1','Permission','Permission1','Status','Join Date','Job Title','Reporting To'];
    const gender=String(body.gender||'').trim().toUpperCase();
    if(!['','MALE','FEMALE'].includes(gender))return json(res,400,{error:'Gender must be Male or Female.'});
    if(body.gender!==undefined)requiredHeaders.push('Gender');
    const missing=requiredHeaders.filter(header=>headers.indexOf(header)<0);
    if(missing.length) return json(res,500,{error:'Staff sheet is missing required column(s): '+missing.join(', ')});
    const keyIndex=headers.indexOf('Key');
    const duplicate=rawRows.slice(1).some(row=>String(row[keyIndex]||'').trim().toLowerCase()===staffCode.toLowerCase());
    if(duplicate) return json(res,409,{error:'Staff ID already exists.'});

    const manager=String(body.reportingTo||'').trim();
    const hierarchyError=validateReportingTo(staffCode,manager,staffRows);
    if(hierarchyError)return json(res,400,{error:hierarchyError});
    const valuesByHeader={
      Key:staffCode,
      'Staff Name':name,
      Gender:gender,
      Department:department,
      Department1:department,
      // A new web role does not implicitly grant approval authority in column H.
      Permission:'STAFF',
      Permission1:permission,
      Status:status[0].toUpperCase()+status.slice(1).toLowerCase(),
      'Join Date':joinDate,
      'Job Title':position,
      'Reporting To':manager
    };
    const row=headers.map(header=>Object.prototype.hasOwnProperty.call(valuesByHeader,header)?valuesByHeader[header]:'');
    await activityAudit.run(user,{module:'Staff',action:'Add',recordId:staffCode,targetStaffId:staffCode,after:valuesByHeader},async()=>{
      await sheets.append('Staff!A:AI',row);
    });
    cache.delete('staff');

    return json(res,200,{
      ok:true,
      item:{
        staffCode,
        name,
        department,
        position,
        permission,
        status:status[0].toUpperCase()+status.slice(1).toLowerCase(),
        gender,joinDate,reportingTo:manager,reportingToName:staffRows.find(s=>String(s.Key||'').trim()===manager)?.['Staff Name']||manager
      }
    });
    });
  }

  if(req.method==='GET'&&url.pathname==='/api/attendance/monthly'){
    const current=malaysiaNow(),month=url.searchParams.get('month')||current.date.slice(0,7);
    if(!monthBounds(month,current.date))return json(res,400,{error:'Invalid attendance month.'});
    const staffRows=await loadStaff(),visible=visibleStaff(user,staffRows);
    const options=visible.map(s=>({staffCode:String(s.Key).trim(),name:String(s['Staff Name']||s.Key).trim(),status:String(s.Status||'').trim()})).sort((a,b)=>a.name.localeCompare(b.name));
    const requested=url.searchParams.get('staffCode');
    const code=requested===null?(options.find(s=>s.staffCode===String(user.staffCode||'').trim())||options.find(s=>s.status.toUpperCase()==='ACTIVE')||options[0])?.staffCode:String(requested).trim();
    if(!code)return json(res,200,{month,staff:options,selectedStaff:null,rows:[]});
    const matching=visible.filter(s=>String(s.Key).trim()===code);
    if(matching.length!==1)return json(res,403,{error:'Staff attendance is not available to this account.'});
    const [clockRows,dateDimRows,scheduleRules,scheduleAssignments,leaveRows]=await Promise.all([loadClock(),loadDateDim(),loadScheduleRules(),loadStaffSchedule(),cached('attendance-leave',60,async()=>rowsToObjects(await sheets.get("'Leave Request'!A:X")))]);
    const selectedStaff=options.find(s=>s.staffCode===code);
    const rows=buildMonthlyAttendance({month,current,staff:matching[0],staffRows,clockRows,leaveRows,dateDimRows,scheduleRules,scheduleAssignments});
    return json(res,200,{month,staff:options,selectedStaff,rows});
  }
  if(req.method==='GET'&&url.pathname==='/api/attendance/photo'){
    const code=String(url.searchParams.get('staffCode')||'').trim(),name=String(url.searchParams.get('name')||'');
    if(!code||!name||name!==path.basename(name))return json(res,404,{error:'Photo not available.'});
    const staffRows=await loadStaff();
    if(visibleStaff(user,staffRows).filter(s=>String(s.Key).trim()===code).length!==1)return json(res,403,{error:'Staff attendance is not available to this account.'});
    const rows=await loadClock();
    if(!rows.some(r=>String(r['Staff Name']||'').trim()===code&&localPhotoName(r)===name))return json(res,404,{error:'Photo not available.'});
    const file=path.join(CLOCK_IMAGE_ROOT,name),types={'.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp'};
    const mime=types[path.extname(name).toLowerCase()];
    if(!mime||!fs.existsSync(file)||!fs.statSync(file).isFile())return json(res,404,{error:'Photo not available.'});
    res.writeHead(200,{'content-type':mime,'cache-control':'private, no-store'});
    return fs.createReadStream(file).pipe(res);
  }

  if (req.method === 'GET' && url.pathname === '/api/attendance/daily') {
    const current=malaysiaNow(),date=normalizeDate(url.searchParams.get('date')||current.date);
    if(!date)return json(res,400,{error:'Invalid date'});
    const [staffRows, clockRows, dateDimRows, scheduleRules, scheduleAssignments] = await Promise.all([loadStaff(),loadClock(),loadDateDim(),loadScheduleRules(),loadStaffSchedule()]);
    const result = buildDailyAttendance({ dateYmd:date, staffRows:staffRows.filter(s=>canViewStaff(user,s)), clockRows, dateDimRows, scheduleRules, scheduleAssignments, asOfTime:date===current.date?current.time:null });
    return json(res, 200, result);
  }

  if (req.method === 'GET' && url.pathname === '/api/report/day') {
    const date=normalizeDate(url.searchParams.get('date')||malaysiaNow().date);
    if(!date)return json(res,400,{error:'Invalid date'});
    const dateDmy=ymdToDmyLocal(date);
    const [staffRows,clockRows,dateDimRows,scheduleRules,scheduleAssignments,otRows]=await Promise.all([
      loadStaff(),loadClock(),loadDateDim(),loadScheduleRules(),loadStaffSchedule(),loadOT()
    ]);
    const staffByKey=new Map(staffRows.map(x=>[String(x.Key||''),x]));
    const dayDim=dateDimRows.find(x=>normalizeDate(x.Date)===date)||{};
    const visibleStaff=staffRows.filter(s=>canViewStaff(user,s));
    const daily=buildDailyAttendance({dateYmd:date,staffRows:visibleStaff,clockRows,dateDimRows,scheduleRules,scheduleAssignments});
    const visibleKeys=new Set(visibleStaff.map(s=>String(s.Key||'').trim()));
    const dayOt=otRows.filter(x=>normalizeDate(x.Date)===date&&visibleKeys.has(String(x['Staff Name']||'').trim()));
    const evidence=buildClockEvidenceIndex(clockRows,visibleKeys);

    const workingHours=daily.items
      .filter(x=>x.eventCount>0)
      .map(x=>{
        const duration=x.durationMinutes;
        const actualOT=x.actualOTMinutes;
        const st=staffByKey.get(String(x.staffCode||''))||{};
        const otForStaff=dayOt.filter(o=>String(o['Staff Name']||'')===String(x.staffCode||''));
        const approvedRows=otForStaff.filter(o=>approvedValue(o.Approval));
        const approvalHours=approvedRows.length?durationMinutesLabel(sumOtMinutes(approvedRows)):'00:00';
        const approval=otForStaff.map(o=>String(o.Approval||'').trim()).filter(Boolean).join(', ');
        return {
          date:dateDmy,
          staffCode:x.staffCode,
          name:x.name,
          duration:durationMinutesLabel(duration),
          lateResult:x.lateMinutes>0?'Late':'',
          clockIn:time12(x.clockIn),
          clockOut:time12(x.clockOut),
          actualOTHour:durationMinutesLabel(actualOT),
          otApprovalHours:approvalHours,
          lunchOut:time12(x.lunchOut),
          lunchIn:time12(x.lunchIn),
          otApproval:approval,
          position:st['Job Title']||st.Department||'',
          department:st.Department1||x.department||'',
          shiftVariant:x.shiftVariant||'NORMAL',
          shift:String(x.shiftVariant||'NORMAL').toUpperCase()==='NIGHT'?'Night':'Normal',
          outType:x.clockOutType||'',
          events:(x.events||[]).map(event=>({date:event.date,type:event.type==='In'?'In Time':event.type,time:time12(event.time),photo:localPhotoName(clockEvidence(evidence,x.staffCode,event))}))
        };
      })
      .sort((a,b)=>(a.department||'').localeCompare(b.department||'') || (a.name||'').localeCompare(b.name||''));

    return json(res,200,{date,dateDmy,dayType:daily.dayType,workingHours});
  }

  // Separate leave queue so a Sheets issue cannot prevent clock approvals.
  if(['/api/approval-center/leave','/api/approval-center/leave-action','/api/approval-center/leave-attachment'].includes(url.pathname)){
    if(AUTH_MODE!=='sso')return json(res,403,{error:'Leave Approval requires an authorized approver.'});
    const staffRows=rowsToObjects(await sheets.get('Staff!A:AI'));
    if(!canOpenLeaveApproval(user,staffRows))return json(res,403,{error:'Leave Approval requires the assigned staff approver or HR.'});
    if(req.method==='GET'&&url.pathname==='/api/approval-center/leave'){
      return json(res,200,{items:pendingItems(await sheets.get("'Leave Request'!A:X"),staffRows,user),readOnly:!!user.preview},{'cache-control':'no-store'});
    }
    if(req.method==='GET'&&url.pathname==='/api/approval-center/leave-attachment'){
      const id=url.searchParams.get('id'),slot=Number(url.searchParams.get('slot'));
      const {record}=resolvePending(await sheets.get("'Leave Request'!A:X"),staffRows,user,id);
      const name=attachmentName(record,slot);
      if(!name)return json(res,404,{error:'Supporting document is unavailable.'});
      const file=path.join(UPLOAD_ROOT,'leave-attachments',name);
      if(!fs.existsSync(file)||!fs.statSync(file).isFile())return json(res,404,{error:'Supporting document is unavailable.'});
      const mime={'.pdf':'application/pdf','.jpg':'image/jpeg','.png':'image/png'}[path.extname(name)];
      res.writeHead(200,{'content-type':mime,'content-disposition':'inline; filename="'+name+'"','cache-control':'private, no-store','x-content-type-options':'nosniff'});
      return fs.createReadStream(file).pipe(res);
    }
    if(req.method!=='POST'||url.pathname!=='/api/approval-center/leave-action')return json(res,405,{error:'Method not allowed.'});
    if(user.preview)return json(res,403,{error:'Preview is read-only.'});
    const body=await readJson(req);
    return await withClockSaveLock('leave-submit',async()=>{
      const [raw,freshStaffRaw]=await Promise.all([sheets.get("'Leave Request'!A:X"),sheets.get('Staff!A:AI')]);
      const u=approvalUpdate(raw,rowsToObjects(freshStaffRaw),user,body);
      // Only approval and audit columns; preserve every entitlement formula and original request field.
      await activityAudit.run(user,{module:'Leave Approval',action:body.action==='approve'?'Approve':'Reject',recordId:body.id,targetStaffId:body.staffCode,before:{Approval:raw[u.row-1]?.[11]||'','Approve By':raw[u.row-1]?.[13]||''},after:{Approval:u.status,'Approve By':u.approver}},async()=>{
        await sheets.batchUpdateValues([
          {range:"'Leave Request'!L"+u.row+":N"+u.row,values:[[u.status,u.remark,u.approver]]},
          {range:"'Leave Request'!U"+u.row+":V"+u.row,values:[[u.email,u.timestamp]]}
        ],'RAW');
      });
      cache.delete('attendance-leave');
      return json(res,200,{ok:true,status:u.status});
    });
  }

  if (req.method === 'GET' && url.pathname === '/api/approval-center') {
    if(!user.canOpenApproval) return json(res,403,{error:'Approval Center is restricted to HOD and TOP.'});
    const [rawClockRows,staffRows,scheduleAssignments,scheduleRules]=await Promise.all([sheets.get('Clock!A:T'),loadStaff(),loadStaffSchedule(),loadScheduleRules()]);
    const staffByKey = new Map(staffRows.map(s => [String(s.Key || ''), s]));
    const approverStaff = staffByKey.get(String(user.staffCode || '')) || {};
    if(!canOpenApproval(user,staffRows))return json(res,403,{error:'Approval Center is restricted to HOD and TOP.'});
    const clockHeaders=rawClockRows[0]||[];
    const allItems=rawClockRows.slice(1).map((row,index)=>{
      const record=Object.fromEntries(clockHeaders.map((header,col)=>[String(header||''),row?.[col]||'']));
      return normalizeApprovalItem(record,staffByKey,index+2,scheduleAssignments,scheduleRules);
    }).filter(x=>Object.values(x).some(v=>String(v??'').trim()!=='')).reverse();

    const late = allItems
      .filter(isLateApprovalCandidate)
      .filter(x => canAccessLateApproval(user,approverStaff,x,staffRows))
      .slice(0,500);

    const adjustments = allItems
      .filter(isAdjustmentApprovalCandidate)
      .filter(x=>canAccessAdjustmentApproval(user,approverStaff,x,staffRows))
      .slice(0,500);

    return json(res,200,{
      late,
      adjustments,
      canApprove:canOpenApproval(user,staffRows),
      readOnly:!!user.preview
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/approval-center/late-action') {
    if(!user.canOpenApproval) return json(res,403,{error:'Approval Center is restricted to HOD and TOP.'});
    const body=await readJson(req);
    const key=String(body.key||'').trim();
    const requestedRow=Number(body.row||0);
    const action=String(body.action||'').trim().toLowerCase();
    if(!key&&!(Number.isInteger(requestedRow)&&requestedRow>=2)){
      return json(res,400,{error:'Clock record reference is required. Please refresh Approval Center.'});
    }
    if(!['approve','reject'].includes(action)) return json(res,400,{error:'Invalid approval action.'});

    const approvalLockKey=key||('row:'+requestedRow);
    return await withClockSaveLock('late-approval:'+approvalLockKey,async()=>{
      const rawRows=await sheets.get('Clock!A:T');
      let rowIndex=-1;

      if(key){
        rowIndex=rawRows.findIndex((row,index)=>index>0&&String(row[0]||'').trim()===key);
      }else if(Number.isInteger(requestedRow)&&requestedRow>=2&&requestedRow<=rawRows.length){
        rowIndex=requestedRow-1;
      }

      if(rowIndex<1) return json(res,404,{error:'Clock record not found. Please refresh Approval Center and try again.'});

      const sheetRow=rowIndex+1;
      const headers=rawRows[0]||[];
      const rawRecord=Object.fromEntries(headers.map((header,index)=>[String(header||''),rawRows[rowIndex]?.[index]||'']));
      const staffRows=rowsToObjects(await sheets.get('Staff!A:AI'));
      const staffByKey=new Map(staffRows.map(s=>[String(s.Key||''),s]));
      const [scheduleAssignments,scheduleRules]=await Promise.all([loadStaffSchedule(),loadScheduleRules()]);
      const approverStaff=staffByKey.get(String(user.staffCode||''))||{};

      if(!key){
        const matchesIdentity=record=>
          normalizeDate(record.Date)===normalizeDate(body.date) &&
          normalizeTime(record.Time)===normalizeTime(body.time) &&
          String(record['Staff Name']||'')===String(body.staffCode||'') &&
          String(record.Type||'')===String(body.type||'');

        if(!matchesIdentity(rawRecord)){
          const identityRows=[];
          for(let index=1;index<rawRows.length;index++){
            const candidate=Object.fromEntries(headers.map((header,col)=>[String(header||''),rawRows[index]?.[col]||'']));
            if(matchesIdentity(candidate)) identityRows.push(index);
          }
          if(identityRows.length!==1){
            return json(res,409,{error:'This Clock row changed after the page was loaded. Please refresh Approval Center and try again.'});
          }
          rowIndex=identityRows[0];
        }
      }

      const resolvedSheetRow=rowIndex+1;
      const resolvedRawRecord=Object.fromEntries(headers.map((header,index)=>[String(header||''),rawRows[rowIndex]?.[index]||'']));
      const resolvedItem=normalizeApprovalItem(resolvedRawRecord,staffByKey,resolvedSheetRow,scheduleAssignments,scheduleRules);

      if(!isLateApprovalCandidate(resolvedItem)){
        const currentApproval=String(resolvedItem.approval||'').trim();
        if(currentApproval) return json(res,409,{error:'This Clock Late record is already '+currentApproval+'.'});
        return json(res,409,{error:'This record is not eligible for Clock Late Approval.'});
      }
      if(!canAccessLateApproval(user,approverStaff,resolvedItem,staffRows)){
        return json(res,403,{error:'You are not allowed to approve or reject this Clock Late record.'});
      }

      const status=action==='approve'?'Approved':'Rejected';
      const approvalBy=approvalByText(action,approvalActor(approverStaff,user));
      await activityAudit.run(user,{module:'Clock Late Approval',action:action==='approve'?'Approve':'Reject',recordId:key,targetStaffId:String(rawRows[rowIndex]?.[3]||''),before:{Approval:resolvedItem.approval||'','Approve By':rawRows[rowIndex]?.[9]||''},after:{Approval:status,'Approve By':approvalBy}},async()=>{
        await sheets.update(`Clock!I${resolvedSheetRow}:J${resolvedSheetRow}`,[status,approvalBy]);
      });
      cache.delete('clock');
      return json(res,200,{ok:true,key,status,approvalBy,row:resolvedSheetRow});
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/approval-center/adjustment-action') {
    if(!user.canOpenApproval) return json(res,403,{error:'Approval Center is restricted to HOD and TOP.'});
    const body=await readJson(req);
    const key=String(body.key||'').trim();
    const requestedRow=Number(body.row||0);
    const action=String(body.action||'').trim().toLowerCase();
    if(!key&&!(Number.isInteger(requestedRow)&&requestedRow>=2)){
      return json(res,400,{error:'Clock record reference is required. Please refresh Approval Center.'});
    }
    if(!['approve','reject'].includes(action)) return json(res,400,{error:'Invalid approval action.'});

    const approvalLockKey=key||('row:'+requestedRow);
    return await withClockSaveLock('adjustment-approval:'+approvalLockKey,async()=>{
      const rawRows=await sheets.get('Clock!A:T');
      let rowIndex=-1;

      if(key){
        rowIndex=rawRows.findIndex((row,index)=>index>0&&String(row[0]||'').trim()===key);
      }else if(Number.isInteger(requestedRow)&&requestedRow>=2&&requestedRow<=rawRows.length){
        rowIndex=requestedRow-1;
      }

      if(rowIndex<1) return json(res,404,{error:'Clock record not found. Please refresh Approval Center and try again.'});

      const headers=rawRows[0]||[];
      const rawRecord=Object.fromEntries(headers.map((header,index)=>[String(header||''),rawRows[rowIndex]?.[index]||'']));
      const staffRows=rowsToObjects(await sheets.get('Staff!A:AI'));
      const staffByKey=new Map(staffRows.map(s=>[String(s.Key||''),s]));
      const approverStaff=staffByKey.get(String(user.staffCode||''))||{};

      if(!key){
        const matchesIdentity=record=>
          normalizeDate(record.Date)===normalizeDate(body.date) &&
          normalizeTime(record.Time)===normalizeTime(body.time) &&
          String(record['Staff Name']||'')===String(body.staffCode||'') &&
          String(record.Type||'')===String(body.type||'');

        if(!matchesIdentity(rawRecord)){
          const identityRows=[];
          for(let index=1;index<rawRows.length;index++){
            const candidate=Object.fromEntries(headers.map((header,col)=>[String(header||''),rawRows[index]?.[col]||'']));
            if(matchesIdentity(candidate)) identityRows.push(index);
          }
          if(identityRows.length!==1){
            return json(res,409,{error:'This Clock row changed after the page was loaded. Please refresh Approval Center and try again.'});
          }
          rowIndex=identityRows[0];
        }
      }

      const resolvedSheetRow=rowIndex+1;
      const resolvedRawRecord=Object.fromEntries(headers.map((header,index)=>[String(header||''),rawRows[rowIndex]?.[index]||'']));
      const resolvedItem=normalizeApprovalItem(resolvedRawRecord,staffByKey,resolvedSheetRow);

      if(!isAdjustmentApprovalCandidate(resolvedItem)){
        const currentApproval=String(resolvedItem.approval||'').trim();
        if(currentApproval && currentApproval.toLowerCase()!=='pending'){
          return json(res,409,{error:'This Clock Adjustment record is already '+currentApproval+'.'});
        }
        return json(res,409,{error:'This record is not eligible for Clock Adjustment Approval.'});
      }
      if(!canAccessAdjustmentApproval(user,approverStaff,resolvedItem,staffRows)){
        return json(res,403,{error:'You are not allowed to approve or reject this Clock Adjustment record.'});
      }

      const status=action==='approve'?'Approved':'Rejected';
      const approvalBy=approvalByText(action,approvalActor(approverStaff,user));
      await activityAudit.run(user,{module:'Clock Adjustment Approval',action:action==='approve'?'Approve':'Reject',recordId:key,targetStaffId:String(rawRows[rowIndex]?.[3]||''),before:{Approval:resolvedItem.approval||'','Approve By':rawRows[rowIndex]?.[9]||''},after:{Approval:status,'Approve By':approvalBy}},async()=>{
        await sheets.update(`Clock!I${resolvedSheetRow}:J${resolvedSheetRow}`,[status,approvalBy]);
      });
      cache.delete('clock');
      return json(res,200,{ok:true,key,status,approvalBy,row:resolvedSheetRow});
    });
  }

  if (req.method === 'POST' && url.pathname === '/api/clock') {
    const body=await readJson(req);
    const submittedAt=Date.now();
    const allowed=new Set(CLOCK_TYPES);
    if(!allowed.has(body.type)) return json(res,400,{error:'Invalid clock type'});
    if(isDesktopClockRequest(req)) return json(res,403,{error:'Clock In/Out is only available on a mobile device. Please use your phone.'});
    if(body.captureSource!=='camera') return json(res,400,{error:'Clock Image must be taken with the live camera.'});
    const form=verifyClockForm(body.formToken,user,APP_SECRET,submittedAt);
    if(!form)return json(res,409,{error:'Clock Form expired. Refresh Clock and retake the photo and location.',code:'CLOCK_FORM_EXPIRED'});
    if(body.image?.formToken!==body.formToken||!clockFormEvidenceValid(form,body.image,body.location,submittedAt))return json(res,400,{error:'Please refresh Clock and retake the photo and location.',code:'CLOCK_FORM_EXPIRED'});

    const staffCode=AUTH_MODE==='sso'?String(user.staffCode||'').trim():String(body.staffCode||'').trim();
    if(!staffCode) return json(res,400,{error:'Please select Staff Name.'});
    const staffRows=await loadStaff();
    const staff=staffRows.find(s=>String(s.Key||'').trim()===staffCode && String(s.Status||'').trim().toLowerCase()==='active');
    if(!staff) return json(res,404,{error:'Active staff record not found'});

    const now=new Date(submittedAt);
    const current=malaysiaNow(now);
    const todayYmd=current.date,nowTime=current.time;
    const adjustment=body.adjustment==='Yes'?'Yes':'No';
    const selected=normalizeDate(body.date);
    if(body.date&&!selected)return json(res,400,{error:'Invalid date'});

    if(selected&&selected>todayYmd) return json(res,400,{error:'Future date is not allowed'});
    let dateYmd=todayYmd,time=nowTime,remarks=String(body.remarks||'').trim(),approval='';
    if(adjustment==='Yes'){
      if(!selected) return json(res,400,{error:'Adjustment date is required'});
      if(!normalizeTime(body.time)) return json(res,400,{error:'Adjustment time is required'});
      if(!remarks) return json(res,400,{error:'Remarks is required for Adjustment = Yes'});
      dateYmd=selected;
      time=normalizeTime(body.time);
      approval='Pending';
    }else if(selected&&selected!==todayYmd){
      return json(res,400,{error:'Past date is Adjustment only'});
    }

    if(isBeforeJoinDate(staff,dateYmd)) return json(res,400,{error:'Clock date cannot be before your Join Date.',code:'BEFORE_JOIN_DATE'});

    let locationValue='';
    try{locationValue=serializeClockLocation(body.location)}
    catch(e){return json(res,400,{error:e.message,code:e.code||'LOCATION_REQUIRED'})}

    const date=`${dateYmd.slice(8,10)}/${dateYmd.slice(5,7)}/${dateYmd.slice(0,4)}`;
    const uniqueKey=buildClockKey(date,staff.Key,body.type);

    // Serialize all event types for the same staff member, not just duplicate keys.
    return await withClockSaveLock('clock-staff:'+staffCode,async()=>{
      const freshClockRows=rowsToObjects(await sheets.get('Clock!A:T'));
      const verdict=validateClockEvent({type:body.type,dateYmd,time,staff,clockRows:freshClockRows});
      if(verdict.error)return json(res,verdict.code==='BEFORE_JOIN_DATE'?400:409,{error:verdict.error,code:verdict.code});

      let imagePath='';
      try{imagePath=saveClockImage(body.image,staff.Key,dateYmd,time)}
      catch(e){return json(res,400,{error:e.message})}

      const today=ymdToDmy(todayYmd);
      const stamp=`${today} ${nowTime}`;
      const row=[uniqueKey,date,time,staff.Key,body.type,locationValue,remarks,adjustment,approval,'',imagePath,stamp,staff.Department1||'',staff['Job Title']||staff.Department||'','','',staff['Staff Name']||'','',''];
      try{await activityAudit.run(user,{module:'Clock',action:adjustment==='Yes'?'Adjustment':'Clock',recordId:uniqueKey,targetStaffId:staff.Key,after:{Date:date,Time:time,Type:body.type,Adjustment:adjustment,Approval:approval}},async()=>{await sheets.append('Clock!A:T',row)})}
      catch(e){try{fs.unlinkSync(path.join(UPLOAD_ROOT,imagePath))}catch{};throw e}
      cache.delete('clock');
      return json(res,200,{ok:true,key:uniqueKey,date,time,type:body.type,approval,image:imagePath});
    });
  }

  return json(res,404,{error:'Not found'});
}

function staticFile(req,res,url) {
  const publicPages = {'/':'/index.html','/about':'/about.html','/privacy':'/privacy.html','/terms':'/terms.html'};
  let rel = Object.prototype.hasOwnProperty.call(publicPages,url.pathname) ? publicPages[url.pathname] : url.pathname;
  rel = path.normalize(rel).replace(/^\.\.(\/|\\|$)/,'');
  const file = path.join(__dirname,'public',rel);
  if (!file.startsWith(path.join(__dirname,'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); return res.end('Not found'); }
  const ext = path.extname(file);
  const types={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png'};
  res.writeHead(200,{'content-type':types[ext]||'application/octet-stream','cache-control':'no-store'});
  fs.createReadStream(file).pipe(res);
}

const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,`http://${req.headers.host||'localhost'}`);
    if(url.pathname.startsWith('/api/')) return await routeApi(req,res,url);
    return staticFile(req,res,url);
  } catch(e) {
    console.error(e);
    return json(res,e.statusCode||500,{error:e.message||'Internal error'});
  }
});
// The generator runs only on a production SSO instance with the existing SQL pool.
// A blank annual master for 2027 onward activates automation from January 2027.
let accrualBusy=false,accrualDoneDay='';
async function accrualTick(){
  if(AUTH_MODE!=='sso'||process.env.TBH_AL_AUTOMATION==='0'||accrualBusy)return;
  const local=malaysiaNow();
  if(Number(local.date.slice(0,4))<FIRST_YEAR||local.time<'00:05:00'||accrualDoneDay===local.date)return;
  accrualBusy=true;
  try{
    const result=await runAccrual({sheets,pool:loginAudit.pool,lock:withClockSaveLock,requireMigration:true,
      loadStaff:async()=>rowsToObjects(await sheets.get('Staff!A:AI')),
      loadTypes:async()=>leaveTypes(rowsToObjects(await sheets.get("'Leave Type'!A:C")))});
    if(!result.skipped){accrualDoneDay=local.date;console.log('AL_ACCRUAL_PASS',JSON.stringify(result))}
  }catch(e){console.error('AL_ACCRUAL_RETRY',e.message)}
  finally{accrualBusy=false}
}
server.listen(PORT,()=>{
  console.log(`TBH HR listening on :${PORT}`);
  const timer=setInterval(()=>void accrualTick(),5*60*1000);timer.unref?.();
  void accrualTick();
});
