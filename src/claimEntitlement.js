'use strict';
const crypto=require('node:crypto');
const {activeLeaveStaff}=require('./leave');
const {hrStaff,yearValue}=require('./entitlement');
const {HEADERS,parse,owner,types,money}=require('./claim');
const str=v=>String(v??'').trim();
const EDITORS=new Set(['pengkeeapps@gmail.com','bb16png@gmail.com']);
function permissions(user,staff){
  const active=!!activeLeaveStaff(user,staff);
  const listed=active&&EDITORS.has(str(user?.email).toLowerCase());
  return {view:active&&(!!hrStaff(user,staff)||listed),edit:listed&&!user?.preview};
}
const range='Claim_Entitlement!A:Z',masterRange='Claim_Type!A:Z';
const fail=(message,statusCode=409)=>Object.assign(Error(message),{statusCode});
const snapshot=row=>crypto.createHash('sha256').update(JSON.stringify(row.map(str))).digest('hex');
function staffOptions(staff){
  return staff.filter(s=>str(s.Status).toUpperCase()==='ACTIVE'&&str(s.Key)&&str(s['Staff Name'])&&owner(s.Key,staff)===s).map(s=>({id:str(s.Key),name:str(s['Staff Name']),department:str(s.Department1)})).sort((a,b)=>a.name.localeCompare(b.name)||a.id.localeCompare(b.id));
}
function entitlementRows(raw,staff,master,year){
  parse('Claim_Entitlement',raw);
  const records=raw.slice(1).map((r,i)=>({index:i+2,values:HEADERS.Claim_Entitlement.map((_,j)=>str(r[j]))})).filter(r=>r.values.some(Boolean)&&r.values[0]===year);
  const entries=records.map(r=>{
    const [y,ref,type,total,permission]=r.values,target=owner(ref,staff);
    const matches=master.filter(t=>t.key===type||t.name===type);
    const item={year:y,staffId:target?str(target.Key):'',name:target?str(target['Staff Name']):ref,department:target?str(target.Department1):'',type:matches.length===1?matches[0].name:type,typeKey:matches.length===1?matches[0].key:'',total,permission,revision:snapshot(r.values),row:r.index,issue:''};
    if(!target||matches.length!==1)item.issue='Unresolved staff or Claim Type';
    else if(str(target.Status).toUpperCase()!=='ACTIVE')item.issue='Inactive staff';
    else if(money(total)===null)item.issue='Invalid total';
    return item;
  });
  for(const e of entries)if(e.staffId&&e.typeKey&&entries.filter(x=>x.staffId===e.staffId&&x.typeKey===e.typeKey).length>1)e.issue='Duplicate entitlement';
  return entries.sort((a,b)=>a.name.localeCompare(b.name)||a.type.localeCompare(b.type));
}
function savePlan(raw,staff,master,body){
  const year=yearValue(body?.year),cents=money(body?.total),staffId=str(body?.staffId),typeKey=str(body?.typeKey),permission=body?.permission;
  if(!year||cents===null||typeof permission!=='string'||permission.length>300||/[\x00-\x1f]/.test(permission))throw fail('Enter a valid year, total and permission.',400);
  const target=staffOptions(staff).find(s=>s.id===staffId),type=master.find(t=>t.key===typeKey);
  if(!target||!type||master.filter(t=>t.key===typeKey||t.name===type.name).length!==1)throw fail('Select active staff and a valid Claim Type.',400);
  const entries=entitlementRows(raw,staff,master,year),matches=entries.filter(e=>e.staffId===staffId&&e.typeKey===typeKey);
  if(matches.length>1||entries.some(e=>!e.staffId||!e.typeKey))throw fail('Duplicate or unresolved entitlement rows. Review the worksheet first.');
  const old=matches[0];
  if(old?body.revision!==old.revision:!!body.revision)throw fail('Entitlement changed. Refresh before saving.');
  // Preserve the stored references on edit; new rows use unique Staff.Key and Claim_Type.Key.
  const existing=old?raw[old.row-1]:null;
  const row=[Number(year),existing?existing[1]:staffId,existing?existing[2]:type.key,cents/100,permission.trim()];
  return {year,staffId,typeKey,total:cents/100,permission:permission.trim(),row,index:old?.row,old,revision:old?.revision||''};
}
function createHandler({sheets,authMode,rowsToObjects,json,readJson,lock,audit}){
  const loadStaff=async()=>rowsToObjects(await sheets.get('Staff!A:AI'));
  const loadTypes=async()=>types(parse('Claim_Type',await sheets.get(masterRange)));
  return async function route(req,res,url,user){
    if(authMode!=='sso')return json(res,403,{error:'Active HR Settings account required.'});
    try{
      const staff=await loadStaff(),access=permissions(user,staff);
      if(!access.view)return json(res,403,{error:'Claim Entitlement access denied.'});
      if(req.method==='GET'&&url.pathname==='/api/hr/claim-entitlements'){
        const year=yearValue(url.searchParams.get('year'));
        if(!year)throw fail('Select a valid year.',400);
        const [raw,master]=await Promise.all([sheets.get(range,'UNFORMATTED_VALUE'),loadTypes()]);
        return json(res,200,{year,staff:staffOptions(staff),types:master.map(t=>({key:t.key,name:t.name})),items:entitlementRows(raw,staff,master,year),readOnly:!access.edit});
      }
      if(req.method!=='POST'||url.pathname!=='/api/hr/claim-entitlements/save')return json(res,405,{error:'Method not allowed.'});
      if(!access.edit)return json(res,403,{error:'Claim Entitlement editing is restricted to the configured editor accounts.'});
      const body=await readJson(req);
      return await lock('claim-entitlement-write',async()=>{
        const fresh=await loadStaff();
        if(!permissions(user,fresh).edit)throw fail('Claim Entitlement edit access denied.',403);
        const master=await loadTypes(),raw=await sheets.get(range,'UNFORMATTED_VALUE'),p=savePlan(raw,fresh,master,body);
        await audit.run(user,{module:'Claim Entitlement',action:p.old?'Edit':'Add',recordId:[p.staffId,p.year,p.typeKey].join(' | '),targetStaffId:p.staffId,before:p.old?{Year:p.year,'Claim Type':p.typeKey,Total:p.old.total,Permission:p.old.permission}:{},after:{Year:p.year,'Claim Type':p.typeKey,Total:p.total,Permission:p.permission}},async()=>{
          // Re-resolve the row immediately before mutation, including changes made in AppSheet.
          const latestStaff=await loadStaff();
          if(!permissions(user,latestStaff).edit)throw fail('Claim Entitlement edit access denied.',403);
          const q=savePlan(await sheets.get(range,'UNFORMATTED_VALUE'),latestStaff,await loadTypes(),body);
          if(q.index)await sheets.update('Claim_Entitlement!A'+q.index+':E'+q.index,q.row,'RAW');
          else await sheets.append('Claim_Entitlement!A:E',q.row,'RAW');
        });
        return json(res,200,{ok:true});
      });
    }catch(e){return json(res,[400,403,409].includes(e.statusCode)?e.statusCode:503,{error:[400,403,409].includes(e.statusCode)?e.message:'Claim Entitlement data is temporarily unavailable.'});}
  };
}
module.exports={permissions,staffOptions,entitlementRows,savePlan,createHandler};
