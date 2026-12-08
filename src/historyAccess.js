const {activeLeaveStaff,itStaff}=require('./leave');
const {canPreview}=require('./preview');
const {webRole,reportingTo}=require('./hierarchy');
const key=v=>String(v??'').trim();
const upper=v=>key(v).toUpperCase();
// null means denied; {ids:null} means company-wide. Otherwise scope by affected employee.
function historyScope(actor,rows,previewHeader,effective=actor){
  if(!actor||actor.public||actor.preview||!activeLeaveStaff(actor,rows))return null;
  if(previewHeader===undefined){
    if(effective?.preview||key(effective?.staffCode)!==key(actor.staffCode))return null;
  }else{
    if(!canPreview(actor,'sso')||!itStaff(actor,rows)||!effective?.preview||!key(previewHeader)||key(effective.email).toLowerCase()!==key(previewHeader).toLowerCase())return null;
  }
  const staff=activeLeaveStaff(effective,rows);
  if(!staff)return null;
  if(['HR','IT','MANAGEMENT'].includes(upper(staff.Department1))||webRole(staff)==='TOP')return {ids:null};
  const counts=new Map();
  for(const row of rows){const id=key(row.Key);if(id)counts.set(id,(counts.get(id)||0)+1);}
  const ids=new Set([key(staff.Key)]);
  // Unique keys and visited set prevent ambiguous or circular relationships.
  let changed=true;
  while(changed){
    changed=false;
    for(const row of rows){
      const id=key(row.Key);
      if(id&&counts.get(id)===1&&!ids.has(id)&&ids.has(reportingTo(row))){
        ids.add(id);changed=true;
      }
    }
  }
  return {ids:[...ids]};
}
module.exports={historyScope};
