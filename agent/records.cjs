'use strict';
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {reject,uuid,string,integer,ensure,object,choice,noCredentials}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {roster,fixedMembers}=require('./teams.cjs');
const active=['queued','running','pausing','paused','stopping','interrupted'];
const names=['instance','generation','projectId'];
function scope(actor,fields) {
  return hash(stable([actor.owner,actor.source,uuid(fields.instance),uuid(fields.generation),string(fields.projectId)]));
}
function scopeOf(row) {return {instance:row.instance,generation:row.generation,projectId:row.project_id};}
function page(query,max=100){
  const limit=integer(Number(query.get('limit')||50),1,max);
  const after=integer(Number(query.get('after')||0),0);
  return {limit,after};
}
const joined=`SELECT r.*, b.source,b.instance,b.generation,b.project_id,b.task_id,b.retired_at,b.baseline,
  s.revision,s.input,s.digest, COALESCE(d.member,ta.member) AS member,d.scenario,d.remaining_ms,d.due_at,
  le.plan,le.program_version,le.exit_code,le.exit_signal,le.outcome,le.stats,le.fixture,le.target_digest,le.process_id,
  a.version,a.simulated,a.payload AS artifact,a.digest AS artifact_digest,
  rv.id AS review_id,rv.decision,rv.reason AS review_reason,rv.at AS reviewed_at,
  ap.id AS apply_id,ap.action,ap.status AS applied,ap.reason AS conflict,ap.payload AS result,ap.ack_at,ap.attempted_at,ap.settled_note
  FROM runs r JOIN bindings b ON b.id=r.binding_id AND b.owner=r.owner
  JOIN snapshots s ON s.id=r.snapshot_id AND s.binding_id=b.id
  LEFT JOIN simulation d ON d.run_id=r.id LEFT JOIN artifacts a ON a.run_id=r.id
  LEFT JOIN team_assignments ta ON ta.run_id=r.id LEFT JOIN local_executions le ON le.run_id=r.id
  LEFT JOIN reviews rv ON rv.run_id=r.id AND rv.artifact_version=a.version
  LEFT JOIN applications ap ON ap.review_id=rv.id`;
