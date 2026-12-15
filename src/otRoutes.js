'use strict';
const crypto=require('crypto');
const OT=require('./overtime');
const {OTDrive}=require('./otDrive');
const {activeLeaveStaff}=require('./leave');
const {rowsToObjects,malaysiaNow,normalizeDate}=require('./attendance');
const {str,fail}=OT;
function createOTHandler({sheets,lock,audit,cache,readJson,json,loadClock,loadDateDim,loadStaffSchedule,loadScheduleRules,authMode,drive=new OTDrive()}){
  const freshStaff=async()=>rowsToObjects(await sheets.get('Staff!A:AI'));
  const rawOT=()=>sheets.get('OT!A:Y');
  const rawImages=()=>sheets.get('OT_Image!A:J');
  const rows=async()=>{const [raw,imageRaw]=await Promise.all([rawOT(),rawImages()]);OT.parse(raw,OT.OT_HEADERS);const allImages=OT.parse(imageRaw,OT.IMAGE_HEADERS),images=OT.uniqueRows(allImages);return {raw,imageRaw,images,allImages}};
  const letter=i=>String.fromCharCode(65+i);
  async function update(row,changes){await sheets.batchUpdateValues(Object.entries(changes).map(([h,v])=>({range:'OT!'+letter(OT.OT_HEADERS.indexOf(h))+row,values:[[v]]})),'RAW');cache.delete('ot')}
  function checkActor(user,staff){const a=activeLeaveStaff(user,staff);if(!a||authMode!=='sso')fail(403,'Overtime requires an active staff account.');return a}
  function checkWrite(user){if(user.preview||user.public)fail(403,'Read-only session.');}
  function checkedImages(input,type){
    if(!Array.isArray(input)||input.length<1||input.length>5)fail(400,type+' OT Images: select 1 to 5 images.');
    const data=input.map(OT.imageBytes);
    if(data.reduce((n,x)=>n+x.bytes.length,0)>8*1024*1024)fail(400,'Combined images must not exceed 8 MB.');
    return data;
  }
  async function verifyApprovalEvidence(evidence,stage){
    const type=OT.approvalEvidenceType(stage);
    OT.requireApprovalEvidence(evidence,stage);
    // Verify at least one actual retrievable file. Missing/unsupported legacy paths
    // cannot be treated as evidence merely because their cells are nonempty.
    for(const image of evidence.filter(x=>x.type===type)){
      try{const file=await drive.download(image.path);if(file.bytes?.length&&['image/jpeg','image/png'].includes(file.mime))return;}
      catch(e){if(e.statusCode!==404)throw e;}
    }
    fail(409,type+' OT Image is missing or unavailable. Upload valid evidence before approval.');
  }
  async function imageUpload({id,type,images,user,existing,expectedRevision}){
    const key=OT.imageKey(id,type,images);
    function priorKey(list){const matches=list.filter(x=>str(x.record.Key)===key);if(matches.length>1||matches.some(x=>str(x.record['Ref Key'])!==id||str(x.record.Type)!==type))fail(409,'Image reference conflict.');return matches.length===1;}
    if(priorKey(existing))return key;
    await drive.ready();
    const paths=[];
    for(const [i,image] of images.entries())paths.push(await drive.upload(key+'.Image_'+(i+1)+'.'+image.ext,image));
    // A Drive upload can take seconds; recheck the shared sheet before appending.
    const latest=await rows(),staff=await freshStaff(),self=checkActor(user,staff);
    const {record}=OT.findRecord(latest.raw,id),target=OT.owner(record,staff);
    if(!target||str(target.Key)!==str(self.Key))fail(403,'Image upload is not authorized.');
    if(priorKey(latest.allImages))return key;
    OT.requireRevision(record,OT.imagesFor(record,latest.images),expectedRevision);
    const r=[key,id,type,...Array.from({length:5},(_,i)=>paths[i]||''),str(user.email),OT.stamp(new Date())];
    await sheets.append('OT_Image!A:J',r,'RAW');return key;
  }
  return async function routeOT(req,res,url,user){
    const p=url.pathname,method=req.method;
    if(!p.startsWith('/api/ot/'))return false;
    const staff=await freshStaff(),actor=checkActor(user,staff);
    if(method==='GET'&&p==='/api/ot/form'){
      return json(res,200,{id:'OT-'+crypto.randomBytes(16).toString('hex'),name:actor['Staff Name'],department:actor.Department1,date:malaysiaNow().date,readOnly:!!user.preview,imagesConfigured:drive.configured()});
    }
    if(method==='GET'&&(p==='/api/ot/list'||p==='/api/ot/approval')){
      const {raw,imageRaw}=await rows();
      if(p.endsWith('/approval')&&!OT.canOpen(user,staff))fail(403,'OT approval is not authorized.');
      // Narrow report date range before attendance calculation; older records remain accessible by month.
      const month=url.searchParams.get('month')||malaysiaNow().date.slice(0,7);
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))fail(400,'Invalid month.');
      const [clockRows,dateDimRows,scheduleAssignments,scheduleRules]=await Promise.all([loadClock(),loadDateDim(),loadStaffSchedule(),loadScheduleRules()]);
      const items=OT.makeItems({raw,imageRaw,staff,user,clockRows,dateDimRows,scheduleAssignments,scheduleRules,month:p.endsWith('/list')?month:'',pendingOnly:p.endsWith('/approval')});
      return json(res,200,{items:p.endsWith('/approval')?items.filter(x=>x.stage):items,readOnly:!!user.preview,imagesConfigured:drive.configured()});
    }
    if(method==='GET'&&p==='/api/ot/image'){
      const {raw,images}=await rows(),{record}=OT.findRecord(raw,url.searchParams.get('id'));
      if(!OT.canView(actor,OT.owner(record,staff)))fail(404,'OT record not found.');
      const slot=Number(url.searchParams.get('slot')),type=url.searchParams.get('type'),key=url.searchParams.get('key');
      const image=OT.imagesFor(record,images).find(x=>x.key===key&&x.type===type&&x.slot===slot);
      if(!image)fail(404,'Image not found.');
      const f=await drive.download(image.path);
      res.writeHead(200,{'content-type':f.mime,'content-length':f.bytes.length,'cache-control':'private, no-store','x-content-type-options':'nosniff'});res.end(f.bytes);return;
    }
    if(method!=='POST'||!['/api/ot/submit','/api/ot/images','/api/ot/approval'].includes(p))fail(405,'Method not allowed.');
    checkWrite(user);
    const body=await readJson(req);
    return lock('ot-write',async()=>{
      const fresh=await freshStaff(),self=checkActor(user,fresh),{raw,images,allImages}=await rows(),now=new Date();
      if(p==='/api/ot/submit'){
        const v=OT.validateApplication(body,self,now),data=checkedImages(body.images,'Before');
        const existing=OT.parse(raw,OT.OT_HEADERS).filter(x=>str(x.record.Key)===v.id);
        if(existing.length){
          if(existing.length!==1||str(existing[0].record['Staff Name'])!==str(self.Key))fail(409,'OT reference conflict.');
          const r=existing[0].record;
          if(OT.otDate(r.Date)!==v.date||OT.duration(r['Estimated Hours of OT'])!==v.minutes||str(r['OT Purpose'])!==v.purpose||str(r.Remarks)!==v.remarks)fail(409,'This request already exists with different details. Open OT Submission.');
          if(OT.approval(r.Approval)!=='Pending'||OT.approval(r['After Approval'])!=='Pending'){
            if(OT.hasEvidence(OT.imagesFor(r,images),'Before'))return json(res,200,{ok:true,id:v.id,imagesSaved:true});
            fail(409,'OT stage changed. Open OT Submission.');
          }
        }else{
          await drive.ready();
          await audit.run(user,{module:'Overtime',action:'Add',recordId:v.id,targetStaffId:self.Key,after:{Date:v.date,'Estimated OT Minutes':v.minutes,Approval:'Pending','OT Activity':'Submit OT'}},async()=>{await sheets.append('OT!A:Y',OT.makeRow(v,self,user,now),'RAW');cache.delete('ot')});
        }
        // Sheets and Drive cannot commit atomically. Recover the same application
        // by key if the evidence write fails; it remains unapprovable until repaired.
        try{
          const latest=await rows(),r=OT.findRecord(latest.raw,v.id).record;
          if(str(r['Staff Name'])!==str(self.Key)||OT.approval(r.Approval)!=='Pending'||OT.approval(r['After Approval'])!=='Pending')fail(409,'OT stage changed. Refresh.');
          const expectedRevision=OT.revision(r,OT.imagesFor(r,latest.images));
          await audit.run(user,{module:'Overtime',action:'Add',recordId:v.id,targetStaffId:self.Key,after:{Type:'Before','Attachment Count':data.length,'OT Activity':existing.length?'Upload Before Images':'Initial Before Images'}},async()=>imageUpload({id:v.id,type:'Before',images:data,user,existing:latest.allImages,expectedRevision}));
          return json(res,200,{ok:true,id:v.id,imagesSaved:true});
        }catch{
          return json(res,200,{ok:true,id:v.id,imagesSaved:false,message:'Application saved, but Before Images could not be confirmed. Approval is blocked until evidence is available. Retry Save or open OT Submission to upload images.'});
        }
      }
      const {record}=OT.findRecord(raw,body.id),target=OT.owner(record,fresh),evidence=OT.imagesFor(record,images);
      if(p==='/api/ot/images'){
        if(!target||str(target.Key)!==str(self.Key))fail(403,'Image upload is not authorized.');
        const type=body.type,b=OT.approval(record.Approval),a=OT.approval(record['After Approval']);
        if(!((type==='Before'&&b==='Pending'&&a==='Pending')||(type==='After'&&b==='Approve'&&a==='Pending')))fail(409,'OT image stage changed. Refresh.');
        const data=checkedImages(body.images,type);
        const keyForRetry=OT.imageKey(str(record.Key),type,data);
        const same=allImages.filter(x=>str(x.record.Key)===keyForRetry);
        if(same.length>1||same.some(x=>str(x.record['Ref Key'])!==str(record.Key)||str(x.record.Type)!==type))fail(409,'Image reference conflict.');
        if(same.length===1)return json(res,200,{ok:true,key:keyForRetry});
        const expectedRevision=body.revision??(type==='Before'?OT.revision(record,evidence):null);
        OT.requireRevision(record,evidence,expectedRevision);
        let key;
        await audit.run(user,{module:'Overtime',action:'Add',recordId:str(record.Key),targetStaffId:self.Key,after:{Type:type,'Attachment Count':data.length,'OT Activity':'Upload '+type+' Images'}},async()=>{key=await imageUpload({id:str(record.Key),type,images:data,user,existing:allImages,expectedRevision})});
        return json(res,200,{ok:true,key});
      }
      const changes=OT.approvalChange(record,evidence,self,target,body,user,now);
      OT.requireRevision(record,evidence,body.revision);
      if(body.action==='approve')await verifyApprovalEvidence(evidence,body.stage);
      await audit.run(user,{module:'OT Approval',action:body.action==='approve'?'Approve':'Reject',recordId:str(record.Key),targetStaffId:target.Key,before:{Approval:record.Approval,'After Approval':record['After Approval']},after:{Approval:changes.Approval??record.Approval,'After Approval':changes['After Approval']??record['After Approval'],'OT Stage':body.stage==='before'?'Before':'After',Date:OT.otDate(record.Date),'Estimated OT Minutes':OT.duration(record['Estimated Hours of OT']),'Attachment Count':evidence.filter(x=>x.type===OT.approvalEvidenceType(body.stage)).length}},async()=>{
        // Resolve by key again immediately before the write, including fresh authorization.
        const staffNow=await freshStaff(),actorNow=checkActor(user,staffNow),latest=await rows();
        const current=OT.findRecord(latest.raw,body.id),targetNow=OT.owner(current.record,staffNow);
        const currentEvidence=OT.imagesFor(current.record,latest.images);
        OT.requireRevision(current.record,currentEvidence,body.revision);
        const delta=OT.approvalChange(current.record,currentEvidence,actorNow,targetNow,body,user,now);
        await update(current.row,delta);
        // This is detection, not an atomic compare-and-swap. Never auto-retry or undo.
        const verified=OT.findRecord(await rawOT(),body.id).record;
        const stageFields=body.stage==='before'?['Approval','Approved By','Before Reason']:['After Approval','After Approved By','After Reason'];
        if(str(verified['Staff Name'])!==str(targetNow.Key)||stageFields.some(h=>str(verified[h])!==str(delta[h])))
          fail(409,'OT write outcome is uncertain. Refresh and contact HR if the result differs.');
      });
      return json(res,200,{ok:true});
    });
  };
}
module.exports={createOTHandler};
