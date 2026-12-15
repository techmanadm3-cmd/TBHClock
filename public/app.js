let data=null,currentUser=null,selectedType='In',adjustment='No',clockContext=null,reportPanel='',approvalTab='late',approvalData={late:[],adjustments:[]},reportData={workingHours:[]},staffData=[],staffEditCurrent=null,staffEditMode='edit',workingDetailRows=[],capturedClockImage=null,cameraStream=null,clockLocation=null,clockLocationRequestSeq=0;
const reportTableState={
  working:{sortKey:'',sortDir:'',filters:{}},
  attendance:{sortKey:'date',sortDir:'asc',filters:{}},
  staff:{sortKey:'name',sortDir:'asc',filters:{status:'Active'}}
};
const $=s=>document.querySelector(s),$$=s=>Array.from(document.querySelectorAll(s));
function todayMY(now=new Date()){
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now).map(x=>[x.type,x.value]));
  return parts.year+'-'+parts.month+'-'+parts.day;
}
let todayIconDate='',todayRolloverTimer=null,reportRequestSeq=0,clockContextRequestSeq=0;
function refreshTodayDate(now=new Date()){
  const date=todayMY(now);
  const changed=!!todayIconDate&&todayIconDate!==date;
  todayIconDate=date;
  $('#todayModuleDay').textContent=String(Number(date.slice(8,10)));
  clearTimeout(todayRolloverTimer);
  const nextMidnight=Date.parse(date+'T00:00:00+08:00')+86400000;
  todayRolloverTimer=setTimeout(()=>refreshTodayDate(),Math.max(50,nextMidnight-now.getTime()+50));
  if(changed&&reportPanel==='today'&&!$('#reportView').classList.contains('hidden'))loadReport(date);
  if(changed&&typeof refreshClockOnResume==='function')refreshClockOnResume();
  return date;
}
function timeMY(now=new Date()){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',hour12:false}).formatToParts(now).map(x=>[x.type,x.value]));return `${p.hour}:${p.minute}`}
function shiftYmd(ymd,days){const d=new Date(`${ymd}T12:00:00+08:00`);d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10)}
function clockDeviceClassification(){
  const ua=String(navigator.userAgent||'');
  const platform=String(navigator.userAgentData?.platform||'').trim();
  const mobileUa=/(Android|iPhone|iPad|iPod|Mobile)/i.test(ua);
  const desktopUa=/(Windows NT|Macintosh|X11|CrOS)/i.test(ua);
  const androidHint=/^Android$/i.test(platform)&&!/(Windows NT|Macintosh|CrOS)/i.test(ua);
  return {blocked:desktopUa&&!mobileUa&&!androidHint,platform:platform||'Unavailable',reason:mobileUa?'Mobile user agent':androidHint?'Android platform hint':desktopUa?'Desktop user agent':'Unclassified user agent'};
}
function isDesktopClockDevice(){return clockDeviceClassification().blocked}
const CLOCK_MAP_PADS=[0.00025,0.0005,0.001,0.0015,0.003,0.006,0.012,0.024];
let clockMapZoom=4;
function mapEmbedUrl(latitude,longitude,zoom=clockMapZoom){
  const lat=Number(latitude),lng=Number(longitude),pad=CLOCK_MAP_PADS[zoom];
  const bbox=[lng-pad,lat-pad,lng+pad,lat+pad].map(x=>x.toFixed(6)).join('%2C');
  return 'https://www.openstreetmap.org/export/embed.html?bbox='+bbox+'&layer=mapnik&marker='+lat.toFixed(6)+'%2C'+lng.toFixed(6);
}
function hideClockMap(){
  const frame=$('#clockLocationMap');
  if(frame)frame.removeAttribute('src');
  $('#clockLocationMapPanel')?.classList.add('hidden');
  clockMapZoom=4;
}
function renderClockMap(){
  if(!clockLocation||isDesktopClockBlocked())return hideClockMap();
  const frame=$('#clockLocationMap');
  const url=mapEmbedUrl(clockLocation.latitude,clockLocation.longitude);
  if(frame.getAttribute('src')!==url)frame.setAttribute('src',url);
  $('#clockLocationMapPanel').classList.remove('hidden');
  $('#clockMapZoomIn').disabled=clockMapZoom===0;
  $('#clockMapZoomOut').disabled=clockMapZoom===CLOCK_MAP_PADS.length-1;
}
function zoomClockMap(direction){
  if(!clockLocation||isDesktopClockBlocked())return;
  clockMapZoom=Math.max(0,Math.min(CLOCK_MAP_PADS.length-1,clockMapZoom+direction));
  renderClockMap();
}
function setLocationPermissionHelp(show){
  const actionRow=$('#locationActionRow'),helpBtn=$('#locationPermissionHelpBtn'),help=$('#locationPermissionHelp');
  if(actionRow)actionRow.classList.toggle('hidden',!show);
  if(helpBtn)helpBtn.classList.toggle('hidden',!show);
  if(!show&&help)help.classList.add('hidden');
}
function renderClockLocation(){
  const input=$('#clockLocation'),meta=$('#clockLocationMeta'),frame=$('#clockLocationMap'),actionRow=$('#locationActionRow');
  if(!input||!meta||!frame)return;
  if(isDesktopClockBlocked()){
    input.value='Available when clocking on mobile';
    meta.textContent=currentUser?.preview?'Preview is read-only.':'Desktop view is read-only. On Android, turn off Desktop site in the browser menu and reopen Clock if your phone is detected as a desktop.';
    hideClockMap();
    if(actionRow)actionRow.classList.add('hidden');
    setLocationPermissionHelp(false);
    return;
  }
  if(!clockLocation){
    hideClockMap();
    return;
  }
  input.value=clockLocation.latitude.toFixed(6)+', '+clockLocation.longitude.toFixed(6);
  renderClockMap();

  const accepted=hasAcceptedGPS(clockLocation);
  meta.textContent='GPS accuracy ±'+gpsAccuracyLabel(clockLocation.accuracy)+(accepted?' · Location accepted (maximum 50 m)':' · Not accepted. Enable Precise Location and retry (maximum 50 m).');
  setLocationPermissionHelp(!accepted);
}
const GPS_MAX_ACCURACY_M=50;
const GPS_TARGET_ACCURACY_M=GPS_MAX_ACCURACY_M;
const GPS_CAPTURE_LIMIT_MS=30000;
let clockLocationJob=null,clockLocationLastError=null,clockLocationLastAcceptedMs=0,clockLocationPopupForm=null,clockLocationSettingsPending=false;
function hasAcceptedGPS(location){return !!location&&typeof location.accuracy==='number'&&Number.isFinite(location.accuracy)&&location.accuracy>=0&&location.accuracy<=GPS_MAX_ACCURACY_M}
function gpsAccuracyLabel(accuracy){return Number(accuracy.toFixed(1))+' m'}
function positionToClockLocation(position,previousTimestamp=0){
  if(!position||!position.coords)return null;
  const timestamp=position.timestamp;
  // Device timestamps identify repeated provider samples only. Their absolute
  // time is never compared with the phone wall clock or the server clock.
  if(typeof timestamp!=='number'||!Number.isFinite(timestamp)||timestamp<=0||timestamp===previousTimestamp)return null;
  const {latitude,longitude,accuracy}=position.coords;
  if(typeof latitude!=='number'||typeof longitude!=='number'||typeof accuracy!=='number'||!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180||!Number.isFinite(accuracy)||accuracy<0)return null;
  return {latitude,longitude,accuracy,deviceTimestamp:timestamp};
}
function locationErrorMessage(error){
  const code=error?.code;
  if(code===1)return 'Location permission was denied. Allow Precise Location for your browser and this website, then retry.';
  if(code===2)return 'Location permission alone is not enough: your device could not obtain a position. Check Location Services, Google Location Accuracy and signal, then retry.';
  if(code===3)return 'Location request timed out. Move near a window or outdoors, then retry.';
  if(code==='GPS_STALE_SAMPLE')return 'The device returned a repeated GPS sample. Retry Location to obtain a new position.';
  if(code==='GPS_PERMISSION_CONFLICT')return 'The browser reported conflicting location permission. Recheck site and app Precise Location permission, then retry.';
  if(code==='GPS_INVALID_SAMPLE')return 'The device returned invalid location data. Retry Location or open the website in Chrome/Safari.';
  if(code==='GPS_UNSUPPORTED')return 'Location is unavailable in this browser. Open the website directly in Chrome or Safari over HTTPS.';
  if(code==='GPS_CANCELLED')return 'Location request was interrupted. Please retry Location.';
  if(code==='LOCATION_ACCURACY_LOW')return 'GPS accuracy is too low for Clock. Enable Precise Location and retry (maximum 50 m).';
  return 'Unable to get current location. Please retry.';
}
function clockLocationPermissionState(){
  // Permissions API is advisory; bounded even when unsupported or hanging.
  return new Promise(resolve=>{
    let done=false;
    const finish=state=>{if(done)return;done=true;clearTimeout(timer);resolve(state)};
    const timer=setTimeout(()=>finish('unknown'),800);
    try{
      if(!navigator.permissions?.query)return finish('unsupported');
      Promise.resolve(navigator.permissions.query({name:'geolocation'})).then(s=>finish(['granted','denied','prompt'].includes(s?.state)?s.state:'unknown'),()=>finish('unknown'));
    }catch{finish('unknown')}
  });
}
async function clockLocationPermissionDenied(){return (await clockLocationPermissionState())==='denied'}
function collectAccuratePosition({signal,onProgress,onDiagnostic,timeoutMs=GPS_CAPTURE_LIMIT_MS,previousTimestamp=0}={}){
  const limit=Math.max(1,Math.min(GPS_CAPTURE_LIMIT_MS,timeoutMs));
  return new Promise((resolve,reject)=>{
    let settled=false,best=null,watchId=null,stage=0,watchTries=0,lastError=null,staleCount=0,invalidCount=0,permissionState='unknown',primaryTimer=null,retryTimer=null,watchGeneration=0;
    const note=(kind,extra={})=>{if(typeof onDiagnostic==='function')onDiagnostic({kind,...extra})};
    const clearWatch=()=>{watchGeneration++;if(watchId!==null){try{navigator.geolocation.clearWatch(watchId)}catch{}watchId=null}};
    const cleanup=()=>{clearWatch();clearTimeout(timer);clearTimeout(primaryTimer);clearTimeout(retryTimer);signal?.removeEventListener('abort',cancel)};
    const finish=(fn,value)=>{if(settled)return;settled=true;cleanup();fn(value)};
    const cancel=()=>finish(reject,{code:'GPS_CANCELLED'});
    const exhausted=()=>{
      if(best)return finish(resolve,best);
      const code=permissionState==='denied'?1:staleCount?'GPS_STALE_SAMPLE':invalidCount?'GPS_INVALID_SAMPLE':lastError?.code===2?2:3;
      finish(reject,{code});
    };
    const timer=setTimeout(exhausted,limit);
    const opts={enableHighAccuracy:true,timeout:Math.min(8000,limit),maximumAge:0};
    const accept=position=>{
      if(settled)return false;
      const sample=positionToClockLocation(position,previousTimestamp);
      if(!sample){
        const t=position?.timestamp;
        if(previousTimestamp&&t===previousTimestamp){staleCount++;note('stale-sample',{ageMs:Date.now()-t})}
        else{invalidCount++;note('invalid-sample')}
        return false;
      }
      if(!best||sample.accuracy<best.coords.accuracy||sample.accuracy===best.coords.accuracy&&position.timestamp>best.timestamp)best=position;
      note('sample',{ageMs:Date.now()-position.timestamp});
      if(typeof onProgress==='function')onProgress(best,sample.accuracy);
      if(sample.accuracy<=GPS_TARGET_ACCURACY_M){finish(resolve,position);return true}
      return false;
    };
    const fail=error=>{if(settled)return true;lastError=error;note('provider-error',{code:error?.code||'unknown'});if(error?.code===1){finish(reject,error);return true}return false};
    function startWatch(){
      if(settled)return;
      stage=2;clearTimeout(primaryTimer);clearWatch();
      const gen=watchGeneration;
      if(typeof navigator.geolocation?.watchPosition!=='function'){exhausted();return}
      watchTries++;note('watch',{attempt:watchTries});
      try{
        const id=navigator.geolocation.watchPosition(position=>{
          if(settled||gen!==watchGeneration)return;accept(position);
        },error=>{
          if(settled||gen!==watchGeneration||fail(error))return;
          // Restart a failed provider once, within the original time budget.
          if(watchTries<2){clearWatch();retryTimer=setTimeout(startWatch,1000)}
        },{enableHighAccuracy:true,timeout:Math.min(10000,limit),maximumAge:0});
        if(settled||gen!==watchGeneration){try{navigator.geolocation.clearWatch(id)}catch{}}
        else watchId=id;
      }catch(error){if(!fail(error)&&watchTries<2)retryTimer=setTimeout(startWatch,1000);else if(!settled)exhausted()}
    }
    if(signal?.aborted){cancel();return}
    signal?.addEventListener('abort',cancel,{once:true});
    if(!navigator.geolocation){finish(reject,{code:'GPS_UNSUPPORTED'});return}
    // One-shot first, then high-accuracy watch. A fresh late primary success
    // may finish the same active request; all cancelled-job callbacks are ignored.
    if(typeof navigator.geolocation.getCurrentPosition==='function'){
      stage=1;note('one-shot');
      primaryTimer=setTimeout(startWatch,Math.min(8000,limit));
      try{
        navigator.geolocation.getCurrentPosition(position=>{
          if(settled)return;
          if(!accept(position)&&stage===1)startWatch();
        },error=>{if(settled||stage!==1||fail(error))return;startWatch()},opts);
      }catch(error){if(!fail(error))startWatch()}
    }else startWatch();
    // Preliminary Permissions API state is not a provider failure. Explicit denial
    // remains fail-closed at completion and before saving.
    clockLocationPermissionState().then(state=>{if(settled)return;permissionState=state;note('permission',{state})});
  });
}
function gpsDiagnosticStart(stage='Form'){
  const ua=String(navigator.userAgent||'');
  const platform=/Android/i.test(ua)?'Android':/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/i.test(ua)&&navigator.maxTouchPoints>1)?'iOS / iPadOS':'Other';
  const browser=/SamsungBrowser/i.test(ua)?'Samsung Internet':/EdgA|EdgiOS|Edg\//i.test(ua)?'Edge':/CriOS|Chrome/i.test(ua)?'Chrome':/FxiOS|Firefox/i.test(ua)?'Firefox':/Safari/i.test(ua)?'Safari':'Other';
  const standalone=!!navigator.standalone||!!window.matchMedia?.('(display-mode: standalone)').matches;
  const device=clockDeviceClassification();
  return {platform,browser,mode:standalone?'Home Screen':'Browser',device,stage,secure:window.isSecureContext===true,permission:'unknown',method:'starting',attempt:0,started:performance.now(),best:null,stale:0,invalid:0,provider:'—',ageMs:null,clockDifferenceMs:Date.now()-clockServerNow().getTime(),result:'Acquiring'};
}
function renderGpsDiagnostic(d){
  const el=$('#gpsDiagnosticText'),panel=$('#gpsDiagnostic');
  if(!el||!panel)return;
  if(!d){panel.classList.add('hidden');el.textContent='';return}
  panel.classList.remove('hidden');
  el.textContent=[
    'Platform: '+d.platform,'Browser: '+d.browser,'Mode: '+d.mode,'HTTPS: '+(d.secure?'Yes':'No'),
    'Device detection: '+d.device.reason+' / '+(d.device.blocked?'Blocked':'Allowed'),'Platform hint: '+d.device.platform,'Stage: '+d.stage,
    'Permission: '+d.permission,'Method: '+d.method,'Watch attempts: '+d.attempt,
    'Device-reported sample age (diagnostic only): '+(d.ageMs===null?'Unavailable':Math.round(d.ageMs)+' ms'),'Phone minus server time (diagnostic only): '+Math.round(d.clockDifferenceMs)+' ms',
    'Best accuracy: '+(d.best===null?'No sample':gpsAccuracyLabel(d.best)),
    'Rejected timestamps: '+d.stale,'Invalid samples: '+d.invalid,'Provider error: '+d.provider,
    'Duration: '+Math.round((performance.now()-d.started)/1000)+' s','Result: '+d.result
  ].join('\n');
}
function cancelClockLocationCapture(){
  const previous=clockLocationJob;
  clockLocationJob=null;clockLocationRequestSeq++;
  if(previous)previous.controller.abort();
}
function captureClockLocation({silent=false,force=false,restart=false,stage='Form'}={}){
  if(isDesktopClockBlocked()){cancelClockLocationCapture();clockLocation=null;renderClockLocation();return Promise.resolve(null)}
  if(!clockFormActive()){if(clockForm)expireClockForm();return Promise.resolve(null)}
  if(clockLocationJob&&!restart)return clockLocationJob.promise;
  cancelClockLocationCapture();
  const controller=new AbortController(),requestId=clockLocationRequestSeq,form=clockForm,diagnostic=gpsDiagnosticStart(stage);
  const job={controller,promise:null};clockLocationJob=job;
  const current=()=>clockLocationJob===job&&requestId===clockLocationRequestSeq&&clockForm===form&&clockFormActive();
  const input=$('#clockLocation'),meta=$('#clockLocationMeta'),retry=$('#retryLocationBtn');
  clockLocation=null;clockLocationLastError=null;
  hideClockMap();renderGpsDiagnostic(diagnostic);
  if(input)input.value='Getting current location...';
  if(meta)meta.textContent='Acquiring a fresh GPS signal (up to 30 seconds).';
  setLocationPermissionHelp(true);
  if(retry)retry.disabled=clockSaveInFlight;
  const budget=Math.min(GPS_CAPTURE_LIMIT_MS,Math.max(1,clockFormRemaining()-2000));
  const update=event=>{
    if(!current())return;
    if(event.kind==='permission')diagnostic.permission=event.state;
    if(event.kind==='one-shot')diagnostic.method='getCurrentPosition';
    if(event.kind==='watch'){diagnostic.method='watchPosition';diagnostic.attempt=event.attempt}
    if(event.kind==='provider-error')diagnostic.provider=String(event.code);
    if(event.kind==='stale-sample')diagnostic.stale++;
    if(event.kind==='sample'||event.kind==='stale-sample')diagnostic.ageMs=event.ageMs;
    if(event.kind==='invalid-sample')diagnostic.invalid++;
    renderGpsDiagnostic(diagnostic);
  };
  job.promise=(async()=>{
    try{
      if(window.isSecureContext===false)throw {code:'GPS_UNSUPPORTED'};
      const position=await collectAccuratePosition({signal:controller.signal,timeoutMs:budget,previousTimestamp:stage==='Save'?clockLocationLastAcceptedMs:0,onDiagnostic:update,onProgress:best=>{
        if(!current())return;
        diagnostic.best=best.coords.accuracy;
        renderGpsDiagnostic(diagnostic);
        const sample=positionToClockLocation(best);
        // Provisional data is diagnostic only; do not expose it as a saved fix.
        if(meta&&sample)meta.textContent='GPS accuracy ±'+gpsAccuracyLabel(sample.accuracy)+' · Location received · Checking for a better GPS sample...';
      }});
      if(!current())return null;
      diagnostic.permission=await clockLocationPermissionState();
      if(!current())return null;
      if(diagnostic.permission==='denied')throw {code:'GPS_PERMISSION_CONFLICT'};
      const sample=positionToClockLocation(position);
      if(!sample)throw {code:'GPS_INVALID_SAMPLE'};
      // capturedAt represents receipt of the live browser response, on the
      // server-referenced monotonic form clock; it is not the device GPS fix time.
      const {latitude,longitude,accuracy,deviceTimestamp}=sample;
      clockLocation={latitude,longitude,accuracy,capturedAt:clockServerNow().toISOString()};diagnostic.best=accuracy;
      if(hasAcceptedGPS(sample))clockLocationLastAcceptedMs=deviceTimestamp;
      diagnostic.result=hasAcceptedGPS(sample)?'Accepted':'LOCATION_ACCURACY_LOW';
      renderClockLocation();renderGpsDiagnostic(diagnostic);
      if(!hasAcceptedGPS(sample))maybeShowClockLocationRecovery({code:'LOCATION_ACCURACY_LOW'},{stage});
      return clockLocation;
    }catch(e){
      if(!current())return null;
      clockLocation=null;clockLocationLastError=e;
      diagnostic.result=e?.code===1?'GPS_PERMISSION_DENIED':e?.code===2?'GPS_UNAVAILABLE':e?.code===3?'GPS_TIMEOUT':String(e?.code||'GPS_ERROR');
      if(e?.code===1)diagnostic.permission='denied';
      if(input)input.value='Location unavailable';
      if(meta)meta.textContent=locationErrorMessage(e);
      hideClockMap();setLocationPermissionHelp(true);renderGpsDiagnostic(diagnostic);
      const shown=maybeShowClockLocationRecovery(e,{stage});
      if(!silent&&!shown)toast(locationErrorMessage(e),'error');
      return null;
    }finally{
      if(clockLocationJob===job){clockLocationJob=null;if(retry)retry.disabled=clockSaveInFlight}
    }
  })();
  return job.promise;
}
async function ensureFreshClockLocation(){
  // Save starts its own uncached request, never reuses a form-open sample.
  const fresh=await captureClockLocation({silent:true,force:true,restart:true,stage:'Save'});
  if(!fresh||fresh!==clockLocation){
    const error=clockLocationLastError;
    throw Object.assign(new Error(error?locationErrorMessage(error):'Location access is required to clock in/out. Please enable Location permission and retry.'),{code:error?.code||'LOCATION_REQUIRED'});
  }
  if(!hasAcceptedGPS(fresh))throw Object.assign(new Error('GPS accuracy is too low for Clock. Enable Precise Location and retry (maximum 50 m).'),{code:'LOCATION_ACCURACY_LOW'});
  return fresh;
}
function dataUrlBytes(dataUrl){
  const base64=String(dataUrl||'').split(',')[1]||'';
  const padding=base64.endsWith('==')?2:(base64.endsWith('=')?1:0);
  return Math.max(0,Math.floor(base64.length*3/4)-padding);
}
function stopClockCamera(){
  if(cameraStream){cameraStream.getTracks().forEach(track=>track.stop());cameraStream=null}
  const video=$('#clockCamera');
  if(video)video.srcObject=null;
  const live=$('#cameraLive');
  if(live)live.classList.add('hidden');
}
function clearClockPhoto(){
  stopClockCamera();
  capturedClockImage=null;
  const preview=$('#clockPhotoPreview');
  if(preview)preview.removeAttribute('src');
  const previewWrap=$('#cameraPreviewWrap');
  if(previewWrap)previewWrap.classList.add('hidden');
  const idle=$('#cameraIdle');
  if(idle)idle.classList.remove('hidden');
  if($('#uploadTitle'))$('#uploadTitle').textContent='Take Clock Photo';
  if($('#uploadHint'))$('#uploadHint').textContent='Live camera only · required before Save';
}
function isDesktopClockBlocked(){
  return !!currentUser?.preview||isDesktopClockDevice();
}
let clockForm=null,clockFormEpoch=0,clockFormTimer=null,clockFormLoading=false,clockFormError='';
function clockFormRemaining(){
  if(!clockForm)return 0;
  return Math.max(0,clockForm.deadlinePerf-performance.now());
}
function clockFormActive(){return !!clockForm&&clockFormRemaining()>0&&!clockFormLoading}
function clockServerNow(){return clockFormActive()?new Date(clockForm.issuedAt+Math.max(0,performance.now()-clockForm.receivedPerf)):new Date()}
function syncNormalClockTime(){if(adjustment==='No'){const now=clockServerNow();$('#clockDate').value=todayMY(now);$('#clockTime').value=timeMY(now)}}
function clearClockFormEvidence(){
  clearClockPhoto();
  cancelClockLocationCapture();
  clockLocation=null;clockLocationLastError=null;clockLocationLastAcceptedMs=0;clockLocationPopupForm=null;
  renderGpsDiagnostic(null);
  clockLocationNeedsRefresh=false;clockLocationSettingsPending=false;
  hideClockMap();
  $('#clockLocation').value='Location needs refresh';
  $('#clockLocationMeta').textContent='Refresh Clock to capture a new location.';
  setLocationPermissionHelp(false);
}
function discardClockForm(){
  clockFormEpoch++;
  clearInterval(clockFormTimer);clockFormTimer=null;
  clockForm=null;clockFormLoading=false;clockFormError='';
  clearClockFormEvidence();
}
function expireClockForm(){
  discardClockForm();
  clockFormError='Your Clock Form has expired. Refresh Clock, retake your photo and capture a new location.';
  updateClockFormExpiry();
}
function updateClockFormExpiry(){
  const blocked=isDesktopClockBlocked(),panel=$('#clockFormExpiry');
  panel.classList.toggle('hidden',blocked);
  if(blocked)return;
  if(clockForm&&clockFormRemaining()<=0){expireClockForm();return}
  const active=clockFormActive(),seconds=Math.ceil(clockFormRemaining()/1000);
  if(active)syncNormalClockTime();
  panel.classList.toggle('warning',active&&seconds<=60);
  panel.classList.toggle('expired',!active&&!clockFormLoading);
  $('#clockFormExpiryTitle').textContent=clockFormLoading?'Getting Server Time...':active?'Remaining Time':'Clock Form Expired / Unavailable';
  $('#clockFormExpiryHint').textContent=clockFormLoading?'Please wait for a new Clock Form.':active?'Save within 3 minutes.':clockFormError||'Refresh Clock to start a new session.';
  $('#clockFormCountdown').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  $('#refreshClockFormBtn').classList.toggle('hidden',active||clockFormLoading);
  $('#refreshClockFormBtn').disabled=clockSaveInFlight;
  $('#retryLocationBtn').disabled=clockSaveInFlight||!active;
  $('#saveClockBtn').disabled=clockSaveInFlight||!active||$('#clockSuccessDialog').open;
  $('#openCameraBtn').disabled=!active;
  $('#capturePhotoBtn').disabled=!active;
  $('#retakePhotoBtn').disabled=!active;
}
async function refreshClockForm(){
  if(isDesktopClockBlocked()||clockSaveInFlight||clockFormLoading)return;
  clearClockSaveError();
  discardClockForm();
  const epoch=clockFormEpoch,startedPerf=performance.now();
  clockFormLoading=true;updateClockFormExpiry();
  try{
    const form=await api('/api/clock/form');
    if(epoch!==clockFormEpoch)return;
    const ttl=form.expiresAt-form.issuedAt;
    if(typeof form.token!=='string'||ttl!==180000)throw new Error('Invalid Clock Form response.');
    clockForm={...form,receivedPerf:performance.now(),deadlinePerf:startedPerf+ttl};
    clockFormLoading=false;
    if(!clockFormActive()){expireClockForm();return}
    syncNormalClockTime();
    clockFormTimer=setInterval(updateClockFormExpiry,250);
    updateClockFormExpiry();
    refreshClockOnResume();
    captureClockLocation({silent:true,force:true});
  }catch(e){
    if(epoch!==clockFormEpoch)return;
    clockFormLoading=false;clockForm=null;clockFormError=e.message;updateClockFormExpiry();
  }
}
function requireClockForm(){
  if(clockFormActive())return clockForm;
  if(clockForm)expireClockForm();
  throw Object.assign(new Error('Clock Form expired. Refresh Clock and retake your photo and location.'),{code:'CLOCK_FORM_EXPIRED'});
}
function applyClockDevicePolicy(){
  const desktopBlocked=isDesktopClockBlocked();
  $('#clockFormBody').classList.remove('hidden');
  $('#clockCameraBox').classList.toggle('desktop-camera-disabled',desktopBlocked);
  $('#openCameraBtn').disabled=desktopBlocked;
  $('#capturePhotoBtn').disabled=desktopBlocked;
  $('#retakePhotoBtn').disabled=desktopBlocked;
  $('#saveClockBtn').disabled=desktopBlocked||clockSaveInFlight||!clockFormActive()||$('#clockSuccessDialog').open;
  $('#saveClockBtn').classList.toggle('desktop-disabled',desktopBlocked);
  if(desktopBlocked){
    stopClockCamera();
    capturedClockImage=null;
    cancelClockLocationCapture();clockLocation=null;renderGpsDiagnostic(null);
    $('#cameraLive').classList.add('hidden');
    $('#cameraPreviewWrap').classList.add('hidden');
    $('#cameraIdle').classList.remove('hidden');
    $('#uploadTitle').textContent='Clock Image';
    $('#uploadHint').textContent=currentUser?.preview?'Read-only staff preview':'Unable to edit on desktop · use your phone to clock';
  }else if(!capturedClockImage){
    $('#uploadTitle').textContent='Take Clock Photo';
    $('#uploadHint').textContent='Live camera only · required before Save';
  }
  renderClockLocation();
  updateClockFormExpiry();
  return !desktopBlocked;
}
async function openClockCamera(){
  if(currentUser?.preview){toast('Preview is read-only.','error');return}
  if(isDesktopClockBlocked()){toast('Clock In/Out is only available on mobile. Please use your phone.','error');return}
  if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia){toast('Live camera is not available in this browser. Please use your phone camera.','error');return}
  let form;
  try{form=requireClockForm()}catch(e){toast(e.message,'error');return}
  try{
    stopClockCamera();
    capturedClockImage=null;
    $('#cameraPreviewWrap').classList.add('hidden');

    // Start both permission-sensitive requests from the same real user tap.
    // This is more reliable on iPhone Safari than relying only on page-load geolocation.
    if(!hasAcceptedGPS(clockLocation))void captureClockLocation({silent:true,force:true});
    const mediaPromise=navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
    const stream=await mediaPromise;
    if(form!==clockForm||!clockFormActive()){stream.getTracks().forEach(track=>track.stop());return}
    cameraStream=stream;
    if(form!==clockForm||!clockFormActive()||cameraStream!==stream){stream.getTracks().forEach(track=>track.stop());return}
    const video=$('#clockCamera');
    video.srcObject=cameraStream;
    await video.play();
    if(form!==clockForm||!clockFormActive()||cameraStream!==stream){stream.getTracks().forEach(track=>track.stop());return}
    $('#cameraIdle').classList.add('hidden');
    $('#cameraLive').classList.remove('hidden');
  }catch(e){
    stopClockCamera();
    $('#cameraIdle').classList.remove('hidden');
    toast('Camera access is required to clock in/out. Please allow camera permission.','error');
  }
}
function captureClockPhoto(){
  let form;
  try{form=requireClockForm()}catch(e){toast(e.message,'error');return}
  const video=$('#clockCamera');
  if(!video||!video.videoWidth||!video.videoHeight){toast('Camera is not ready yet.','error');return}
  const canvas=$('#clockPhotoCanvas');
  const maxSide=1600;
  const scale=Math.min(1,maxSide/Math.max(video.videoWidth,video.videoHeight));
  canvas.width=Math.max(1,Math.round(video.videoWidth*scale));
  canvas.height=Math.max(1,Math.round(video.videoHeight*scale));
  const ctx=canvas.getContext('2d');
  ctx.drawImage(video,0,0,canvas.width,canvas.height);
  const dataUrl=canvas.toDataURL('image/jpeg',0.85);
  const size=dataUrlBytes(dataUrl);
  if(size>8*1024*1024){toast('Clock Image must be 8 MB or smaller','error');return}
  if(form!==clockForm||!clockFormActive()){expireClockForm();return}
  capturedClockImage={name:'clock-'+Date.now()+'.jpg',type:'image/jpeg',size,dataUrl,capturedAt:Math.min(form.expiresAt-1,form.issuedAt+Math.max(0,performance.now()-form.receivedPerf)),formToken:form.token};
  $('#clockPhotoPreview').src=dataUrl;
  stopClockCamera();
  $('#cameraIdle').classList.add('hidden');
  $('#cameraPreviewWrap').classList.remove('hidden');
  $('#uploadTitle').textContent='Photo captured';
  $('#uploadHint').textContent=Math.max(1,Math.round(size/1024))+' KB · live camera';
}
let previewEmail='',realUser=null,previewSwitching=false,activeWriteRequests=0;
const PREVIEW_STORAGE='tbhhr-preview-email';
async function api(url,opts={}){
  const headers={'content-type':'application/json',...(opts.headers||{})};
  const target=opts.previewTarget===undefined?previewEmail:opts.previewTarget;
  if(target)headers['x-tbh-preview-email']=target;
  const {previewTarget,...fetchOpts}=opts;
  const writing=!['GET','HEAD'].includes(String(fetchOpts.method||'GET').toUpperCase());
  if(writing)activeWriteRequests++;
  try{
    const r=await fetch(url,{...fetchOpts,headers,cache:'no-store'});
    const j=await r.json().catch(()=>({}));
    if(!r.ok){const e=new Error(j.error||`HTTP ${r.status}`);e.status=r.status;e.code=j.code;throw e}
    return j;
  }finally{if(writing)activeWriteRequests--}
}
function renderHeaderEmail(){
  const input=$('#headerUserEmail');
  input.value=currentUser?.email||'';
  input.readOnly=!realUser?.canPreview;
  input.classList.toggle('preview-editable',!input.readOnly);
  input.classList.toggle('preview-active',!!currentUser?.preview);
  input.title=input.readOnly?'Signed-in email':currentUser?.preview?'Read-only preview. Enter your own email to exit.':'Enter active Staff email and press Enter to preview.';
  input.setAttribute('aria-label',input.title);
}
function readStoredPreview(){try{return sessionStorage.getItem(PREVIEW_STORAGE)||''}catch{return ''}}
function storePreview(value){if(value)sessionStorage.setItem(PREVIEW_STORAGE,value);else sessionStorage.removeItem(PREVIEW_STORAGE)}
async function switchPreview(){
  if(!realUser?.canPreview||previewSwitching)return;
  const input=$('#headerUserEmail'),target=input.value.trim().toLowerCase();
  if(!target||!input.checkValidity()){renderHeaderEmail();toast('Enter a valid Staff email.','error');return}
  if(target===currentUser?.email){renderHeaderEmail();return}
  if(clockSaveInFlight){renderHeaderEmail();toast('Finish the current clock save before changing view.','error');return}
  previewSwitching=true;input.disabled=true;
  try{
    // Verify the target with the real session before changing any view.
    const next=target===realUser.email?'':target;
    if(next)await api('/api/auth/me',{previewTarget:next});
    storePreview(next);
    try{sessionStorage.setItem('tbhhr-audit-skip-boot','1')}catch{}
    // Reload clears all prior-role DOM, caches, modals and in-flight report requests.
    stopClockCamera();
    $('#app').classList.add('hidden');
    window.location.reload();
  }catch(e){renderHeaderEmail();toast(e.message,'error')}
  finally{previewSwitching=false;input.disabled=false}
}
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function toast(msg,type='ok'){const el=$('#toast');el.textContent=String(msg??'').trim()||(type==='error'?'An error occurred. Please try again.':'Notification');el.className=`toast ${type}`;clearTimeout(window.__toast);window.__toast=setTimeout(()=>el.classList.add('hidden'),3200)}
function initials(name){return String(name||'T').trim().split(/\s+/).map(x=>x[0]).join('').slice(0,2).toUpperCase()}
const PUBLIC_USER={staffCode:'',name:'Public Access',department:'',permission:'TOP',email:'',public:true};
let authMode='public';

