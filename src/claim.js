'use strict';
const {activeLeaveStaff}=require('./leave');
const {canOpenLeaveApproval}=require('./leaveApproval');
const {reportingTo}=require('./hierarchy');
const {normalizeDate}=require('./attendance');
const str=v=>String(v??'').trim();
const HEADERS={
  Claim:['Key','Date','Staff Name','Medical Certificate','Medical Expenses','Clinic','Amount','Remarks','Approval','Process By','Clinic Image','Last User Update','Last Date Update','Extra_0','Extra_1','Extra_2'],
  Claim_Entitlement:['Year','Staff Name','Claim Type','Total','Permission'],
  Claim_Type:['Key','Claim Type','Staff Benefits','Claim Period','Limit','Account']
};
function parse(name,raw){
  const headers=HEADERS[name];
  if(!headers||!Array.isArray(raw)||!Array.isArray(raw[0])||headers.some((h,i)=>raw[0][i]!==h)||raw[0].slice(headers.length).some(v=>str(v)))throw Object.assign(Error('Claim worksheet headers changed. Contact IT.'),{statusCode:409});
  return raw.slice(1).filter(row=>row.some(v=>str(v))).map(row=>Object.fromEntries(headers.map((h,i)=>[h,row[i]??''])));
}
function owner(value,staff){
  const ref=str(value);
  if(!ref)return null;
  const matches=staff.filter(s=>str(s.Key)===ref||str(s['Staff Name']).toLowerCase()===ref.toLowerCase());
  if(matches.length!==1||!str(matches[0].Key)||staff.filter(s=>str(s.Key)===str(matches[0].Key)).length!==1)return null;
  return matches[0];
}
function uniqueClaims(rows){
  const counts=new Map();
  for(const r of rows){const id=str(r.Key);if(id)counts.set(id,(counts.get(id)||0)+1)}
  return rows.filter(r=>counts.get(str(r.Key))===1);
}
function status(value){const v=str(value).toLowerCase();return ({pending:'Pending',approved:'Approved',approve:'Approved',rejected:'Rejected',reject:'Rejected',cancelled:'Cancelled',canceled:'Cancelled'})[v]||'Unverified'}
function item(r,staff){
  return {id:str(r.Key),date:normalizeDate(r.Date)||'',name:str(staff['Staff Name']),department:str(staff.Department1),amount:str(r.Amount),status:status(r.Approval)};
}
function types(rows){
  const counts=new Map();for(const r of rows){const id=str(r.Key);if(id)counts.set(id,(counts.get(id)||0)+1)}
  return rows.filter(r=>counts.get(str(r.Key))===1&&str(r['Claim Type'])).map(r=>({key:str(r.Key),name:str(r['Claim Type']),staffBenefits:str(r['Staff Benefits']),period:str(r['Claim Period']),limit:str(r.Limit)}));
}
function ownRecords(rows,staff,self){
  return uniqueClaims(rows).flatMap(r=>{const s=owner(r['Staff Name'],staff);return s&&str(s.Key)===str(self.Key)?[item(r,s)]:[]});
}
function ownEntitlements(rows,staff,self){
  return rows.flatMap(r=>{const s=owner(r['Staff Name'],staff);return s&&str(s.Key)===str(self.Key)?[{year:str(r.Year),type:str(r['Claim Type']),total:str(r.Total)}]:[]});
}
function approvalRecords(rows,staff,self){
  const hr=str(self.Department1).toUpperCase()==='HR';
  return uniqueClaims(rows).flatMap(r=>{
    const s=owner(r['Staff Name'],staff);
    if(!s||str(s.Key)===str(self.Key)||status(r.Approval)!=='Pending'||(!hr&&reportingTo(s)!==str(self.Key)))return [];
    return [item(r,s)];
  });
}
function createClaimReader({sheets,authMode,rowsToObjects,json}){
  return async function routeClaim(req,res,url,user){
    if(authMode!=='sso'||!user||user.public)return json(res,403,{error:'Claim requires an active staff account.'});
    if(req.method!=='GET')return json(res,405,{error:'Claim transactions are not enabled.'});
    const staff=rowsToObjects(await sheets.get('Staff!A:AI')),self=activeLeaveStaff(user,staff);
    if(!self)return json(res,403,{error:'Claim requires an active staff account.'});
    try{
      if(url.pathname==='/api/claim/form'){
        const master=types(parse('Claim_Type',await sheets.get('Claim_Type!A:Z')));
        return json(res,200,{staffName:str(self['Staff Name']),department:str(self.Department1),types:master,readOnly:true,transactionsEnabled:false});
      }
      if(url.pathname==='/api/claim/report'){
        const [c,e]=await Promise.all([sheets.get('Claim!A:Z'),sheets.get('Claim_Entitlement!A:Z')]);
        return json(res,200,{items:ownRecords(parse('Claim',c),staff,self),entitlements:ownEntitlements(parse('Claim_Entitlement',e),staff,self),readOnly:true,transactionsEnabled:false});
      }
      if(url.pathname==='/api/claim/approval'){
        if(!canOpenLeaveApproval(user,staff))return json(res,403,{error:'Claim approval view requires an assigned approver or HR.'});
        const rows=parse('Claim',await sheets.get('Claim!A:Z'));
        return json(res,200,{items:approvalRecords(rows,staff,self),readOnly:true,transactionsEnabled:false});
      }
      return json(res,404,{error:'Claim route not found.'});
    }catch(e){return json(res,e.statusCode===409?409:503,{error:e.statusCode===409?e.message:'Claim data is temporarily unavailable.'});}
  };
}
module.exports={HEADERS,parse,owner,types,ownRecords,ownEntitlements,approvalRecords,createClaimReader};
