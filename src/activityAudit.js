const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {malaysiaNow}=require('./attendance');
const MODULES=['Clock','Clock Late Approval','Clock Adjustment Approval','Leave','Leave Approval','Staff','Leave Entitlement','Calendar','Overtime','OT Approval','Claim','Claim Approval','Claim Entitlement'];
const ACTIONS=['Add','Edit','Approve','Reject','Remove','Clock','Adjustment'];
const DISPLAY_ACTIONS=['Submit OT','Upload Before Images','Upload After Images','Before Approve','Before Reject','After Approve','After Reject'];
// Explicit allowlists: never serialize request bodies, images, GPS, free-text medical reasons, tokens or attachment paths.
const FIELDS=new Set(['Date','Time','Type','Adjustment','Approval','Approve By','Start Date','End Date','Day','Level','Full/Half Day','BF','Attachment Count','Staff Name','Department','Department1','Permission','Permission1','Status','Join Date','Job Title','Reporting To','Gender','Year','Entitlement','Holiday','Leave Type','Estimated OT Minutes','After Approval','OT Activity','OT Stage','Claim Type','Total']);
const clean=(v,n=300)=>String(v??'').trim().slice(0,n);
function safeData(value){
  const out={};
  for(const [k,v] of Object.entries(value||{})){
    if(!FIELDS.has(k)||!(v===null||['string','number','boolean'].includes(typeof v)))continue;
    out[k]=typeof v==='string'?clean(v,500):v;
  }
  return out;
}
function changedFields(before,after){
  const a=safeData(before),b=safeData(after),old={},next={};
  for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
    if((a[key]??null)===(b[key]??null))continue;
    old[key]=a[key]??null;next[key]=b[key]??null;
  }
  return {before:old,after:next};
}
function makeActivity(user,meta,now=new Date()){
  if(!user||user.public||user.preview||!clean(user.staffCode)||!clean(user.email))return null;
  if(!MODULES.includes(meta.module)||!ACTIONS.includes(meta.action)||!clean(meta.recordId))throw Error('Invalid audit activity metadata');
  const diff=changedFields(meta.before,meta.after);
  const id=crypto.randomUUID();
  return {operationId:id,eventId:id+':Intent',at:now.toISOString(),day:malaysiaNow(now).date,staffId:clean(user.staffCode),name:clean(user.name),email:clean(user.email,254),department:clean(user.department),permission:clean(user.permission),module:meta.module,action:meta.action,recordId:clean(meta.recordId,500),targetStaffId:clean(meta.targetStaffId),...diff,result:'Intent'};
}
const INSERT='INSERT INTO public.user_activity_log(event_id,operation_id,occurred_at,local_day,staff_id,staff_name,email,department,permission,module,action,record_id,target_staff_id,before_data,after_data,result) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16) ON CONFLICT DO NOTHING';
const values=e=>[e.eventId,e.operationId,e.at,e.day,e.staffId,e.name,e.email,e.department,e.permission,e.module,e.action,e.recordId,e.targetStaffId,JSON.stringify(e.before),JSON.stringify(e.after),e.result];
class ActivityAudit{
  constructor({root,pool,enabled}){
    this.root=root;this.pool=pool;this.enabled=!!enabled&&!!pool;this.flushing=false;this.lastError=false;
    if(this.enabled){this.timer=setInterval(()=>{void this.flush()},15000);this.timer.unref?.();}
  }
  persist(e){
    fs.mkdirSync(this.root,{recursive:true,mode:0o700});
    const dest=path.join(this.root,e.operationId+'-'+e.result+'.json'),tmp=dest+'.'+crypto.randomUUID()+'.tmp';
    const fd=fs.openSync(tmp,'wx',0o600);
    try{fs.writeFileSync(fd,JSON.stringify(e));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
    fs.renameSync(tmp,dest);
    if(process.platform!=='win32'){const dir=fs.openSync(this.root,'r');try{fs.fsyncSync(dir)}finally{fs.closeSync(dir)}}
  }
  async run(user,meta,write){
    const event=makeActivity(user,meta);
    if(!event)return write(); // Public legacy mode and preview are not attributed to a real user. Preview mutations already blocked.
    if(!this.enabled)throw Object.assign(Error('Activity audit is unavailable. Please contact IT.'),{statusCode:503});
    try{this.persist(event)}catch{this.lastError=true;console.error('ACTIVITY_AUDIT_INTENT_WRITE_FAILED');throw Object.assign(Error('Unable to secure an audit record; no data change was attempted.'),{statusCode:503})}
    // Persist intent first. A crash or uncertain Sheets response leaves a reviewable unresolved intent.
    let result='Unconfirmed';
    try{const value=await write();result='Success';return value}
    finally{
      const outcome={...event,eventId:event.operationId+':'+result,result};
      try{this.persist(outcome)}
      catch{
        this.lastError=true;console.error('ACTIVITY_AUDIT_OUTCOME_SPOOL_FAILED');
        // Try SQL directly if the persistent disk queue is unavailable. The earlier intent remains durable.
        try{await this.pool.query(INSERT,values(outcome))}catch{console.error('ACTIVITY_AUDIT_OUTCOME_UNCONFIRMED')}
      }
      void this.flush();
    }
  }
  pending(){
    try{return fs.readdirSync(this.root).filter(n=>/^[a-f0-9-]{36}-(Intent|Success|Unconfirmed)\.json$/.test(n)).length}catch(e){if(e.code==='ENOENT')return 0;throw e}
  }
  async flush(){
    if(!this.enabled||this.flushing)return;
    this.flushing=true;let failed=false;
    try{
      fs.mkdirSync(this.root,{recursive:true,mode:0o700});
      const files=fs.readdirSync(this.root).filter(n=>/^[a-f0-9-]{36}-(Intent|Success|Unconfirmed)\.json$/.test(n)).sort().slice(0,200);
      for(const name of files){
        const file=path.join(this.root,name);let e;
        try{e=JSON.parse(fs.readFileSync(file,'utf8'))}catch(err){if(err.code==='ENOENT')continue;failed=true;console.error('ACTIVITY_AUDIT_SPOOL_INVALID');continue}
        await this.pool.query(INSERT,values(e));
        try{fs.unlinkSync(file)}catch(err){if(err.code!=='ENOENT')throw err}
      }
    }catch{failed=true;console.error('ACTIVITY_AUDIT_FLUSH_PENDING')}
    finally{this.flushing=false;this.lastError=failed||this.lastError}
  }
  async health(){
    if(!this.enabled)return false;
    try{
      const r=await this.pool.query("SELECT has_table_privilege(current_user,'public.user_activity_log','SELECT') AND has_table_privilege(current_user,'public.user_activity_log','INSERT') AND NOT has_table_privilege(current_user,'public.user_activity_log','UPDATE') AND NOT has_table_privilege(current_user,'public.user_activity_log','DELETE') AS ok");
      fs.mkdirSync(this.root,{recursive:true,mode:0o700});fs.accessSync(this.root,fs.constants.W_OK);
      return r.rows[0]?.ok===true;
    }catch{return false}
  }
  async list({day,module='',action='',staffId='',search='',result='',page=1,scopeIds=[]}){
    if(!this.enabled)throw Error('Activity log database is not configured.');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('Select a valid date.');
    if(module&&!MODULES.includes(module)||action&&![...ACTIONS,...DISPLAY_ACTIONS].includes(action)||result&&!['Success','Unconfirmed','Intent'].includes(result))throw Error('Invalid filter.');
    page=Math.min(100000,Math.max(1,Math.floor(Number(page)||1)));
    if(scopeIds!==null&&(!Array.isArray(scopeIds)||scopeIds.some(id=>typeof id!=='string'||!id)))throw Error('Invalid history scope.');
    const p=[day,module,action,clean(staffId),clean(search),result,scopeIds];
    // Preserve immutable raw events. Scope before matching, filter and paginate
    // after projecting user-level activities. Only confirmed, unambiguous pairs
    // merge. Legacy rows are identified conservatively by actor/key/time.
    const cte=`WITH latest AS (
      SELECT DISTINCT ON(operation_id) * FROM public.user_activity_log WHERE local_day=$1::date
      ORDER BY operation_id, CASE result WHEN 'Success' THEN 2 WHEN 'Unconfirmed' THEN 1 ELSE 0 END DESC
    ), scoped AS (
      SELECT * FROM latest WHERE ($7::text[] IS NULL OR COALESCE(NULLIF(target_staff_id,''),staff_id)=ANY($7::text[]))
    ), candidates AS (
      SELECT a.operation_id AS submit_id,b.operation_id AS image_id,
        CASE WHEN b.after_data->>'OT Activity'='Initial Before Images' THEN 'Explicit' ELSE 'Legacy time match' END AS match_kind,
        count(*) OVER(PARTITION BY a.operation_id) AS submit_matches,
        count(*) OVER(PARTITION BY b.operation_id) AS image_matches
      FROM scoped a JOIN scoped b ON a.record_id=b.record_id AND a.staff_id=b.staff_id
        AND a.target_staff_id=b.target_staff_id AND a.email=b.email AND a.operation_id<>b.operation_id
      WHERE a.module='Overtime' AND b.module='Overtime' AND a.action='Add' AND b.action='Add'
        AND a.result='Success' AND b.result='Success' AND a.after_data ? 'Estimated OT Minutes'
        AND a.after_data ? 'Date' AND b.after_data->>'Type'='Before' AND b.after_data ? 'Attachment Count'
        AND b.occurred_at>=a.occurred_at
        AND ((a.after_data->>'OT Activity'='Submit OT' AND b.after_data->>'OT Activity'='Initial Before Images')
          OR (NOT (a.after_data ? 'OT Activity') AND NOT (b.after_data ? 'OT Activity')
              AND b.occurred_at<=a.occurred_at+interval '5 seconds'))
    ), pairs AS (
      SELECT submit_id,image_id,match_kind FROM candidates WHERE submit_matches=1 AND image_matches=1
    ), projected AS (
      SELECT a.*,
        CASE
          WHEN a.module='Overtime' AND a.action='Add' AND a.after_data ? 'Estimated OT Minutes' THEN 'Submit OT'
          WHEN a.module='Overtime' AND a.action='Add' AND a.after_data->>'Type'='Before' THEN 'Upload Before Images'
          WHEN a.module='Overtime' AND a.action='Add' AND a.after_data->>'Type'='After' THEN 'Upload After Images'
          WHEN a.module='OT Approval' AND a.action IN ('Approve','Reject') AND (a.after_data->>'OT Stage'='Before' OR a.after_data ? 'Approval') AND NOT (a.after_data ? 'After Approval') THEN 'Before '||a.action
          WHEN a.module='OT Approval' AND a.action IN ('Approve','Reject') AND (a.after_data->>'OT Stage'='After' OR a.after_data ? 'After Approval') AND NOT (a.after_data ? 'Approval') THEN 'After '||a.action
          ELSE a.action
        END AS display_action,
        CASE WHEN b.operation_id IS NULL THEN a.after_data ELSE a.after_data || (b.after_data - 'OT Activity') END AS combined_after_data,
        p.match_kind AS grouping_basis,
        CASE WHEN b.operation_id IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(
          jsonb_build_object('operation_id',a.operation_id,'occurred_at',a.occurred_at,'action','Submit OT','result',a.result),
          jsonb_build_object('operation_id',b.operation_id,'occurred_at',b.occurred_at,'action','Upload Before Images','result',b.result)
        ) END AS related_operations
      FROM scoped a LEFT JOIN pairs p ON p.submit_id=a.operation_id LEFT JOIN scoped b ON b.operation_id=p.image_id
      WHERE NOT EXISTS (SELECT 1 FROM pairs x WHERE x.image_id=a.operation_id)
    ), filtered AS (
      SELECT * FROM projected WHERE ($2='' OR module=$2) AND ($3='' OR action=$3 OR display_action=$3)
        AND ($4='' OR staff_id=$4)
        AND ($5='' OR strpos(lower(concat_ws(' ',staff_name,staff_id,email,record_id,target_staff_id)),lower($5))>0)
        AND ($6='' OR result=$6)
    ) `;
    const [summary,rows,options]=await Promise.all([
      this.pool.query(cte+"SELECT count(*)::int AS total FROM filtered",p),
      this.pool.query(cte+"SELECT * FROM filtered ORDER BY occurred_at DESC,operation_id DESC LIMIT 10 OFFSET $8",[...p,(page-1)*10]),
      this.pool.query("SELECT DISTINCT staff_id,staff_name FROM public.user_activity_log WHERE local_day=$1::date AND ($2::text[] IS NULL OR COALESCE(NULLIF(target_staff_id,''),staff_id)=ANY($2::text[])) ORDER BY staff_name,staff_id",[day,scopeIds])
    ]);
    return {day,page,total:summary.rows[0].total,items:rows.rows,options:options.rows,pendingSync:scopeIds===null?this.pending():0,syncWarning:scopeIds===null&&this.lastError};
  }
}
module.exports={ActivityAudit,makeActivity,changedFields,MODULES,ACTIONS,DISPLAY_ACTIONS};