function showAuthGate(message=''){
  otResetSession();
  ++activitySeq;activityRows=[];if($('#activityDetailDialog').open)$('#activityDetailDialog').close();
  closeLeaveDocument();
  window.TBHUserGuide?.close();
  currentUser=null;
  $('#app').classList.add('hidden');
  $('#authGate').classList.remove('hidden');
  $('#authMsg').textContent=message||'';
}
let lastRealAccessDay='',auditAccessBusy=false,auditSuppressDay='';
async function recordRealAccess(){
  if(!currentUser||!realUser||currentUser.preview||previewEmail||previewSwitching||currentUser.public||currentUser.staffCode!==realUser.staffCode||document.hidden||auditAccessBusy)return;
  const day=todayMY();
  if(day===lastRealAccessDay||day===auditSuppressDay)return;
  auditAccessBusy=true;
  try{await api('/api/auth/access',{method:'POST',previewTarget:'',body:'{}'});lastRealAccessDay=day}catch{}finally{auditAccessBusy=false}
}
async function init(){
  try{
    const config=await api('/api/auth/config');
    authMode=String(config.mode||'public');
    if(authMode==='sso'){
      try{
        const me=await api('/api/auth/me');
        realUser=me.user;
        try{if(sessionStorage.getItem('tbhhr-audit-skip-boot'))auditSuppressDay=todayMY();sessionStorage.removeItem('tbhhr-audit-skip-boot')}catch{}
        const stored=realUser?.canPreview?readStoredPreview():'';
        if(stored){
          try{
            const view=await api('/api/auth/me',{previewTarget:stored});
            previewEmail=stored;
            await showApp(view.user);
          }catch(e){
            previewEmail='';try{storePreview('')}catch{}
            await showApp(realUser);
            toast('Preview ended: '+e.message,'error');
          }
        }else{
          try{storePreview('')}catch{}
          await showApp(realUser);
        }
      }catch(e){
        if(e.status===401||e.status===403){
          const params=new URLSearchParams(window.location.search);
          const authError=params.get('auth_error')||'';
          showAuthGate(authError);
          if(authError&&window.history?.replaceState)window.history.replaceState({},'',window.location.pathname);
        }else throw e;
      }
    }else{
      await showApp(PUBLIC_USER);
    }
  }catch(e){
    showAuthGate(e.message);
  }
}
async function showApp(user){
  otResetSession();
  ++claimFormSeq;++claimReportSeq;claimApprovalItems=[];claimApprovalError='';claimRequestId='';claimEnabled=false;claimResetReceipt();
  $('#claimReportRows').innerHTML='';$('#claimType').replaceChildren();
  currentUser=user||PUBLIC_USER;
  $('[data-view="guide"]').classList.toggle('hidden',authMode!=='sso'||!!currentUser.public);
  window.TBHUserGuide?.close();
  $('[data-view="approval"]').classList.toggle('hidden',!canUseApprovalClient());
  $('[data-view="leave"]').classList.toggle('hidden',!currentUser?.canUseLeave);
  $('[data-view="claim"]').classList.toggle('hidden',!canOpenClaimFoundation());
  $('[data-report-panel="claim"]').classList.toggle('hidden',!canOpenClaimFoundation());
  $('[data-view="overtime"]').classList.toggle('hidden',!currentUser?.canUseOT);
  $('[data-report-panel="otsubmission"]').classList.toggle('hidden',!currentUser?.canUseOT);
  $('#leaveReportSection').classList.toggle('hidden',!currentUser?.canUseLeave);
  $('[data-view="hr"]').classList.toggle('hidden',!canOpenHRSettingsClient());
  $('#hrOpenEntitlement').classList.toggle('hidden',!currentUser?.canUseHR);
  $('#hrOpenCalendar').classList.toggle('hidden',!currentUser?.canUseHR);
  $('#hrOpenClaimEntitlement').classList.toggle('hidden',!currentUser?.canUseClaimEntitlement);
  resetHRClaim();
  $('[data-view="history"]').classList.toggle('hidden',!currentUser?.canViewHistory);
  $('[data-view="loginlog"]').classList.toggle('hidden',!currentUser?.canViewLoginLog);
  $('#auditPreviewNotice').classList.toggle('hidden',!currentUser?.preview||!currentUser?.canViewLoginLog);
  renderHeaderEmail();
  const today=refreshTodayDate();
  $('#clockDate').value=today;
  $('#clockTime').value=timeMY();
  syncReportDate(today);
  $('#authGate').classList.add('hidden');
  $('#app').classList.remove('hidden');
  applyClockMode();
  applyClockDevicePolicy();
  applySavedSidebarState();
  await loadClockStaffOptions();
  setView(isMobile()?'clock':'report');
  void recordRealAccess();
}
async function loadClockStaffOptions(){
  try{
    const select=$('#clockStaffName');
    if(authMode==='sso'&&!currentUser?.public){
      select.innerHTML=`<option value="${esc(currentUser.staffCode)}">${esc(currentUser.name||currentUser.staffCode)}</option>`;
      select.value=String(currentUser.staffCode||'');
      select.disabled=true;
      select.classList.add('readonly','auth-staff-locked');
      $('#clockDepartment').value=currentUser.department||'';
      return;
    }
    const result=await api('/api/staff-list');
    const items=(Array.isArray(result.items)?result.items:[])
      .filter(x=>String(x.status||'').trim().toUpperCase()==='ACTIVE');
    select.disabled=false;
    select.classList.remove('readonly','auth-staff-locked');
    select.innerHTML='<option value="">Select Staff</option>'+items.map(x=>`<option value="${esc(x.staffCode)}">${esc(x.name||x.staffCode)}${x.department?' · '+esc(x.department):''}</option>`).join('');
    $('#clockDepartment').value='';
    clockContext=null;
    applyUsedTypes();
    updateClockStatus();
  }catch(e){toast(e.message,'error')}
}

