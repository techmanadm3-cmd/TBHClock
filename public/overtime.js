'use strict';
let otFormData=null,otFormSeq=0,otSaving=false,otReportData=[],otReportSeq=0,otReportPage=1,otDescending=true,otApprovalItems=[],otApprovalError='',otSelected=null,otDetailSeq=0,otDetailBusy=false,otPhotoUrls=[],otPhotoController=null;
function otDuration(n){return Number.isFinite(n)&&n>=0?String(Math.floor(n/60)).padStart(2,'0')+':'+String(Math.floor(n%60)).padStart(2,'0'):'—'}
function otParseDuration(value){
  if(typeof value!=='string'||!/^\d{2}:[0-5]\d$/.test(value))throw Error('Enter estimated OT as HH:MM (00:01 to 24:00).');
  const [h,m]=value.split(':').map(Number),minutes=h*60+m;
  if(minutes<1||minutes>1440)throw Error('Estimated OT must be between 00:01 and 24:00.');
  return minutes;
}
function otVisible(view){return !$('#'+view+'View').classList.contains('hidden')}
function otResetDetail(){
  ++otDetailSeq;otSelected=null;
  otPhotoController?.abort();otPhotoController=null;
  if($('#otDetailDialog').open)$('#otDetailDialog').close();
  for(const u of otPhotoUrls)URL.revokeObjectURL(u);otPhotoUrls=[];
  $('#otDetailInfo').textContent='';$('#otDetailImages').textContent='';$('#otDetailFiles').value='';$('#otActionReason').value='';$('#otDetailMessage').textContent='';
}
function otResetSession(){++otFormSeq;++otReportSeq;otFormData=null;otReportData=[];otApprovalItems=[];otApprovalError='';otResetDetail();$('#otForm').reset();$('#otReportRows').textContent='';$('#otSave').disabled=true}
async function otLoadForm(){
  const seq=++otFormSeq,identity=currentUser;otFormData=null;
  $('#otForm').reset();$('#otSave').disabled=true;$('#otFormMessage').textContent='Loading...';
  try{
    const d=await api('/api/ot/form');
    if(seq!==otFormSeq||identity!==currentUser||!otVisible('overtime'))return;
    otFormData=d;$('#otStaff').value=d.name;$('#otDept').value=d.department;$('#otDate').min=d.date;$('#otDate').value=d.date;
    $('#otBeforeFiles').disabled=!d.imagesConfigured||d.readOnly;
    $('#otSave').disabled=d.readOnly||!d.imagesConfigured;
    $('#otFormMessage').textContent=d.readOnly?'Preview is read-only.':d.imagesConfigured?'':'Image storage is unavailable. Before Images are compulsory; contact IT.';
  }catch(e){if(seq===otFormSeq&&identity===currentUser)$('#otFormMessage').textContent=e.message}
}
async function otReadFiles(input){
  const files=Array.from(input.files||[]);
  if(files.length>5||files.some(f=>!['image/jpeg','image/png'].includes(f.type)||f.size>2*1024*1024)||files.reduce((n,f)=>n+f.size,0)>8*1024*1024)throw Error('Select up to five JPEG/PNG images; 2 MB each and 8 MB combined.');
  return Promise.all(files.map(f=>new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('Unable to read image.'));r.readAsDataURL(f)})));
}
async function otSubmit(e){
  e.preventDefault();const d=otFormData,identity=currentUser;
  if(!d||d.readOnly||!d.imagesConfigured||identity?.preview||otSaving)return;
  otSaving=true;$('#otSave').disabled=true;
  try{
    const minutes=otParseDuration($('#otDurationInput').value);
    const images=await otReadFiles($('#otBeforeFiles'));
    if(!images.length)throw Error('Before Images are compulsory.');
    if(identity!==currentUser||d!==otFormData)return;
    const result=await api('/api/ot/submit',{method:'POST',body:JSON.stringify({id:d.id,date:$('#otDate').value,minutes,purpose:$('#otPurpose').value,remarks:$('#otRemarks').value,images})});
    if(identity!==currentUser||d!==otFormData)return;
    if(!result.imagesSaved){$('#otFormMessage').textContent=result.message||'Before Images could not be confirmed. Open OT Submission to retry.';return;}
    toast('Overtime saved.');setView('report');setReportPanel('otsubmission');
  }catch(err){
    if(identity===currentUser&&d===otFormData)$('#otFormMessage').textContent=err.message;
  }finally{otSaving=false;if(identity===currentUser&&d===otFormData)$('#otSave').disabled=false}
}
async function otLoadReport(){
  const seq=++otReportSeq,identity=currentUser;
  $('#otReportMeta').textContent='Loading...';$('#otReportRows').textContent='';otReportData=[];otReportPage=1;
  try{
    const data=await api('/api/ot/list?'+new URLSearchParams({month:$('#otMonth').value}));
    if(seq!==otReportSeq||identity!==currentUser||reportPanel!=='otsubmission')return;
    otReportData=data.items;
    const dep=$('#otDepartment'),prior=dep.value;dep.replaceChildren(new Option('All Departments',''));
    [...new Set(data.items.map(x=>x.department).filter(Boolean))].sort().forEach(x=>dep.add(new Option(x,x)));dep.value=[...dep.options].some(x=>x.value===prior)?prior:'';
    otRenderReport();
  }catch(e){if(seq===otReportSeq&&identity===currentUser&&reportPanel==='otsubmission')$('#otReportMeta').textContent=e.message}
}
function otRenderReport(){
  const q=$('#otSearch').value.trim().toLowerCase(),department=$('#otDepartment').value,status=$('#otStatus').value;
  const rows=otReportData.filter(x=>(!department||x.department===department)&&(!status||x.status===status)&&(!q||[x.name,x.staffCode,x.department,x.purpose].join(' ').toLowerCase().includes(q))).sort((a,b)=>(otDescending?-1:1)*a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
  const max=Math.max(1,Math.ceil(rows.length/10));otReportPage=Math.min(max,Math.max(1,otReportPage));
  $('#otReportMeta').textContent=rows.length+' records · Actual OT is indicative, not payroll.';
  $('#otSortDate').closest('th').setAttribute('aria-sort',otDescending?'descending':'ascending');
  $('#otSortDate .ot-sort-indicator').textContent=otDescending?'↓':'↑';
  $('#otPage').textContent=otReportPage+' / '+max;$('#otPrev').disabled=otReportPage<=1;$('#otNext').disabled=otReportPage>=max;
  $('#otReportRows').innerHTML=rows.slice((otReportPage-1)*10,otReportPage*10).map(x=>'<tr><td>'+esc(x.date)+'</td><td>'+esc(x.name)+'<small>'+esc(x.staffCode)+'</small></td><td>'+esc(x.department)+'</td><td>'+esc(otDuration(x.minutes))+'</td><td>'+esc(otDuration(x.actualMinutes))+'</td><td>'+esc(x.purpose)+'</td><td>'+esc(x.before)+'</td><td>'+esc(x.after)+'</td><td>'+esc(x.status)+'</td><td><button type="button" class="btn outline" data-ot-record="'+esc(x.id)+'">View</button></td></tr>').join('')||'<tr><td colspan="10" class="empty-cell">No OT records</td></tr>';
}
function otOpenReport(){if(!$('#otMonth').value)$('#otMonth').value=todayMY().slice(0,7);otLoadReport()}
function otUpdateApprovalCounts(){
  $('#otBeforeCount').textContent=otApprovalError?'—':otApprovalItems.filter(x=>x.stage==='before').length;
  $('#otAfterCount').textContent=otApprovalError?'—':otApprovalItems.filter(x=>x.stage==='after').length;
}
function otRenderApprovals(q='',stage='before'){
  $('#approvalTitle').textContent=stage==='after'?'After OT Approval':'Before OT Approval';
  otUpdateApprovalCounts();
  $('#approvalTableHead').innerHTML='<tr><th>Date</th><th>Staff</th><th>Department</th><th>Estimated OT</th><th>Actual OT</th><th>Purpose</th><th>Images</th><th>Action</th></tr>';
  const list=otApprovalItems.filter(x=>x.stage===stage&&(!q||[x.name,x.department,x.staffCode,x.purpose].join(' ').toLowerCase().includes(q)));
  $('#approvalRows').innerHTML=list.map(x=>'<tr><td>'+esc(x.date)+'</td><td>'+esc(x.name)+'</td><td>'+esc(x.department)+'</td><td>'+esc(otDuration(x.minutes))+'</td><td>'+esc(otDuration(x.actualMinutes))+'</td><td>'+esc(x.purpose)+'</td><td>'+(x.images.filter(i=>i.type===(stage==='before'?'Before':'After')).length||'Missing')+'</td><td><button type="button" class="btn outline" data-ot-approve="'+esc(x.id)+'">Review</button></td></tr>').join('')||'<tr><td colspan="8" class="empty-cell">'+esc(otApprovalError||'No pending items')+'</td></tr>';
}
function otDetailPairs(x){
  const pairs=[['Date',x.date],['Staff ID',x.staffCode],['Department',x.department],['Estimated OT',otDuration(x.minutes)],['Actual OT',otDuration(x.actualMinutes)],['OT Purpose',x.purpose],['Remarks',x.remarks],['Status',x.status],['Before Approval',x.before],['Approved By',x.beforeBy]];
  if(x.before==='Reject')pairs.push(['Before Reason',x.beforeReason]);
  pairs.push(['After Approval',x.after],['After Approved By',x.afterBy]);
  if(x.after==='Reject')pairs.push(['After Reason',x.afterReason]);
  return pairs;
}
function otEditableImageType(x,source,preview){
  return source==='report'&&!preview&&!x.readOnly?(x.uploadAfter?'After':x.uploadBefore?'Before':''):'';
}
function otSetEditMode(on){
  const selected=otSelected;if(!selected||selected.identity!==currentUser)return;
  const type=otEditableImageType(selected.x,selected.source,currentUser?.preview);
  selected.editing=!!on&&!!type;
  $('#otImageForm').classList.toggle('hidden',!selected.editing);
  $('#otDetailEdit').classList.toggle('hidden',!type||selected.editing);
  $('#otImageLabel').textContent='Add '+type+' Images';
  $('#otDetailTitle').textContent=(selected.editing?'Edit OT · ':'OT · ')+selected.x.name;
  $('#otDetailFiles').value='';
  if(selected.editing)$('#otDetailFiles').focus();
}
function otSetRejectMode(on){
  const selected=otSelected;if(!selected||selected.identity!==currentUser)return;
  selected.rejecting=!!on&&selected.source==='approval'&&!!selected.x.stage&&!currentUser?.preview&&!selected.x.readOnly;
  $('#otRejectFields').classList.toggle('hidden',!selected.rejecting);
  $('#otRejectButtons').classList.toggle('hidden',!selected.rejecting);
  $('#otDecisionButtons').classList.toggle('hidden',selected.rejecting);
  const reason=$('#otActionReason');reason.required=selected.rejecting;reason.value='';
  if(selected.rejecting)reason.focus();
}
function otPhotoActive(selected,seq,signal){
  return !signal.aborted&&seq===otDetailSeq&&otSelected===selected&&selected.identity===currentUser;
}
async function otLoadPhoto(selected,seq,signal,image,figure,preview){
  const caption=figure.querySelector('figcaption');
  try{
    if(!otPhotoActive(selected,seq,signal))return;
    const query=new URLSearchParams({id:selected.x.id,key:image.key,slot:String(image.slot),type:image.type});
    const response=await fetch('/api/ot/image?'+query,{cache:'no-store',credentials:'same-origin',signal,headers:preview?{'x-tbh-preview-email':preview}:{}});
    if(!response.ok)throw Error('Image not available.');
    const blob=await response.blob();
    if(!otPhotoActive(selected,seq,signal))return;
    if(!['image/jpeg','image/png'].includes(blob.type))throw Error('Unsupported image.');
    const u=URL.createObjectURL(blob);otPhotoUrls.push(u);
    const img=document.createElement('img');img.className='ot-evidence-photo';img.alt=image.type+' OT evidence '+image.slot;img.decoding='async';
    img.onerror=()=>{if(otPhotoActive(selected,seq,signal)){img.remove();caption.textContent=image.type+' Image '+image.slot+' · Image not available.'}};
    figure.insertBefore(img,caption);img.src=u;
    caption.textContent=image.type+' Image '+image.slot;
  }catch(e){
    if(otPhotoActive(selected,seq,signal))caption.textContent=image.type+' Image '+image.slot+' · Image not available. Close and reopen to retry.';
  }
}
async function otLoadPhotoQueue(selected,seq,signal,jobs,preview){
  let next=0;
  async function worker(){
    while(otPhotoActive(selected,seq,signal)&&next<jobs.length){
      const {image,figure}=jobs[next++];await otLoadPhoto(selected,seq,signal,image,figure,preview);
    }
  }
  await Promise.all(Array.from({length:Math.min(3,jobs.length)},()=>worker()));
}
function otOpenDetail(x,source){
  if(!x||otDetailBusy)return;otResetDetail();otSelected={x,source,identity:currentUser};const seq=otDetailSeq;
  $('#otDetailTitle').textContent='OT · '+x.name;
  const pairs=otDetailPairs(x);
  $('#otDetailInfo').innerHTML=pairs.map(([k,v])=>'<dt>'+esc(k)+'</dt><dd>'+esc(v||'—')+'</dd>').join('');
  const gallery=$('#otDetailImages'),jobs=[];
  for(const type of ['Before','After']){
    const h=document.createElement('h3');h.textContent=type+' Images';gallery.append(h);
    const images=x.images.filter(i=>i.type===type);
    if(!images.length){const p=document.createElement('p');p.className='ot-evidence-empty';p.textContent='No images';gallery.append(p);continue}
    const grid=document.createElement('div');grid.className='ot-evidence-grid';gallery.append(grid);
    for(const image of images){
      const figure=document.createElement('figure');figure.className='ot-evidence-item';
      const caption=document.createElement('figcaption');caption.textContent=type+' Image '+image.slot+' · Loading…';caption.setAttribute('role','status');
      figure.append(caption);grid.append(figure);jobs.push({image,figure});
    }
  }
  otSetEditMode(false);
  otSetRejectMode(false);
  $('#otActionForm').classList.toggle('hidden',source!=='approval'||!x.stage||!!currentUser?.preview||x.readOnly);
  const approveButton=$('#otActionForm button[value="approve"]');
  approveButton.disabled=!x.canApproveStage;
  if(source==='approval'&&x.stage&&!x.canApproveStage&&!currentUser?.preview)$('#otDetailMessage').textContent=(x.stage==='before'?'Before':'After')+' OT Image is required before approval.';
  $('#otDetailDialog').showModal();
  if(jobs.length){otPhotoController=new AbortController();void otLoadPhotoQueue(otSelected,seq,otPhotoController.signal,jobs,previewEmail)}
}
async function otDetailSubmit(e,kind){
  e.preventDefault();const selected=otSelected;if(!selected||selected.identity!==currentUser||currentUser?.preview||otDetailBusy)return;
  const {x,source}=selected;otDetailBusy=true;
  const buttons=$$('#otDetailDialog button');buttons.forEach(b=>b.disabled=true);
  try{
    if(kind==='image'){
      const type=otEditableImageType(x,source,currentUser?.preview);
      if(!selected.editing||!type)throw Error('Open Edit to add images.');
      const images=await otReadFiles($('#otDetailFiles'));if(!images.length)throw Error('Select images.');
      if(selected!==otSelected||selected.identity!==currentUser)return;
      await api('/api/ot/images',{method:'POST',body:JSON.stringify({id:x.id,type,revision:x.revision,images})});
    }else{
      const action=e.submitter?.value;if(!['approve','reject'].includes(action)||source!=='approval'||!x.stage||x.readOnly)return;
      if(action==='reject'&&(!selected.rejecting||!$('#otActionReason').value.trim()))throw Error('Rejection reason is required.');
      if(action==='approve'&&selected.rejecting)return;
      if(action==='approve'&&!x.canApproveStage)throw Error('Required OT Image is missing.');
      await api('/api/ot/approval',{method:'POST',body:JSON.stringify({id:x.id,stage:x.stage,revision:x.revision,action,reason:action==='reject'?$('#otActionReason').value.trim():''})});
    }
    if(selected!==otSelected||selected.identity!==currentUser)return;
    otResetDetail();toast(kind==='image'?'Images uploaded.':'OT approval saved.');
    if(source==='approval')loadApprovals();else otLoadReport();
  }catch(err){if(selected===otSelected)$('#otDetailMessage').textContent=err.message}
  finally{otDetailBusy=false;buttons.forEach(b=>b.disabled=false);if(otSelected===selected)$('#otActionForm button[value="approve"]').disabled=!x.canApproveStage;}
}
function otBind(){
  $('#otForm').onsubmit=otSubmit;$('#otCancel').onclick=()=>setView('report');
  $('#otMonth').onchange=otLoadReport;$('#otRefresh').onclick=otLoadReport;
  for(const id of ['otDepartment','otStatus','otSearch'])$('#'+id).oninput=()=>{otReportPage=1;otRenderReport()};
  $('#otPrev').onclick=()=>{otReportPage--;otRenderReport()};$('#otNext').onclick=()=>{otReportPage++;otRenderReport()};
  $('#otSortDate').onclick=()=>{otDescending=!otDescending;otReportPage=1;otRenderReport()};
  $('#otReportRows').onclick=e=>{const b=e.target.closest('[data-ot-record]');if(b)otOpenDetail(otReportData.find(x=>x.id===b.dataset.otRecord),'report')};
  $('#approvalRows').addEventListener('click',e=>{const b=e.target.closest('[data-ot-approve]');if(b)otOpenDetail(otApprovalItems.find(x=>x.id===b.dataset.otApprove),'approval')});
  $('#otImageForm').onsubmit=e=>otDetailSubmit(e,'image');$('#otActionForm').onsubmit=e=>otDetailSubmit(e,'approval');
  $('#otDetailEdit').onclick=()=>{if(!otDetailBusy)otSetEditMode(true)};
  $('#otEditCancel').onclick=()=>{if(!otDetailBusy)otSetEditMode(false)};
  $('#otRejectStart').onclick=()=>{if(!otDetailBusy)otSetRejectMode(true)};
  $('#otRejectCancel').onclick=()=>{if(!otDetailBusy)otSetRejectMode(false)};
  $('#otDetailClose').onclick=()=>{if(!otDetailBusy)otResetDetail()};
  $('#otDetailDialog').addEventListener('cancel',e=>{e.preventDefault();if(!otDetailBusy)otResetDetail()});
}
