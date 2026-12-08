const fs=require('fs'),path=require('path'),crypto=require('crypto'),net=require('net');
const {malaysiaNow}=require('./attendance');
const {hrStaff}=require('./entitlement');
const {canPreview}=require('./preview');
const EVENTS=['Login','Access','Logout','Failed Login'];
const clean=(v,n=200)=>String(v??'').trim().slice(0,n);
function deviceInfo(ua){
  ua=clean(ua,1000);
  const tablet=/iPad|Tablet|Android(?!.*Mobile)/i.test(ua)||/Macintosh.*Mobile/i.test(ua);
  const deviceType=tablet?'Tablet':/Android|iPhone|iPod|Mobile/i.test(ua)?'Mobile':/Windows|Macintosh|X11|Linux|CrOS/i.test(ua)?'Desktop':'Unknown';
  const os=/iPhone|iPad|iPod|Macintosh.*Mobile/i.test(ua)?'iOS':/Android/i.test(ua)?'Android':/Windows/i.test(ua)?'Windows':/CrOS/i.test(ua)?'ChromeOS':/Macintosh|Mac OS X/i.test(ua)?'macOS':/Linux|X11/i.test(ua)?'Linux':'Unknown';
  const browser=/Edg|Edge/i.test(ua)?'Edge':/OPR|Opera/i.test(ua)?'Opera':/Firefox|FxiOS/i.test(ua)?'Firefox':/Chrome|CriOS/i.test(ua)?'Chrome':/Safari/i.test(ua)?'Safari':'Unknown';
  return {deviceType,os,browser};
}
function makeEvent({event,user,deviceId,ip,ua,remark='',now=new Date()}){
  if(!EVENTS.includes(event)||user?.preview||user?.public)return null;
  if(event!=='Failed Login'&&!user?.staffCode)return null;
  const staffId=clean(user?.staffCode),localDay=malaysiaNow(now).date;
  const id=event==='Access'?crypto.createHash('sha256').update(JSON.stringify([staffId,deviceId,localDay,'Access'])).digest('hex'):crypto.randomUUID();
  return {id,at:now.toISOString(),day:localDay,staffId,name:clean(user?.name),email:clean(user?.email,254),department:clean(user?.department),event,result:event==='Failed Login'?'Failed':'Success',deviceId:clean(deviceId,128),...deviceInfo(ua),ip:net.isIP(ip||'')?ip:null,remark:clean(remark,200)};
}
function realAccessAllowed(actor,previewHeader,body){
  return !!actor&&!actor.public&&!actor.preview&&!!actor.staffCode&&previewHeader===undefined&&body?.preview!==true;
}
function canReadAudit(actor,staffRows,previewHeader,effective=actor){
  if(!realAccessAllowed(actor,undefined,{}))return false;
  const realStaff=hrStaff(actor,staffRows);
  if(!realStaff)return false;
  if(previewHeader===undefined)return !effective?.preview&&effective?.staffCode===actor.staffCode;
  // The existing designated IT preview account must itself have real audit access.
  // The selected active HR/IT identity must independently qualify.
  if(!canPreview(actor,'sso')||clean(realStaff.Department1).toUpperCase()!=='IT')return false;
  if(typeof previewHeader!=='string'||!previewHeader.trim()||!effective||effective.public)return false;
  if(clean(effective.email).toLowerCase()!==clean(previewHeader).toLowerCase())return false;
  return effective.preview===true&&!!hrStaff(effective,staffRows);
}
const INSERT='INSERT INTO public.user_login_log(log_id,occurred_at,local_day,staff_id,staff_name,email,department,event,result,device_id,device_type,os,browser,ip_address,remark) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) ON CONFLICT DO NOTHING';
const values=e=>[e.id,e.at,e.day,e.staffId,e.name,e.email,e.department,e.event,e.result,e.deviceId,e.deviceType,e.os,e.browser,e.ip,e.remark];
class LoginAudit{
  constructor({root,password,host='tbhclock-login-audit-db',pool=null}){
    this.root=root;this.enabled=!!password||!!pool;this.pool=pool;this.flushing=false;this.lastPrune=0;
    if(!this.enabled)return;
    if(!this.pool){const {Pool}=require('pg');this.pool=new Pool({host,port:5432,database:'tbh_hr',user:'tbh_login_app',password,max:3,connectionTimeoutMillis:2000,query_timeout:4000,statement_timeout:3000});}
    this.pool.on?.('error',()=>console.error('LOGIN_AUDIT_POOL_ERROR'));
    this.timer=setInterval(()=>{void this.flush()},15000);this.timer.unref?.();
  }
  record(e){
    if(!this.enabled||!e)return;
    try{
      fs.mkdirSync(this.root,{recursive:true,mode:0o700});
      const dest=path.join(this.root,e.id+'.json'),tmp=path.join(this.root,e.id+'.'+crypto.randomUUID()+'.tmp');
      const fd=fs.openSync(tmp,'wx',0o600);
      try{fs.writeFileSync(fd,JSON.stringify(e));fs.fsyncSync(fd)}finally{fs.closeSync(fd)}
      fs.renameSync(tmp,dest);
    }catch{
      console.error('LOGIN_AUDIT_SPOOL_ERROR');
      void this.pool.query(INSERT,values(e)).catch(()=>console.error('LOGIN_AUDIT_WRITE_ERROR'));
    }
    void this.flush();
  }
  async flush(){
    if(!this.enabled||this.flushing)return;
    this.flushing=true;
    try{
      fs.mkdirSync(this.root,{recursive:true,mode:0o700});
      if(Date.now()-this.lastPrune>3600000){
        await this.pool.query('SELECT public.prune_login_audit()');this.lastPrune=Date.now();
      }
      const files=fs.readdirSync(this.root).filter(n=>/^[a-f0-9-]{32,64}\.json$/.test(n)).slice(0,100);
      for(const file of files){
        const full=path.join(this.root,file);let e;
        try{e=JSON.parse(fs.readFileSync(full,'utf8'))}catch(err){if(err.code==='ENOENT')continue;console.error('LOGIN_AUDIT_SPOOL_INVALID');continue}
        if(Date.parse(e.at)>=Date.now()-180*86400000)await this.pool.query(INSERT,values(e));
        try{fs.unlinkSync(full)}catch(err){if(err.code!=='ENOENT')throw err}
      }
    }catch{console.error('LOGIN_AUDIT_FLUSH_PENDING')}
    finally{this.flushing=false}
  }
  async health(){
    if(!this.enabled)return false;
    try{await this.pool.query('SELECT log_id FROM public.user_login_log LIMIT 0');await this.pool.query('SELECT public.prune_login_audit()');return true}catch{return false}
  }
  async list({day,department='',staffId='',event='',page=1}){
    if(!this.enabled)throw Error('Login log database is not configured.');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day+'T00:00:00Z'))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('Select a valid date.');
    if(event&&!EVENTS.includes(event))throw Error('Invalid event.');
    page=Math.min(100000,Math.max(1,Math.floor(Number(page)||1)));
    const p=[day,clean(department),clean(staffId),event];
    const where="local_day=$1::date AND ($2='' OR department=$2) AND ($3='' OR staff_id=$3) AND ($4='' OR event=$4)";
    const [summary,options,rows]=await Promise.all([
      this.pool.query("SELECT count(*)::int AS total,count(DISTINCT NULLIF(staff_id,'')) FILTER (WHERE result='Success' AND event IN ('Login','Access'))::int AS users,count(*) FILTER(WHERE event='Login')::int AS logins,count(*) FILTER(WHERE event='Failed Login')::int AS failed FROM public.user_login_log WHERE "+where,p),
      this.pool.query("SELECT DISTINCT staff_id,staff_name,department FROM public.user_login_log WHERE local_day=$1::date AND staff_id<>'' ORDER BY staff_name,staff_id,department",[day]),
      this.pool.query("SELECT log_id,occurred_at,staff_id,staff_name,email,department,event,result,device_id,device_type,os,browser,host(ip_address) AS ip_address,remark FROM public.user_login_log WHERE "+where+" ORDER BY occurred_at DESC,log_id DESC LIMIT 10 OFFSET $5",[...p,(page-1)*10])
    ]);
    return {day,page,...summary.rows[0],options:options.rows,items:rows.rows};
  }
}
module.exports={deviceInfo,makeEvent,realAccessAllowed,canReadAudit,LoginAudit,EVENTS};