async function loadClockContext({preserveSelection=false,quiet=false}={}){
  const seq=++clockContextRequestSeq;
  const staffCode=$('#clockStaffName').value.trim();
  if(!staffCode){
    clockContext=null;
    $('#clockDepartment').value='';
    applyUsedTypes({preserveSelection});
    updateClockStatus();
    return null;
  }
  syncNormalClockTime();
  const date=$('#clockDate').value||todayMY(),time=$('#clockTime').value,mode=adjustment;
  clockContext=null;
  applyUsedTypes({preserveSelection:true});
  updateClockStatus();
  try{
    const next=await api(`/api/clock/context?date=${encodeURIComponent(date)}&staffCode=${encodeURIComponent(staffCode)}&adjustment=${encodeURIComponent(mode)}&time=${encodeURIComponent(time)}`);
    if(seq!==clockContextRequestSeq||date!==$('#clockDate').value||mode!==adjustment||staffCode!==$('#clockStaffName').value.trim()||(mode==='Yes'&&time!==$('#clockTime').value))return null;
    clockContext=next;
    $('#clockDepartment').value=next.department||'';
    applyUsedTypes({preserveSelection});
    updateClockStatus();
    return next;
  }catch(e){
    if(seq===clockContextRequestSeq&&!quiet)toast(e.message,'error');
    return null;
  }
}
let clockResumeRequest=null;
function refreshClockOnResume({preserveSelection=true}={}){
  if(!currentUser||$('#app').classList.contains('hidden')||$('#clockView').classList.contains('hidden')||clockSaveInFlight||$('#clockSuccessDialog').open)return;
  $('#clockDate').max=todayMY();
  syncNormalClockTime();
  const key=[$('#clockStaffName').value,$('#clockDate').value,$('#clockTime').value,adjustment,preserveSelection].join('|');
  if(clockResumeRequest?.key===key&&clockResumeRequest.seq===clockContextRequestSeq)return;
  const request={key,seq:clockContextRequestSeq+1};
  clockResumeRequest=request;
  loadClockContext({preserveSelection,quiet:true}).finally(()=>{if(clockResumeRequest===request)clockResumeRequest=null});
}
function updateClockStatus(){
  const field=$('#clockCheckStatus'),label=$('#clockCheckLabel'),wrap=$('#clockCheckWrap'),note=$('#clockCheckNote');
  if(selectedType==='In'){
    label.classList.remove('hidden');wrap.classList.remove('hidden');
    label.textContent='Missing Out';
    const missing=!!clockContext?.missingOut;
    field.value=clockContext?(missing?'Yes':'No'):'';
    const previous=clockContext?.previousAttendanceStatus;
    const date=clockContext?.previousWorkDate||'';
    note.textContent=missing?'Please make adjustment for missing Out. ('+date+')':
      previous==='Missing Attendance'?'Previous working day has no complete attendance ('+date+'). You can clock In; please check with HR.':
      previous==='Leave Verification Unavailable'?'Previous leave could not be verified. You can still clock In.':'';
    note.classList.toggle('hidden',!note.textContent);
  }else if(selectedType==='Out'||selectedType==='Overnight Out'){
    label.classList.remove('hidden');wrap.classList.remove('hidden');
    label.textContent='Missing In';
    const missing=selectedType==='Overnight Out'?!!clockContext&&!clockContext.overnightInPresent:!!clockContext?.missingIn;
    field.value=clockContext?(missing?'Yes':'No'):'';
    note.textContent=missing?(selectedType==='Overnight Out'?'Please make adjustment for previous Night Shift In.':'Please make adjustment for today In.'):'';
    const error=clientClockSequenceError(selectedType);
    if(!missing&&error)note.textContent=error;
    note.classList.toggle('hidden',!missing&&!error);
  }else{
    label.classList.add('hidden');wrap.classList.add('hidden');
    field.value='';note.textContent='';note.classList.add('hidden');
  }
}
function applyUsedTypes({preserveSelection=false}={}){
  const used=new Set((clockContext?.usedTypes||[]).map(x=>String(x)));
  const buttons=$$('#typeGrid button');
  buttons.forEach(b=>{
    const recorded=used.has(b.dataset.type);
    b.disabled=recorded;
    b.classList.toggle('already-recorded',recorded);
    b.title=recorded?b.dataset.type+' already recorded for this date':'';
  });
  if(!preserveSelection&&used.has(selectedType)){
    const next=buttons.find(b=>!b.disabled);
    if(next)selectedType=next.dataset.type;
  }
  buttons.forEach(b=>b.classList.toggle('selected',b.dataset.type===selectedType));
}
function setType(type){
  const button=$$('#typeGrid button').find(b=>b.dataset.type===type);
  if(button&&button.disabled)return;
  selectedType=type;
  $$('#typeGrid button').forEach(b=>b.classList.toggle('selected',b.dataset.type===type));
  updateClockStatus();
}
function clientClockSequenceError(type,context=clockContext){
  // Display the backend decision only. Save API always revalidates fresh records.
  return context?.typeErrors?.[type]?.error||'';
}
function setAdjustment(value,{refresh=true}={}){
  adjustment=value;
  $$('#adjustment button').forEach(b=>b.classList.toggle('selected',b.dataset.value===value));
  applyClockMode();
  if(refresh&&currentUser&&!$('#clockView').classList.contains('hidden'))loadClockContext({preserveSelection:true});
}
function applyClockMode(){
  const yes=adjustment==='Yes',today=todayMY();
  $('#clockDate').max=today;
  $('#clockDate').disabled=!yes;
  $('#clockTime').disabled=!yes;
  $('#remarksRequiredMark').classList.toggle('hidden',!yes);
  if(!yes){syncNormalClockTime();$('#clockRemarks').value=''}
}
let clockSaveInFlight=false,clockSuccessDate='';
function clockSaveErrorMessage(error,submitted=false){
  const status=Number(error?.status||0);
  const message=typeof error==='string'?error.trim():typeof error?.message==='string'?error.message.trim():'';
  if(error?.code==='CLOCK_FORM_EXPIRED')return 'Clock Form has expired or its photo/location is no longer valid. Refresh Clock, retake your photo and capture a new location.';
  if(error?.code==='LOCATION_ACCURACY_LOW')return 'GPS accuracy is too low. Enable Precise Location and retry (maximum 50 m).';
  if(error?.code===1)return 'Location permission was denied. Please enable Location permission and retry.';
  if(error?.code===2||error?.code===3)return locationErrorMessage(error);
  if(['GPS_STALE_SAMPLE','GPS_INVALID_SAMPLE','GPS_UNSUPPORTED','GPS_CANCELLED','GPS_PERMISSION_CONFLICT'].includes(error?.code))return locationErrorMessage(error);
  if(status===401)return 'Your login session has expired. Refresh the app and sign in again.';
  if(status===413)return 'The clock photo or request is too large. Retake your photo and retry.';
  if(status>=500){
    if(message==='Activity audit is unavailable. Please contact IT.'||message==='Unable to secure an audit record; no data change was attempted.')return message+' (HTTP '+status+')';
    return 'The server could not confirm your clock record (HTTP '+status+'). Check your attendance history before retrying. Contact IT if the problem continues.';
  }
  if(error?.name==='TypeError'&&submitted||submitted&&(!message||error?.code==='CLOCK_RESPONSE_UNCONFIRMED'))return 'The app could not confirm your clock record. Check your internet connection and attendance history before retrying.';
  if(message)return message;
  if(status>=400)return 'Clock save was rejected (HTTP '+status+'). Please review your details or contact IT.';
  return 'Unable to save Clock. Please check your photo, location and clock details, then try again. Contact IT if the problem continues.';
}
function isClockLocationFailure(error){
  return [1,2,3,'GPS_PERMISSION_CONFLICT','GPS_STALE_SAMPLE','GPS_INVALID_SAMPLE','GPS_UNSUPPORTED','GPS_CANCELLED','LOCATION_ACCURACY_LOW','LOCATION_REQUIRED','LOCATION_CHANGED'].includes(error?.code);
}
function clockLocationRecoveryInfo(error,ua='',hint=''){
  const android=/Android/i.test(ua)||/^Android$/i.test(hint);
  const ios=/iPhone|iPad|iPod/i.test(ua)||/Macintosh/i.test(ua);
  const browser=/SamsungBrowser/i.test(ua)?'Samsung Internet':/EdgA/i.test(ua)?'Edge':/Firefox/i.test(ua)?'Firefox':/Chrome/i.test(ua)?'Chrome':'your browser';
  const code=error?.code;
  const title=code===1||code==='GPS_PERMISSION_CONFLICT'?'Location Permission Required':code==='LOCATION_ACCURACY_LOW'?'Location Accuracy Too Low':code===3?'Location Request Timed Out':code==='GPS_STALE_SAMPLE'?'Please Retry Location':'Unable to Detect Location';
  const steps=[];
  if(code==='GPS_STALE_SAMPLE')steps.push('Your browser returned the same GPS sample. Retry Location to obtain a new sample.');
  if(android){
    steps.push('Open phone Settings → Location and turn Location ON.');
    steps.push('Settings → Apps → '+browser+' → Permissions → Location: allow while using the app and turn on Precise location.');
    steps.push('In '+browser+', open tbhhr.techman.my. Tap the site information icon beside the address → Permissions → Location → Allow. Turn off Desktop site if enabled.');
  }else if(ios){
    steps.push('Settings → Privacy & Security → Location Services: turn it ON.');
    steps.push('Allow location while using Safari Websites (or the browser you use), and turn Precise Location ON.');
    steps.push('Open tbhhr.techman.my in Safari → Page Menu → Website Settings → Location → Allow.');
  }else{
    steps.push('Turn on Location Services and allow Precise Location for your browser in phone Settings.');
    steps.push('Open tbhhr.techman.my directly in your mobile browser and allow Location in website permissions.');
  }
  if(code===2||code===3||code==='LOCATION_ACCURACY_LOW'||code==='GPS_INVALID_SAMPLE')steps.push('If location is already allowed, move near a window or outdoors. On Android, enable Google Location Accuracy if available.');
  steps.push('Return to Clock and tap Retry Location.');
  return {title,steps,android,ios};
}
function configureClockLocationRecovery(error){
  const section=$('#clockLocationRecovery'),link=$('#clockOpenLocationSettings'),allow=$('#clockAllowLocationPermission'),guide=$('#clockLocationSettingsGuide'),ok=$('#clockErrorOk');
  const enabled=isClockLocationFailure(error);
  section.classList.toggle('hidden',!enabled);
  link.classList.add('hidden');
  link.removeAttribute('href');
  allow.classList.add('hidden');allow.disabled=false;guide.open=false;
  ok.textContent=enabled?'Close':'OK';
  if(!enabled){$('#clockErrorTitle').textContent='Unable to Save Clock';return}
  const info=clockLocationRecoveryInfo(error,String(navigator.userAgent||''),String(navigator.userAgentData?.platform||''));
  $('#clockErrorTitle').textContent=info.title;
  const list=$('#clockLocationRecoverySteps');
  list.replaceChildren(...info.steps.map(step=>{const li=document.createElement('li');li.textContent=step;return li}));
  const note=$('#clockLocationSettingsNote');
  if(info.android){
    // Browser security may block system Settings activities. This is an
    // optional, user-initiated attempt, not a guarantee that Settings opens.
    // The same-document fallback and steps remain available.
    const fallback=window.location.href.split('#')[0]+'#clockLocationBox';
    link.href='intent:#Intent;action=android.settings.LOCATION_SOURCE_SETTINGS;category=android.intent.category.BROWSABLE;S.browser_fallback_url='+encodeURIComponent(fallback)+';end';
    link.classList.remove('hidden');
    note.textContent='Allow Permission tries to open Android Location settings. If your browser blocks it, open the Settings Guide.';
  }else{
    allow.classList.remove('hidden');
    note.textContent='Allow Permission checks browser permission and requests access if available. If access is blocked, use the Settings Guide. iPhone websites cannot open system Settings directly.';
  }
  if(error?.code===1||error?.code==='GPS_PERMISSION_CONFLICT')guide.open=true;
}
function maybeShowClockLocationRecovery(error,{stage='Form',manual=false}={}){
  if(!isClockLocationFailure(error)||isDesktopClockBlocked()||document.hidden||$('#clockView').classList.contains('hidden')||$('#clockSuccessDialog').open||clockSaveInFlight||stage==='Save')return false;
  const dialog=$('#clockErrorDialog');
  if(dialog.open)return false;
  if(!manual&&stage!=='Retry'&&stage!=='Permission'&&clockLocationPopupForm===clockForm)return false;
  clockLocationPopupForm=clockForm;
  configureClockLocationRecovery(error);
  $('#clockErrorMessage').textContent=error?.code==='LOCATION_REQUIRED'?'A current location is required before you can clock.':locationErrorMessage(error);
  try{dialog.showModal();$('#clockRetryLocationDialog').focus();return true}catch{
    $('#locationPermissionHelp').classList.remove('hidden');
    return false;
  }
}
function retryClockLocationFromDialog(stage='Retry'){
  if(clockSaveInFlight||isDesktopClockBlocked())return;
  clearClockSaveError();
  clockLocationNeedsRefresh=false;
  clockLocationSettingsPending=false;
  // A form that expired in Settings must issue a new token and clear its photo.
  if(!clockFormActive()){void refreshClockForm();return}
  void captureClockLocation({silent:false,force:true,restart:true,stage});
}
async function allowClockLocationPermission(){
  if(clockSaveInFlight||isDesktopClockBlocked()||!$('#clockErrorDialog').open)return;
  const button=$('#clockAllowLocationPermission');
  if(button.disabled)return;
  button.disabled=true;
  const form=clockForm;
  try{
    const state=await clockLocationPermissionState();
    if(!$('#clockErrorDialog').open||$('#clockLocationRecovery').classList.contains('hidden')||clockForm!==form)return;
    if(state==='denied'){
      $('#clockLocationSettingsGuide').open=true;
      $('#clockLocationSettingsNote').textContent='Location is blocked. Change the Safari website / phone permission using the Settings Guide, then tap Retry Location.';
      return;
    }
    // The browser owns permission prompts; no Settings URL or forced grant.
    retryClockLocationFromDialog('Permission');
  }finally{button.disabled=false}
}
function markClockLocationSettingsPending(){
  clockLocationSettingsPending=true;
  $('#clockLocationSettingsGuide').open=true;
}
function clearClockSaveError(){
  const inline=$('#clockSaveError');
  inline.textContent='';
  inline.classList.add('hidden');
  const dialog=$('#clockErrorDialog');
  if(dialog.open)dialog.close();
  configureClockLocationRecovery(null);
}
function showClockSaveError(error,submitted=false){
  const message=clockSaveErrorMessage(error,submitted);
  const inline=$('#clockSaveError');
  inline.textContent=message;
  inline.classList.remove('hidden');
  $('#clockErrorMessage').textContent=message;
  // Only known GPS failures get recovery actions; uncertain saves retain
  // the existing attendance-history warning and never offer automatic resubmit.
  const recovery=isClockLocationFailure(error)&&!submitted;
  configureClockLocationRecovery(recovery?error:null);
  if(recovery)clockLocationPopupForm=clockForm;
  const dialog=$('#clockErrorDialog');
  // Persistent inline text also works when a browser cannot display a native dialog.
  try{if(!dialog.open)dialog.showModal();$(recovery?'#clockRetryLocationDialog':'#clockErrorOk').focus()}catch{if(recovery)$('#locationPermissionHelp').classList.remove('hidden')}
}
function showClockSuccess(result,payload){
  const type=result.type||payload.type;
  const label=type==='In'?'Clocked In':type==='Out'?'Clocked Out':type;
  const savedTime=String(result.time||'');
  const match=savedTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  const display=match?`${Number(match[1])%12||12}:${match[2]}:${match[3]||'00'} ${Number(match[1])>=12?'PM':'AM'}`:savedTime;
  clockSuccessDate=payload.date||todayMY();
  $('#clockSuccessTitle').textContent=label+' ('+display+')';
  $('#clockSuccessDialog').showModal();
  $('#clockSuccessOk').focus();
}
function confirmClockSuccess(){
  $('#clockSuccessDialog').close();
  applyClockDevicePolicy();
  const date=clockSuccessDate||todayMY();
  clockSuccessDate='';
  resetClock({refreshLocation:false});
  syncReportDate(date);
  setView('report');
}
async function saveClock(){
  if(currentUser?.preview){showClockSaveError(new Error('Preview is read-only.'));return}
  if(clockSaveInFlight||$('#clockSuccessDialog').open||$('#clockErrorDialog').open)return;
  clockSaveInFlight=true;
  const btn=$('#saveClockBtn');
  let submitted=false;
  try{
    clearClockSaveError();
    if(isDesktopClockBlocked()) throw new Error('Clock In/Out is only available on mobile. Please use your phone.');
    const form=requireClockForm();
    const today=todayMY(clockServerNow());
    syncNormalClockTime();
    if($('#clockDate').value>today) throw new Error('Future date is not allowed');
    if(adjustment==='Yes'&&!$('#clockRemarks').value.trim()) throw new Error('Remarks is required for Adjustment = Yes');
    if(adjustment==='No'&&$('#clockDate').value!==today) throw new Error('Past date is Adjustment only');
    const intendedType=selectedType;
    const intendedMode=adjustment;
    if(!capturedClockImage||capturedClockImage.formToken!==form.token) throw new Error('Clock Image is required. Please take a new live photo.');
    if(capturedClockImage.size>8*1024*1024) throw new Error('Clock Image must be 8 MB or smaller');
    btn.disabled=true;btn.classList.add('loading');
    const verifiedLocation=await ensureFreshClockLocation();
    const staffCode=$('#clockStaffName').value.trim();
    if(!staffCode) throw new Error('Please select Staff Name.');
    // Refresh before saving, but do not reject from a stale/failed browser context.
    // The POST reads and validates the latest source records under the staff lock.
    await loadClockContext({preserveSelection:true,quiet:true});
    if(selectedType!==intendedType||adjustment!==intendedMode)throw new Error('Clock Type or Adjustment changed. Please review and save again.');
    if(await clockLocationPermissionDenied()){invalidateClockLocation();throw Object.assign(new Error(locationErrorMessage({code:'GPS_PERMISSION_CONFLICT'})),{code:'GPS_PERMISSION_CONFLICT'});}
    if(requireClockForm()!==form)throw Object.assign(new Error('Clock Form changed. Please retake your photo and location.'),{code:'CLOCK_FORM_EXPIRED'});
    if(verifiedLocation!==clockLocation||!hasAcceptedGPS(verifiedLocation))throw Object.assign(new Error('Location changed. Please retry Save.'),{code:'LOCATION_CHANGED'});
    syncNormalClockTime();
    const payload={staffCode,type:intendedType,date:$('#clockDate').value,time:$('#clockTime').value,adjustment,remarks:$('#clockRemarks').value.trim(),captureSource:'camera',image:capturedClockImage,location:verifiedLocation,formToken:form.token};
    submitted=true;
    const j=await api('/api/clock',{method:'POST',body:JSON.stringify(payload)});
    if(j?.ok!==true||!j.key||!j.time)throw Object.assign(new Error('Clock save could not be confirmed.'),{code:'CLOCK_RESPONSE_UNCONFIRMED'});
    discardClockForm();
    renderClockLocation();
    showClockSuccess(j,payload);
    loadClockContext({preserveSelection:true,quiet:true});
  }catch(e){
    if(e?.code==='CLOCK_FORM_EXPIRED')expireClockForm();
    showClockSaveError(e,submitted);
  }
  finally{clockSaveInFlight=false;btn.classList.remove('loading');applyClockDevicePolicy()}
}
function resetClock({refreshLocation=true}={}){
  clearClockSaveError();
  clockContextRequestSeq++;clockResumeRequest=null;clockContext=null;
  applyUsedTypes({preserveSelection:true});setType('In');setAdjustment('No',{refresh:false});
  $('#clockDate').value=todayMY();$('#clockTime').value=timeMY();$('#clockRemarks').value='';clearClockPhoto();clockLocation=null;renderClockLocation();
  discardClockForm();
  if(refreshLocation){loadClockContext();if(!isDesktopClockBlocked())refreshClockForm()}
}
function cancelClock(){resetClock({refreshLocation:false});setView('report')}

let clockLocationNeedsRefresh=false;
function invalidateClockLocation(){
  cancelClockLocationCapture();
  clockLocation=null;clockLocationLastError=null;
  renderGpsDiagnostic(null);
  hideClockMap();
  if(!isDesktopClockBlocked()){
    $('#clockLocation').value='Location needs refresh';
    $('#clockLocationMeta').textContent='Current GPS is required. Please retry Location.';
    setLocationPermissionHelp(true);
  }
}
function suspendClockLocation(){
  if(!currentUser||$('#clockView').classList.contains('hidden')||isDesktopClockBlocked())return;
  clockLocationNeedsRefresh=true;
  invalidateClockLocation();
  clockLocationLastError={code:'GPS_CANCELLED'};
}
function resumeClockLocation(){
  if(!clockFormActive()){if(clockForm)expireClockForm();return}
  if(document.hidden||!currentUser||$('#clockView').classList.contains('hidden')||isDesktopClockBlocked()||clockSaveInFlight||$('#clockSuccessDialog').open||clockLocationJob)return;
  if(!clockLocationNeedsRefresh)return;
  const recoveryReturn=clockLocationSettingsPending;
  if($('#clockErrorDialog').open){
    if(!recoveryReturn||$('#clockLocationRecovery').classList.contains('hidden'))return;
    clearClockSaveError();
  }
  clockLocationNeedsRefresh=false;clockLocationSettingsPending=false;
  captureClockLocation({silent:true,force:true,stage:recoveryReturn?'Retry':'Resume'});
}