function run(db,actor,id){
  const row=db.prepare(joined+' WHERE r.id=? AND r.owner=? AND b.source=?').get(uuid(id),actor.owner,actor.source);
  if(!row) reject(404,'NOT_FOUND','找不到这项运行，可能属于其他工作区。');
  return row;
}
function record(row,detail=true){
  const r={id:row.id,requestId:row.request_id,bindingId:row.binding_id,previousId:row.previous_id,baseline:row.baseline,
    ...scopeOf(row),taskId:row.task_id,revision:row.revision,title:JSON.parse(row.input).context.task.title,
    retired:row.retired_at!==null,status:row.status,reason:row.reason,mode:row.mode,executor:row.executor,
    simulated:row.executor==='mock'||!!row.fixture,member:row.member,scenario:row.scenario,createdAt:row.created_at,startedAt:row.started_at,
    finishedAt:row.finished_at,version:row.version,decision:row.decision,reviewReason:row.review_reason,reviewedAt:row.reviewed_at,
    application:row.apply_id?{id:row.apply_id,action:row.action,status:row.applied,reason:row.conflict,attemptedAt:row.attempted_at,
      ackAt:row.ack_at,settledNote:row.settled_note}:null};
  if(row.plan){
    const plan=JSON.parse(row.plan);
    r.local={model:plan.model,channel:plan.channel,mode:plan.mode,label:plan.label,fixture:!!row.fixture,
      version:row.program_version,exitCode:row.exit_code,signal:row.exit_signal,outcome:row.outcome,stats:row.stats?JSON.parse(row.stats):null};
    if(detail)Object.assign(r.local,{plan,baseline:row.target_digest,workspace:'jobs/'+row.id+'/work'});
  }
  if(detail) {
    r.input=JSON.parse(row.input);r.digest=row.digest;
    r.artifact=row.artifact?{...JSON.parse(row.artifact),digest:row.artifact_digest}:null;
    if(r.application)r.application.payload=JSON.parse(row.result);
  }
  return r;
}
function event(db,id,type,data={},at=Date.now()) {
  const eventId=randomUUID();
  return db.prepare('INSERT INTO events(id,run_id,type,data,at) VALUES(?,?,?,?,?)').run(eventId,id,type,JSON.stringify(data),at).lastInsertRowid;
}
function events(req) {
  const {actor,store:{db},url}=req;
  const {after,limit}=page(url.searchParams,200);
  const id=url.searchParams.get('runId');
  const params=[actor.owner,actor.source,after];
  let filter='';
  if(id){run(db,actor,id);filter=' AND e.run_id=?';params.push(id);}
  else {
    const q=Object.fromEntries(url.searchParams);
    scope(actor,q);
    filter=' AND b.instance=? AND b.generation=? AND b.project_id=?';
    params.push(q.instance,q.generation,q.projectId);
  }
  const found=db.prepare(`SELECT e.*,r.executor,le.fixture FROM events e JOIN runs r ON r.id=e.run_id JOIN bindings b ON b.id=r.binding_id
    LEFT JOIN local_executions le ON le.run_id=r.id
    WHERE b.owner=? AND b.source=? AND e.seq>?`+filter+' ORDER BY e.seq LIMIT ?').all(...params,limit+1);
  const items=found.slice(0,limit).map(row=>({seq:row.seq,id:row.id,runId:row.run_id,type:row.type,at:row.at,
    simulated:row.executor==='mock'||!!row.fixture,data:JSON.parse(row.data)}));
  return {items,after:items.at(-1)?.seq??after,more:found.length>limit};
}
function controlMode(db,key){return db.prepare('SELECT mode FROM controls WHERE scope=?').get(key)?.mode||'open';}
function list(req) {
  const {actor,store:{db},url}=req;
  const q=Object.fromEntries(url.searchParams),key=scope(actor,q);
  const {after,limit}=page(url.searchParams,200);
  const scopeArgs=[actor.owner,actor.source,q.instance,q.projectId];
  const predicate=' WHERE b.owner=? AND b.source=? AND b.instance=? AND b.project_id=?';
  const rows=db.prepare(joined+predicate+' AND (?=0 OR r.rowid<?) ORDER BY r.rowid DESC LIMIT ?').all(...scopeArgs,after,after,limit+1);
  const records=rows.slice(0,limit).map(row=>record(row,false));
  const next=records.length?db.prepare('SELECT rowid FROM runs WHERE id=?').get(records.at(-1).id).rowid:after;
  const activeRows=db.prepare(joined+predicate+" AND r.status IN ('queued','running','pausing','paused','stopping','interrupted')").all(...scopeArgs);
  const latest=db.prepare(joined+predicate+` AND b.generation=? AND r.rowid IN (
    SELECT MAX(r2.rowid) FROM runs r2 JOIN bindings b2 ON b2.id=r2.binding_id
    WHERE b2.owner=? AND b2.source=? AND b2.instance=? AND b2.project_id=? AND b2.generation=? GROUP BY r2.binding_id)`)
    .all(...scopeArgs,q.generation,...scopeArgs,q.generation);
  return {records,latest:latest.map(r=>record(r,false)),active:activeRows.map(r=>record(r,false)),
    after:next,more:rows.length>limit,control:controlMode(db,key)};
}
function messages(req) {
  const {actor,body,url,method,store}=req,db=store.db;
  const target=method==='POST'?body:Object.fromEntries(url.searchParams);
  const key=scope(actor,target);
  const {ids,lead}=roster(db,key);
  const channel=choice(target.channel,[...ids,'team']);
  if(method==='POST'){
    object(body,[...names,'channel','text','taskId','impact','id']);
    const id=uuid(body.id),text=string(body.text,4000).trim(),taskId=string(body.taskId,240,true);
    ensure(typeof body.impact==='boolean');
    noCredentials(text);
    return store.write(()=>{
      const existing=db.prepare('SELECT * FROM messages WHERE id=?').get(id);
      if(existing){
        if(existing.scope!==key||existing.body!==text||existing.channel!==channel||existing.task_id!==taskId||!!existing.impact!==body.impact)
          reject(409,'DUPLICATE','消息标识已被占用。');
        return {id,seq:existing.seq};
      }
      const result=db.prepare("INSERT INTO messages(id,scope,channel,speaker,body,task_id,impact,created_at) VALUES(?,?,?,'user',?,?,?,?)")
        .run(id,key,channel,text,taskId,Number(body.impact),Date.now());
      return {id,seq:result.lastInsertRowid};
    });
  }
  const {after,limit}=page(url.searchParams);
  const rows=db.prepare(`SELECT seq,id,channel,speaker,body AS text,task_id AS taskId,impact,created_at AS at
    FROM messages WHERE scope=? AND (channel=? OR (?=1 AND impact=1)) AND seq>? ORDER BY seq LIMIT ?`)
    .all(key,channel,Number(channel===lead),after,limit+1);
  return {items:rows.slice(0,limit),after:rows.slice(0,limit).at(-1)?.seq??after,more:rows.length>limit};
}
module.exports={record,run,scope,scopeOf,page,active,names,event,events,list,controlMode,messages,fixedMembers,joined};
