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
  const rows=async()=>{const [raw,imageRaw]=await Promise.all([rawOT(),rawImages()]);OT.parse(raw,OT.OT_HEADERS);const images=OT.uniqueRows(OT.parse(imageRaw,OT.IMAGE_HEADERS));return {raw,imageRaw,images}};
  const letter=i=>String.fromCharCode(65+i);
  async function update(row,changes){await sheets.batchUpdateValues(Object.entries(changes).map(([h,v])=>({range:'OT!'+letter(OT.OT_HEADERS.indexOf(h))+row,values:[[v]]})),'RAW');cache.delete('ot')}
  function checkActor(user,staff){const a=activeLeaveStaff(user,staff);if(!a||authMode!=='sso')fail(403,'Overtime requires an active staff account.');return a}
  function checkWrite(user){if(user.preview||user.public)fail(403,'Read-only session.');}
  async function imageUpload({id,type,images,user,existing}){
    const key=OT.imageKey(id,type,images),prior=existing.find(x=>str(x.record.Key)===key);
    if(prior){if(str(prior.record['Ref Key'])!==id||str(prior.record.Type)!==type)fail(409,'Image reference conflict.');return key;}
    await drive.ready();
    const paths=[];
    for(const [i,image] of images.entries())paths.push(await drive.upload(key+'.Image_'+(i+1)+'.'+image.ext,image));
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
      const source=p.endsWith('/list')?[raw[0],...raw.slice(1).filter(r=>(normalizeDate(r[1])||'').startsWith(month))]:raw;
      const [clockRows,dateDimRows,scheduleAssignments,scheduleRules]=await Promise.all([loadClock(),loadDateDim(),loadStaffSchedule(),loadScheduleRules()]);
      const items=OT.makeItems({raw:source,imageRaw,staff,user,clockRows,dateDimRows,scheduleAssignments,scheduleRules});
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
      const fresh=await freshStaff(),self=checkActor(user,fresh),{raw,images}=await rows(),now=new Date();
      if(p==='/api/ot/submit'){
        const v=OT.validateApplication(body,self,now);
        const existing=OT.parse(raw,OT.OT_HEADERS).filter(x=>str(x.record.Key)===v.id);
        if(existing.length){
          if(existing.length!==1||str(existing[0].record['Staff Name'])!==str(self.Key))fail(409,'OT reference conflict.');
          return json(res,200,{ok:true,id:v.id});
        }
        await audit.run(user,{module:'Overtime',action:'Add',recordId:v.id,targetStaffId:self.Key,after:{Date:v.date,'Estimated OT Minutes':v.minutes,Approval:'Pending'}},async()=>{await sheets.append('OT!A:Y',OT.makeRow(v,self,user,now),'RAW');cache.delete('ot')});
        return json(res,200,{ok:true,id:v.id});
      }
      const {row,record}=OT.findRecord(raw,body.id),target=OT.owner(record,fresh);
      if(p==='/api/ot/images'){
        if(!target||str(target.Key)!==str(self.Key))fail(403,'Image upload is not authorized.');
        const type=body.type,b=OT.approval(record.Approval),a=OT.approval(record['After Approval']);
        if(!((type==='Before'&&b==='Pending'&&a==='Pending')||(type==='After'&&b==='Approve'&&a==='Pending')))fail(409,'OT image stage changed. Refresh.');
        if(!Array.isArray(body.images)||body.images.length<1||body.images.length>5)fail(400,'Select 1 to 5 images.');
        const data=body.images.map(OT.imageBytes);
        if(data.reduce((n,x)=>n+x.bytes.length,0)>8*1024*1024)fail(400,'Combined images must not exceed 8 MB.');
        let key;
        await audit.run(user,{module:'Overtime',action:'Add',recordId:str(record.Key),targetStaffId:self.Key,after:{Type:type,'Attachment Count':data.length}},async()=>{key=await imageUpload({id:str(record.Key),type,images:data,user,existing:images})});
        return json(res,200,{ok:true,key});
      }
      const changes=OT.approvalChange(record,OT.imagesFor(record,images),self,target,body,user,now);
      await audit.run(user,{module:'OT Approval',action:body.action==='approve'?'Approve':'Reject',recordId:str(record.Key),targetStaffId:target.Key,before:{Approval:record.Approval,'After Approval':record['After Approval']},after:{Approval:changes.Approval??record.Approval,'After Approval':changes['After Approval']??record['After Approval']}},async()=>update(row,changes));
      return json(res,200,{ok:true});
    });
  };
}
module.exports={createOTHandler};