function canOpenClaimFoundation(){return authMode==='sso'&&!currentUser?.public&&!!currentUser?.canUseLeave}
function canOpenClaimApprovalFoundation(){return canOpenClaimFoundation()&&!!currentUser?.canOpenClaimApproval}
function canUseApprovalClient(){return !!currentUser?.canOpenApproval||!!currentUser?.canOpenLeaveApproval||!!currentUser?.canOpenOTApproval||canOpenClaimApprovalFoundation()}
function canOpenHRSettingsClient(){return !!currentUser?.canUseHR||!!currentUser?.canUseClaimEntitlement}
function setView(view){
  if(view==='guide'&&(authMode!=='sso'||!currentUser||currentUser.public))view='report';
  if(view==='leave'&&!currentUser?.canUseLeave)view='report';
  if(view==='claim'&&!canOpenClaimFoundation())view='report';
  if(view==='overtime'&&!currentUser?.canUseOT)view='report';
  if(view!=='overtime'){++otFormSeq;otFormData=null;}
  otResetDetail();
  if(view==='hr'&&!canOpenHRSettingsClient())view='report';
  if(view==='history'&&!currentUser?.canViewHistory)view='report';
  if(view==='loginlog'&&!currentUser?.canViewLoginLog)view='report';
  if(view==='approval'&&!canUseApprovalClient())view='report';
  if(view!=='report'){reportRequestSeq++;reportPanel='';closeWorkingDetails();}
  if(view!=='clock'){clearClockSaveError();discardClockForm();}
  $('#clockView').classList.toggle('hidden',view!=='clock');
  $('#reportView').classList.toggle('hidden',view!=='report');
  $('#staffView').classList.toggle('hidden',view!=='staff');
  $('#approvalView').classList.toggle('hidden',view!=='approval');
  $('#leaveView').classList.toggle('hidden',view!=='leave');
  $('#claimView').classList.toggle('hidden',view!=='claim');
  $('#overtimeView').classList.toggle('hidden',view!=='overtime');
  $('#hrView').classList.toggle('hidden',view!=='hr');
  $('#historyView').classList.toggle('hidden',view!=='history');
  $('#loginLogView').classList.toggle('hidden',view!=='loginlog');
  $('#guideView').classList.toggle('hidden',view!=='guide');
  $('#quickGuideBtn').classList.toggle('hidden',authMode!=='sso'||!currentUser||currentUser.public||!['clock','leave'].includes(view));
  $('#quickGuideBtn').dataset.guideMode=view==='clock'?'clock':'leave';
  document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));
  const titles={clock:'Clock',report:'Report',staff:'Staff',approval:'Approval Center',overtime:'Overtime',leave:'Leave',claim:'Claim',hr:'HR Settings',history:'History',loginlog:'Audit Log',guide:'User Guide'};
  $('#headerTitle').textContent=titles[view]||'TBH HR';
  renderHeaderEmail();
  closeMenu();
  if(view==='clock'){
    refreshClockOnResume({preserveSelection:false});
    if(!isDesktopClockBlocked()&&!clockForm&&!clockFormLoading)refreshClockForm();
  }
  if(view==='report'){showReportMenu();loadReport()}
  if(view==='staff'){reportPanel='staff';loadStaffList()}
  if(view==='approval')loadApprovals();
  else {++approvalLoadSeq;claimResetReceipt();leaveApprovalData=null;leaveApprovalSelected=null;closeLeaveDocument();if($('#leaveApprovalDialog').open)$('#leaveApprovalDialog').close()}
  if(view==='guide')window.TBHUserGuide?.render();
  if(view==='leave')loadLeaveForm();
  if(view==='claim')claimLoadForm();
  if(view==='overtime')otLoadForm();
  if(view==='hr')openHRSettings('menu');
  else {++companyCalSeq;resetHRClaim();if($('#companyCalDialog').open)$('#companyCalDialog').close()}
  if(view==='loginlog'){if(!$('#auditDate').value)$('#auditDate').value=todayMY();loadLoginLog(1)}else{++auditSeq;auditRows=[];$('#auditRows').innerHTML='';if($('#auditDetailDialog').open)$('#auditDetailDialog').close()}
  if(view==='history'){if(!$('#activityDate').value)$('#activityDate').value=todayMY();loadActivityLog(1)}else{++activitySeq;activityRows=[];$('#activityRows').innerHTML='';$('#activityStaff').innerHTML='<option value="">All Users</option>';$('#activityDetailMeta').innerHTML='';$('#activityDetailRows').innerHTML='';if($('#activityDetailDialog').open)$('#activityDetailDialog').close()}
}
let companyCalData=null,companyCalSeq=0,companyCalSaving=false,companyCalSelected=null,hrSettingsPanel='menu';
const companyMonths=['January','February','March','April','May','June','July','August','September','October','November','December'];
function openHRSettings(panel){
  if(!canOpenHRSettingsClient())return;
  if(panel==='claim-entitlement'&&!currentUser?.canUseClaimEntitlement)return;
  if(['entitlement','calendar'].includes(panel)&&!currentUser?.canUseHR)return;
  hrSettingsPanel=panel;++companyCalSeq;resetHRClaim();
  $('#hrSettingsMenu').classList.toggle('hidden',panel!=='menu');
  $('#hrSettingsDetail').classList.toggle('hidden',panel==='menu');
  $('#hrEntitlementPanel').classList.toggle('hidden',panel!=='entitlement');
  $('#hrCalendarPanel').classList.toggle('hidden',panel!=='calendar');
  $('#hrClaimEntitlementPanel').classList.toggle('hidden',panel!=='claim-entitlement');
  if(panel==='claim-entitlement'){if(!$('#hrClaimYear').value)$('#hrClaimYear').value=todayMY().slice(0,4);loadHRClaim()}
  if(panel==='entitlement'){if(!$('#hrYear').value)$('#hrYear').value=todayMY().slice(0,4);loadHR()}
  if(panel==='calendar'){
    if(!$('#companyCalYear').value){const today=todayMY();$('#companyCalYear').value=today.slice(0,4);$('#companyCalMonth').value=String(Number(today.slice(5,7)))}
    loadCompanyCalendar();
  }
}
function renderCompanyCalendar(){
  const year=Number($('#companyCalYear').value),month=Number($('#companyCalMonth').value);
  const items=companyCalData?.items||[],dates=new Map(items.map(r=>[r.date,r]));
  if(!Number.isInteger(year)||year<1900||year>2199||month<1||month>12){$('#companyCalGrid').innerHTML='';return}
  const start=(new Date(Date.UTC(year,month-1,1)).getUTCDay()+6)%7,days=new Date(Date.UTC(year,month,0)).getUTCDate();
  let html=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(d=>'<div class="company-cal-weekday">'+d+'</div>').join('');
  html+='<div class="company-cal-blank"></div>'.repeat(start);
  for(let d=1;d<=days;d++){
    const date=String(year)+'-'+String(month).padStart(2,'0')+'-'+String(d).padStart(2,'0'),r=dates.get(date);
    html+='<button type="button" class="company-cal-day '+(r?r.day.toLowerCase():'missing')+(date===todayMY()?' today':'')+'" '+(r?'data-cal-date="'+date+'"':'disabled')+' aria-label="'+esc(date+(r?.holiday?' '+r.holiday:''))+'"><strong>'+d+'</strong>'+(r?.holiday?'<small>'+esc(r.holiday)+'</small>':'')+'</button>';
  }
  $('#companyCalGrid').innerHTML=html;
  const holidays=items.filter(r=>r.holiday);
  $('#companyCalCount').textContent='('+holidays.length+')';
  $('#companyCalHolidays').innerHTML=holidays.map(r=>'<button type="button" class="company-holiday-row" data-cal-date="'+r.date+'"><strong>'+esc(r.date.split('-').reverse().join('/'))+'</strong><span>'+esc(r.holiday)+'</span></button>').join('')||'<p class="leave-hint">No company public holidays recorded for this year.</p>';
}
async function loadCompanyCalendar(){
  if(hrSettingsPanel!=='calendar'||!currentUser?.canUseHR)return;
  const seq=++companyCalSeq,year=$('#companyCalYear').value;
  companyCalData=null;renderCompanyCalendar();$('#companyCalMeta').textContent='Loading...';
  try{
    const data=await api('/api/hr/calendar?year='+encodeURIComponent(year));
    if(seq!==companyCalSeq||hrSettingsPanel!=='calendar')return;
    companyCalData=data;renderCompanyCalendar();
    const coverage=data.items.length;
    $('#companyCalMeta').textContent=(coverage?coverage+' calendar dates · '+data.items.filter(r=>r.holiday).length+' company public holidays':'No DateDim dates for '+year+' — contact IT to extend the calendar.')+(data.readOnly?' · Preview is read-only':'')+' · Source: '+(data.firstDate||'—')+' to '+(data.lastDate||'—');
  }catch(e){if(seq===companyCalSeq)$('#companyCalMeta').textContent=e.message}
}
function changeCompanyMonth(delta){
  const d=new Date(Date.UTC(Number($('#companyCalYear').value),Number($('#companyCalMonth').value)-1+delta,1));
  const y=String(d.getUTCFullYear());if(Number(y)<1900||Number(y)>2199)return;
  const changed=y!==$('#companyCalYear').value;$('#companyCalYear').value=y;$('#companyCalMonth').value=String(d.getUTCMonth()+1);
  if(changed)loadCompanyCalendar();else renderCompanyCalendar();
}
function openCompanyDate(date){
  const r=companyCalData?.items.find(x=>x.date===date);if(!r||companyCalSaving||!currentUser?.canUseHR)return;
  companyCalSelected=r;$('#companyCalDate').value=r.date;$('#companyCalName').value=r.holiday;
  const readonly=!!companyCalData.readOnly||!!currentUser.preview;
  $('#companyCalName').readOnly=readonly;$('#companyCalSave').disabled=readonly;$('#companyCalRemove').disabled=readonly||!r.holiday;
  $('#companyCalMessage').textContent=readonly?'Preview is read-only.':'Saving sets a company PH; removing it restores the weekday/weekend classification.';
  $('#companyCalDialog').showModal();
}
async function saveCompanyHoliday(remove=false){
  if(companyCalSaving||!companyCalSelected||!currentUser?.canUseHR||currentUser.preview||companyCalData?.readOnly)return;
  const holiday=remove?'':$('#companyCalName').value.trim();
  if(!remove&&!holiday){$('#companyCalMessage').textContent='Enter a holiday name.';return}
  if(remove&&!window.confirm('Remove this company public holiday?'))return;
  companyCalSaving=true;for(const id of ['companyCalSave','companyCalRemove','companyCalCancel'])$('#'+id).disabled=true;
  try{
    await api('/api/hr/calendar/save',{method:'POST',body:JSON.stringify({date:companyCalSelected.date,previous:companyCalSelected.holiday,holiday})});
    $('#companyCalDialog').close();toast(remove?'Public holiday removed':'Public holiday saved');await loadCompanyCalendar();
  }catch(e){$('#companyCalMessage').textContent=e.message}
  finally{companyCalSaving=false;$('#companyCalCancel').disabled=false;$('#companyCalSave').disabled=false;$('#companyCalRemove').disabled=!companyCalSelected?.holiday}
}
let activityPage=1,activitySeq=0,activityRows=[];
const activityAllowed=()=>!!currentUser?.canViewHistory;
const auditAllowed=()=>!!currentUser?.canViewLoginLog;
function activityResultLabel(result){return result==='Intent'?'Pending verification':result==='Unconfirmed'?'Unconfirmed':result}
async function loadActivityLog(page=1){
  if(!activityAllowed()||$('#historyView').classList.contains('hidden'))return;
  const seq=++activitySeq,identity=currentUser,day=$('#activityDate').value,module=$('#activityModule').value,action=$('#activityAction').value,staffId=$('#activityStaff').value,search=$('#activitySearch').value.trim(),result=$('#activityResult').value;
  activityRows=[];$('#activityRows').innerHTML='';$('#activityStatus').textContent='Loading...';$('#activityPrev').disabled=$('#activityNext').disabled=true;
  try{
    const data=await api('/api/activity-log?'+new URLSearchParams({day,module,action,staffId,search,result,page:String(page)}));
    if(seq!==activitySeq||identity!==currentUser||$('#historyView').classList.contains('hidden'))return;
    const users=[...new Map(data.options.map(s=>[s.staff_id,s])).values()];
    $('#activityStaff').innerHTML='<option value="">All Users</option>'+users.map(s=>'<option value="'+esc(s.staff_id)+'">'+esc(s.staff_name+' · '+s.staff_id)+'</option>').join('');
    $('#activityStaff').value=users.some(s=>s.staff_id===staffId)?staffId:'';
    activityPage=data.page;const pages=Math.max(1,Math.ceil(data.total/10));
    if(activityPage>pages){loadActivityLog(pages);return}
    activityRows=data.items;
    const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    $('#activityRows').innerHTML=activityRows.map((r,i)=>'<tr><td>'+esc(fmt.format(new Date(r.occurred_at)))+'</td><td><strong>'+esc(r.staff_name||r.staff_id)+'</strong><small>'+esc(r.staff_id)+'</small></td><td>'+esc(r.department)+'</td><td>'+esc(r.module)+'</td><td>'+esc(r.display_action||r.action)+'</td><td class="activity-record">'+esc(r.record_id)+'</td><td><span class="pill '+(r.result==='Success'?'Complete':'Missing-In')+'">'+esc(activityResultLabel(r.result))+'</span></td><td><button class="btn outline" type="button" data-activity-detail="'+i+'">View</button></td></tr>').join('')||'<tr><td colspan="8" class="empty-cell">No recorded activity for this date</td></tr>';
    $('#activityStatus').textContent=data.total+' records · Malaysia Time'+(data.pendingSync?' · '+data.pendingSync+' journal events awaiting SQL sync':'')+(data.syncWarning?' · Audit warning — contact IT':'');
    $('#activityPage').textContent='Page '+activityPage+' / '+pages;$('#activityPrev').disabled=activityPage<=1;$('#activityNext').disabled=activityPage>=pages;
  }catch(e){if(seq===activitySeq){$('#activityStatus').textContent=e.message;$('#activityPage').textContent='';$('#activityRows').innerHTML='<tr><td colspan="8" class="empty-cell">Unable to load activity records</td></tr>'}}
}
function activityFieldValue(k,v){
  if(k==='Estimated OT Minutes'&&Number.isFinite(v))return String(Math.floor(v/60)).padStart(2,'0')+':'+String(v%60).padStart(2,'0')+' ('+v+' min)';
  return v??'—';
}
function showActivityDetail(i){
  const r=activityRows[i];if(!r||!activityAllowed())return;
  const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'medium'});
  const fields=[['User',r.staff_name],['Staff ID',r.staff_id],['Email',r.email],['Department',r.department],['Permission',r.permission],['Date & Time',fmt.format(new Date(r.occurred_at))],['Module',r.module],['Action',r.display_action||r.action],['Record ID',r.record_id],['Target Staff ID',r.target_staff_id],['Result',activityResultLabel(r.result)],['Activity ID',r.operation_id]];
  if(Array.isArray(r.related_operations)&&r.related_operations.length){
    fields.push(['Related operations',String(r.related_operations.length)],['Grouping',r.grouping_basis==='Legacy time match'?'Matched by same record, user and time':'Initial submission evidence']);
    for(const op of r.related_operations)fields.push([op.action,fmt.format(new Date(op.occurred_at))+' · '+activityResultLabel(op.result)+' · '+op.operation_id]);
  }
  $('#activityDetailMeta').innerHTML=fields.map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v||'—')+'</dd>').join('');
  const a=r.before_data||{},b=r.combined_after_data||r.after_data||{},keys=[...new Set([...Object.keys(a),...Object.keys(b)])];
  $('#activityDetailRows').innerHTML=keys.map(k=>'<tr><td>'+esc(k)+'</td><td>'+esc(activityFieldValue(k,a[k]))+'</td><td>'+esc(activityFieldValue(k,b[k]))+'</td></tr>').join('')||'<tr><td colspan="3" class="empty-cell">No tracked field differences</td></tr>';
  $('#activityDetailNotice').textContent=r.result==='Success'?(r.related_operations?.length?'Combined confirmed audit operations. Original activity IDs are retained. ':'Recorded values from the successful server write. ')+'Sensitive content is excluded.':'Outcome not confirmed. After values are requested changes, not verified source data. Reconcile against the source record.';
  $('#activityDetailDialog').showModal();
}
let auditPage=1,auditSeq=0,auditRows=[];
async function loadLoginLog(page=1){
  if(!auditAllowed()||$('#loginLogView').classList.contains('hidden'))return;
  const seq=++auditSeq,day=$('#auditDate').value,department=$('#auditDept').value,staffId=$('#auditStaff').value,event=$('#auditEvent').value;
  $('#auditStatus').textContent='Loading...';$('#auditRows').innerHTML='';auditRows=[];
  $('#auditPrev').disabled=$('#auditNext').disabled=true;
  for(const id of ['auditUsers','auditLogins','auditFailed'])$('#'+id).textContent='—';
  try{
    const data=await api('/api/login-log?'+new URLSearchParams({day,department,staffId,event,page:String(page)}).toString());
    if(seq!==auditSeq||$('#loginLogView').classList.contains('hidden'))return;
    const departments=[...new Set(data.options.map(s=>s.department).filter(Boolean))].sort();
    $('#auditDept').innerHTML='<option value="">All Departments</option>'+departments.map(d=>'<option value="'+esc(d)+'">'+esc(d)+'</option>').join('');
    $('#auditDept').value=departments.includes(department)?department:'';
    const staff=[...new Map(data.options.filter(s=>!department||s.department===department).map(s=>[s.staff_id,s])).values()];
    $('#auditStaff').innerHTML='<option value="">All Staff</option>'+staff.map(s=>'<option value="'+esc(s.staff_id)+'">'+esc(s.staff_name+' · '+s.staff_id)+'</option>').join('');
    $('#auditStaff').value=staff.some(s=>s.staff_id===staffId)?staffId:'';
    auditPage=data.page;const pages=Math.max(1,Math.ceil(data.total/10));
    if(auditPage>pages){loadLoginLog(pages);return}
    $('#auditUsers').textContent=data.users;$('#auditLogins').textContent=data.logins;$('#auditFailed').textContent=data.failed;
    auditRows=data.items;
    const fmt=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
    $('#auditRows').innerHTML=auditRows.map((r,i)=>'<tr data-audit-row="'+i+'" tabindex="0"><td>'+esc(fmt.format(new Date(r.occurred_at)))+'</td><td><strong>'+esc(r.staff_name||'Unknown')+'</strong><small>'+esc(r.staff_id||r.email||'')+'</small></td><td>'+esc(r.department||'—')+'</td><td>'+esc(r.event)+'</td><td>'+esc(r.device_type)+'<small>'+esc(r.os+' · '+r.browser)+'</small></td><td><span class="pill '+(r.result==='Success'?'Complete':'Missing-In')+'">'+esc(r.result)+'</span></td><td><button type="button" class="btn outline" data-audit-detail="'+i+'">Details</button></td></tr>').join('')||'<tr><td colspan="7" class="empty-cell">No login records</td></tr>';
    $('#auditStatus').textContent=data.total+' records · Malaysia Time';
    $('#auditPage').textContent='Page '+auditPage+' / '+pages;
    $('#auditPrev').disabled=auditPage<=1;$('#auditNext').disabled=auditPage>=pages;
  }catch(e){if(seq===auditSeq){$('#auditStatus').textContent=e.message;$('#auditPage').textContent='';$('#auditRows').innerHTML='<tr><td colspan="7" class="empty-cell">Unable to load login records</td></tr>'}}
}
function showAuditDetail(i){
  const r=auditRows[i];if(!r||!auditAllowed())return;
  const fields=[['Staff ID',r.staff_id],['Staff Name',r.staff_name],['Email',r.email],['Department',r.department],['Date & Time',new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kuala_Lumpur',dateStyle:'medium',timeStyle:'medium'}).format(new Date(r.occurred_at))],['Event',r.event],['Result',r.result],['Device',r.device_type],['OS',r.os],['Browser',r.browser],['Device ID',r.device_id],['IP Address',r.ip_address],['Remark',r.remark]];
  $('#auditDetailBody').innerHTML=fields.map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v||'—')+'</dd>').join('');
  $('#auditDetailDialog').showModal();
}
let leaveFormData=null,leaveSaving=false,leaveLoadSeq=0,leaveBalanceSeq=0,leaveBalanceData=null,leaveBalanceLoading=false,leaveBalanceError='';
let leaveCalendarSeq=0,leaveCalendarLoading=false,leaveCalendarError='';
function selectedLeaveChargeType(){
  const type=leaveFormData?.types.find(t=>t.name===$('#leaveType').value);
  const year=$('#leaveStart').value.slice(0,4),nextYear=Number(todayMY().slice(0,4))+1;
  const advance=!!type&&/^Advance Leave(?:\s|$)/i.test(type.name);
  const charge=advance?leaveFormData.types.find(t=>/^Annual Leave(?:\s|$)/i.test(t.name)&&t.entitlementRequired):type;
  return {type:charge,advance,required:advance||!!charge?.entitlementRequired,nextYear};
}
function isAdvanceLeaveType(name){return /^Advance Leave(?:\s|$)/i.test(name||'')}
function isUnpaidLeaveType(name){return /^Unpaid Leave(?:\s|$)/i.test(name||'')}
function renderLeaveTypeOptions(){
  const select=$('#leaveType'),previous=select.value,year=$('#leaveStart').value.slice(0,4);
  const verified=leaveBalanceData?.year===year&&leaveBalanceData?.start===$('#leaveStart').value&&!leaveBalanceLoading,allowed=verified&&leaveBalanceData.unpaid?.allowed;
  const types=(leaveFormData?.types||[]).filter(t=>!isUnpaidLeaveType(t.name)||allowed||(leaveBalanceLoading&&t.name===previous));
  select.innerHTML='<option value="">Select Leave Type</option>'+types.map(t=>'<option value="'+esc(t.name)+'">'+esc(t.name)+'</option>').join('');
  select.value=types.some(t=>t.name===previous)?previous:'';
  $('#advanceLeaveHint').textContent=!leaveFormData?.types.some(t=>isAdvanceLeaveType(t.name))?'':!verified?(leaveBalanceError?'Unable to verify leave balance. Change Start Date or reload to retry.':'Select a future Start Date to check Advance Leave.'):leaveBalanceData.advance?.allowed?'Advance Leave available: '+leaveBalanceData.advance.usable+' day(s) for the selected date.':leaveBalanceData.advance?.reason||'Advance Leave is not available for the selected date.';
  $('#unpaidLeaveHint').textContent=!leaveFormData?'':!verified?(leaveBalanceError?'Unable to verify Unpaid Leave eligibility.':'Checking Annual Leave balance before enabling Unpaid Leave.'):allowed?'Unpaid Leave available — no usable leave balance for the selected date.':leaveBalanceData.unpaid?.reason||'Unpaid Leave is unavailable.';
  if(select.value!==previous){
    $('#leaveBroughtForward').disabled=isUnpaidLeaveType(select.value)||isAdvanceLeaveType(select.value);
    if($('#leaveBroughtForward').disabled)$('#leaveBroughtForward').value='N';
    const required=!!types.find(t=>t.name===select.value)?.documentRequired;
    $('#leaveDocumentStar').classList.toggle('hidden',!required);$('#leaveAttachment1').required=required;
  }
}
function showLeaveBalance(){
  const {type,advance,required,nextYear}=selectedLeaveChargeType();
  $('#leaveBalanceLabel').classList.toggle('hidden',!required);
  $('#leaveBalance').classList.toggle('hidden',!required);
  const start=$('#leaveStart').value,end=$('#leaveEnd').value,year=start.slice(0,4),days=Number($('#leaveDays').value);
  let ok=!!leaveFormData&&!leaveSaving&&!currentUser?.preview&&!leaveFormData?.readOnly&&!!start&&!!end&&end>=start&&days>0&&['Full Day','Half Day AM','Half Day PM'].includes($('#leavePortion').value);
  ok=ok&&!!$('#leaveType').value&&!leaveCalendarLoading&&!leaveCalendarError;
  if(isUnpaidLeaveType($('#leaveType').value))ok=ok&&!leaveBalanceLoading&&leaveBalanceData?.year===year&&leaveBalanceData?.start===start&&!!leaveBalanceData?.unpaid?.allowed&&year===end.slice(0,4)&&$('#leaveBroughtForward').value==='N';
  if(required){
    const row=type&&leaveBalanceData?.year===year&&leaveBalanceData?.start===start&&leaveBalanceData.items.find(x=>x.type===type.name);
    const bf=$('#leaveBroughtForward').value==='Y';
    const adv=leaveBalanceData?.start===start?leaveBalanceData?.advance:null;
    if(!start||!end||year!==end.slice(0,4)){$('#leaveBalance').textContent='Please submit separate applications for each year.';ok=false}
    else if(leaveBalanceLoading){$('#leaveBalance').textContent='Checking balance...';ok=false}
    else if(advance&&bf){$('#leaveBalance').textContent='Advance Leave cannot use BF.';ok=false}
    else if(advance){
      const available=adv?.available??0,usable=adv?.usable??0;
      $('#leaveBalance').textContent=adv&&Number.isFinite(adv.usable)?'Projected AL: '+adv.projected+' · Reserved: '+adv.used+' · Available: '+available+' · After request: '+Math.round((available-days)*100)/100+' day(s)'+(days>usable?' — Split excess into Unpaid Leave.':''):adv?.reason||leaveBalanceError||'Select a future Start Date to verify Advance Leave.';
      ok=ok&&!!adv?.allowed&&days<=usable+1e-8;
    }
    else if(bf&&Number(year)>=2027&&Number(year)===nextYear){$('#leaveBalance').textContent='Next-year BF is available from January 1.';ok=false}
    else if(!row||!row.configured){$('#leaveBalance').textContent=row?.issue||'Unable to verify entitlement. Please contact HR.';ok=false}
    else {
      const available=bf?row.bfAvailable:row.available;
      $('#leaveBalance').textContent='Current Year: '+row.available+' day(s) · BF: '+row.bfAvailable+' day(s) · '+(bf?'BF':'Current Year')+' after request: '+Math.round((available-days)*100)/100+' day(s)'+(days>available?' — Insufficient balance.':'');
      ok=ok&&days>0&&days<=available+1e-8;
    }
  }
  $('#leaveSave').disabled=!ok;
}
async function refreshLeaveBalance(){
  const start=$('#leaveStart').value,year=start.slice(0,4);
  if(!leaveFormData||!year){++leaveBalanceSeq;leaveBalanceLoading=false;leaveBalanceData=null;leaveBalanceError='';renderLeaveTypeOptions();showLeaveBalance();return}
  if(leaveBalanceData?.year===year&&leaveBalanceData?.start===start&&!leaveBalanceLoading){renderLeaveTypeOptions();showLeaveBalance();return}
  const seq=++leaveBalanceSeq;leaveBalanceLoading=true;leaveBalanceError='';renderLeaveTypeOptions();showLeaveBalance();
  try{const data=await api('/api/leave/balance?year='+encodeURIComponent(year)+'&start='+encodeURIComponent(start),{cache:'no-store'});if(seq===leaveBalanceSeq)leaveBalanceData=data}
  catch(e){if(seq===leaveBalanceSeq){leaveBalanceData=null;leaveBalanceError='Unable to verify leave balance. Change Start Date or reload to retry.'}}
  finally{if(seq===leaveBalanceSeq){leaveBalanceLoading=false;renderLeaveTypeOptions();showLeaveBalance()}}
}
let hrData=null,hrPage=0,hrSeq=0,hrSaving=false,hrSortKey='name',hrSortDir='asc';
function hrSortValue(row,key){
  if(key==='approved')return row.approved+row.bfApproved;
  if(key==='pending')return row.pending+row.bfPending;
  if(key==='action')return row.configured?'Edit':'Set';
  return row[key];
}
function sortHRRows(rows,key,dir){
  const textKeys=['name','department','type','action'];
  if(![...textKeys,'entitlement','bf','approved','pending','available','bfAvailable'].includes(key))return rows.slice();
  const sign=dir==='desc'?-1:1;
  return rows.slice().sort((a,b)=>{
    const x=hrSortValue(a,key),y=hrSortValue(b,key);
    const missing=v=>v==null||v===''||(typeof v==='number'&&!Number.isFinite(v));
    if(missing(x)||missing(y))return missing(x)===missing(y)?0:missing(x)?1:-1;
    return sign*(textKeys.includes(key)?String(x).localeCompare(String(y),undefined,{sensitivity:'base',numeric:true}):Number(x)-Number(y));
  });
}
function filterHRRows(rows,dept,staffId,q){
  return rows.filter(r=>(!dept||r.department===dept)&&(!staffId||r.staffId===staffId)&&(!q||(r.name+' '+r.staffId+' '+r.type).toLowerCase().includes(q)));
}
function updateHRStaffFilter(){
  const dept=$('#hrDept').value,select=$('#hrStaffFilter'),selected=select.value;
  const staff=(hrData?.staff||[]).filter(s=>!dept||s.department===dept).slice().sort((a,b)=>String(a.name).localeCompare(String(b.name),undefined,{sensitivity:'base',numeric:true})||String(a.staffId).localeCompare(String(b.staffId)));
  select.innerHTML='<option value="">All Staff</option>'+staff.map(s=>'<option value="'+esc(s.staffId)+'">'+esc(s.name+' · '+s.staffId)+'</option>').join('');
  select.value=staff.some(s=>s.staffId===selected)?selected:'';
}
function renderHR(){
  const q=$('#hrSearch').value.trim().toLowerCase(),dept=$('#hrDept').value,staffId=$('#hrStaffFilter').value;
  const rows=sortHRRows(filterHRRows(hrData?.items||[],dept,staffId,q),hrSortKey,hrSortDir);
  document.querySelectorAll('#hrHead [data-hr-sort]').forEach(b=>{
    const selected=b.dataset.hrSort===hrSortKey,dir=selected?hrSortDir:'';
    b.closest('th').setAttribute('aria-sort',selected?(dir==='asc'?'ascending':'descending'):'none');
    b.querySelector('.hr-sort-indicator').textContent=selected?(dir==='asc'?'↑':'↓'):'↕';
    b.setAttribute('aria-label','Sort '+b.firstChild.textContent.trim()+' '+(selected&&dir==='asc'?'descending':'ascending'));
  });
  const pages=Math.max(1,Math.ceil(rows.length/10));hrPage=Math.max(0,Math.min(hrPage,pages-1));
  $('#hrRows').innerHTML=rows.slice(hrPage*10,hrPage*10+10).map(r=>'<tr><td><strong>'+esc(r.name)+'</strong><small>'+esc(r.staffId)+'</small></td><td>'+esc(r.department)+'</td><td>'+esc(r.type)+'</td><td>'+esc(r.entitlement??'—')+'</td><td>'+esc(r.bf??'—')+'</td><td>'+esc(r.approved+r.bfApproved)+'</td><td>'+esc(r.pending+r.bfPending)+'</td><td>'+esc(r.available??'—')+'</td><td>'+esc(r.bfAvailable??'—')+'</td><td><button type="button" class="btn outline" data-hr-id="'+esc(r.staffId)+'" data-hr-type="'+esc(r.type)+'" '+(hrData.readOnly?'disabled':'')+'>'+(r.configured?'Edit':'Set')+'</button></td></tr>').join('')||'<tr><td colspan="10" class="empty-cell">No records</td></tr>';
  $('#hrPage').textContent='Page '+(hrPage+1)+' / '+pages+' · '+rows.length+' records';
  $('#hrPrev').disabled=hrPage===0;$('#hrNext').disabled=hrPage>=pages-1;
}
async function loadHR(){
  if(!currentUser?.canUseHR||hrSaving)return;
  const seq=++hrSeq,year=$('#hrYear').value;hrData=null;hrPage=0;$('#hrAdd').disabled=true;$('#hrMeta').textContent='Loading...';renderHR();
  try{
    const data=await api('/api/hr/entitlements?year='+encodeURIComponent(year));
    if(seq!==hrSeq)return;
    hrData=data;const old=$('#hrDept').value;
    $('#hrDept').innerHTML='<option value="">All Departments</option>'+[...new Set(data.staff.map(s=>s.department).filter(Boolean))].sort().map(d=>'<option value="'+esc(d)+'">'+esc(d)+'</option>').join('');
    $('#hrDept').value=[...$('#hrDept').options].some(o=>o.value===old)?old:'';
    updateHRStaffFilter();$('#hrAdd').disabled=!!data.readOnly||!!currentUser?.preview;
    $('#hrMeta').textContent=data.readOnly?'Preview is read-only.':'Annual Leave is calculated from monthly records. Edit BF and other leave entitlements.';
    renderHR();
  }catch(e){if(seq===hrSeq)$('#hrMeta').textContent=e.message}
}
function updateHREditTypes(preferred=''){
  const staffId=$('#hrEditStaff').value,select=$('#hrEditType'),selected=preferred||select.value;
  const allowed=new Set((hrData?.items||[]).filter(r=>r.staffId===staffId).map(r=>r.type));
  const types=(hrData?.types||[]).filter(t=>allowed.has(t.name));
  select.innerHTML=types.map(t=>'<option value="'+esc(t.name)+'">'+esc(t.name)+'</option>').join('');
  if(types.some(t=>t.name===selected))select.value=selected;
  $('#hrEditSave').disabled=!types.length||!!hrData?.readOnly||!!currentUser?.preview;
  fillHREdit();
}
function fillHREdit(){
  const r=hrData?.items.find(x=>x.staffId===$('#hrEditStaff').value&&x.type===$('#hrEditType').value);
  const managed=/^Annual Leave(?:\s|$)/i.test($('#hrEditType').value)&&Number(hrData?.year)>=2027;
  $('#hrEditEnt').value=r?.entitlement??'';$('#hrEditEnt').readOnly=managed;$('#hrEditEnt').required=!managed;$('#hrEditEnt').classList.toggle('readonly',managed);$('#hrEditBF').value=r?.bf??0;
  $('#hrEditMessage').textContent=managed?'Annual Leave is calculated from monthly records. Only BF can be edited.'+(r?.issue?' '+r.issue:''):r?.configured?'Approved and pending leave are included in the available balance.':r?.issue||'';
}
function openHREdit(id='',type=''){
  if(!hrData||hrData.readOnly||currentUser?.preview||hrSaving)return;
  $('#hrEditStaff').innerHTML=hrData.staff.map(s=>'<option value="'+esc(s.staffId)+'">'+esc(s.name+' · '+s.staffId+' · '+s.department)+'</option>').join('');
  if(id)$('#hrEditStaff').value=id;
  updateHREditTypes(type);$('#hrEditDialog').showModal();
}
async function saveHR(e){
  e.preventDefault();if(hrSaving||!hrData||hrData.readOnly||currentUser?.preview)return;
  hrSaving=true;$('#hrEditSave').disabled=true;$('#hrEditCancel').disabled=true;$('#hrEditMessage').textContent='Saving...';
  try{await api('/api/hr/entitlements/save',{method:'POST',body:JSON.stringify({year:hrData.year,staffId:$('#hrEditStaff').value,type:$('#hrEditType').value,entitlement:$('#hrEditEnt').readOnly?null:Number($('#hrEditEnt').value),bf:Number($('#hrEditBF').value)})});
    $('#hrEditDialog').close();toast('Leave entitlement saved');hrSaving=false;await loadHR();
  }catch(e){$('#hrEditMessage').textContent=e.message}
  finally{hrSaving=false;$('#hrEditSave').disabled=false;$('#hrEditCancel').disabled=false}
}
function countLeaveWorkingDays(a,b,nonWorkingDates=[]){
  const start=Date.parse(a+'T00:00:00Z'),end=Date.parse(b+'T00:00:00Z');
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start)return 0;
  const span=(end-start)/86400000+1;
  let count=Math.floor(span/7)*5;
  for(let i=0;i<span%7;i++)if(![0,6].includes(new Date(start+i*86400000).getUTCDay()))count++;
  for(const date of new Set(nonWorkingDates)){
    const t=Date.parse(date+'T00:00:00Z');
    if(t>=start&&t<=end&&![0,6].includes(new Date(t).getUTCDay()))count--;
  }
  return count;
}
function isCalendarLeave(type){return /^(Hospitalization Leave|Maternity Leave|Paternity Leave)(?:\s|$)/i.test(String(type||'').trim())}
function countLeaveDays(type,a,b,nonWorkingDates=[]){
  if(!isCalendarLeave(type))return countLeaveWorkingDays(a,b,nonWorkingDates);
  const start=Date.parse(a+'T00:00:00Z'),end=Date.parse(b+'T00:00:00Z');
  return Number.isFinite(start)&&Number.isFinite(end)&&end>=start?(end-start)/86400000+1:0;
}
function leaveDaysForPortion(span,portion){
  if(!['Full Day','Half Day AM','Half Day PM'].includes(portion))return 0;
  return span>0?span-(portion==='Full Day'?0:0.5):0;
}
function calculateLeaveLevel(a,todayDate,nonWorkingDates=[]){
  const today=Date.parse(todayDate+'T00:00:00Z'),start=Date.parse(a+'T00:00:00Z');
  const holidays=new Set(nonWorkingDates);
  let working=0;
  for(let t=today+86400000;Number.isFinite(start)&&t<=start&&working<3;t+=86400000){
    const d=new Date(t);if(![0,6].includes(d.getUTCDay())&&!holidays.has(d.toISOString().slice(0,10)))working++;
  }
  return Number.isFinite(start)?(working<3?'Emergency':'Normal'):'';
}
const leaveDateMonths=['January','February','March','April','May','June','July','August','September','October','November','December'];
let leaveDateTarget='',leaveDateMonth='',leaveDateYear='';
function leaveDateISO(year,month,day){
  return String(year).padStart(4,'0')+'-'+String(month).padStart(2,'0')+'-'+String(day).padStart(2,'0');
}
function leaveDateDisplay(date){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))return 'Select date';
  const [year,month,day]=date.split('-');
  return month+'/'+day+'/'+year;
}
function syncLeaveDateButtons(){
  for(const id of ['leaveStart','leaveEnd'])$('#'+id+'Picker').textContent=leaveDateDisplay($('#'+id).value);
}
function leaveDateCells(year,month){
  const first=new Date(Date.UTC(year,month-1,1));
  const offset=(first.getUTCDay()+6)%7,days=new Date(Date.UTC(year,month,0)).getUTCDate();
  return Array.from({length:42},(_,i)=>{
    const day=i-offset+1;
    return day>=1&&day<=days?leaveDateISO(year,month,day):'';
  });
}
function renderLeaveDateCalendar(){
  const year=Number(leaveDateYear),month=Number(leaveDateMonth),selected=$('#'+leaveDateTarget).value,today=todayMY();
  $('#leaveDateMonth').value=String(month);
  $('#leaveDateYear').innerHTML=Array.from({length:300},(_,i)=>'<option value="'+(1900+i)+'">'+(1900+i)+'</option>').join('');
  $('#leaveDateYear').value=String(year);
  $('#leaveDatePrev').disabled=year===1900&&month===1;
  $('#leaveDateNext').disabled=year===2199&&month===12;
  $('#leaveDateDays').innerHTML=leaveDateCells(year,month).map(date=>{
    if(!date)return '<span aria-hidden="true"></span>';
    const cls='leave-date-day'+(date===selected?' selected':'')+(date===today?' today':'');
    return '<button type="button" class="'+cls+'" data-leave-date="'+date+'" aria-label="'+date+'" aria-pressed="'+(date===selected)+'">'+Number(date.slice(-2))+'</button>';
  }).join('');
}
function openLeaveDateCalendar(target){
  if(!['leaveStart','leaveEnd'].includes(target)||!leaveFormData||leaveSaving)return;
  leaveDateTarget=target;
  const value=$('#'+target).value||todayMY();
  leaveDateYear=Number(value.slice(0,4));leaveDateMonth=Number(value.slice(5,7));
  if(leaveDateYear<1900||leaveDateYear>2199){leaveDateYear=Number(todayMY().slice(0,4));leaveDateMonth=Number(todayMY().slice(5,7))}
  $('#leaveDateTitle').textContent=target==='leaveStart'?'Select Start Date':'Select End Date';
  $('#leaveDateMonth').innerHTML=leaveDateMonths.map((name,i)=>'<option value="'+(i+1)+'">'+name+'</option>').join('');
  renderLeaveDateCalendar();
  if(!$('#leaveDateDialog').open)$('#leaveDateDialog').showModal();
}
function shiftLeaveDateMonth(delta){
  const d=new Date(Date.UTC(Number(leaveDateYear),Number(leaveDateMonth)-1+delta,1));
  if(d.getUTCFullYear()<1900||d.getUTCFullYear()>2199)return;
  leaveDateYear=d.getUTCFullYear();leaveDateMonth=d.getUTCMonth()+1;renderLeaveDateCalendar();
}
function chooseLeaveDate(date){
  if(!['leaveStart','leaveEnd'].includes(leaveDateTarget)||!leaveFormData||leaveSaving)return;
  if(!leaveDateCells(Number(leaveDateYear),Number(leaveDateMonth)).includes(date)||!date)return;
  $('#'+leaveDateTarget).value=date;
  leaveDateTarget='';$('#leaveDateDialog').close();
  syncLeaveDateButtons();refreshLeaveCalendar();
}
function updateLeaveDays(){
  syncLeaveDateButtons();
  const a=$('#leaveStart').value;
  $('#leaveLevel').value=calculateLeaveLevel(a,todayMY(),leaveFormData?.nonWorkingDates||[]);
  const portion=$('#leavePortion').value;
  $('#leaveEnd').disabled=false;
  const b=$('#leaveEnd').value;
  $('#leaveEnd').min=a;
  const invalidRange=!!a&&!!b&&b<a;
  $('#leaveEndDateHint').textContent=invalidRange?'End Date must be on or after Start Date.':'';
  const valid=!!a&&!!b&&b>=a;
  const type=$('#leaveType').value,calendarDays=isCalendarLeave(type);
  const span=valid?countLeaveDays(type,a,b,leaveFormData?.nonWorkingDates||[]):0;
  $('#leaveDays').max=span>0?span:'';
  $('#leaveDays').value=valid?leaveDaysForPortion(span,portion):'';
  $('#leaveDayHint').textContent=invalidRange?'':leaveCalendarLoading?'Checking company public holidays...':leaveCalendarError|| (calendarDays?'Automatically calculated: calendar days, including weekends and company public holidays.':valid&&span===0?'No working days in the selected dates. Leave cannot be applied.':'Automatically calculated: Monday–Friday only, excluding company public holidays.');
  if(leaveCalendarLoading||leaveCalendarError){$('#leaveDays').value='';$('#leaveLevel').value=''}
  refreshLeaveBalance();
}
async function refreshLeaveCalendar(){
  if(!leaveFormData||leaveSaving)return;
  const form=leaveFormData,seq=++leaveCalendarSeq;
  leaveCalendarLoading=true;leaveCalendarError='';updateLeaveDays();
  try{
    const result=await api('/api/leave/calendar',{cache:'no-store'});
    if(seq!==leaveCalendarSeq||form!==leaveFormData)return;
    if(!Array.isArray(result.nonWorkingDates))throw Error('Calendar data is unavailable.');
    form.nonWorkingDates=result.nonWorkingDates;
  }catch(e){
    if(seq===leaveCalendarSeq&&form===leaveFormData)leaveCalendarError='Unable to verify company calendar. Change the date or refresh to retry.';
  }finally{
    if(seq===leaveCalendarSeq&&form===leaveFormData){leaveCalendarLoading=false;updateLeaveDays()}
  }
}
function updateLeaveDocument(){
  const noBF=isUnpaidLeaveType($('#leaveType').value)||isAdvanceLeaveType($('#leaveType').value);
  if(noBF)$('#leaveBroughtForward').value='N';
  $('#leaveBroughtForward').disabled=noBF;
  const required=!!leaveFormData?.types.find(t=>t.name===$('#leaveType').value)?.documentRequired;
  $('#leaveDocumentStar').classList.toggle('hidden',!required);
  $('#leaveAttachment1').required=required;
  updateLeaveDays();
}
async function loadLeaveForm(){
  if(leaveSaving||!currentUser?.canUseLeave)return;
  const seq=++leaveLoadSeq;
  leaveFormData=null;leaveBalanceData=null;leaveBalanceLoading=false;leaveBalanceError='';++leaveBalanceSeq;
  ++leaveCalendarSeq;leaveCalendarLoading=false;leaveCalendarError='';
  $('#leaveForm').reset();
  syncLeaveDateButtons();
  $('#leaveEndDateHint').textContent='';
  $('#leaveSave').disabled=true;
  $('#leaveMessage').textContent='Loading...';
  try{
    const result=await api('/api/leave/form');
    if(seq!==leaveLoadSeq||$('#leaveView').classList.contains('hidden'))return;
    leaveFormData=result;
    $('#leaveStaff').value=result.staffName;
    $('#leaveDepartment').value=result.department;
    $('#leaveType').innerHTML='<option value="">Select Leave Type</option>';
    renderLeaveTypeOptions();
    $('#leaveStart').value=$('#leaveEnd').value=todayMY();
    updateLeaveDays();updateLeaveDocument();
    showLeaveBalance();
    $('#leaveMessage').textContent=result.readOnly?'Preview is read-only.':'';
  }catch(e){if(seq===leaveLoadSeq)$('#leaveMessage').textContent=e.message}
}
async function readLeaveAttachment(file){
  if(!file)return null;
  if(!['application/pdf','image/jpeg','image/png'].includes(file.type)||file.size>3*1024*1024)throw Error('Attachments must be PDF, JPEG or PNG, maximum 3 MB each.');
  return await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(Error('Unable to read attachment.'));reader.readAsDataURL(file)});
}
async function submitLeave(e){
  e.preventDefault();
  if(leaveSaving||leaveCalendarLoading||leaveCalendarError||!leaveFormData||!currentUser?.canUseLeave||currentUser?.preview||leaveFormData.readOnly)return;
  const start=$('#leaveStart').value,end=$('#leaveEnd').value;
  if(!start||!end||end<start){
    updateLeaveDays();return;
  }
  leaveSaving=true;$('#leaveSave').disabled=true;$('#leaveCancel').disabled=true;
  $('#leaveMessage').textContent='Saving...';
  try{
    const body={requestId:leaveFormData.requestId,type:$('#leaveType').value,start:$('#leaveStart').value,end:$('#leaveEnd').value,portion:$('#leavePortion').value,days:Number($('#leaveDays').value),broughtForward:$('#leaveBroughtForward').value,reason:$('#leaveReason').value,attachments:[]};
    body.attachments=await Promise.all([readLeaveAttachment($('#leaveAttachment1').files[0]),readLeaveAttachment($('#leaveAttachment2').files[0])]);
    const result=await api('/api/leave/submit',{method:'POST',body:JSON.stringify(body)});
    leaveFormData=null;
    $('#leaveForm').reset();
    $('#leaveMessage').textContent='Leave saved successfully. Reference: '+result.id+' (Pending)';
    toast('Leave saved successfully');
    setView('report');
  }catch(e){$('#leaveMessage').textContent=e.message;toast(e.message,'error')}
  finally{leaveSaving=false;$('#leaveCancel').disabled=false;showLeaveBalance()}
}
function isMobile(){return window.matchMedia('(max-width:760px)').matches}
function applySavedSidebarState(){
  if(isMobile()){document.body.classList.remove('sidebar-collapsed');return}
  const collapsed=localStorage.getItem('tbhhr-sidebar-collapsed')==='1';
  document.body.classList.toggle('sidebar-collapsed',collapsed);
}
function toggleMenu(){
  if(isMobile()){
    const open=$('#sidebar').classList.toggle('open');
    $('#scrim').classList.toggle('hidden',!open);
    return;
  }
  const collapsed=!document.body.classList.contains('sidebar-collapsed');
  document.body.classList.toggle('sidebar-collapsed',collapsed);
  localStorage.setItem('tbhhr-sidebar-collapsed',collapsed?'1':'0');
}
function closeMenu(){if(isMobile()){$('#sidebar').classList.remove('open');$('#scrim').classList.add('hidden')}}

