// Run only against the disposable PostgreSQL service in isolated CI.
const assert=require('node:assert/strict'),{Pool}=require('pg'),{ActivityAudit}=require('../src/activityAudit');
if(process.env.PGHOST!=='127.0.0.1'||process.env.PGDATABASE!=='tbh_audit_test')throw Error('Disposable audit test database required');
const pool=new Pool(),audit=new ActivityAudit({root:'.',pool,enabled:true});
(async()=>{
 await pool.query(`CREATE TABLE public.user_activity_log(
 event_id text PRIMARY KEY,operation_id text NOT NULL,occurred_at timestamptz NOT NULL,local_day date NOT NULL,
 staff_id text NOT NULL,staff_name text NOT NULL,email text NOT NULL,department text NOT NULL,permission text NOT NULL,
 module text NOT NULL,action text NOT NULL,record_id text NOT NULL,target_staff_id text NOT NULL,before_data jsonb NOT NULL,after_data jsonb NOT NULL,result text NOT NULL)`);
 const day='2026-12-15';
 async function add(id,time,record,after,{staff='S',target='S',module='Overtime',action='Add',result='Success',before={}}={}){
   await pool.query('INSERT INTO public.user_activity_log VALUES($1,$2,$3,$4,$5,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14::jsonb,$15)',
    [id+':'+result,id,day+'T'+time+'+08:00',day,staff,staff+'@example.invalid','IT','STAFF',module,action,record,target,JSON.stringify(before),JSON.stringify(after),result]);
 }
 const request={Date:day,'Estimated OT Minutes':120,Approval:'Pending'},beforeImg={Type:'Before','Attachment Count':2};
 await add('a','14:03:14','OT-legacy',request);
 await add('b','14:03:15','OT-legacy',beforeImg);
 await add('c','14:37:33','OT-legacy',{Approval:'Approve'},{staff:'M',module:'OT Approval',action:'Approve',before:{Approval:'Pending'}});
 await add('d','15:00:00','OT-legacy',{Type:'After','Attachment Count':1});
 await add('e','15:05:00','OT-legacy',{'After Approval':'Approve'},{staff:'M',module:'OT Approval',action:'Approve'});
 await add('f','15:10:00','OT-new',{...request,'OT Activity':'Submit OT'});
 await add('g','15:11:00','OT-new',{...beforeImg,'OT Activity':'Initial Before Images'});
 await add('h','15:20:00','OT-new',{...beforeImg,'OT Activity':'Upload Before Images'});
 await add('i','15:30:00','OT-partial',{...request,'OT Activity':'Submit OT'});
 await add('j','15:30:01','OT-partial',{...beforeImg,'OT Activity':'Initial Before Images'},{result:'Unconfirmed'});
 await add('k','15:40:00','OT-ambiguous',request);
 await add('l','15:40:01','OT-ambiguous',beforeImg);
 await add('m','15:40:02','OT-ambiguous',beforeImg);
 await add('n','15:50:00','OT-other',{...request,'OT Activity':'Submit OT'},{staff:'X',target:'X'});
 await add('o','15:50:01','OT-other',{...beforeImg,'OT Activity':'Initial Before Images'},{staff:'X',target:'X'});
 await add('a','14:03:14','OT-legacy',request,{result:'Intent'});
 const all=await audit.list({day,scopeIds:null});
 assert.equal(all.total,12);assert.equal(all.items.length,10);
 const page2=await audit.list({day,scopeIds:null,page:2});assert.equal(page2.items.length,2);
 const scoped=await audit.list({day,scopeIds:['S']});assert.equal(scoped.total,11);
 const submits=await audit.list({day,scopeIds:['S'],action:'Submit OT'});
 assert.equal(submits.total,4);
 const legacy=submits.items.find(x=>x.record_id==='OT-legacy');
 assert.equal(legacy.grouping_basis,'Legacy time match');assert.equal(legacy.related_operations.length,2);
 assert.equal(legacy.combined_after_data['Attachment Count'],2);
 assert.equal(legacy.combined_after_data['Estimated OT Minutes'],120);
 const explicit=submits.items.find(x=>x.record_id==='OT-new');
 assert.equal(explicit.grouping_basis,'Explicit');assert.equal(explicit.related_operations.length,2);
 assert.equal(submits.items.find(x=>x.record_id==='OT-ambiguous').related_operations.length,0);
 assert.equal(submits.items.find(x=>x.record_id==='OT-partial').related_operations.length,0);
 for(const action of ['Before Approve','After Approve','Upload After Images']){
   const r=await audit.list({day,scopeIds:['S'],action});assert.equal(r.total,1);assert.equal(r.items[0].display_action,action);
 }
 const uploads=await audit.list({day,scopeIds:['S'],action:'Upload Before Images'});assert.equal(uploads.total,4);
 const pending=await audit.list({day,scopeIds:['S'],result:'Unconfirmed'});assert.equal(pending.total,1);assert.equal(pending.items[0].operation_id,'j');
 const hidden=await audit.list({day,scopeIds:['X'],search:'OT-legacy'});assert.equal(hidden.total,0);
 const raw=await pool.query('SELECT count(*)::int AS n FROM public.user_activity_log');assert.equal(raw.rows[0].n,16);
 console.log('PostgreSQL audit projection: explicit and legacy matches, ambiguous and unconfirmed preservation, role scope, filters, pagination and immutable raw records PASS');
})().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{clearInterval(audit.timer);await pool.end()});
