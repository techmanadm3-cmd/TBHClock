const fs = require('fs');
const assert = require('assert');

const app = fs.readFileSync('public/app.js','utf8');
const html = fs.readFileSync('public/index.html','utf8');
const css = fs.readFileSync('public/styles.css','utf8');
const server = fs.readFileSync('server.js','utf8');
const sheetsClient = fs.readFileSync('src/googleSheets.js','utf8');
const lines = app.split(/\r?\n/).map(x=>x.trim());
const appLf = app.replace(/\r\n/g,'\n');
const cssLf = css.replace(/\r\n/g,'\n');

assert(!lines.some(x=>x.startsWith("$('[data-view]').forEach")), 'data-view must use a multi-element selector');
assert(!html.includes('id="login"')&&!html.includes('id="username"')&&!html.includes('id="password"'), 'Legacy username/password login must stay removed');
assert(html.includes('id="authGate" class="login-shell hidden"'), 'SSO trusted-device setup gate missing');
assert(html.includes('id="googleSignInBtn"')&&html.includes('Continue with Google'), 'Google Sign-In button missing');
assert(!html.toLowerCase().includes('microsoft'), 'Microsoft Sign-In must not be offered');
assert(!html.toLowerCase().includes('yahoo'), 'Yahoo Sign-In must not be offered');
assert(!html.includes('authEmail')&&!html.includes('authCode'), 'OTP inputs must be removed');
assert(html.includes('<div id="app" class="app hidden">'), 'App must stay hidden until auth bootstrap completes');
assert(html.includes('<select id="clockStaffName" class="control" required>'), 'Clock Staff control missing');
assert(app.includes("const PUBLIC_USER={staffCode:'',name:'Public Access',department:'',permission:'TOP',email:'',public:true};"), 'Public fallback client identity missing');
assert(app.includes("let authMode='public'"), 'Auth mode client state missing');
assert(app.includes("const config=await api('/api/auth/config')"), 'Auth config bootstrap missing');
assert(app.includes("if(authMode==='sso')"), 'SSO client bootstrap missing');
assert(app.includes("const me=await api('/api/auth/me')"), 'Trusted device auto-login check missing');
assert(app.includes("input.value=currentUser?.email||''"), 'Logged-in or preview email must show top-right');
assert(app.includes("if(authMode==='sso'&&!currentUser?.public)"), 'Authenticated Clock identity lock missing');
assert(app.includes("select.disabled=true"), 'Authenticated Clock Staff selector must be locked');
assert(!app.includes('requestOtp')&&!app.includes('verifyOtp')&&!app.includes('/api/auth/request-otp'), 'OTP client flow must be removed');
assert(server.includes("const AUTH_MODE = String(process.env.AUTH_MODE || 'public')"), 'Server auth feature flag missing');
assert(server.includes("const TRUSTED_DEVICE_DAYS = Math.max(1, Number(process.env.TRUSTED_DEVICE_DAYS || 180))"), 'Trusted device duration setting missing');
assert(server.includes('GOOGLE_OAUTH_CLIENT_ID')&&server.includes('GOOGLE_OAUTH_CLIENT_SECRET'), 'Google OAuth settings missing');
assert(server.includes("providerReady('google')"), 'Google provider readiness check missing');
assert(server.includes("accounts.google.com/o/oauth2/v2/auth"), 'Google OAuth authorization endpoint missing');
assert(!server.toLowerCase().includes('microsoft'), 'Microsoft OAuth must be removed');
assert(server.includes("provider!=='google'"), 'Non-Google OAuth routes must be rejected');
assert(server.includes('data.email_verified!==true'), 'Google email must be verified');
assert(server.includes("code_challenge_method:'S256'"), 'OAuth PKCE S256 guard missing');
assert(server.includes("url.pathname.startsWith('/api/auth/login/')"), 'SSO login route missing');
assert(server.includes("url.pathname.startsWith('/api/auth/callback/')"), 'SSO callback route missing');
assert(server.includes("findActiveStaffByEmail(await loadStaff(),email)"), 'SSO login must check active Staff list');
assert(server.includes("String(staff?.Status||'').trim().toLowerCase()==='active'"), 'Active Staff whitelist guard missing');
assert(server.includes("tbh_device="), 'Trusted device cookie missing');
assert(server.includes("TRUSTED_DEVICE_DAYS*24*60*60"), 'Trusted device lifetime calculation missing');
assert(server.includes("const actor = await resolveUser(req);"), 'API trusted-device session gate missing');
assert(server.includes("if(!user) return json(res,401,{error:'Device setup required.'}"), 'Unauthenticated device access guard missing');
assert(server.includes("AUTH_MODE==='sso'?String(user.staffCode||'').trim()"), 'Clock must lock to authenticated Staff in SSO mode');
assert(!server.includes('nodemailer')&&!server.includes('SMTP_')&&!server.includes('request-otp')&&!server.includes('verify-otp'), 'OTP/SMTP server code must be removed');
assert(css.includes('.sso-stack{display:grid'), 'SSO button layout styling missing');
assert(!lines.some(x=>x.includes(";$('[data-report-panel]').forEach")), 'data-report-panel must use a multi-element selector');
assert(lines.some(x=>x.includes("document.querySelectorAll('[data-view]').forEach")||x.includes("$('[data-view]').forEach")), 'data-view iterator missing');
assert(lines.some(x=>x.includes("document.querySelectorAll('[data-report-panel]').forEach")||x.includes("$('[data-report-panel]').forEach")), 'data-report-panel iterator missing');

assert(app.includes("$('#adjustment button').forEach"), 'Adjustment buttons must use NodeList helper');
assert(!app.includes("$('#clockStaff').value"), 'Clock form must not submit a selectable staff value');
assert(app.includes("label.textContent='Missing Out'"), 'Type In Missing Out label missing');
assert(app.includes("field.value=clockContext?(missing?'Yes':'No'):''"), 'Missing flag must distinguish loading from Yes/No');
assert(app.includes("Please make adjustment for missing Out."), 'Actual Missing Out adjustment note missing');
assert(app.includes("previous==='Missing Attendance'")&&app.includes("You can clock In"),'Historical attendance exception must not block In');
assert(server.includes("approvedLeaveForStaff(staff,staffRows,rowsToObjects(raw))")&&server.includes("if(date>=LEAVE_CUTOVER)"),'2027 leave verification must reuse shared leave matching');
const engine=fs.readFileSync('src/attendance.js','utf8');
assert(server.includes('buildClockContext({dateYmd:date,time,staff,clockRows:rowsToObjects(rawClock)'),'Clock Context must use fresh shared engine');
assert(server.includes('validateClockEvent({type:body.type,dateYmd,time,staff,clockRows:freshClockRows})'),'Clock Save must use shared engine');
assert(engine.includes('shiftAt(paired.shifts,date,time)'),'Shift-relative sequence validation missing');
assert(engine.includes("type==='Overnight Out'"),'Overnight Out sequence rule missing');
assert(engine.includes('Night Shift must use Overnight Out on the next day.'),'Night Shift closing rule missing');
assert(engine.includes("code='INVALID_CLOCK_SEQUENCE'"),'Invalid sequence API guard missing');
assert(app.includes("Please make adjustment for today In."),'Missing In adjustment note missing');
assert(app.includes("function clientClockSequenceError(type,context=clockContext)"),'Client shared context error helper missing');
assert(app.includes("await loadClockContext({preserveSelection:true,quiet:true})"),'Clock save must refresh context before POST');