function syncReportDate(date){
  const value=String(date||todayMY());
  $('#dateInput').value=value;
  $('#detailDateInput').value=value;
  return value;
}
function showReportLoading(panel){
  $('#todayCards').classList.toggle('hidden',panel!=='today');
  $('#reportTableBlock').classList.toggle('hidden',panel==='today');
  $('#reportPanelTitle').textContent=panel==='today'?'Today':'Working Hours';
  $('#resultMeta').textContent='Loading...';
  $('#todayCards').innerHTML='<div class="empty-card-state">Loading...</div>';
  $('#reportRows').innerHTML='<tr><td colspan="13" class="empty-cell">Loading...</td></tr>';
  workingDetailRows=[];
}
async function loadReport(sourceDate){
  const request=++reportRequestSeq;
  const panel=reportPanel;
  const detailOpen=!$('#reportDataLayer').classList.contains('hidden');
  const requested=typeof sourceDate==='string'?sourceDate:(detailOpen?$('#detailDateInput').value:$('#dateInput').value);
  // Today is always Malaysia today. Working Hours retains its independent selected date.
  const date=panel==='today'?todayMY():syncReportDate(requested||todayMY());
  if(data?.date!==date){
    data=null;
    reportData={workingHours:[]};
    if(panel==='today'||panel==='working')showReportLoading(panel);
  }else if(panel==='today'||panel==='working'){
    renderReport();
  }
  try{
    const [daily,detail]=await Promise.all([
      api(`/api/attendance/daily?date=${encodeURIComponent(date)}`),
      api(`/api/report/day?date=${encodeURIComponent(date)}`)
    ]);
    if(request!==reportRequestSeq)return;
    if(panel==='today'&&date!==todayMY()){refreshTodayDate();return;}
    data=daily;
    reportData=detail;
    renderReport();
  }catch(e){
    if(request!==reportRequestSeq)return;
    if(!data&&(panel==='today'||panel==='working')){
      $('#resultMeta').textContent='Unable to load report';
      $('#todayCards').innerHTML='<div class="empty-card-state">Unable to load report.</div>';
      $('#reportRows').innerHTML='<tr><td colspan="13" class="empty-cell">Unable to load report.</td></tr>';
    }
    toast(e.message,'error');
  }
}
function showReportMenu(){
  ++otReportSeq;otResetDetail();
  reportRequestSeq++;
  closeWorkingDetails();
  reportPanel='';
  refreshTodayDate();
  closeReportFilter();
  document.querySelectorAll('[data-report-panel]').forEach(b=>b.classList.remove('active'));
  $('#reportDataLayer').classList.add('hidden');
  $('#reportMenuLayer').classList.remove('hidden');
  $('#headerTitle').textContent='Report';
}
function setReportPanel(panel){
  ++otReportSeq;otResetDetail();
  if(panel==='otsubmission'&&!currentUser?.canUseOT){showReportMenu();return}
  if(panel==='claim'&&!canOpenClaimFoundation()){showReportMenu();return}
  if(isLeaveReport(panel)&&!currentUser?.canUseLeave){showReportMenu();return}
  reportRequestSeq++;
  closeWorkingDetails();
  reportPanel=panel;
  closeReportFilter();
  document.querySelectorAll('[data-report-panel]').forEach(b=>b.classList.toggle('active',b.dataset.reportPanel===panel));
  $('#reportMenuLayer').classList.add('hidden');
  $('#reportDataLayer').classList.remove('hidden');
  $('#reportDataLayer').dataset.panel=panel;
  const title=panel==='claim'?'Claim':panel==='otsubmission'?'OT Submission':panel==='leavehistory'?'Leave':panel==='leaveentitlement'?'Entitlement':panel==='attendance'?'Attendance':panel==='working'?'Working Hours':'Today';
  $('#reportDetailSectionLabel').textContent=isLeaveReport(panel)?'Leave':'Human Resource';
  $('#reportDetailPageTitle').textContent=title;
  $('#headerTitle').textContent=title;
  $('#reportDetailActions').classList.toggle('hidden',panel==='today');
  $('#attendanceDetail').classList.toggle('hidden',panel!=='attendance');
  $('#reportDetail').classList.toggle('hidden',panel==='attendance'||panel==='otsubmission'||panel==='claim'||isLeaveReport(panel));
  $('#claimReportDetail').classList.toggle('hidden',panel!=='claim');
  $('#otReportDetail').classList.toggle('hidden',panel!=='otsubmission');
  $('#leaveReportDetail').classList.toggle('hidden',!isLeaveReport(panel));
  if(panel==='claim'){$('#reportDetailActions').classList.add('hidden');claimLoadReport();return}
  if(panel==='otsubmission'){$('#reportDetailActions').classList.add('hidden');otOpenReport();return}
  if(isLeaveReport(panel)){
    $('#reportDetailActions').classList.add('hidden');
    openLeaveReport(panel);return;
  }
  if(panel==='attendance'){
    $('#reportDetailActions').classList.add('hidden');
    $('#attendanceMonth').max=todayMY().slice(0,7);
    $('#attendanceMonth').value=todayMY().slice(0,7);
    $('#attendanceStaff').innerHTML='';
    loadMonthlyAttendance();return;
  }
  $('#search').placeholder='Search staff / department';
  if(panel==='today'){
    const date=refreshTodayDate();
    loadReport(date);
    return;
  }
  loadReport($('#dateInput').value||todayMY());
}
function isLeaveReport(panel){return panel==='leavehistory'||panel==='leaveentitlement'}
let leaveReportData=null,leaveReportPage=0,leaveReportSort='',leaveReportDir='asc';
const leaveHistoryColumns=[['name','Staff Name'],['department','Department'],['created','Date Applied'],['type','Leave Type'],['start','Start Date'],['end','End Date'],['days','Day'],['portion','Full/Half Day'],['bf','BF'],['status','Status']];
const leaveEntColumns=[['name','Staff Name'],['department','Department'],['type','Leave Type'],['entitlement','Entitlement'],['bf','BF'],['approved','Approved'],['pending','Pending'],['available','Available'],['bfAvailable','BF Available']];
function leaveReportValue(r,k,ent){
  if(ent&&k==='approved')return r.approved+r.bfApproved;
  if(ent&&k==='pending')return r.pending+r.bfPending;
  if(ent&&k==='status')return r.configured?'Set':r.missing?'Not Set':'Check';
  return r[k];
}
function filterLeaveReportRows(rows,dept,staff,type,status,search,ent){
  return rows.filter(r=>(!dept||r.department===dept)&&(!staff||r.staffId===staff)&&(!type||r.type===type)&&(!status||leaveReportValue(r,'status',ent)===status)&&(!search||[r.name,r.staffId,r.department,r.type].join(' ').toLowerCase().includes(search)));
}
function sortLeaveReportRows(rows,key,dir,ent){
  return rows.slice().sort((a,b)=>{
    const x=leaveReportValue(a,key,ent),y=leaveReportValue(b,key,ent),missing=v=>v==null||v==='';
    if(missing(x)||missing(y))return missing(x)===missing(y)?0:missing(x)?1:-1;
    const result=typeof x==='number'&&typeof y==='number'?x-y:String(x).localeCompare(String(y),undefined,{numeric:true,sensitivity:'base'});
    return dir==='desc'?-result:result;
  });
}
function leaveReportSelect(id,options,placeholder){
  const el=$('#'+id),old=el.value;
  el.innerHTML='<option value="">'+esc(placeholder)+'</option>'+options.map(([v,l])=>'<option value="'+esc(v)+'">'+esc(l)+'</option>').join('');
  el.value=options.some(x=>x[0]===old)?old:'';
}
function updateLeaveReportStaff(){
  const dept=$('#leaveReportDept').value;
  const staff=(leaveReportData?.staff||[]).filter(s=>!dept||s.department===dept).slice().sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}));
  leaveReportSelect('leaveReportStaff',staff.map(s=>[s.staffId,s.name+' · '+s.staffId]),'All Staff');
}
function renderLeaveReport(){
  if(!isLeaveReport(reportPanel))return;
  const ent=reportPanel==='leaveentitlement',cols=ent?leaveEntColumns:leaveHistoryColumns;
  const dept=$('#leaveReportDept').value,staff=$('#leaveReportStaff').value,type=$('#leaveReportType').value,status=ent?'':$('#leaveReportStatus').value,search=$('#leaveReportSearch').value.trim().toLowerCase();
  const rows=sortLeaveReportRows(filterLeaveReportRows(leaveReportData?.items||[],dept,staff,type,status,search,ent),leaveReportSort,leaveReportDir,ent);
  const pages=Math.max(1,Math.ceil(rows.length/10));leaveReportPage=Math.max(0,Math.min(leaveReportPage,pages-1));
  $('#leaveReportHead').innerHTML='<tr>'+cols.map(([key,label])=>'<th aria-sort="'+(key===leaveReportSort?(leaveReportDir==='asc'?'ascending':'descending'):'none')+'"><button type="button" class="hr-sort-btn" data-leave-report-sort="'+key+'">'+esc(label)+'<span aria-hidden="true">'+(key===leaveReportSort?(leaveReportDir==='asc'?'↑':'↓'):'↕')+'</span></button></th>').join('')+'</tr>';
  const dateLabel=v=>v&&/^\d{4}-\d{2}-\d{2}$/.test(v)?v.split('-').reverse().join('/'):v;
  $('#leaveReportRows').innerHTML=rows.slice(leaveReportPage*10,leaveReportPage*10+10).map(r=>'<tr>'+cols.map(([k])=>{
    const v=leaveReportValue(r,k,ent);
    if(k==='name')return '<td><strong>'+esc(r.name)+'</strong><small>'+esc(r.staffId)+'</small></td>';
    if(k==='status')return '<td><span class="leave-report-status '+(['Approved','Set'].includes(v)?'good':['Rejected','Cancelled','Check'].includes(v)?'bad':'warn')+'"'+(ent&&r.issue?' title="'+esc(r.issue)+'"':'')+'>'+esc(v)+'</span></td>';
    if(['created','start','end'].includes(k))return '<td>'+esc(dateLabel(v)||'—')+'</td>';
    return '<td'+(typeof v==='number'&&v<0?' class="leave-negative"':'')+'>'+esc(v??'—')+'</td>';
  }).join('')+'</tr>').join('')||'<tr><td colspan="'+cols.length+'" class="empty-cell">No records</td></tr>';
  $('#leaveReportPage').textContent='Page '+(leaveReportPage+1)+' / '+pages+' · '+rows.length+' records';
  $('#leaveReportPrev').disabled=leaveReportPage===0;$('#leaveReportNext').disabled=leaveReportPage>=pages-1;
  $('#leaveReportMeta').textContent=ent?'Read-only annual and brought-forward balances · '+rows.length+' records':rows.length+' leave applications';
}
async function loadLeaveReport(){
  const panel=reportPanel;if(!isLeaveReport(panel)||!currentUser?.canUseLeave)return;
  const seq=++reportRequestSeq,year=$('#leaveReportYear').value;
  leaveReportData=null;leaveReportPage=0;renderLeaveReport();$('#leaveReportMeta').textContent='Loading...';
  try{
    const route=panel==='leavehistory'?'leave':'entitlement';
    const data=await api('/api/report/'+route+'?year='+encodeURIComponent(year));
    if(seq!==reportRequestSeq||reportPanel!==panel)return;
    leaveReportData=data;
    leaveReportSelect('leaveReportDept',[...new Set(data.staff.map(s=>s.department).filter(Boolean))].sort().map(x=>[x,x]),'All Departments');
    updateLeaveReportStaff();
    leaveReportSelect('leaveReportType',[...new Set(data.items.map(r=>r.type).filter(Boolean))].map(x=>[x,x]),'All Leave Types');
    leaveReportSelect('leaveReportStatus',[...new Set(data.items.map(r=>r.status).filter(Boolean))].sort().map(x=>[x,x]),'All Statuses');
    renderLeaveReport();
  }catch(e){if(seq===reportRequestSeq&&reportPanel===panel){$('#leaveReportMeta').textContent=e.message;$('#leaveReportRows').innerHTML='<tr><td colspan="'+(panel==='leaveentitlement'?leaveEntColumns.length:leaveHistoryColumns.length)+'" class="empty-cell">Unable to load report</td></tr>'}}
}
function openLeaveReport(panel){
  const ent=panel==='leaveentitlement';
  $('#leaveReportTitle').textContent=ent?'Entitlement':'Leave';
  $('#leaveReportStatusFilter').classList.toggle('hidden',ent);
  $('#leaveReportYear').value=todayMY().slice(0,4);
  for(const id of ['leaveReportDept','leaveReportStaff','leaveReportType','leaveReportStatus','leaveReportSearch'])$('#'+id).value='';
  leaveReportSort=ent?'name':'created';leaveReportDir=ent?'asc':'desc';
  loadLeaveReport();
}
function reportPanelState(){
  return reportTableState[reportPanel]||{sortKey:'',sortDir:'',filters:{}};
}
function reportColumnValue(row,key){
  if(key==='location'){
    const loc=row.location;
    return loc?`${loc.latitude}, ${loc.longitude} ±${Math.round(Number(loc.accuracy)||0)}m`:'';
  }
  if(key==='name')return String(row.name||'').trim();
  if(reportPanel==='staff'&&key==='status'){
    const status=String(row.status||'').trim().toLowerCase();
    if(status==='active')return 'Active';
    if(status==='inactive')return 'Inactive';
  }
  return row[key]??'';
}
function reportSortToken(value,key){
  const s=String(value??'').trim();
  if(reportPanel==='attendance'&&key==='durationMinutes')return value==null||value===''?-1:Number(value);
  if(key==='date'){
    let m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if(m)return Number(`${m[3]}${m[2].padStart(2,'0')}${m[1].padStart(2,'0')}`);
    m=s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if(m)return Number(`${m[1]}${m[2]}${m[3]}`);
  }
  const tm=s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?$/i);
  if(tm){
    let h=Number(tm[1]),mins=Number(tm[2]);
    const ap=String(tm[3]||'').toUpperCase();
    if(ap){if(h===12)h=0;if(ap==='PM')h+=12}
    return h*60+mins;
  }
  const n=Number(s.replace(/[^0-9.-]/g,''));
  if(s&&Number.isFinite(n)&&/^[\s$RMrm0-9.,:+-]+$/.test(s))return n;
  return s.toLowerCase();
}
function reportFilterMatches(row,key,value){
  const selected=String(value||'');
  const actual=String(reportColumnValue(row,key)??'').trim();
  if(!selected)return true;
  if(selected==='__BLANK__')return !actual;
  return actual===selected;
}
function applyReportTableState(rows){
  const state=reportPanelState();
  let out=rows.filter(row=>Object.entries(state.filters||{}).every(([key,value])=>reportFilterMatches(row,key,value)));
  if(state.sortKey&&state.sortDir){
    const key=state.sortKey,dir=state.sortDir==='desc'?-1:1;
    out=out.map((row,index)=>({row,index})).sort((a,b)=>{
      const av=reportSortToken(reportColumnValue(a.row,key),key);
      const bv=reportSortToken(reportColumnValue(b.row,key),key);
      let cmp=0;
      if(typeof av==='number'&&typeof bv==='number')cmp=av-bv;
      else cmp=String(av).localeCompare(String(bv),undefined,{numeric:true,sensitivity:'base'});
      return (cmp||a.index-b.index)*dir;
    }).map(x=>x.row);
  }
  return out;
}
function reportHeader(columns){
  const state=reportPanelState();
  const filterSvg='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4h14l-5.4 6.1v4.5L8.5 16v-5.9L3 4Z"></path></svg>';
  return '<tr>'+columns.map(col=>{
    const filtered=!!String(state.filters?.[col.key]||'').trim();
    return `<th><div class="report-th-inner"><button type="button" class="report-sort-label" data-report-sort="${esc(col.key)}" aria-label="Sort ${esc(col.label)}" title="Click to sort">${esc(col.label)}</button><span class="report-th-actions"><button type="button" class="report-th-btn report-filter-btn${filtered?' active':''}" data-report-filter="${esc(col.key)}" data-report-label="${esc(col.label)}" aria-label="Filter ${esc(col.label)}" title="Filter ${esc(col.label)}">${filterSvg}</button></span></div></th>`;
  }).join('')+'</tr>';
}
function cycleReportSort(key){
  const state=reportPanelState();
  if(state.sortKey!==key){state.sortKey=key;state.sortDir='asc'}
  else if(state.sortDir==='asc')state.sortDir='desc';
  else{state.sortKey='';state.sortDir=''}
  closeReportFilter();
  renderActiveTable();
}
function renderActiveTable(){
  if(reportPanel==='staff')renderStaff();
  else if(reportPanel==='attendance')renderMonthlyAttendance();
  else renderReport();
}
function reportFilterSourceRows(panel){
  if(panel==='attendance')return attendanceData.rows||[];
  const q=(panel==='staff'?$('#staffSearch').value:$('#search').value).trim().toLowerCase();
  if(panel==='working'){
    return (reportData.workingHours||[]).filter(x=>!q||`${x.staffCode} ${x.name} ${x.department} ${x.otApproval}`.toLowerCase().includes(q));
  }
  if(panel==='staff'){
    return (staffData||[]).filter(x=>!q||`${x.staffCode} ${x.name} ${x.email||''} ${x.department} ${x.position} ${x.reportingToName||''} ${x.permission} ${x.status} ${x.joinDate}`.toLowerCase().includes(q));
  }
  return [];
}
function reportFilterOptions(key){
  const state=reportPanelState();
  let rows=reportFilterSourceRows(reportPanel);
  rows=rows.filter(row=>Object.entries(state.filters||{}).every(([filterKey,value])=>filterKey===key||reportFilterMatches(row,filterKey,value)));
  const seen=new Map();
  if(reportPanel==='staff'&&key==='status'){
    seen.set('active',{value:'Active',label:'Active'});
    seen.set('inactive',{value:'Inactive',label:'Inactive'});
  }
  for(const row of rows){
    const raw=String(reportColumnValue(row,key)??'').trim();
    const value=raw||'__BLANK__';
    const identity=value.toLowerCase();
    if(!seen.has(identity))seen.set(identity,{value,label:raw||'(Blank)'});
  }
  const options=[...seen.values()].sort((a,b)=>a.label.localeCompare(b.label,undefined,{numeric:true,sensitivity:'base'}));
  const selected=String(state.filters?.[key]||'');
  if(selected&&!options.some(x=>x.value===selected)){
    options.unshift({value:selected,label:selected==='__BLANK__'?'(Blank)':selected});
  }
  return options;
}
function openReportFilter(button,key,label){
  const pop=$('#reportFilterPopover'),select=$('#reportFilterSelect');
  if(!pop||!select)return;
  const state=reportPanelState();
  pop.dataset.key=key;
  pop.dataset.panel=reportPanel;
  $('#reportFilterLabel').textContent='Filter '+label;
  select.innerHTML='';
  const all=document.createElement('option');
  all.value='';
  all.textContent='All';
  select.appendChild(all);
  for(const item of reportFilterOptions(key)){
    const option=document.createElement('option');
    option.value=item.value;
    option.textContent=item.label;
    select.appendChild(option);
  }
  select.value=state.filters?.[key]||'';
  pop.classList.remove('hidden');
  const r=button.getBoundingClientRect();
  const width=Math.min(300,window.innerWidth-24);
  pop.style.width=width+'px';
  const left=Math.max(12,Math.min(window.innerWidth-width-12,r.right-width));
  pop.style.left=left+'px';
  pop.style.top=Math.min(window.innerHeight-135,r.bottom+8)+'px';
  setTimeout(()=>select.focus(),0);
}
function closeReportFilter(){
  const pop=$('#reportFilterPopover');
  if(pop)pop.classList.add('hidden');
}
function applyReportFilterSelection(){
  const pop=$('#reportFilterPopover'),select=$('#reportFilterSelect');
  if(!pop||!select)return;
  const panel=pop.dataset.panel,key=pop.dataset.key;
  const state=reportTableState[panel];
  if(!state||!key)return closeReportFilter();
  const value=select.value;
  if(value)state.filters[key]=value;
  else delete state.filters[key];
  closeReportFilter();
  renderActiveTable();
}
let reportingOptions=[];
async function loadStaffList(){
  try{
    const result=await api('/api/staff-list');
    staffData=Array.isArray(result.items)?result.items:[];
    reportingOptions=Array.isArray(result.reportingOptions)?result.reportingOptions:[];
    reportPanel='staff';
    $('#addStaffBtn').classList.toggle('hidden',!canEditStaffClient());
    renderStaff();
  }catch(e){toast(e.message,'error')}
}
function renderStaff(){
  reportPanel='staff';
  const q=$('#staffSearch').value.trim().toLowerCase();
  const columns=[
    {key:'name',label:'Staff Name'},
    {key:'email',label:'Email'},
    {key:'department',label:'Department'},
    {key:'position',label:'Position'},
    {key:'reportingToName',label:'Reporting To'},
    {key:'permission',label:'Permission'},
    {key:'status',label:'Status'},
    {key:'joinDate',label:'Join Date'}
  ];
  let rows=(staffData||[]).filter(x=>!q||`${x.staffCode} ${x.name} ${x.email||''} ${x.department} ${x.position} ${x.reportingToName||''} ${x.permission} ${x.status} ${x.joinDate}`.toLowerCase().includes(q));
  rows=applyReportTableState(rows);
  $('#staffMeta').textContent=`${rows.length} staff records`;
  $('#staffHead').innerHTML=reportHeader(columns);
  $('#staffRows').innerHTML=rows.map(x=>`<tr class="staff-edit-row" data-staff-edit="${esc(x.staffCode)}" tabindex="0" title="Open staff details"><td><strong>${esc(x.name||'—')}</strong></td><td>${esc(x.email||'—')}</td><td>${esc(x.department||'—')}</td><td>${esc(x.position||'—')}</td><td>${esc(x.reportingToName||'—')}</td><td>${esc(x.permission||'—')}</td><td><span class="staff-status ${esc(String(x.status||'').toLowerCase())}">${esc(x.status||'—')}</span></td><td>${esc(x.joinDate||'—')}</td></tr>`).join('');
  if(!$('#staffRows').innerHTML)$('#staffRows').innerHTML='<tr><td colspan="8" class="empty-cell">No staff records</td></tr>';
}
function canEditStaffClient(item){
  // UI visibility follows the selected staff role, not the preview safety lock.
  return String(currentUser?.permission||'').trim().toUpperCase()==='TOP';
}
function canWriteStaffClient(){
  return canEditStaffClient()&&!currentUser?.preview;
}
function setStaffEditorEnabled(enabled){
  ['staffEditName','staffEditGender','staffEditDepartment','staffEditPosition','staffEditReportingTo','staffEditPermission','staffEditStatus','staffEditJoinDate'].forEach(id=>{
    const el=$('#'+id);
    el.disabled=!enabled;
    el.classList.toggle('readonly',!enabled);
  });
  $('#saveStaffEditBtn').classList.toggle('hidden',!enabled);
  $('#saveStaffEditBtn').disabled=!!currentUser?.preview;
  $('#saveStaffEditBtn').title=currentUser?.preview?'Preview is read-only.':'';
  $('#staffEditReadonlyNote').textContent=currentUser?.preview&&enabled?'Preview only — changes cannot be saved.':'You can view this staff record, but your role cannot edit it.';
  $('#staffEditReadonlyNote').classList.toggle('hidden',enabled&&!currentUser?.preview);
}
function setReportingOptions(item={}){
  const select=$('#staffEditReportingTo'),selected=String(item.reportingTo||'');
  const options=reportingOptions.filter(x=>String(x.staffCode)!==String(item.staffCode||''));
  if(selected&&!options.some(x=>String(x.staffCode)===selected))options.push({staffCode:selected,name:item.reportingToName||selected});
  options.sort((a,b)=>String(a.name).localeCompare(String(b.name)));
  select.innerHTML='<option value="">Not Assigned</option>'+options.map(x=>`<option value="${esc(x.staffCode)}">${esc(x.name)} (${esc(x.staffCode)})</option>`).join('');
  select.value=selected;
}
function openStaffEditor(staffCode){
  const item=(staffData||[]).find(x=>String(x.staffCode||'')===String(staffCode||''));
  if(!item)return;
  staffEditMode='edit';
  staffEditCurrent={...item};
  $('#staffEditTitle').textContent='Edit Staff';
  $('#staffEditCode').readOnly=true;
  $('#staffEditCode').classList.add('readonly');
  $('#staffEditCode').value=item.staffCode||'';
  $('#staffEditName').value=item.name||'';
  $('#staffEditGender').value=String(item.gender||'').trim().toUpperCase();
  $('#staffEditDepartment').value=item.department||'';
  $('#staffEditPosition').value=item.position||'';
  setReportingOptions(item);
  $('#staffEditPermission').value=String(item.permission||'STAFF').toUpperCase();
  const status=$('#staffEditStatus');
  const currentStatus=String(item.status||'Active').trim()||'Active';
  if(!Array.from(status.options).some(x=>x.value===currentStatus)){
    status.add(new Option(currentStatus,currentStatus));
  }
  status.value=currentStatus;
  $('#staffEditJoinDate').value=item.joinDate||'';
  $('#staffEditMeta').textContent=(item.name||item.staffCode||'Staff')+' · '+(item.department||'');
  setStaffEditorEnabled(canEditStaffClient(item));
  $('#staffEditModal').classList.remove('hidden');
}
function openAddStaff(){
  if(!canEditStaffClient()){
    toast('Only TOP staff can add a new staff record.','error');
    return;
  }
  staffEditMode='add';
  staffEditCurrent={};
  $('#staffEditTitle').textContent='Add Staff';
  $('#staffEditMeta').textContent='Create a new staff record';
  $('#staffEditCode').readOnly=false;
  $('#staffEditCode').classList.remove('readonly');
  $('#staffEditCode').value='';
  $('#staffEditName').value='';
  $('#staffEditGender').value='';
  $('#staffEditDepartment').value='';
  $('#staffEditPosition').value='';
  setReportingOptions();
  $('#staffEditPermission').value='STAFF';
  $('#staffEditStatus').value='Active';
  $('#staffEditJoinDate').value='';
  setStaffEditorEnabled(true);
  $('#staffEditModal').classList.remove('hidden');
}
function closeStaffEditor(){
  staffEditCurrent=null;
  $('#staffEditModal').classList.add('hidden');
}
async function saveStaffEditor(){
  if(!canWriteStaffClient()){toast('Staff editing is not allowed in this view.','error');return}
  if(!staffEditCurrent)return;
  const button=$('#saveStaffEditBtn');
  const payload={
    staffCode:$('#staffEditCode').value.trim(),
    name:$('#staffEditName').value.trim(),
    gender:$('#staffEditGender').value,
    department:$('#staffEditDepartment').value.trim(),
    position:$('#staffEditPosition').value.trim(),
    reportingTo:$('#staffEditReportingTo').value,
    permission:$('#staffEditPermission').value,
    status:$('#staffEditStatus').value,
    joinDate:$('#staffEditJoinDate').value.trim()
  };
  if(!payload.staffCode){toast('Staff ID is required.','error');return}
  if(!payload.name){toast('Staff Name is required.','error');return}
  if(!payload.department){toast('Department is required.','error');return}
  if(!payload.position){toast('Position is required.','error');return}
  if(!payload.permission){toast('Permission is required.','error');return}
  if(!payload.status){toast('Status is required.','error');return}
  if(!payload.joinDate){toast('Join Date is required.','error');return}
  if(staffEditMode==='add'){
    const duplicate=(staffData||[]).some(x=>String(x.staffCode||'').trim().toLowerCase()===payload.staffCode.toLowerCase());
    if(duplicate){toast('Staff ID already exists. Please use a different Staff ID.','error');return}
  }
  try{
    button.disabled=true;
    const endpoint=staffEditMode==='add'?'/api/staff-list/create':'/api/staff-list/update';
    const result=await api(endpoint,{method:'POST',body:JSON.stringify(payload)});
    const index=staffData.findIndex(x=>String(x.staffCode||'')===String(payload.staffCode));
    if(staffEditMode==='add'){
      staffData.push(result.item||payload);
      staffData.sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),undefined,{numeric:true,sensitivity:'base'}));
    }else if(index>=0){
      staffData[index]={...staffData[index],...(result.item||payload)};
    }
    closeStaffEditor();
    renderStaff();
    $('#addStaffBtn').classList.toggle('hidden',!canEditStaffClient());
    toast(staffEditMode==='add'?'Staff record added':'Staff record updated');
  }catch(e){toast(e.message,'error')}
  finally{button.disabled=false}
}

function renderReport(){
  if(!data||!['today','working'].includes(reportPanel))return;
  const expectedDate=reportPanel==='today'?todayMY():$('#detailDateInput').value;
  if(data.date!==expectedDate)return;
  const q=$('#search').value.trim().toLowerCase();
  const meta=[data.date,data.dayType,data.holiday].filter(Boolean).join(' · ');
  $('#todayCards').classList.toggle('hidden',reportPanel!=='today');
  $('#reportTableBlock').classList.toggle('hidden',reportPanel==='today');

  if(reportPanel==='today'){
    const cards=(data.currentWorkingItems||data.items||[])
      .map(x=>{
        if(x.currentStatus)return x;
        if(x.clockOut)return null;
        if(x.lunchIn)return {...x,currentStatus:'Back from Lunch',currentStatusTime:x.lunchIn};
        if(x.lunchOut)return {...x,currentStatus:'Lunch Time',currentStatusTime:x.lunchOut};
        if(x.clockIn)return {...x,currentStatus:'In Time',currentStatusTime:x.clockIn};
        return null;
      })
      .filter(Boolean)
      .filter(x=>!q||`${x.staffCode} ${x.name} ${x.department}`.toLowerCase().includes(q));
    $('#reportPanelTitle').textContent='Today';
    $('#resultMeta').textContent=`${cards.length} staff currently working${meta?' · '+meta:''}`;
    $('#todayCards').innerHTML=cards.map(x=>`
      <article class="today-staff-card">
        <div class="today-avatar">${esc(initials(x.name))}</div>
        <div class="today-card-copy">
          <strong>${esc(x.name)}</strong>
          <span>${esc(x.currentStatus)} <b>${esc(x.currentStatusTime)}</b></span>
        </div>
      </article>`).join('');
    if(!cards.length)$('#todayCards').innerHTML='<div class="empty-card-state">No staff is currently working for this date.</div>';
    return;
  }

  const columns=[
    {key:'date',label:'Date'},
    {key:'name',label:'Staff Name'},
    {key:'department',label:'Department'},
    {key:'shift',label:'Shift'},
    {key:'duration',label:'Duration'},
    {key:'lateResult',label:'Late Result'},
    {key:'clockIn',label:'In'},
    {key:'lunchOut',label:'Lunch Out'},
    {key:'lunchIn',label:'Lunch In'},
    {key:'clockOut',label:'Out'},
    {key:'actualOTHour',label:'Actual OT Hour'},
    {key:'otApprovalHours',label:'OT Approval Hours'},
    {key:'otApproval',label:'OT Approval'}
  ];
  let rows=(reportData.workingHours||[]).filter(x=>!q||`${x.staffCode} ${x.name} ${x.department} ${x.shift} ${x.lateResult} ${x.otApproval}`.toLowerCase().includes(q));
  rows=applyReportTableState(rows);
  $('#reportPanelTitle').textContent='Working Hours';
  $('#resultMeta').textContent=`${rows.length} staff records${meta?' · '+meta:''}`;
  $('#reportHead').innerHTML=reportHeader(columns);
  workingDetailRows=rows;
  $('#reportRows').innerHTML=rows.map((x,index)=>`<tr class="working-hours-row" data-working-detail="${index}" tabindex="0" aria-label="View working hour details for ${esc(x.name)}"><td>${esc(x.date)}</td><td><strong>${esc(x.name)}</strong><small>${esc(x.staffCode)}</small></td><td>${esc(x.department||'—')}</td><td>${esc(x.shift||'Normal')}</td><td>${esc(x.duration||'—')}</td><td>${esc(x.lateResult||'—')}</td><td>${esc(x.clockIn||'—')}</td><td>${esc(x.lunchOut||'—')}</td><td>${esc(x.lunchIn||'—')}</td><td>${esc(x.clockOut||'—')}</td><td>${esc(x.actualOTHour||'—')}</td><td>${esc(x.otApprovalHours||'00:00')}</td><td>${esc(x.otApproval||'—')}</td></tr>`).join('');
  if(!$('#reportRows').innerHTML)$('#reportRows').innerHTML='<tr><td colspan="13" class="empty-cell">No working hour records</td></tr>';
}

let attendanceData={rows:[]},attendanceVisibleRows=[],attendancePhotoUrls=[],attendanceDetailEpoch=0;
function attendanceTime(t){return String(t||'').slice(0,5)}
function attendanceDuration(n){if(n==null||!Number.isFinite(n))return '';const m=Math.round(n);return Math.floor(m/60)+'h '+String(m%60).padStart(2,'0')+'m'}
async function loadMonthlyAttendance(){
  const seq=++reportRequestSeq,month=$('#attendanceMonth').value,staffCode=$('#attendanceStaff').value;
  closeWorkingDetails();
  closeReportFilter();
  reportTableState.attendance={sortKey:'date',sortDir:'asc',filters:{}};
  attendanceData={rows:[]};attendanceVisibleRows=[];
  $('#attendanceHead').innerHTML='';
  $('#attendanceMeta').textContent='Loading...';
  $('#attendanceRows').innerHTML='<tr><td colspan="6" class="empty-cell">Loading...</td></tr>';
  $('#attendanceStaff').disabled=true;
  try{
    const q=new URLSearchParams({month});
    if(staffCode)q.set('staffCode',staffCode);
    const result=await api('/api/attendance/monthly?'+q.toString());
    if(seq!==reportRequestSeq||reportPanel!=='attendance'||$('#attendanceMonth').value!==month)return;
    attendanceData=result;
    $('#attendanceStaff').innerHTML=result.staff.map(s=>'<option value="'+esc(s.staffCode)+'">'+esc(s.name+(String(s.status).toLowerCase()==='inactive'?' (Inactive)':''))+'</option>').join('');
    $('#attendanceStaff').value=result.selectedStaff?.staffCode||'';
    $('#attendanceStaff').disabled=String(currentUser?.permission||'').toUpperCase()==='STAFF'||!result.staff.length;
    renderMonthlyAttendance();
  }catch(e){
    if(seq!==reportRequestSeq||reportPanel!=='attendance')return;
    $('#attendanceMeta').textContent='Unable to load attendance';
    $('#attendanceRows').innerHTML='<tr><td colspan="6" class="empty-cell">'+esc(e.message)+'</td></tr>';
    $('#attendanceStaff').disabled=String(currentUser?.permission||'').toUpperCase()==='STAFF';
  }
}
function renderMonthlyAttendance(){
  if(reportPanel!=='attendance')return;
  const columns=[{key:'date',label:'Date'},{key:'shift',label:'Shift'},{key:'clockIn',label:'In'},{key:'clockOut',label:'Out'},{key:'durationMinutes',label:'Duration'},{key:'status',label:'Status'}];
  const rows=applyReportTableState(attendanceData.rows||[]);
  attendanceVisibleRows=rows;
  $('#attendanceHead').innerHTML=reportHeader(columns);
  $('#attendanceMeta').textContent=rows.length+' daily records';
  $('#attendanceRows').innerHTML=rows.map((x,i)=>{
    const date=x.date.slice(8)+'/'+x.date.slice(5,7)+'/'+x.date.slice(0,4);
    const weekday=new Intl.DateTimeFormat('en-GB',{weekday:'short',timeZone:'UTC'}).format(new Date(x.date+'T00:00:00Z'));
    const statusClass=['Present','Approved Leave'].includes(x.status)?'good':['Late','In Progress','Not Clocked In','Half-day Leave / No Clock'].includes(x.status)?'warn':['Absent','Missing In','Missing Out'].includes(x.status)?'bad':'neutral';
    const out=attendanceTime(x.clockOut)+(x.clockOut&&x.clockOutDate!==date?' +1':'');
    return '<tr class="working-hours-row" data-attendance-row="'+i+'" tabindex="0"><td><strong>'+esc(date)+'</strong><small>'+esc(weekday)+'</small></td><td>'+esc(x.shift||'—')+'</td><td>'+esc(attendanceTime(x.clockIn)||'—')+'</td><td>'+esc(out||'—')+'</td><td>'+esc(attendanceDuration(x.durationMinutes)||'—')+'</td><td><span class="attendance-status '+statusClass+'">'+esc(x.status)+'</span></td></tr>';
  }).join('')||'<tr><td colspan="6" class="empty-cell">No attendance records</td></tr>';
}
function openAttendanceDetails(index){
  const row=attendanceVisibleRows[Number(index)],staff=attendanceData.selectedStaff;
  if(!row||!staff)return;
  closeWorkingDetails();
  $('#workingDetailsTitle').textContent=staff.name;
  $('#workingDetailsMeta').textContent=[row.date,row.shift,row.status,attendanceDuration(row.durationMinutes)].filter(Boolean).join(' · ');
  const detail=(label,value)=>value?'<div class="attendance-event-meta"><strong>'+esc(label)+':</strong> '+esc(value)+'</div>':'';
  $('#workingDetailsEvents').innerHTML=(row.leave?'<div class="attendance-event-meta">'+esc('Approved leave: '+row.leave)+'</div>':'')+(row.events.map((event,i)=>'<article class="attendance-event"><div class="working-detail-event"><span class="working-detail-date">'+esc(workingDetailDate(event.date))+'</span><span class="working-detail-type">'+esc(event.type)+'</span><strong>'+esc(event.time)+'</strong></div>'+detail('Location',event.location)+detail('Remarks',event.remarks)+detail('Adjustment',event.adjustment)+detail('Approval',event.approval)+detail('Approval By',event.approvalBy)+(event.photo?'<button type="button" class="btn outline attendance-photo-button" data-attendance-photo="'+i+'">View Photo</button>':'')+'</article>').join('')||'<div class="working-detail-empty">No clock events.</div>');
  bindClockEvidencePhotos(row.events,staff.staffCode,'attendance');
  $('#workingDetailsModal').classList.remove('hidden');
}
function bindClockEvidencePhotos(events,staffCode,panel){
  const epoch=attendanceDetailEpoch,identity=currentUser,preview=previewEmail;
  const isCurrent=()=>epoch===attendanceDetailEpoch&&reportPanel===panel&&currentUser===identity&&previewEmail===preview;
  $('#workingDetailsEvents').querySelectorAll('[data-attendance-photo]').forEach(button=>button.onclick=async()=>{
    const event=events[Number(button.dataset.attendancePhoto)];
    if(!event?.photo||!isCurrent())return;
    button.disabled=true;
    try{
      const q=new URLSearchParams({staffCode,name:event.photo});
      const response=await fetch('/api/attendance/photo?'+q.toString(),{cache:'no-store',headers:preview?{'x-tbh-preview-email':preview}:{}});
      if(!response.ok)throw Error('Photo not available.');
      const blob=await response.blob();
      if(!isCurrent())return;
      const url=URL.createObjectURL(blob);
      attendancePhotoUrls.push(url);
      const image=document.createElement('img');image.src=url;image.alt='Clock photo';image.className='attendance-clock-photo';
      button.replaceWith(image);
    }catch(e){if(isCurrent()){button.disabled=false;toast(e.message,'error')}}
  });
}
function workingDetailDate(value){
  const m=String(value||'').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if(!m)return String(value||'');
  const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return Number(m[1])+' '+months[Number(m[2])-1];
}
function openWorkingDetails(index){
  const x=workingDetailRows[Number(index)];
  if(!x)return;
  closeWorkingDetails();
  $('#workingDetailsTitle').textContent=x.name||'Working Hours Details';
  $('#workingDetailsMeta').textContent=[x.department,x.shift,x.date].filter(Boolean).join(' · ');
  const events=x.events||[];
  $('#workingDetailsEvents').innerHTML=events.map((event,i)=>`
    <article class="attendance-event"><div class="working-detail-event">
      <span class="working-detail-date">${esc(workingDetailDate(event.date))}</span>
      <span class="working-detail-type">${esc(event.type)}</span>
      <strong>${esc(event.time||'—')}</strong>
    </div>${event.photo?'<button type="button" class="btn outline attendance-photo-button" data-attendance-photo="'+i+'">View Photo</button>':'<div class="attendance-event-meta">No clock photo</div>'}</article>`).join('')||'<div class="working-detail-empty">No clock events.</div>';
  bindClockEvidencePhotos(events,x.staffCode,'working');
  $('#workingDetailsModal').classList.remove('hidden');
}
function closeWorkingDetails(){
  attendanceDetailEpoch++;
  attendancePhotoUrls.forEach(url=>URL.revokeObjectURL(url));attendancePhotoUrls=[];
  $('#workingDetailsEvents').innerHTML='';
  $('#workingDetailsModal').classList.add('hidden');
}