const clockStart=html.indexOf('<section id="clockView"');
const clockSection=html.slice(clockStart,html.indexOf('<section id="overtimeView"',clockStart));
assert(html.indexOf('<section id="overtimeView"')>clockStart,'Overtime must follow Clock');
assert(clockSection.includes('id="clockView"')&&clockSection.includes('id="clockCamera"'), 'Clock section must be present');
assert(!/type\s*=\s*["']file["']/i.test(clockSection), 'Clock image must not expose a file upload control');
const leaveSection=html.slice(html.indexOf('<section id="leaveView"'),html.indexOf('<section id="reportView"'));
assert(leaveSection.includes('id="leaveAttachment1"')&&leaveSection.includes('id="leaveAttachment2"'), 'Leave supporting documents must remain available');
assert(html.includes('id="clockCamera"'), 'Live camera video element missing');
assert(html.includes('No gallery or file upload'), 'Camera-only guidance missing');
assert(app.includes('navigator.mediaDevices.getUserMedia'), 'Live camera getUserMedia flow missing');
assert(app.includes("captureSource:'camera'"), 'Camera-only payload marker missing');
assert(app.includes('isDesktopClockDevice'), 'Desktop clock UI guard missing');
assert(app.includes('function isDesktopClockBlocked(){'), 'Desktop block must apply to every role');
assert(app.includes("$('#clockFormBody').classList.remove('hidden')"), 'Desktop Clock form must remain visible');
assert(!html.includes('id="desktopClockBlock"'), 'Desktop mobile-only banner must be removed');
assert(!html.includes('Mobile clock only'), 'Desktop mobile-only banner text must be removed');
assert(!app.includes("$('#desktopClockBlock')"), 'Desktop banner toggle must be removed');
assert(app.includes("$('#clockCameraBox').classList.toggle('desktop-camera-disabled',desktopBlocked)"), 'Desktop image area must be read-only');
assert(app.includes("$('#openCameraBtn').disabled=desktopBlocked"), 'Desktop camera button must be disabled');
assert(app.includes("$('#saveClockBtn').disabled=desktopBlocked"), 'Desktop Save must be disabled');
assert(server.includes("if(isDesktopClockRequest(req)) return json(res,403"), 'Desktop clock server guard missing');
assert(server.includes("body.captureSource!=='camera'"), 'Live camera server validation missing');
assert(engine.includes('DUPLICATE_CLOCK_TYPE'), 'Duplicate type server validation missing');
assert(server.includes("function buildClockKey(date,staffName,type)"), 'Clock key builder missing');
assert(server.includes("return String(date||'')+String(staffName||'').trim()+String(type||'').trim();"), 'Clock key must be Date + Staff Name + Type with no separators');
assert(server.includes("const uniqueKey=buildClockKey(date,staff.Key,body.type)"), 'Clock save must use Date + Staff Name + Type key');
assert(server.includes("rowsToObjects(await sheets.get('Clock!A:T'))"), 'Duplicate validation must read fresh Clock data');
assert(server.includes("withClockSaveLock('clock-staff:'+staffCode"), 'Duplicate validation must be protected by staff-level lock');

assert(html.includes('<label>Location <b>*</b></label>'), 'Required Location field must appear below Clock Image');
assert(html.includes('id="clockLocationMap"'), 'Employee location map missing');
assert(!html.includes('id="mapModal"'), 'Clock Master map modal must be removed');
assert(app.includes('navigator.geolocation.watchPosition'), 'Multi-sample browser GPS capture missing');
assert(app.includes('enableHighAccuracy:true'), 'High accuracy GPS mode missing');
assert(app.includes('async function ensureFreshClockLocation()'), 'Fresh GPS requirement missing');
assert(app.includes('location:verifiedLocation,formToken:form.token'), 'Clock save must send fresh validated GPS and form token');
assert(server.includes('function serializeClockLocation'), 'Canonical Clock Location serializer missing');
assert(server.includes("code:e.code||'LOCATION_REQUIRED'"), 'Server Location-required fallback guard missing');
assert(!server.includes('function parseClockLocation'), 'Unused Clock Master GPS parser must be removed');
assert(server.includes('locationValue'), 'Clock sheet must save canonical GPS value');
assert(server.includes('const GPS_MAX_ACCURACY_M=50')&&server.includes('if(accuracy>GPS_MAX_ACCURACY_M)'), 'Server must enforce exact 50m limit');
assert(server.includes("LOCATION_ACCURACY_LOW"), 'Server must provide a low-accuracy rejection code');
assert(server.includes("!Number.isFinite(accuracy)||accuracy < 0"), 'Server must still validate GPS accuracy as a non-negative number');
assert(!app.includes('data-clock-map'), 'Clock Master View Map dead code must be removed');
assert(app.includes('https://www.openstreetmap.org/export/embed.html'), 'Employee clock location map provider missing');
assert(!app.includes('https://www.google.com/maps?q='), 'Unused manager Google Maps helper must be removed');
assert(html.includes('id="retryLocationBtn"'), 'Location retry control missing');
assert(app.includes('const GPS_MAX_ACCURACY_M=50')&&app.includes('const GPS_TARGET_ACCURACY_M=GPS_MAX_ACCURACY_M'), 'GPS target and acceptance limit must be 50m');
assert(app.includes('navigator.geolocation.watchPosition'), 'GPS must collect multiple samples');
assert(app.includes('const timer=setTimeout(exhausted,limit)')&&app.includes('Math.min(GPS_CAPTURE_LIMIT_MS,timeoutMs)'), 'GPS sampling must have a bounded overall timeout');
assert(app.includes("if(best)return finish(resolve,best)"), 'GPS timeout must retain best sample for display; save validation separately enforces 50m');
assert(app.includes("captureClockLocation({silent:true,force:true})"), 'Open Camera must force GPS from user gesture');
assert(app.includes("maximumAge:0")&&!app.includes("maximumAge:force?"), 'Every GPS request must bypass browser cache');
assert(app.includes('clockLocationRequestSeq'), 'Stale GPS request protection missing');
assert(app.includes('locationErrorMessage(error)'), 'Readable GPS failure state missing');
assert(app.includes("Location received · Checking for a better GPS sample..."), 'GPS improvement status missing');
assert(app.includes("Location accepted (maximum 50 m)"), 'GPS status must show accepted location');
assert(app.includes("accuracy is too low for Clock"), 'Save must reject coarse GPS');
assert(app.includes("const fresh=await captureClockLocation({silent:true,force:true,restart:true,stage:'Save'})"), 'Every save must request uncached GPS');
assert(app.includes("if(!hasAcceptedGPS(fresh))"), 'Save must reject low accuracy before POST');
assert(html.includes('id="locationPermissionHelpBtn"'), 'How to Enable Location button missing');
assert(html.includes('id="locationPermissionHelp"'), 'Location permission instructions missing');
assert(html.includes('iPhone / Safari'), 'iPhone Safari location instructions missing');
assert(html.includes('Android / Chrome'), 'Android Chrome location instructions missing');
assert(app.includes("setLocationPermissionHelp(true);renderGpsDiagnostic(diagnostic)"), 'Location help and diagnostics must appear for GPS failures');
assert(app.includes('maybeShowClockLocationRecovery(error,{manual:true})'), 'Location Help must reopen recovery dialog');
assert(app.includes('setLocationPermissionHelp(false)'), 'Successful GPS must hide permission help');

assert(app.includes("const reportTableState={"), 'Report table filter/sort state missing');
assert(app.includes("working:{sortKey:'',sortDir:'',filters:{}}"), 'Working Hours filter/sort state key must match data-report-panel');
assert(!app.includes("workinghours:{sortKey"), 'Stale Working Hours state key must be removed');
assert(app.includes("function reportHeader(columns)"), 'Report header controls renderer missing');
assert(app.includes("data-report-filter"), 'Report header filter buttons missing');
assert(app.includes("class=\"report-sort-label\" data-report-sort"), 'Report header label sort target missing');
assert(!app.includes("report-sort-btn"), 'Visible sort icon button must be removed');
assert(!app.includes("sort-state"), 'Visible sort arrow/state must be removed');
assert(!app.includes("sortSvg"), 'Visible sort SVG icon must be removed');
assert(app.includes("function cycleReportSort(key)"), 'Report sort behavior missing');
assert(app.includes("function reportFilterOptions(key)"), 'Report dropdown unique-value builder missing');
assert(app.includes("if(panel==='working')"), 'Working Hours dropdown source must use working panel key');
assert(app.includes("if(key==='name')return String(row.name||'').trim()"), 'Staff Name dropdown must use staff name only');
assert(app.includes("function applyReportFilterSelection()"), 'Report dropdown filter behavior missing');
assert(html.includes('id="reportFilterPopover"'), 'Report filter popover missing');
assert(html.includes('id="reportFilterSelect"'), 'Report filter dropdown missing');
assert(!html.includes('id="reportFilterInput"'), 'Text filter input must be removed');
assert(app.includes("all.textContent='All'"), 'Filter dropdown All option missing');
assert(app.includes("select.onchange")||app.includes("$('#reportFilterSelect').onchange=applyReportFilterSelection"), 'Filter dropdown must apply on selection');
assert(!html.includes('data-report-panel="clockmaster"'), 'Clock Master module must be removed');
assert(!app.includes("reportPanel==='clockmaster'"), 'Clock Master render branch must be removed');
assert(!app.includes('reportData.clockMaster'), 'Clock Master client data must be removed');
assert(!app.includes('clock-staff-group-row'), 'Clock Master grouping dead code must be removed');
assert(!css.includes('.clock-staff-group-row'), 'Clock Master grouping CSS must be removed');
assert(!css.includes('.department-group-row'), 'Legacy Department grouping CSS must be removed');
assert(!server.includes('const clockMaster='), 'Clock Master API aggregation must be removed');
assert(!server.includes('clockMaster,workingHours'), 'Clock Master API response field must be removed');
assert(html.includes('data-report-panel="today"')&&html.includes('data-report-panel="working"'), 'Today and Working Hours Report modules must remain');
assert(!html.includes('data-report-panel="staff"'), 'Staff must not remain inside Report modules');
assert(html.includes('data-view="staff" title="Staff"'), 'Standalone Staff sidebar menu missing');
assert(html.includes('id="staffView" class="view hidden"'), 'Standalone Staff view missing');
assert(html.includes('id="staffSearch" class="control staff-search" placeholder="Search"'), 'Staff Search placeholder must be exactly Search');
assert(app.includes("reportPanel=''"), 'Report must start with no selected data panel');
assert(app.includes("setView(isMobile()?'clock':'report')"), 'Mobile must default to Clock and Desktop must default to Report');
assert(app.includes('function cancelClock(){resetClock({refreshLocation:false});setView(\'report\')}'), 'Clock Cancel must return to Report');
assert(app.includes("$('#cancelClockBtn').onclick=cancelClock"), 'Clock Cancel button must use Report-return behavior');
assert(app.includes("document.querySelectorAll('[data-view]').forEach"), 'Sidebar navigation must use a multi-element selector');
assert(app.includes("$('#staffView').classList.toggle('hidden',view!=='staff')"), 'Staff view visibility routing missing');
assert(app.includes("staff:'Staff'"), 'Staff header title routing missing');
assert(app.includes("if(view==='staff'){reportPanel='staff';loadStaffList()}"), 'Staff sidebar must load standalone Staff data');
assert(app.includes("staff:{sortKey:'name',sortDir:'asc',filters:{status:'Active'}}"), 'Staff List must default to Active staff');
assert(app.includes("async function loadStaffList()"), 'Standalone Staff loader missing');
assert(app.includes("await api('/api/staff-list')"), 'Standalone Staff API request missing');
assert(app.includes("function renderStaff()"), 'Standalone Staff renderer missing');
const staffRenderBlock=app.slice(app.indexOf('function renderStaff(){'),app.indexOf('function canEditStaffClient('));
assert(!staffRenderBlock.includes("{key:'staffCode',label:'Staff ID'}")&&!staffRenderBlock.includes("<td>${esc(x.staffCode||'—')}</td>"), 'Staff ID must be hidden from Staff List table only');
assert(app.includes("$('#staffEditCode').value=item.staffCode||''"), 'Staff ID must remain in Staff details');
assert(app.includes("{key:'joinDate',label:'Join Date'}"), 'Staff List Join Date column missing');
assert(app.includes("$('#staffSearch').oninput=renderStaff"), 'Staff Search live filtering missing');
assert(app.includes("$('#staffHead').addEventListener('click'"), 'Staff Sort/Filter header actions missing');
assert(html.includes('class="nav-staff-icon"')&&html.includes('<svg viewBox="0 0 24 24"'), 'Staff sidebar icon must use an enhanced people SVG icon');
assert(!html.includes('data-view="staff" title="Staff"><span>ST</span>'), 'Legacy ST Staff icon must be removed');
assert(html.includes('id="staffEditModal"'), 'Staff edit modal missing');
assert(html.includes('id="staffEditCode"')&&html.includes('id="staffEditName"')&&html.includes('id="staffEditDepartment"')&&html.includes('id="staffEditPosition"')&&html.includes('id="staffEditPermission"')&&html.includes('id="staffEditStatus"')&&html.includes('id="staffEditJoinDate"'), 'Staff edit safe fields missing');
assert(!html.includes('id="staffEditPassword"')&&!html.includes('id="staffEditWages"')&&!html.includes('id="staffEditBank"'), 'Sensitive Staff fields must not be exposed in editor');
assert(html.includes('id="addStaffBtn" class="btn primary hidden"'), 'TOP-only Add Staff button missing');
assert(html.includes('Staff ID <b class="required-star">*</b>'), 'Staff ID required star missing');
assert(html.includes('Staff Name <b class="required-star">*</b>'), 'Staff Name required star missing');
assert(html.includes('Department <b class="required-star">*</b>'), 'Department required star missing');
assert(html.includes('Position <b class="required-star">*</b>'), 'Position required star missing');
assert(html.includes('Permission <b class="required-star">*</b>'), 'Permission required star missing');
assert(html.includes('Status <b class="required-star">*</b>'), 'Status required star missing');
assert(html.includes('Join Date <b class="required-star">*</b>'), 'Join Date required star missing');
assert(html.includes('id="staffEditName" class="control" type="text" required'), 'Staff Name HTML required flag missing');
assert(html.includes('id="staffEditDepartment" class="control" type="text" required'), 'Staff Department HTML required flag missing');
assert(html.includes('id="staffEditPosition" class="control" type="text" required'), 'Staff Position HTML required flag missing');
assert(html.includes('id="staffEditPermission" class="control" required'), 'Staff Permission HTML required flag missing');
assert(html.includes('id="staffEditStatus" class="control" required'), 'Staff Status HTML required flag missing');
assert(html.includes('id="staffEditJoinDate" class="control" type="text" placeholder="DD/MM/YYYY" required'), 'Staff Join Date HTML required flag missing');
assert(app.includes("{key:'permission',label:'Permission'}"), 'Staff List Permission column missing');
assert(app.includes("${esc(x.permission||'—')}"), 'Staff List Permission cell missing');
assert(app.includes('class="staff-edit-row" data-staff-edit='), 'Staff rows must be clickable');
assert(app.includes('function openStaffEditor(staffCode)'), 'Staff editor open function missing');
assert(app.includes('function openAddStaff()'), 'Add Staff flow missing');
assert(app.includes('function saveStaffEditor()'), 'Staff editor save function missing');
assert(app.includes("const endpoint=staffEditMode==='add'?'/api/staff-list/create':'/api/staff-list/update'"), 'Staff add/edit endpoint routing missing');
assert(app.includes("const duplicate=(staffData||[]).some"), 'Frontend duplicate Staff ID guard missing');
assert(app.includes("Staff ID already exists. Please use a different Staff ID."), 'Frontend duplicate Staff ID message missing');
assert(server.includes("staffCode.toLowerCase()"), 'Backend duplicate Staff ID check must be case-insensitive');
assert(server.includes("return json(res,409,{error:'Staff ID already exists.'})"), 'Backend duplicate Staff ID rejection missing');
assert(server.includes("if(!position) return json(res,400,{error:'Position is required.'})"), 'Staff Position backend required validation missing');
assert(server.includes("if(!joinDate) return json(res,400,{error:'Join Date is required.'})"), 'Staff Join Date backend required validation missing');
assert(app.includes("$('#addStaffBtn').onclick=openAddStaff"), 'Add Staff button action missing');
assert(app.includes("$('#staffRows').addEventListener('click'"), 'Staff row click handler missing');
assert(app.includes("$('#saveStaffEditBtn').onclick=saveStaffEditor"), 'Staff editor Save action missing');
assert(app.includes("return String(currentUser?.permission||'').trim().toUpperCase()==='TOP'"), 'Staff UI visibility must follow TOP role');
assert(app.includes("return canEditStaffClient()&&!currentUser?.preview"), 'Staff write permission must exclude preview');
assert(!app.includes("permission==='HOD'"), 'HOD must not retain Staff edit permission');
assert(server.includes("url.pathname === '/api/staff-list/update'"), 'Staff update API endpoint missing');
assert(server.includes("url.pathname === '/api/staff-list/create'"), 'Staff create API endpoint missing');
assert(server.includes('function canEditStaffRecord(user,editorStaff,targetStaff)'), 'Staff server edit permission guard missing');
assert(server.includes("webRole(editorStaff)==='TOP'"), 'Staff server edit permission must use column I TOP');
assert(server.includes("Only TOP staff can add a new staff record."), 'Staff create TOP-only permission guard missing');
assert(server.includes("return json(res,403,{error:'You are not allowed to edit this staff record.'})"), 'Staff edit server permission rejection missing');
assert(server.includes("const requiredHeaders=['Staff Name','Department1','Permission1','Status','Join Date','Job Title','Reporting To']"), 'Staff update safe editable columns including Permission missing');
assert(server.includes("['Permission1',permission]"), 'Staff update Permission write missing');
assert(server.includes("await sheets.update(`Staff!${column}${sheetRow}`,[value])"), 'Staff update must write to the original Staff row');
assert(server.includes("await sheets.append('Staff!A:AI',row)"), 'Add Staff must append a new Staff row');
assert(server.includes("Permission1:permission")&&server.includes("Permission:'STAFF'"), 'New Staff web role must not implicitly grant approval authority');
assert(server.includes("cache.delete('staff')"), 'Staff cache must refresh after add/edit');
assert(server.includes("url.pathname === '/api/staff-list'"), 'Standalone Staff API endpoint missing');
assert(server.includes('const staffList=staffRows'), 'Staff List must be sourced from Staff sheet data');
assert(server.includes("position:String(s['Job Title']||s.Department||'').trim()"), 'Staff List Position mapping missing');
assert(server.includes("permission:webRole(s)"), 'Staff List Permission must read column I');
assert(server.includes("status:String(s.Status||'').trim()"), 'Staff List Status mapping missing');
assert(server.includes("joinDate:String(s['Join Date']||'').trim()"), 'Staff List Join Date mapping missing');
const staffApiStart=server.indexOf("url.pathname === '/api/staff-list'");
const staffApiEnd=server.indexOf("url.pathname === '/api/attendance/daily'",staffApiStart);
const staffApiBlock=server.slice(staffApiStart,staffApiEnd);
assert(staffApiStart>=0&&staffApiEnd>staffApiStart, 'Standalone Staff API mapping block missing');
assert(!/Password|Wages|Bank Account|Tax No|EPF No/i.test(staffApiBlock), 'Staff List API must not expose sensitive Staff fields');
assert(app.includes('function showReportMenu()'), 'Report first-layer menu reset missing');
assert(app.includes("document.querySelectorAll('[data-report-panel]').forEach"), 'Report module navigation must use a multi-element selector');
assert(html.includes('id="reportMenuLayer"'), 'Report menu page layer missing');
assert(!html.includes('<div class="page-title-line"><span class="page-icon square-icon">▥</span><h1>Report</h1></div>'), 'Report first-layer duplicate page title must be removed');
assert(!html.includes('id="refreshBtn"'), 'Report first-layer Refresh button must be removed');
assert(html.includes('id="reportDataLayer" class="hidden"'), 'Report detail page layer must be hidden by default');
assert(html.includes('id="reportBackBtn"'), 'Report detail back button missing');
assert(html.includes('id="reportDetailPageTitle"'), 'Report detail page title missing');
assert(html.includes('id="detailDateInput"'), 'Report detail date control missing');
assert(app.includes("$('#reportDataLayer').classList.add('hidden')"), 'Back action must hide Report detail page');
assert(app.includes("$('#reportMenuLayer').classList.remove('hidden')"), 'Back action must restore Report menu page');
assert(app.includes("$('#reportMenuLayer').classList.add('hidden')"), 'Module click must leave Report menu page');
assert(app.includes("$('#reportDataLayer').classList.remove('hidden')"), 'Module click must open standalone Report detail page');
assert(app.includes("$('#reportDetailActions').classList.toggle('hidden',panel==='today')"), 'Today detail must hide Date and Refresh controls');
assert(app.includes("if(panel==='today'){"), 'Today detail dedicated branch missing');
assert(app.includes("$('#headerTitle').textContent=title"), 'Report detail must update the page title');
assert(app.includes("$('#reportBackBtn').onclick=showReportMenu"), 'Report back button action missing');
assert(app.includes('function syncReportDate(date)'), 'Report menu/detail date synchronization missing');
assert(!html.includes('class="module-card active" data-report-panel="today"'), 'Today card must not be active by default');
assert(!html.includes('Review clock late and adjustment records.'), 'Approval Center duplicate page hero must be removed');
assert(css.includes('grid-template-columns:repeat(2,minmax(0,1fr))'), 'Report module grid must be two columns after Clock Master removal');
assert(!css.includes('.staff-module-card'), 'Obsolete Staff Report card CSS must be removed');
assert(css.includes('.staff-card{'), 'Standalone Staff card styling missing');
assert(css.includes('.staff-table{min-width:760px}'), 'Standalone Staff table desktop width missing');
assert(css.includes('.nav-staff-icon svg{width:19px;height:19px;fill:currentColor'), 'Enhanced Staff icon styling missing');
assert(css.includes('.staff-edit-row{cursor:pointer'), 'Clickable Staff row styling missing');
assert(css.includes('.staff-edit-modal{position:fixed'), 'Staff editor modal styling missing');
assert(app.includes("if(x.clockOut)return null"), 'Today must hide staff after Out');
assert(app.includes("currentStatus:'Back from Lunch'"), 'Today Lunch In status missing');
assert(app.includes("currentStatus:'Lunch Time'"), 'Today Lunch Out status missing');
assert(app.includes("currentStatus:'In Time'"), 'Today In status missing');
assert(app.includes("staff currently working"), 'Today current-working meta missing');
assert(!app.includes("<th>Position</th>"), 'Working Hours Position column must be removed');
assert(appLf.includes("{key:'name',label:'Staff Name'},\n    {key:'department',label:'Department'},\n    {key:'shift',label:'Shift'},\n    {key:'duration',label:'Duration'}"), 'Working Hours Shift must follow Department');
assert(app.includes("${esc(x.shift||'Normal')}"), 'Working Hours Shift display missing');
assert(server.includes("shift:String(x.shiftVariant||'NORMAL').toUpperCase()==='NIGHT'?'Night':'Normal'"), 'Working Hours Shift auto-detection missing');
assert(appLf.includes("{key:'duration',label:'Duration'},\n    {key:'lateResult',label:'Late Result'},\n    {key:'clockIn',label:'In'}"), 'Working Hours Late Result must follow Duration');
assert(appLf.includes("{key:'clockIn',label:'In'},\n    {key:'lunchOut',label:'Lunch Out'},\n    {key:'lunchIn',label:'Lunch In'},\n    {key:'clockOut',label:'Out'}"), 'Working Hours Lunch Out/In must appear between In and Out');
assert(app.includes('colspan="13" class="empty-cell">No working hour records'), 'Working Hours empty-row colspan must match 13 columns');
assert(html.includes('id="workingDetailsModal"'), 'Working Hours details modal missing');
assert(app.includes('data-working-detail'), 'Working Hours rows must be clickable');
assert(app.includes('function openWorkingDetails(index)'), 'Working Hours details renderer missing');






assert(app.includes("${esc(x.lateResult||'—')}"), 'Working Hours Late Result cell missing');
assert(css.includes('.today-card-copy span{display:flex;align-items:baseline;gap:4px;white-space:nowrap'), 'Today status/time must stay on one line');
assert(cssLf.includes('.today-card-copy strong{\n    white-space:normal;'), 'Mobile Today staff name must allow wrapping');
assert(css.includes('overflow-wrap:anywhere;'), 'Mobile Today staff name must not clip long names');
assert(css.includes('html,body{max-width:100%;overflow-x:hidden}'), 'Mobile viewport must prevent horizontal page overflow');
assert(css.includes('.required-star{color:#e31d2b'), 'Staff form required star styling missing');
assert(css.includes('.sidebar{z-index:160}'), 'Mobile Sidebar must sit above the top header');
assert(css.includes('.scrim{z-index:150}'), 'Mobile Sidebar scrim z-index missing');
assert(css.includes('.form-grid input[type="date"]'), 'Mobile Clock date width guard missing');
assert(css.includes('-webkit-min-logical-width:0;'), 'Mobile native date/time intrinsic width guard missing');
assert(html.includes('class="input-icon-wrap clock-native-shell"><input id="clockDate"'), 'Mobile Clock Date shell missing');
assert(html.includes('class="input-icon-wrap clock-native-shell"><input id="clockTime"'), 'Mobile Clock Time shell missing');
assert(css.includes('.clock-native-shell{'), 'Mobile native Date/Time visible shell styling missing');
assert(css.includes('.clock-native-shell .control{'), 'Mobile native Date/Time inner control constraint missing');
assert(css.includes('-webkit-appearance:none;'), 'Mobile Safari native Date/Time width normalization missing');
assert(css.includes('.form-grid textarea{resize:vertical}'), 'Mobile Clock textarea width/resize guard missing');

assert(app.includes('<th>Total Late (min)</th>'), 'Clock Late Approval Total Late column missing');
assert(app.includes('<th>Late Reason</th>'), 'Clock Late Approval Late Reason column missing');
assert(app.includes('<th>Late Reason</th><th>Action</th>'), 'Clock Late Approval Action must follow Late Reason');
assert(!app.includes('<th>Late Reason</th><th>Approval</th>'), 'Clock Late Approval Approval column must be removed');
assert(app.includes("${esc(x.remarks||'—')}"), 'Clock Late Approval Late Reason must use Remarks');
assert(app.includes('data-late-action="approve"'), 'Clock Late Approval Approve button missing');
assert(app.includes('data-late-action="reject"'), 'Clock Late Approval Reject button missing');
assert(app.includes("'/api/approval-center/late-action'"), 'Clock Late Approval action API call missing');
assert(server.includes("url.pathname === '/api/approval-center/late-action'"), 'Clock Late Approval action endpoint missing');

assert(app.includes('<th>Remarks</th><th>Action</th>'), 'Clock Adjustment Approval columns must end with Remarks and Action');
assert(!app.includes('<th>Approval By</th>'), 'Clock Adjustment Approval Approval By column must be removed');
assert(app.includes('data-adjustment-action="approve"'), 'Clock Adjustment Approval Approve button missing');
assert(app.includes('data-adjustment-action="reject"'), 'Clock Adjustment Approval Reject button missing');
assert(app.includes("'/api/approval-center/adjustment-action'"), 'Clock Adjustment Approval action API call missing');
assert(server.includes("url.pathname === '/api/approval-center/adjustment-action'"), 'Clock Adjustment Approval action endpoint missing');
assert(server.includes('function isAdjustmentApprovalCandidate(item)'), 'Clock Adjustment Approval candidate guard missing');
assert(server.includes('.filter(isAdjustmentApprovalCandidate)'), 'Completed adjustment approvals must be excluded from Approval Center');
assert(server.includes('function canAccessAdjustmentApproval(user,approverStaff,item,staffRows)'), 'Clock Adjustment Approval permission guard missing');

assert(server.includes("function canAccessLateApproval(user,approverStaff,item,staffRows)"), 'Late approval permission scope helper missing');
assert(server.split('if(!user.canOpenApproval) return json(res,403').length===4, 'All three approval endpoints must deny users without hierarchy authority');
assert(server.includes("Clock!I${resolvedSheetRow}:J${resolvedSheetRow}"), 'Approval actions must update Google Sheet columns I and J');
assert(server.includes("const status=action==='approve'?'Approved':'Rejected'"), 'Approval status values missing');
assert(server.includes("const prefix=action==='approve'?'Approve by':'Reject by'"), 'Approval audit text missing');
assert(sheetsClient.includes("async update(range, row, inputOption='USER_ENTERED')"), 'Google Sheets update method must preserve default USER_ENTERED behavior');
assert(sheetsClient.includes('valueInputOption=${inputOption}'), 'Google Sheets update must honor explicit RAW option');
assert(app.includes("approvalTab==='late'?9:7"), 'Approval empty row colspans must match rendered columns');

// Public branding pages must be reachable without weakening the API auth gate.
for (const name of ['about','privacy','terms']) {
  const page=fs.readFileSync('public/'+name+'.html','utf8');
  assert(server.includes("'/"+name+"':'/"+name+".html'"), 'Public route missing: '+name);
  assert(page.includes('href="/privacy"')&&page.includes('href="/terms"'), 'Policy navigation missing: '+name);
  assert(!page.includes('/app.js')&&!page.includes('/api/'), 'Public pages must be standalone: '+name);
}
assert(html.includes('href="/about"')&&html.includes('href="/privacy"')&&html.includes('href="/terms"'), 'Public links missing in app');
const privacyPage=fs.readFileSync('public/privacy.html','utf8');
for (const word of ['openid','email','profile','180 days','location','photos','Google API Services User Data Policy']) assert(privacyPage.includes(word),'Privacy disclosure missing: '+word);

console.log('FRONTEND_SELECTOR_TESTS=PASS');

assert(engine.includes("beforeJoinDate:isBeforeJoinDate(staff,date)"), 'Clock context must expose pre-join status');
assert(server.includes("code:'BEFORE_JOIN_DATE'"), 'Clock save must reject pre-join dates server-side');
assert(engine.includes('e&&!isBeforeJoinDate(staff,e.date)'), 'Pairing must exclude pre-join records');
assert(engine.includes("if(isBeforeJoinDate(staff,date))return fail"), 'Shared engine pre-join clock guard missing');
console.log('Join Date clock guards PASS');

assert(html.includes('id="headerUserEmail" class="header-user-email"'),'Right header email missing');
assert(html.includes('id="clockSuccessDialog"')&&html.includes('id="clockSuccessOk"'),'Clock success dialog missing');
assert(app.includes('showClockSuccess(j,payload)')&&app.includes("$('#clockSuccessOk').onclick=confirmClockSuccess"),'Successful save must display confirmation');
assert(appLf.includes("syncReportDate(date);\n  setView('report');"),'Confirmation must open refreshed report');
assert(app.includes("if(view==='approval'&&!canUseApprovalClient())view='report'"),'Staff navigation guard missing');
assert(server.includes('staffRows:staffRows.filter(s=>canViewStaff(user,s))'),'Daily report must scope before KPI calculation');
assert(server.includes('const visibleStaff=staffRows.filter(s=>canViewStaff(user,s))'),'Working Hours role scope missing');
assert(server.includes('.filter(x=>canAccessAdjustmentApproval(user,approverStaff,x,staffRows))'),'Adjustment list role scope missing');
console.log('Role and clock confirmation regression guards PASS');

assert(/id="todayModuleDay"[^>]*><\/span>/.test(html),'Today icon must not have a hardcoded initial day');
assert(appLf.indexOf("const today=refreshTodayDate();")<appLf.indexOf("$('#app').classList.remove('hidden');"),'Date must initialize before the application is visible');
assert(app.split("$('#todayModuleDay').textContent=").length===2,'Only the independent Today date helper can write the icon');
assert(app.includes("window.addEventListener('pageshow',()=>{refreshTodayDate();refreshClockOnResume()})")&&app.includes("document.addEventListener('visibilitychange'"),'Date and clock context must refresh on page restore');
console.log('Today icon initialization guards PASS');

assert(server.includes('const duration=x.durationMinutes;'),'Working Hours must consume centralized duration');
assert(server.includes('events:(x.events||[]).map(event=>'),'Working details must consume actual paired events');
assert(server.includes("withClockSaveLock('clock-staff:'+staffCode"),'Clock saves must serialize by staff');
assert(server.includes('lateForIn(s,r,assignments,rules)'),'Late approval must use actual In shift schedule');
assert(app.includes('if(seq!==clockContextRequestSeq'),'Stale context response must be ignored');
assert(app.includes("$('#clockTime').onchange="),'Adjustment time must refresh context');
assert(app.includes('refreshClockOnResume()'),'Clock context resume refresh missing');
console.log('Dynamic shift integration guards PASS');

assert(html.includes('<input id="headerUserEmail"')&&app.includes('input.readOnly=!realUser?.canPreview'),'Only authorized actor may edit existing email field');
assert(server.includes("req.headers[PREVIEW_HEADER]!==undefined&&req.method!=='GET'"),'Preview write gate must precede route dispatch');
assert(server.includes('const user=preview.user'),'Every scoped route must receive effective user');
assert(app.includes("headers['x-tbh-preview-email']=target"),'Preview target must be attached to API calls');
assert(app.includes('window.location.reload()'),'Role switching must clear previous-role DOM and in-flight requests');
assert(server.includes("canApprove:canOpenApproval(user,staffRows)")&&server.includes('readOnly:!!user.preview'),'Preview must preserve approval role visibility');
assert(app.includes("$('#saveStaffEditBtn').disabled=!!currentUser?.preview"),'Preview Save must remain visible but disabled');
assert(app.includes('if(!canWriteStaffClient())'),'Preview staff mutation must be blocked');
assert(app.includes("currentUser?.preview?' disabled title="),'Preview approval actions must remain visible but disabled');
console.log('Preview integration guards PASS');

assert(html.includes('id="refreshPageBtn"')&&html.includes('aria-label="Refresh page"'),'Header refresh button missing');
assert(html.indexOf('id="headerUserEmail"')<html.indexOf('id="refreshPageBtn"'),'Refresh must follow user email');
assert(app.includes("$('#refreshPageBtn').onclick=")&&app.includes('clockSaveInFlight||activeWriteRequests||previewSwitching'),'Refresh must protect active mutations and preview switch');
console.log('Header refresh guards PASS');

assert(html.indexOf('id="staffEditPosition"')<html.indexOf('id="staffEditReportingTo"'),'Reporting To follows Position');
assert(app.includes("{key:'reportingToName',label:'Reporting To'}"),'Reporting To column with filter/sort');
assert(server.includes("['Reporting To',manager]")&&server.includes("validateReportingTo(staffCode,manager"),'Validated hierarchy persistence');
assert(server.includes("withClockSaveLock('staff-hierarchy-write'"),'Hierarchy changes serialized');
assert(app.includes('return !!currentUser?.canOpenApproval'),'Approval menu follows effective hierarchy');
console.log('Reporting To UI and API guards PASS');

assert(server.includes('permission:webRole(staff)'), 'SSO and preview must use column I for web role');
assert(server.includes('user.approvalPermission=approvalRole(user,staffRows)'), 'Approval role must use column H');
assert(server.includes('return canApproveStaff(user,item.staffCode,staffRows)'), 'Approval record checks must use current Staff Master rather than web role');
assert(!server.includes("['Permission',permission]"), 'Web Staff editor must not overwrite approval column H');
console.log('Separate approval H and web I role guards PASS');

assert(html.includes('tabindex="-1" inert')&&html.includes('id="clockMapZoomIn"')&&html.includes('id="clockMapZoomOut"'),'Map must be non-interactive except for external zoom controls');
assert(css.includes('pointer-events:none;user-select:none;margin:0'),'Map must prevent touch and mouse dragging');
assert(app.includes('function zoomClockMap(direction)')&&app.includes('mapEmbedUrl(clockLocation.latitude,clockLocation.longitude)'),'Zoom must preserve the actual GPS center');
console.log('Fixed GPS map center and zoom controls PASS');

assert(app.includes('timestamp===previousTimestamp')&&app.includes("previousTimestamp:stage==='Save'?clockLocationLastAcceptedMs:0")&&!app.includes('GPS_REQUEST_TIMESTAMP_TOLERANCE_MS'),'Fresh requests must reject repeated Save evidence without comparing phone wall time');
assert(app.includes('clockLocationPermissionDenied()'),'Explicit denied permission must block GPS');
assert(app.includes('if(document.hidden)suspendClockLocation();else resumeClockLocation()'),'GPS must invalidate on background and refresh on return');
assert(!server.includes('nowMs - capturedMs > 2*60*1000')&&server.includes('clockFormEvidenceValid(form,body.image,body.location,submittedAt)'),'Signed form window replaces the extra location time restriction');
console.log('Uncached GPS and permission revocation guards PASS');

assert(html.includes('id="clockFormCountdown"')&&html.includes('id="refreshClockFormBtn"'),'3 minute countdown and explicit refresh required');
assert(app.includes('function expireClockForm()')&&app.includes('function clearClockFormEvidence()')&&app.includes('capturedClockImage.formToken!==form.token'),'Expired form must invalidate image and GPS');
assert(server.includes('verifyClockForm(body.formToken,user,APP_SECRET,submittedAt)')&&server.includes('clockFormEvidenceValid(form,body.image,body.location,submittedAt)'),'Server must independently reject expired forms and stale evidence');
console.log('Clock Form expiration UI and server gate PASS');

assert(html.includes('>03:00</strong>')&&html.includes('Save within 3 minutes.')&&app.includes('ttl!==180000')&&app.includes('Save within 3 minutes.'),'Clock expiry must consistently use 3 minutes');

assert(!server.includes('Staff!A:AJ')&&server.includes("sheets.get('Staff!A:AI')")&&server.includes("sheets.append('Staff!A:AI',row)"),'Staff source must match the 35-column grid ending at AI');

assert(app.includes("{key:'email',label:'Email'}")&&app.includes("${esc(x.email||'—')}"),'Staff email column and cell required');
assert(server.includes("email:String(s.Email||'').trim()"),'Staff List must read primary Email column E');
assert(html.includes('id="resetStaffFiltersBtn"')&&app.includes("reportTableState.staff={sortKey:'name',sortDir:'asc',filters:{status:'Active'}}"),'Staff reset must restore Active only');

assert.equal((html.match(/class="workspace-info-footer"/g)||[]).length,1,'One shared footer for all authenticated views');
const sharedFooterCss=require('fs').readFileSync('public/styles.css','utf8');
assert(sharedFooterCss.includes('#app .workspace-info-footer{position:fixed;left:var(--sidebar-expanded);right:0;bottom:0;'));
assert(sharedFooterCss.includes('.sidebar-collapsed #app .workspace-info-footer{left:var(--sidebar-collapsed)}'));
assert(sharedFooterCss.includes('#app .workspace{padding-bottom:calc(var(--workspace-footer-height) + 24px'));
assert(sharedFooterCss.includes('#app .workspace-info-footer,.sidebar-collapsed #app .workspace-info-footer{left:0'));
console.log('Shared fixed workspace footer: bottom alignment, collapsed and mobile layout, reserved content space PASS');

assert(app.includes('GPS_CAPTURE_LIMIT_MS=30000')&&app.includes('navigator.geolocation.getCurrentPosition')&&app.includes('navigator.geolocation.watchPosition'),'GPS fallback and bounded acquisition required');
assert(app.includes('previous.controller.abort()')&&app.includes('if(clockLocationJob&&!restart)return clockLocationJob.promise'),'GPS requests must be coordinated and cancellable');
assert(!app.includes('await locationPromise'),'Camera must not wait for GPS');
assert(html.includes('id="gpsDiagnosticText"')&&app.includes('GPS_STALE_SAMPLE'),'GPS diagnostics and distinct errors required');

assert(app.includes('navigator.userAgentData?.platform')&&server.includes("req.headers['sec-ch-ua-platform']"),'Native Android platform hint must be checked in both layers');
assert(app.includes('GPS_PERMISSION_CONFLICT')&&!app.includes('GPS_CLOCK_MISMATCH')&&app.includes("stage:recoveryReturn?'Retry':'Resume'"),'Permission and resume guards retained without clock mismatch rejection');

assert(html.includes('id="clockLocationRecovery"')&&html.includes('id="clockOpenLocationSettings"')&&html.includes('id="clockRetryLocationDialog"')&&html.includes('id="clockAllowLocationPermission"')&&html.includes('id="clockLocationSettingsGuide"'),'Separate GPS recovery controls missing');
assert(app.includes('android.settings.LOCATION_SOURCE_SETTINGS')&&app.includes('S.browser_fallback_url=')&&app.includes('if(!clockFormActive()){void refreshClockForm();return}'),'Settings attempt and expired form recovery required');

assert(!html.includes('>Retry Location / Allow Permission<'),'Retry and Allow Permission must be separate');
assert(app.includes("retryClockLocationFromDialog('Retry')")&&app.includes("retryClockLocationFromDialog('Permission')")&&app.includes("if(state==='denied')"),'Separate retry and browser permission paths required');

assert(app.includes('capturedAt:clockServerNow().toISOString()')&&app.includes('clockForm.deadlinePerf-performance.now()')&&!app.includes('deadlineWall'),'GPS receipts and countdown must be independent of phone wall time');
assert(!server.includes('nowMs - capturedMs >')&&!app.includes('formIssuedAt&&position.timestamp'),'No extra phone-time restriction');

/* Responsive HR controls: preserve native input IDs and a bounded two-column grid. */
for(const id of ['otDate','otMonth','activityDate','auditDate','attendanceMonth']){
 assert(html.includes('<span class="mobile-native-field"><input id="'+id+'"'),'Native date/month shell missing: '+id);
 assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
}
const mobileHrCss=sharedFooterCss.slice(sharedFooterCss.indexOf('/* Mobile HR panels:'));
assert(mobileHrCss.includes('@media(max-width:760px)'));
assert(mobileHrCss.includes('.hr-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))'));
assert(mobileHrCss.includes('grid-column:1/-1')&&mobileHrCss.includes('#hrRefresh{grid-column:1/-1;justify-self:end}'));
assert(mobileHrCss.includes('min-inline-size:0!important;max-inline-size:100%!important'));
assert(mobileHrCss.includes('.mobile-native-field input::-webkit-date-and-time-value'));
assert(mobileHrCss.includes('grid-template-columns:minmax(0,1fr) auto;align-items:start'));
assert(mobileHrCss.includes('#otForm .form-grid{display:grid;grid-template-columns:minmax(0,1fr)'));
assert(mobileHrCss.includes('overflow-x:auto;-webkit-overflow-scrolling:touch'));
console.log('Mobile HR layout: date/month containment, aligned filter grid, compact card headers and contained tables PASS');

const loginPanelHtml=html.slice(html.indexOf('id="auditLoginPanel"'),html.indexOf('id="auditDetailDialog"'));
assert.deepEqual([...loginPanelHtml.matchAll(/id="(auditDate|auditDept|auditStaff|auditEvent)"/g)].map(m=>m[1]),['auditDate','auditDept','auditStaff','auditEvent']);
assert(mobileHrCss.includes('#auditLoginPanel .hr-filters>label{grid-column:auto;min-width:0}'));
assert(mobileHrCss.includes('#auditLoginPanel .hr-filters .mobile-native-field{min-width:0;max-width:100%}'));
console.log('Login History mobile filters: two equal-width rows, native date containment PASS');

/* Claim foundation: placement and intentionally non-transactional UI. */
{
  const assert=require('node:assert/strict'),fs=require('node:fs');
  const h=fs.readFileSync('public/index.html','utf8'),j=fs.readFileSync('public/app.js','utf8');
  for(const [first,second] of [['data-view="leave"','data-view="claim"'],['data-view="claim"','data-view="staff"'],['data-report-panel="otsubmission"','data-report-panel="claim"'],['data-approval-tab="leave"','data-approval-tab="claim"']]){
    assert(h.indexOf(first)>=0&&h.indexOf(second)>h.indexOf(first));
  }
  assert.match(h,/<button id="claimSave"[^>]*disabled>/);
  assert(j.includes("$('#claimForm').onsubmit=claimSubmit"));
  assert(j.includes("if(view==='claim'&&!canOpenClaimFoundation())view='report'"));
  assert(j.includes("if(panel==='claim'&&!canOpenClaimFoundation())"));
  assert(j.includes("if(approvalTab==='claim'){"));
  assert(j.includes("api('/api/claim/form')"));
  assert(j.includes("api('/api/claim/report')"));
  assert(j.includes("api('/api/claim/approval')"));
  assert(j.includes("api('/api/claim/submit'"));
  assert(j.includes("api('/api/claim/action'"));
  assert(j.includes('claimSetEnabled(false)'));
  console.log('Claim UI: placement, navigation and server-gated transactions PASS');
}