let leaveApprovalData=null,leaveApprovalError='',approvalLoadSeq=0,leaveApprovalSelected=null,leaveApprovalSaving=false;
function isOTApprovalTab(tab){return tab==='ot-before'||tab==='ot-after'}
async function loadApprovals(){
  const seq=++approvalLoadSeq,identity=currentUser;
  const clock=!!identity?.canOpenApproval,leave=!!identity?.canOpenLeaveApproval,ot=!!identity?.canOpenOTApproval;
  const allowed=tab=>tab==='claim'?canOpenClaimApprovalFoundation():isOTApprovalTab(tab)?ot:tab==='leave'?leave:clock;
  $$('[data-approval-tab]').forEach(b=>b.classList.toggle('hidden',!allowed(b.dataset.approvalTab)));
  if(!allowed(approvalTab))approvalTab=clock?'late':ot?'ot-before':leave?'leave':'claim';
  otApprovalItems=[];otApprovalError='Loading...';otUpdateApprovalCounts();
  $$('[data-approval-tab]').forEach(b=>b.classList.toggle('active',b.dataset.approvalTab===approvalTab));
  approvalData={late:[],adjustments:[]};leaveApprovalData=null;leaveApprovalError='';claimApprovalItems=[];claimApprovalError='Loading...';$('#claimApprovalCount').textContent='—';
  $('#lateCount').textContent='—';$('#adjustmentCount').textContent='—';$('#leaveApprovalCount').textContent='—';renderApprovals();
  const same=()=>seq===approvalLoadSeq&&identity===currentUser&&!$('#approvalView').classList.contains('hidden');
  await Promise.allSettled([
    canOpenClaimApprovalFoundation()?api('/api/claim/approval').then(data=>{if(!same())return;claimApprovalItems=data.items;claimApprovalError='';$('#claimApprovalCount').textContent=String(data.items.length);if(approvalTab==='claim')renderApprovals()}).catch(e=>{if(!same())return;claimApprovalError=e.message;if(approvalTab==='claim')renderApprovals()}):Promise.resolve(),
    ot?api('/api/ot/approval').then(data=>{if(!same())return;otApprovalItems=data.items;otApprovalError='';otUpdateApprovalCounts();if(isOTApprovalTab(approvalTab))renderApprovals()}).catch(e=>{if(!same())return;otApprovalError=e.message;otUpdateApprovalCounts();if(isOTApprovalTab(approvalTab))renderApprovals()}):Promise.resolve(),
    clock?api('/api/approval-center').then(data=>{if(!same())return;approvalData=data;$('#lateCount').textContent=data.late.length;$('#adjustmentCount').textContent=data.adjustments.length;if(approvalTab==='late'||approvalTab==='adjustment')renderApprovals()}).catch(e=>{if(same())toast(e.message,'error')}):Promise.resolve(),
    leave?api('/api/approval-center/leave').then(data=>{if(!same())return;leaveApprovalData=data;$('#leaveApprovalCount').textContent=data.items.length;if(approvalTab==='leave')renderApprovals()}).catch(e=>{if(!same())return;leaveApprovalError=e.message;if(approvalTab==='leave')renderApprovals()}):Promise.resolve()
  ]);
}
function renderLeaveApprovals(q){
  $('#approvalTitle').textContent='Leave Approval';
  $('#approvalTableHead').innerHTML='<tr><th>Date Applied</th><th>Staff</th><th>Department</th><th>Leave Type</th><th>Start Date</th><th>End Date</th><th>Day</th><th>Leave Reason</th><th>Attachment</th><th>Action</th></tr>';
  const rows=(leaveApprovalData?.items||[]).filter(x=>!q||[x.name,x.staffCode,x.department,x.type,x.reason,x.start,x.end].join(' ').toLowerCase().includes(q));
  const fmt=d=>d?d.split('-').reverse().join('/'):'—';
  const readonly=!!currentUser?.preview||!!leaveApprovalData?.readOnly;
  $('#approvalRows').innerHTML=rows.map(x=>{
    const attachments=x.attachments.map(a=>a.available?'<button type="button" class="btn outline leave-attachment-btn" data-leave-doc="'+a.slot+'" data-leave-id="'+esc(x.id)+'">View '+a.slot+'</button>':a.present?'<small>Legacy file '+a.slot+' unavailable</small>':'').filter(Boolean).join(' ')||'—';
    const attrs=' data-leave-id="'+esc(x.id)+'"'+(readonly?' disabled title="Preview is read-only."':'');
    const actions='<div class="approval-action-group"><button type="button" class="approval-action-btn approve" data-leave-action="approve"'+attrs+'>Approve</button><button type="button" class="approval-action-btn reject" data-leave-action="reject"'+attrs+'>Reject</button></div>';
    return '<tr><td>'+esc(fmt(x.created))+'</td><td><strong>'+esc(x.name)+'</strong><small>'+esc(x.staffCode)+'</small></td><td>'+esc(x.department)+'</td><td>'+esc(x.type)+'<small>'+esc([x.portion,x.level,x.bf==='Yes'?'BF':''].filter(Boolean).join(' · '))+'</small></td><td>'+esc(fmt(x.start))+'</td><td>'+esc(fmt(x.end))+'</td><td>'+esc(x.days)+'</td><td class="leave-approval-reason">'+esc(x.reason||'—')+'</td><td>'+attachments+'</td><td>'+actions+'</td></tr>';
  }).join('')||'<tr><td colspan="10" class="empty-cell">'+esc(leaveApprovalError||(!leaveApprovalData?'Loading leave requests...':'No pending leave requests'))+'</td></tr>';
}
function openLeaveApproval(button){
  if(currentUser?.preview||leaveApprovalData?.readOnly||leaveApprovalSaving)return;
  const x=leaveApprovalData?.items.find(r=>r.id===button.dataset.leaveId),action=button.dataset.leaveAction;
  if(!x||!['approve','reject'].includes(action))return;
  leaveApprovalSelected={id:x.id,staffCode:x.staffCode,action};
  $('#leaveApprovalActionTitle').textContent=(action==='approve'?'Approve':'Reject')+' Leave';
  $('#leaveApprovalActionInfo').textContent=x.name+' · '+x.type+' · '+x.start+' to '+x.end+' · '+x.days+' day(s)';
  $('#leaveApprovalRemark').value='';$('#leaveApprovalActionMessage').textContent='';
  $('#leaveApprovalConfirm').textContent=action==='approve'?'Approve':'Reject';$('#leaveApprovalDialog').showModal();
}
async function saveLeaveApproval(e){
  e.preventDefault();if(!leaveApprovalSelected||leaveApprovalSaving||currentUser?.preview)return;
  leaveApprovalSaving=true;$('#leaveApprovalConfirm').disabled=$('#leaveApprovalCancel').disabled=true;
  try{
    const result=await api('/api/approval-center/leave-action',{method:'POST',body:JSON.stringify({...leaveApprovalSelected,remark:$('#leaveApprovalRemark').value.trim()})});
    $('#leaveApprovalDialog').close();toast(result.status+' successfully');await loadApprovals();
  }catch(e){$('#leaveApprovalActionMessage').textContent=e.message}
  finally{leaveApprovalSaving=false;$('#leaveApprovalConfirm').disabled=$('#leaveApprovalCancel').disabled=false}
}
let leaveDocumentUrl='',leaveDocumentSeq=0;
function clearLeaveDocument(){
  ++leaveDocumentSeq;
  $('#leaveDocumentBody').replaceChildren();
  if(leaveDocumentUrl){URL.revokeObjectURL(leaveDocumentUrl);leaveDocumentUrl=''}
}
function closeLeaveDocument(){
  clearLeaveDocument();
  if($('#leaveDocumentDialog').open)$('#leaveDocumentDialog').close();
}
async function viewLeaveDocument(button){
  const item=leaveApprovalData?.items.find(x=>x.id===button.dataset.leaveId);if(!item)return;
  const dialog=$('#leaveDocumentDialog'),identity=currentUser;
  clearLeaveDocument();const seq=leaveDocumentSeq;
  $('#leaveDocumentTitle').textContent='Supporting Document '+button.dataset.leaveDoc;
  $('#leaveDocumentStatus').textContent='Loading...';
  if(!dialog.open)dialog.showModal();
  button.disabled=true;
  try{
    const headers=previewEmail?{'x-tbh-preview-email':previewEmail}:{};
    const response=await fetch('/api/approval-center/leave-attachment?'+new URLSearchParams({id:item.id,slot:button.dataset.leaveDoc}),{headers,cache:'no-store'});
    if(!response.ok){const j=await response.json().catch(()=>({}));throw Error(j.error||'Supporting document is unavailable.')}
    const blob=await response.blob();
    if(seq!==leaveDocumentSeq||!dialog.open||identity!==currentUser)return;
    if(!['application/pdf','image/jpeg','image/png'].includes(blob.type))throw Error('Unsupported document format.');
    leaveDocumentUrl=URL.createObjectURL(blob);
    const media=document.createElement(blob.type==='application/pdf'?'iframe':'img');
    if(blob.type==='application/pdf'){media.title='Supporting PDF document';media.setAttribute('sandbox','')}
    else{media.alt='Supporting leave document';media.addEventListener('error',()=>{if(seq===leaveDocumentSeq)$('#leaveDocumentStatus').textContent='Unable to display image.'},{once:true})}
    media.src=leaveDocumentUrl;$('#leaveDocumentBody').replaceChildren(media);$('#leaveDocumentStatus').textContent='';
  }catch(e){if(seq===leaveDocumentSeq)$('#leaveDocumentStatus').textContent=e.message}
  finally{button.disabled=false}
}
function setApprovalTab(tab){claimResetReceipt();if(tab==='claim'?!canOpenClaimApprovalFoundation():isOTApprovalTab(tab)?!currentUser?.canOpenOTApproval:tab==='leave'?!currentUser?.canOpenLeaveApproval:!currentUser?.canOpenApproval)return;otResetDetail();approvalTab=tab;$$('[data-approval-tab]').forEach(b=>b.classList.toggle('active',b.dataset.approvalTab===tab));renderApprovals()}
function approvalActionAttrs(x){
  return `data-clock-key="${esc(x.key)}" data-clock-row="${esc(x.sheetRow||'')}" data-clock-date="${esc(x.date)}" data-clock-time="${esc(x.time)}" data-clock-staff="${esc(x.staffCode)}" data-clock-type="${esc(x.type)}"`;
}
function lateApprovalActions(x){
  const status=String(x.approval||'').trim();
  if(!approvalData.canApprove||status&&status.toLowerCase()!=='pending')return '—';
  const attrs=approvalActionAttrs(x)+(currentUser?.preview?' disabled title="Preview is read-only."':'');
  return `<div class="approval-action-group"><button type="button" class="approval-action-btn approve" data-late-action="approve" ${attrs}>Approve</button><button type="button" class="approval-action-btn reject" data-late-action="reject" ${attrs}>Reject</button></div>`;
}
function adjustmentApprovalActions(x){
  const status=String(x.approval||'').trim();
  if(!approvalData.canApprove||status&&status.toLowerCase()!=='pending')return '—';
  const attrs=approvalActionAttrs(x)+(currentUser?.preview?' disabled title="Preview is read-only."':'');
  return `<div class="approval-action-group"><button type="button" class="approval-action-btn approve" data-adjustment-action="approve" ${attrs}>Approve</button><button type="button" class="approval-action-btn reject" data-adjustment-action="reject" ${attrs}>Reject</button></div>`;
}
async function submitApprovalAction(button,kind){
  if(currentUser?.preview){toast('Preview is read-only.','error');return}
  const action=kind==='late'?button.dataset.lateAction:button.dataset.adjustmentAction;
  const key=button.dataset.clockKey||'';
  const row=Number(button.dataset.clockRow||0);
  if(!action)return;
  if(!key&&!row){toast('Clock record reference is missing. Please refresh Approval Center.','error');return}

  const group=button.closest('.approval-action-group');
  const buttons=group?Array.from(group.querySelectorAll('button')):[button];
  const originalText=button.textContent;
  buttons.forEach(b=>b.disabled=true);
  button.textContent=action==='approve'?'Approving...':'Rejecting...';

  try{
    const payload={
      key,
      row,
      action,
      date:button.dataset.clockDate||'',
      time:button.dataset.clockTime||'',
      staffCode:button.dataset.clockStaff||'',
      type:button.dataset.clockType||''
    };
    const endpoint=kind==='late'?'/api/approval-center/late-action':'/api/approval-center/adjustment-action';
    const result=await api(endpoint,{method:'POST',body:JSON.stringify(payload)});
    toast(result.status+' successfully');
    await loadApprovals();
  }catch(e){
    toast(e.message,'error');
    button.textContent=originalText;
    buttons.forEach(b=>b.disabled=false);
  }
}
async function submitLateApproval(button){return submitApprovalAction(button,'late')}
async function submitAdjustmentApproval(button){return submitApprovalAction(button,'adjustment')}
function renderApprovals(){
  $('#approvalSearch').disabled=false;
  if(approvalTab==='claim'){
    $('#approvalTitle').textContent='Claim Approval';
    $('#approvalTableHead').innerHTML='<tr><th>Date</th><th>Staff</th><th>Department</th><th>Amount</th><th>Clinic</th><th>Medical Certificate</th><th>Medical Expenses</th><th>Remarks</th><th>Clinic Image</th><th>Status / Action</th></tr>';
    const q=$('#approvalSearch').value.trim().toLowerCase();
    const rows=claimApprovalItems.filter(x=>!q||[x.name,x.department,x.date,x.amount].join(' ').toLowerCase().includes(q));
    $('#approvalRows').innerHTML=rows.map(x=>{
      const attr=' data-claim-id="'+esc(x.id)+'"';
      const actions=x.actionable&&!currentUser?.preview?'<div class="approval-action-group"><button type="button" class="approval-action-btn approve" data-claim-action="approve"'+attr+'>Approve</button><button type="button" class="approval-action-btn reject" data-claim-action="reject"'+attr+'>Reject</button></div>':' — read only';
      const imageButton=(slot,label)=>x.images?.[slot]?'<button type="button" class="btn outline" data-claim-receipt="'+slot+'"'+attr+'>'+label+'</button>':'—';
      return '<tr><td>'+esc(x.date)+'</td><td>'+esc(x.name)+'</td><td>'+esc(x.department)+'</td><td>'+esc(x.amount)+'</td><td>'+esc(x.clinic||'—')+'</td><td>'+imageButton('certificate','View MC')+'</td><td>'+imageButton('expenses','View Receipt')+'</td><td>'+esc(x.remarks||'—')+'</td><td>'+imageButton('clinic','View Image')+'</td><td>'+esc(x.status)+actions+'</td></tr>';
    }).join('')||'<tr><td colspan="10" class="empty-cell">'+esc(claimApprovalError||'No pending claim items.')+'</td></tr>';
    return;
  }
  const q=$('#approvalSearch').value.trim().toLowerCase();
  if(isOTApprovalTab(approvalTab)){otRenderApprovals(q,approvalTab==='ot-before'?'before':'after');return}
  if(approvalTab==='leave'){renderLeaveApprovals(q);return}
  const list=(approvalTab==='late'?approvalData.late:approvalData.adjustments).filter(x=>!q||`${x.name} ${x.staffCode} ${x.department} ${x.type} ${x.remarks}`.toLowerCase().includes(q));
  if(approvalTab==='late'){
    $('#approvalTitle').textContent='Clock Late Approval';
    $('#approvalTableHead').innerHTML='<tr><th>Date</th><th>Staff</th><th>Department</th><th>Type</th><th>Clock Time</th><th>Late Time</th><th>Total Late (min)</th><th>Late Reason</th><th>Action</th></tr>';
    $('#approvalRows').innerHTML=list.map(x=>`<tr><td>${esc(x.date)}</td><td><strong>${esc(x.name)}</strong><small>${esc(x.staffCode)}</small></td><td>${esc(x.department)}</td><td>${esc(x.type)}</td><td>${esc(x.time)}</td><td>${esc(x.lateTime||'—')}</td><td>${esc(x.totalLate||'—')}</td><td>${esc(x.remarks||'—')}</td><td>${lateApprovalActions(x)}</td></tr>`).join('');
  }else{
    $('#approvalTitle').textContent='Clock Adjustment Approval';
    $('#approvalTableHead').innerHTML='<tr><th>Date</th><th>Staff</th><th>Department</th><th>Type</th><th>Time</th><th>Remarks</th><th>Action</th></tr>';
    $('#approvalRows').innerHTML=list.map(x=>`<tr><td>${esc(x.date)}</td><td><strong>${esc(x.name)}</strong><small>${esc(x.staffCode)}</small></td><td>${esc(x.department)}</td><td>${esc(x.type)}</td><td>${esc(x.time)}</td><td>${esc(x.remarks||'—')}</td><td>${adjustmentApprovalActions(x)}</td></tr>`).join('');
  }
  if(!$('#approvalRows').innerHTML)$('#approvalRows').innerHTML=`<tr><td colspan="${approvalTab==='late'?9:7}" class="empty-cell">No items</td></tr>`;
}

$('#headerUserEmail').addEventListener('keydown',e=>{
  if(e.key==='Enter'){e.preventDefault();switchPreview()}
  if(e.key==='Escape'){renderHeaderEmail();$('#headerUserEmail').blur()}
});
$('#headerUserEmail').addEventListener('blur',()=>{if(!previewSwitching)renderHeaderEmail()});
$('#refreshPageBtn').onclick=()=>{
  if(clockSaveInFlight||activeWriteRequests||previewSwitching){toast('Please finish the current operation before refreshing.','info');return}
  stopClockCamera();
  window.location.reload();
};
$('#auditDate').onchange=()=>{$('#auditDept').value='';$('#auditStaff').value='';loadLoginLog(1)};
$('#auditDept').onchange=()=>{$('#auditStaff').value='';loadLoginLog(1)};
$('#auditStaff').onchange=()=>loadLoginLog(1);$('#auditEvent').onchange=()=>loadLoginLog(1);$('#auditRefresh').onclick=()=>loadLoginLog(1);
$('#auditPrev').onclick=()=>loadLoginLog(auditPage-1);$('#auditNext').onclick=()=>loadLoginLog(auditPage+1);

for(const id of ['activityDate','activityStaff','activityModule','activityAction','activityResult','activitySearch'])$('#'+id).onchange=()=>{if(id==='activityDate')$('#activityStaff').value='';loadActivityLog(1)};
$('#activityRefresh').onclick=()=>loadActivityLog(1);$('#activityPrev').onclick=()=>loadActivityLog(activityPage-1);$('#activityNext').onclick=()=>loadActivityLog(activityPage+1);
$('#activityRows').onclick=e=>{const b=e.target.closest('[data-activity-detail]');if(b)showActivityDetail(Number(b.dataset.activityDetail))};
$('#activityDetailClose').onclick=()=>$('#activityDetailDialog').close();
$('#auditRows').onclick=e=>{const b=e.target.closest('[data-audit-detail]');if(b)showAuditDetail(Number(b.dataset.auditDetail))};
$('#auditDetailClose').onclick=()=>$('#auditDetailDialog').close();
window.addEventListener('focus',()=>void recordRealAccess());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void recordRealAccess()});
$('#leaveForm').onsubmit=submitLeave;
$('#leaveCancel').onclick=()=>{if(!leaveSaving)setView('report')};
$('#leaveType').onchange=updateLeaveDocument;
$('#leaveBroughtForward').onchange=showLeaveBalance;
$('#leaveDays').oninput=showLeaveBalance;

let hrClaimData=null,hrClaimSeq=0,hrClaimPage=0,hrClaimSaving=false,hrClaimSort='name',hrClaimDir='asc',hrClaimSelected=null;
function resetHRClaim(){
  ++hrClaimSeq;hrClaimData=null;hrClaimSelected=null;hrClaimPage=0;
  $('#hrClaimRows').innerHTML='';$('#hrClaimAdd').disabled=true;
  if($('#hrClaimEditDialog').open)$('#hrClaimEditDialog').close();
}
function claimEntOptions(el,values,placeholder){
  el.replaceChildren(new Option(placeholder,''));
  for(const [id,label] of values)el.add(new Option(label,id));
}
function renderHRClaim(){
  const data=hrClaimData;if(!data)return;
  const dept=$('#hrClaimDept').value,type=$('#hrClaimType').value,q=$('#hrClaimSearch').value.trim().toLowerCase();
  const rows=data.items.filter(x=>(!dept||x.department===dept)&&(!type||x.typeKey===type)&&(!q||[x.name,x.staffId,x.type].join(' ').toLowerCase().includes(q)));
  rows.sort((x,y)=>{
    let cmp=hrClaimSort==='total'&&x.total!==''&&y.total!==''&&Number.isFinite(Number(x.total))&&Number.isFinite(Number(y.total))?Number(x.total)-Number(y.total):String(x[hrClaimSort]??'').localeCompare(String(y[hrClaimSort]??''),undefined,{numeric:true,sensitivity:'base'});
    return (hrClaimDir==='desc'?-cmp:cmp)||x.name.localeCompare(y.name);
  });
  const last=Math.max(0,Math.ceil(rows.length/10)-1);hrClaimPage=Math.min(last,Math.max(0,hrClaimPage));
  $('#hrClaimRows').innerHTML=rows.slice(hrClaimPage*10,hrClaimPage*10+10).map(x=>{
    const editable=!data.readOnly&&!['Duplicate entitlement','Unresolved staff or Claim Type','Inactive staff'].includes(x.issue);
    const total=x.total!==''&&Number.isFinite(Number(x.total))?Number(x.total).toFixed(2):x.total||'—';
    return '<tr><td><strong>'+esc(x.name)+'</strong><small>'+esc(x.staffId)+'</small></td><td>'+esc(x.department)+'</td><td>'+esc(x.type)+'</td><td>'+esc(total)+'</td><td>'+esc(x.permission||'—')+'</td><td>'+(editable?'<button type="button" class="btn outline" data-claim-ent-row="'+esc(x.row)+'">Edit</button>':'')+(x.issue?'<small>'+esc(x.issue)+'</small>':data.readOnly?'Read only':'')+'</td></tr>';
  }).join('')||'<tr><td colspan="6" class="empty-cell">No claim entitlement records</td></tr>';
  $('#hrClaimMeta').textContent=rows.length+' record(s) · '+data.year+(data.readOnly?' · Read only':'');
  $('#hrClaimPage').textContent='Page '+(hrClaimPage+1)+' of '+(last+1);
  $('#hrClaimPrev').disabled=hrClaimPage===0;$('#hrClaimNext').disabled=hrClaimPage===last;
}
async function loadHRClaim(){
  if(hrSettingsPanel!=='claim-entitlement'||!currentUser?.canUseClaimEntitlement||hrClaimSaving)return;
  const seq=++hrClaimSeq,identity=currentUser,year=$('#hrClaimYear').value;
  hrClaimData=null;$('#hrClaimRows').innerHTML='';$('#hrClaimAdd').disabled=true;$('#hrClaimMeta').textContent='Loading...';
  try{
    const data=await api('/api/hr/claim-entitlements?year='+encodeURIComponent(year));
    if(seq!==hrClaimSeq||identity!==currentUser||hrSettingsPanel!=='claim-entitlement'||$('#hrView').classList.contains('hidden'))return;
    hrClaimData=data;hrClaimPage=0;
    const departments=[...new Set([...data.staff,...data.items].map(x=>x.department).filter(Boolean))].sort();
    claimEntOptions($('#hrClaimDept'),departments.map(x=>[x,x]),'All Departments');
    claimEntOptions($('#hrClaimType'),data.types.map(x=>[x.key,x.name]),'All Claim Types');
    $('#hrClaimAdd').disabled=data.readOnly||!data.staff.length||!data.types.length;
    renderHRClaim();
  }catch(e){if(seq===hrClaimSeq&&identity===currentUser)$('#hrClaimMeta').textContent=e.message}
}
function openHRClaimEdit(row){
  const d=hrClaimData;if(!d||d.readOnly||hrClaimSaving||currentUser?.preview)return;
  const x=row?d.items.find(r=>String(r.row)===String(row)):null;
  if(row&&(!x||['Duplicate entitlement','Unresolved staff or Claim Type','Inactive staff'].includes(x.issue)))return;
  hrClaimSelected=x||null;
  $('#hrClaimEditYear').value=d.year;
  claimEntOptions($('#hrClaimEditStaff'),d.staff.map(s=>[s.id,s.name+' ('+s.id+')']),'Select Staff');
  claimEntOptions($('#hrClaimEditType'),d.types.map(t=>[t.key,t.name]),'Select Claim Type');
  $('#hrClaimEditStaff').value=x?.staffId||'';$('#hrClaimEditType').value=x?.typeKey||(d.types.length===1?d.types[0].key:'');
  $('#hrClaimEditStaff').disabled=!!x;$('#hrClaimEditType').disabled=!!x;
  $('#hrClaimEditTotal').value=x?.total??'';$('#hrClaimEditPermission').value=x?.permission??'';
  $('#hrClaimEditMessage').textContent='';$('#hrClaimEditSave').disabled=false;
  $('#hrClaimEditDialog').showModal();
}
async function saveHRClaim(e){
  e.preventDefault();if(hrClaimSaving||!hrClaimData||hrClaimData.readOnly||currentUser?.preview)return;
  const seq=hrClaimSeq,identity=currentUser,body={year:hrClaimData.year,staffId:$('#hrClaimEditStaff').value,typeKey:$('#hrClaimEditType').value,total:$('#hrClaimEditTotal').value,permission:$('#hrClaimEditPermission').value,revision:hrClaimSelected?.revision||''};
  hrClaimSaving=true;$('#hrClaimEditSave').disabled=true;
  try{
    await api('/api/hr/claim-entitlements/save',{method:'POST',body:JSON.stringify(body)});
    if(seq===hrClaimSeq&&identity===currentUser){$('#hrClaimEditDialog').close();toast('Claim Entitlement saved');hrClaimSaving=false;await loadHRClaim()}
  }catch(e){if(seq===hrClaimSeq&&identity===currentUser)$('#hrClaimEditMessage').textContent=e.message}
  finally{hrClaimSaving=false;$('#hrClaimEditSave').disabled=false}
}
$('#hrOpenClaimEntitlement').onclick=()=>openHRSettings('claim-entitlement');
$('#hrClaimYear').onchange=loadHRClaim;$('#hrClaimRefresh').onclick=loadHRClaim;
$('#hrClaimDept').onchange=$('#hrClaimType').onchange=$('#hrClaimSearch').oninput=()=>{hrClaimPage=0;renderHRClaim()};
$('#hrClaimHead').onclick=e=>{const b=e.target.closest('[data-claim-ent-sort]');if(!b)return;const key=b.dataset.claimEntSort;hrClaimDir=hrClaimSort===key&&hrClaimDir==='asc'?'desc':'asc';hrClaimSort=key;hrClaimPage=0;renderHRClaim()};
$('#hrClaimPrev').onclick=()=>{hrClaimPage--;renderHRClaim()};$('#hrClaimNext').onclick=()=>{hrClaimPage++;renderHRClaim()};
$('#hrClaimAdd').onclick=()=>openHRClaimEdit();
$('#hrClaimRows').onclick=e=>{const b=e.target.closest('[data-claim-ent-row]');if(b)openHRClaimEdit(b.dataset.claimEntRow)};
$('#hrClaimEditForm').onsubmit=saveHRClaim;
$('#hrClaimEditCancel').onclick=()=>{if(!hrClaimSaving)$('#hrClaimEditDialog').close()};
$('#hrClaimEditDialog').addEventListener('cancel',e=>{if(hrClaimSaving)e.preventDefault()});

$('#hrYear').onchange=loadHR;$('#hrRefresh').onclick=loadHR;
$('#hrDept').onchange=()=>{hrPage=0;updateHRStaffFilter();renderHR()};$('#hrStaffFilter').onchange=()=>{hrPage=0;renderHR()};$('#hrSearch').oninput=()=>{hrPage=0;renderHR()};
$('#hrHead').onclick=e=>{const b=e.target.closest('[data-hr-sort]');if(!b)return;const key=b.dataset.hrSort;hrSortDir=hrSortKey===key&&hrSortDir==='asc'?'desc':'asc';hrSortKey=key;hrPage=0;renderHR()};
$('#hrPrev').onclick=()=>{hrPage--;renderHR()};$('#hrNext').onclick=()=>{hrPage++;renderHR()};
$('#hrOpenEntitlement').onclick=()=>openHRSettings('entitlement');$('#hrOpenCalendar').onclick=()=>openHRSettings('calendar');$('#hrSettingsBack').onclick=()=>openHRSettings('menu');
$('#companyCalMonth').innerHTML=companyMonths.map((m,i)=>'<option value="'+(i+1)+'">'+m+'</option>').join('');
$('#companyCalYear').onchange=loadCompanyCalendar;$('#companyCalMonth').onchange=renderCompanyCalendar;$('#companyCalRefresh').onclick=loadCompanyCalendar;
$('#companyCalPrev').onclick=()=>changeCompanyMonth(-1);$('#companyCalNext').onclick=()=>changeCompanyMonth(1);
for(const id of ['companyCalGrid','companyCalHolidays'])$('#'+id).onclick=e=>{const b=e.target.closest('[data-cal-date]');if(b)openCompanyDate(b.dataset.calDate)};
$('#companyCalForm').onsubmit=e=>{e.preventDefault();saveCompanyHoliday(false)};$('#companyCalRemove').onclick=()=>saveCompanyHoliday(true);
$('#companyCalCancel').onclick=()=>{if(!companyCalSaving)$('#companyCalDialog').close()};$('#companyCalDialog').addEventListener('cancel',e=>{if(companyCalSaving)e.preventDefault()});
$('#hrAdd').onclick=()=>openHREdit();$('#hrRows').onclick=e=>{const b=e.target.closest('[data-hr-id]');if(b)openHREdit(b.dataset.hrId,b.dataset.hrType)};
$('#hrEditStaff').onchange=()=>updateHREditTypes();$('#hrEditType').onchange=fillHREdit;$('#hrEditForm').onsubmit=saveHR;
$('#hrEditCancel').onclick=()=>{if(!hrSaving)$('#hrEditDialog').close()};$('#hrEditDialog').addEventListener('cancel',e=>{if(hrSaving)e.preventDefault()});
$('#leaveStart').oninput=updateLeaveDays;
$('#leaveStart').onchange=refreshLeaveCalendar;
$('#leaveEnd').oninput=updateLeaveDays;
$('#leaveEnd').onchange=refreshLeaveCalendar;
$('#leaveEnd').onblur=updateLeaveDays;
$('#leaveStartPicker').onclick=()=>openLeaveDateCalendar('leaveStart');
$('#leaveEndPicker').onclick=()=>openLeaveDateCalendar('leaveEnd');
$('#leaveDatePrev').onclick=()=>shiftLeaveDateMonth(-1);
$('#leaveDateNext').onclick=()=>shiftLeaveDateMonth(1);
$('#leaveDateMonth').onchange=()=>{leaveDateMonth=Number($('#leaveDateMonth').value);renderLeaveDateCalendar()};
$('#leaveDateYear').onchange=()=>{leaveDateYear=Number($('#leaveDateYear').value);renderLeaveDateCalendar()};
$('#leaveDateDays').onclick=e=>{const button=e.target.closest('[data-leave-date]');if(button)chooseLeaveDate(button.dataset.leaveDate)};
$('#leaveDateCancel').onclick=()=>{leaveDateTarget='';$('#leaveDateDialog').close()};
$('#leaveDateDialog').oncancel=()=>{leaveDateTarget=''};
$('#leavePortion').onchange=updateLeaveDays;
$('#menuBtn').onclick=toggleMenu;
$('#scrim').onclick=closeMenu;
let claimFormSeq=0,claimReportSeq=0,claimApprovalItems=[],claimApprovalError='',claimRequestId='',claimEnabled=false,claimSaving=false,claimReceiptSeq=0;
async function claimLoadForm(){
  const seq=++claimFormSeq,identity=currentUser;
  $('#claimStaff').value=identity?.name||'';$('#claimDepartment').value=identity?.department||'';
  claimEnabled=false;claimRequestId='';$('#claimForm').reset();$('#claimDate').value=todayMY();claimSetEnabled(false);$('#claimType').replaceChildren(new Option('Loading...',''));
  $('#claimFormStatus').textContent='Loading Claim Type configuration...';
  try{
    const d=await api('/api/claim/form');
    if(seq!==claimFormSeq||identity!==currentUser||$('#claimView').classList.contains('hidden'))return;
    $('#claimStaff').value=d.staffName;$('#claimDepartment').value=d.department;
    $('#claimType').replaceChildren(...(d.types.length?d.types.map(t=>new Option(t.name,t.key)):[new Option('No Claim Type configured','')]));
    claimRequestId=d.requestId||'';claimEnabled=!!d.transactionsEnabled&&!d.readOnly&&!identity?.preview&&!!claimRequestId;
    claimSetEnabled(claimEnabled);
    $('#claimFormStatus').textContent=claimEnabled?'Submit your claim to your Reporting To approver.':'Medical claim transactions are not enabled for this session.';
  }catch(e){if(seq===claimFormSeq&&identity===currentUser)$('#claimFormStatus').textContent=e.message}
}
async function claimLoadReport(){
  const seq=++claimReportSeq,identity=currentUser;
  $('#claimReportRows').innerHTML='';$('#claimReportStatus').textContent='Loading...';
  try{
    const d=await api('/api/claim/report');
    if(seq!==claimReportSeq||identity!==currentUser||reportPanel!=='claim'||$('#reportView').classList.contains('hidden'))return;
    $('#claimReportRows').innerHTML=d.items.map(x=>'<tr><td>'+esc(x.date)+'</td><td>'+esc(x.amount)+'</td><td>'+esc(x.status)+'</td></tr>').join('')||'<tr><td colspan="3" class="empty-cell">No claim records.</td></tr>';
    $('#claimReportStatus').textContent=d.items.length+' claim record(s)';
  }catch(e){if(seq===claimReportSeq&&identity===currentUser&&reportPanel==='claim')$('#claimReportStatus').textContent=e.message}
}
function claimSetEnabled(enabled){
  for(const id of ['claimDate','claimType','claimAmount','claimCertificate','claimMedicalExpenses','claimClinic','claimDescription','claimReceipt','claimSave'])$('#'+id).disabled=!enabled;
}
async function claimSubmit(e){
  e.preventDefault();if(!claimEnabled||claimSaving||currentUser?.preview)return;
  const identity=currentUser,seq=claimFormSeq;
  const files={certificate:$('#claimCertificate').files[0],expenses:$('#claimMedicalExpenses').files[0],receipt:$('#claimReceipt').files[0]};
  const selected=Object.values(files).filter(Boolean);
  if(selected.some(file=>!['image/jpeg','image/png'].includes(file.type)||file.size>3*1024*1024)||selected.reduce((n,file)=>n+file.size,0)>6*1024*1024){toast('Use JPEG or PNG images, up to 3 MB each and 6 MB total.','error');return}
  const body={id:claimRequestId,date:$('#claimDate').value,type:$('#claimType').value,amount:$('#claimAmount').value,clinic:$('#claimClinic').value,remarks:$('#claimDescription').value};
  claimSaving=true;claimSetEnabled(false);
  try{
    for(const [slot,file] of Object.entries(files))body[slot]=file?await readLeaveAttachment(file):null;
    if(identity!==currentUser||seq!==claimFormSeq||$('#claimView').classList.contains('hidden'))return;
    const d=await api('/api/claim/submit',{method:'POST',body:JSON.stringify(body)});
    if(identity!==currentUser||seq!==claimFormSeq)return;
    claimEnabled=false;claimRequestId='';toast('Claim '+d.status);setView('report');setReportPanel('claim');
  }catch(err){if(identity===currentUser&&seq===claimFormSeq)$('#claimFormStatus').textContent=err.message}
  finally{claimSaving=false;if(identity===currentUser&&seq===claimFormSeq)claimSetEnabled(claimEnabled)}
}
function claimResetReceipt(){
  ++claimReceiptSeq;
  $('#claimReceiptImage').removeAttribute('src');$('#claimReceiptStatus').textContent='';
  if($('#claimReceiptDialog').open)$('#claimReceiptDialog').close();
}
async function claimShowReceipt(id,slot){
  claimResetReceipt();const seq=claimReceiptSeq,identity=currentUser;
  const dialog=$('#claimReceiptDialog');$('#claimReceiptTitle').textContent=({certificate:'Medical Certificate (MC)',expenses:'Medical Expenses (Receipt)',clinic:'Clinic Image'})[slot]||'Claim Image';dialog.showModal();$('#claimReceiptStatus').textContent='Loading...';
  try{
    const d=await api('/api/claim/receipt?id='+encodeURIComponent(id)+'&slot='+encodeURIComponent(slot));
    if(seq!==claimReceiptSeq||identity!==currentUser||!dialog.open)return;
    if(!['image/jpeg','image/png'].includes(d.mime)||typeof d.data!=='string')throw Error('Invalid claim image.');
    $('#claimReceiptImage').src='data:'+d.mime+';base64,'+d.data;$('#claimReceiptStatus').textContent='';
  }catch(e){if(seq===claimReceiptSeq&&identity===currentUser)$('#claimReceiptStatus').textContent=e.message}
}
async function claimApprovalAction(button){
  const identity=currentUser,id=button.dataset.claimId,action=button.dataset.claimAction;
  if(approvalTab!=='claim'||!claimApprovalItems.some(x=>x.id===id&&x.actionable)||identity?.preview||claimSaving)return;
  if(!window.confirm((action==='approve'?'Approve':'Reject')+' this medical claim?'))return;
  claimSaving=true;button.disabled=true;
  try{const d=await api('/api/claim/action',{method:'POST',body:JSON.stringify({id,action})});if(identity===currentUser){toast('Claim '+d.status);await loadApprovals()}}
  catch(e){if(identity===currentUser)toast(e.message,'error')}
  finally{claimSaving=false;button.disabled=false}
}
$('#claimReceiptClose').onclick=claimResetReceipt;
$('#claimReceiptDialog').addEventListener('close',()=>{++claimReceiptSeq;$('#claimReceiptImage').removeAttribute('src')});
$('#approvalRows').addEventListener('click',e=>{
  const a=e.target.closest('[data-claim-action]'),r=e.target.closest('[data-claim-receipt]');
  if(a)void claimApprovalAction(a);else if(r&&approvalTab==='claim')void claimShowReceipt(r.dataset.claimId,r.dataset.claimReceipt);
});
$('#claimForm').onsubmit=claimSubmit;
$('#claimCancel').onclick=()=>setView('report');
$('#claimReportApply').onclick=()=>setView('claim');
$$('[data-view]').forEach(b=>b.onclick=()=>setView(b.dataset.view));
$$('[data-report-panel]').forEach(b=>b.onclick=()=>setReportPanel(b.dataset.reportPanel));
$$('[data-approval-tab]').forEach(b=>b.onclick=()=>setApprovalTab(b.dataset.approvalTab));
$$('#typeGrid button').forEach(b=>b.onclick=()=>setType(b.dataset.type));
$$('#adjustment button').forEach(b=>b.onclick=()=>setAdjustment(b.dataset.value));
$('#clockDate').onchange=async()=>{if($('#clockDate').value>todayMY()){$('#clockDate').value=todayMY();toast('Future date is not allowed','error')}await loadClockContext()};
$('#clockStaffName').onchange=()=>loadClockContext();
$('#clockTime').onchange=()=>{if(adjustment==='Yes')loadClockContext({preserveSelection:true})};

$('#saveClockBtn').onclick=saveClock;
$('#refreshClockFormBtn').onclick=refreshClockForm;
$('#clockErrorOk').onclick=()=>{$('#clockErrorDialog').close();resumeClockLocation()};
$('#clockRetryLocationDialog').onclick=()=>retryClockLocationFromDialog('Retry');
$('#clockAllowLocationPermission').onclick=allowClockLocationPermission;
$('#clockOpenLocationSettings').onclick=markClockLocationSettingsPending;
$('#clockSuccessOk').onclick=confirmClockSuccess;
$('#clockSuccessDialog').addEventListener('cancel',e=>e.preventDefault());
$('#cancelClockBtn').onclick=cancelClock;
$('#openCameraBtn').onclick=openClockCamera;
$('#capturePhotoBtn').onclick=captureClockPhoto;
$('#cancelCameraBtn').onclick=()=>{stopClockCamera();$('#cameraIdle').classList.remove('hidden')};
$('#retakePhotoBtn').onclick=()=>{clearClockPhoto();openClockCamera()};
$('#clockMapZoomIn').onclick=()=>zoomClockMap(-1);
$('#clockMapZoomOut').onclick=()=>zoomClockMap(1);
$('#retryLocationBtn').onclick=()=>{if(!clockSaveInFlight)captureClockLocation({silent:false,force:true,restart:true,stage:'Retry'})};
$('#locationPermissionHelpBtn').onclick=()=>{
  const error=clockLocationLastError||{code:clockLocation&&!hasAcceptedGPS(clockLocation)?'LOCATION_ACCURACY_LOW':'LOCATION_REQUIRED'};
  if(!maybeShowClockLocationRecovery(error,{manual:true})){
    const help=$('#locationPermissionHelp');
    help.classList.remove('hidden');
  }
};
$('#dateInput').onchange=()=>loadReport($('#dateInput').value);
$('#detailRefreshBtn').onclick=()=>loadReport($('#detailDateInput').value);
$('#detailDateInput').onchange=()=>loadReport($('#detailDateInput').value);
$('#reportBackBtn').onclick=showReportMenu;
$('#leaveReportYear').onchange=loadLeaveReport;$('#leaveReportRefresh').onclick=loadLeaveReport;
$('#leaveReportDept').onchange=()=>{leaveReportPage=0;updateLeaveReportStaff();renderLeaveReport()};
for(const id of ['leaveReportStaff','leaveReportType','leaveReportStatus'])$('#'+id).onchange=()=>{leaveReportPage=0;renderLeaveReport()};
$('#leaveReportSearch').oninput=()=>{leaveReportPage=0;renderLeaveReport()};
$('#leaveReportPrev').onclick=()=>{leaveReportPage--;renderLeaveReport()};$('#leaveReportNext').onclick=()=>{leaveReportPage++;renderLeaveReport()};
$('#leaveReportHead').onclick=e=>{const b=e.target.closest('[data-leave-report-sort]');if(!b)return;const key=b.dataset.leaveReportSort;leaveReportDir=leaveReportSort===key&&leaveReportDir==='asc'?'desc':'asc';leaveReportSort=key;leaveReportPage=0;renderLeaveReport()};
$('#attendanceStaff').onchange=loadMonthlyAttendance;
$('#attendanceMonth').onchange=loadMonthlyAttendance;
$('#attendanceHead').addEventListener('click',e=>{const sort=e.target.closest('[data-report-sort]');if(sort){cycleReportSort(sort.dataset.reportSort);return}const filter=e.target.closest('[data-report-filter]');if(filter)openReportFilter(filter,filter.dataset.reportFilter,filter.dataset.reportLabel||'Column')});
$('#attendanceRows').addEventListener('click',e=>{const row=e.target.closest('[data-attendance-row]');if(row)openAttendanceDetails(row.dataset.attendanceRow)});
$('#attendanceRows').addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-attendance-row]')){e.preventDefault();openAttendanceDetails(e.target.dataset.attendanceRow)}});
$('#search').oninput=renderReport;
function resetStaffFilters(){
  reportTableState.staff={sortKey:'name',sortDir:'asc',filters:{status:'Active'}};
  $('#staffSearch').value='';
  closeReportFilter();
  renderStaff();
}
$('#staffSearch').oninput=renderStaff;
$('#resetStaffFiltersBtn').onclick=resetStaffFilters;
$('#approvalSearch').oninput=renderApprovals;
$('#leaveDocumentClose').onclick=closeLeaveDocument;
$('#leaveDocumentDialog').addEventListener('close',clearLeaveDocument);
$('#leaveApprovalActionForm').onsubmit=saveLeaveApproval;
$('#leaveApprovalCancel').onclick=()=>{if(!leaveApprovalSaving)$('#leaveApprovalDialog').close()};
$('#leaveApprovalDialog').addEventListener('cancel',e=>{if(leaveApprovalSaving)e.preventDefault()});
$('#approvalRows').addEventListener('click',e=>{
  const doc=e.target.closest('[data-leave-doc]');if(doc){viewLeaveDocument(doc);return}
  const leave=e.target.closest('[data-leave-action]');if(leave){openLeaveApproval(leave);return}
  const lateButton=e.target.closest('[data-late-action]');
  if(lateButton){submitLateApproval(lateButton);return}
  const adjustmentButton=e.target.closest('[data-adjustment-action]');
  if(adjustmentButton)submitAdjustmentApproval(adjustmentButton);
});
$('#reportHead').addEventListener('click',e=>{
  const sort=e.target.closest('[data-report-sort]');
  if(sort){cycleReportSort(sort.dataset.reportSort);return}
  const filter=e.target.closest('[data-report-filter]');
  if(filter){openReportFilter(filter,filter.dataset.reportFilter,filter.dataset.reportLabel||'Column')}
});
$('#staffHead').addEventListener('click',e=>{
  reportPanel='staff';
  const sort=e.target.closest('[data-report-sort]');
  if(sort){cycleReportSort(sort.dataset.reportSort);return}
  const filter=e.target.closest('[data-report-filter]');
  if(filter){openReportFilter(filter,filter.dataset.reportFilter,filter.dataset.reportLabel||'Column')}
});
$('#staffRows').addEventListener('click',e=>{
  const row=e.target.closest('[data-staff-edit]');
  if(row)openStaffEditor(row.dataset.staffEdit);
});
$('#staffRows').addEventListener('keydown',e=>{
  if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-staff-edit]')){
    e.preventDefault();
    openStaffEditor(e.target.dataset.staffEdit);
  }
});
$('#closeStaffEditBtn').onclick=closeStaffEditor;
$('#cancelStaffEditBtn').onclick=closeStaffEditor;
$('#addStaffBtn').onclick=openAddStaff;
$('#saveStaffEditBtn').onclick=saveStaffEditor;
$('#staffEditModal').addEventListener('click',e=>{if(e.target===$('#staffEditModal'))closeStaffEditor()});
$('#reportRows').addEventListener('click',e=>{
  const row=e.target.closest('[data-working-detail]');
  if(row)openWorkingDetails(row.dataset.workingDetail);
});
$('#reportRows').addEventListener('keydown',e=>{
  if((e.key==='Enter'||e.key===' ')&&e.target.matches('[data-working-detail]')){
    e.preventDefault();
    openWorkingDetails(e.target.dataset.workingDetail);
  }
});
$('#closeWorkingDetailsBtn').onclick=closeWorkingDetails;
$('#workingDetailsModal').addEventListener('click',e=>{if(e.target===$('#workingDetailsModal'))closeWorkingDetails()});
window.addEventListener('keydown',e=>{
  if(e.key!=='Escape')return;
  if(!$('#staffEditModal').classList.contains('hidden')){closeStaffEditor();return}
  if(!$('#workingDetailsModal').classList.contains('hidden'))closeWorkingDetails();
});
$('#reportFilterSelect').onchange=applyReportFilterSelection;
$('#reportFilterSelect').addEventListener('keydown',e=>{if(e.key==='Escape')closeReportFilter()});
document.addEventListener('click',e=>{
  const pop=$('#reportFilterPopover');
  if(!pop||pop.classList.contains('hidden'))return;
  if(pop.contains(e.target)||e.target.closest('[data-report-filter]'))return;
  closeReportFilter();
});
window.addEventListener('resize',()=>{if(!isMobile()){$('#sidebar').classList.remove('open');$('#scrim').classList.add('hidden');applySavedSidebarState()}else{document.body.classList.remove('sidebar-collapsed')}applyClockDevicePolicy()});
window.addEventListener('pagehide',stopClockCamera);
window.addEventListener('pagehide',suspendClockLocation);
window.addEventListener('pageshow',resumeClockLocation);
window.addEventListener('focus',()=>{if(!$('#clockView').classList.contains('hidden')){updateClockFormExpiry();resumeClockLocation()}});
document.addEventListener('visibilitychange',()=>{if(document.hidden)suspendClockLocation();else resumeClockLocation()});
window.addEventListener('pageshow',()=>{refreshTodayDate();refreshClockOnResume()});
window.addEventListener('focus',()=>{refreshTodayDate();refreshClockOnResume()});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){refreshTodayDate();refreshClockOnResume()}});
otBind();
refreshTodayDate();
setType('In');
init();