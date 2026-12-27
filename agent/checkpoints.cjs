'use strict';
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {names,scope,scopeOf,run,active,joined}=require('./records.cjs');
const {owner}=require('./actors.cjs');
const {object,ensure,choice,reject,uuid,string,integer}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {safeText,unchanged}=require('./workbox.cjs');
const {push}=require('./stream.cjs');

const stages=['queued','paused','interrupted','failed','succeeded','cancelled','recheck','review','application','reconcile'];
const manual=['session','model','node','phase','capacity','note'];
const period=300000;
function open(db,key,id){
  const row=db.prepare('SELECT * FROM handovers WHERE scope=? AND id=?').get(key,uuid(id));
  if(!row)reject(404,'CHECKPOINT','本项目找不到该检查点。');
  if(hash(row.payload)!==row.digest)reject(409,'CHECKPOINT_CHANGED','交接记录无法通过完整性检查。');
  return {...row,payload:JSON.parse(row.payload)};
}
function save(db,r,kind,at,extra={}){
  const key=scope(r,scopeOf(r)),input=JSON.parse(r.input),artifact=JSON.parse(r.artifact||'null'),
    plan=JSON.parse(r.plan||'null'),ctx=JSON.parse(r.dispatch_context||'{}');
  const previous=db.prepare(`SELECT payload FROM handovers WHERE run_id=? AND kind IN ('session','model','node','phase','capacity','note')
    ORDER BY seq DESC LIMIT 1`).get(r.id);
  const notes=previous?JSON.parse(previous.payload).notes:{};
  const changes=artifact?.diff?.patches?.map(p=>p.file)||[];
  const latest=db.prepare("SELECT id,revision,body FROM task_directives WHERE scope=? AND task_id=? AND status IN ('pending','active') ORDER BY revision DESC LIMIT 1").get(key,r.task_id);
  const issued=r.decision==='accepted'&&r.applied==='applied'&&!r.stale_reason;
  const incomplete=r.stale_reason||r.review_reason||r.reason;
  const next=r.stale_reason?'请按新要求重新核对':issued?'核对后续任务与阶段边界':
    r.status==='interrupted'?'先确认原进程和写入已停止':r.status==='failed'||r.decision==='rejected'?'定位失败原因，说明差异后重新委派':
    r.decision==='accepted'?'检查浏览器写入回执':artifact?'复核产物、测试和版本后再验收':'核对原任务和节点状态';
  const body={title:input.context.task.title,goal:input.goal,acceptance:input.acceptance,revision:r.revision,input:r.digest,
    baseline:r.target_digest||ctx.baseline||r.baseline,model:plan?.model||ctx.model||null,executor:r.executor,fixture:!!r.fixture,
    simulated:r.executor==='mock'||!!r.fixture,node:plan?.nodeName||r.remote_id||null,environment:artifact?.environment||null,
    workspace:plan||r.remote_id?'jobs/'+r.id+'/work':null,files:plan?.files||artifact?.files||[],changes,version:r.version,artifact:r.artifact_digest,
    evidence:artifact?.diff?.evidence||null,tests:artifact?.checks||[],decision:r.decision,applied:r.applied,status:r.status,
    sources:ctx.memory?.manifest||[],prerequisites:ctx.prerequisites||[],directive:latest||null,context:r.dispatch_digest,
    done:artifact?.summary||'',todo:issued?'':incomplete||next,failed:r.status==='failed'||r.decision==='rejected'?incomplete:'',
    next,notes:{...notes,...extra}};
  const raw=stable(body),id=randomUUID(),digest=hash(raw);
  db.prepare('INSERT INTO handovers(id,scope,run_id,task,member,kind,payload,digest,at) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(id,key,r.id,r.task_id,r.member||'',kind,raw,digest,at);
  return {id,digest,kind,at};
}
function event(db,id,kind,at){
  if(!stages.includes(kind))return;
  const r=db.prepare(joined+' WHERE r.id=?').get(id);
  if(!r)return;
  save(db,r,kind,at);
  if(kind==='queued'&&r.plan){
    const plan=JSON.parse(r.plan);
    if(plan.inputLimit&&plan.inputBytes>=plan.inputLimit*0.85)save(db,r,'capacity',at);
  }
}
function periodic(store,at){
  const db=store.db;
  const ids=db.prepare(`SELECT id FROM runs r WHERE status='running' AND started_at<=?
    AND NOT EXISTS(SELECT 1 FROM handovers h WHERE h.run_id=r.id AND h.at>?) LIMIT 30`).all(at-period,at-period);
  if(ids.length)store.write(()=>{for(const {id} of ids)save(db,db.prepare(joined+' WHERE r.id=?').get(id),'periodic',at);});
}
function verify(req,key,id){
  const {actor,store:{db,folder},local}=req;
  const c=open(db,key,id),r=run(db,actor,c.run_id),p=c.payload,issues=[];
  if(scope(actor,scopeOf(r))!==key)reject(403,'SCOPE','运行来源已经改变。');
  const current=db.prepare('SELECT id FROM snapshots WHERE binding_id=? ORDER BY revision DESC LIMIT 1').get(r.binding_id);
  const newer=db.prepare('SELECT id FROM runs WHERE binding_id=? ORDER BY rowid DESC LIMIT 1').get(r.binding_id);
  if(r.retired_at!==null||r.stale_reason||current?.id!==r.snapshot_id||r.digest!==p.input)issues.push('委派或公共约定已变化');
  if(newer?.id!==r.id)issues.push('此任务已有更新的运行');
  if(active.includes(r.status))issues.push('原运行未结束，请先核对进程状态');
  if(p.artifact!==r.artifact_digest||r.artifact&&hash(r.artifact)!==r.artifact_digest)issues.push('交付版本或摘要已变化');
  if(r.plan){
    const plan=JSON.parse(r.plan),selected=plan.files.map(x=>x.name);
    try{
      const policy=local.policy,cfg=policy.policy(key);
      policy.grant(key,cfg);
      ensure(selected.every(x=>cfg.files.includes(x)));
      const grant=db.prepare('SELECT g.policy_hash FROM execution_grants g JOIN local_executions e ON e.grant_id=g.id WHERE e.run_id=?').get(r.id);
      ensure(grant?.policy_hash===cfg.policyHash);
      unchanged(cfg.root,selected,plan.target);
    }catch{issues.push('源文件已变化、授权不足或无法核对基准');}
    try{
      const expected=r.artifact?JSON.parse(r.artifact).diff.digest:plan.target;
      unchanged(path.join(folder,'jobs',r.id,'work'),selected,expected);
    }catch{issues.push('作业副本缺失或改动不一致');}
  }
  return {id,runId:r.id,task:c.task,member:c.member,digest:c.digest,simulated:p.simulated,verified:issues.length===0,
    files:r.plan?'source-and-copy':'no-files',issues,version:p.version,artifact:p.artifact,notes:p.notes,
    done:p.done,todo:p.todo,next:p.next,failed:p.failed,tests:p.tests,changes:p.changes,model:p.model,baseline:p.baseline};
}
function resume(req,key,info,ref){
  const report=verify(req,key,ref.id);
  if(!report.verified||report.task!==info.task||ref.digest!==report.digest)
    reject(409,'RECHECK_HANDOVER','检查点或实际文件有变化，无法直接交接。',{issues:report.issues});
  if(report.simulated&&!info.simulated)reject(409,'SIMULATED_SOURCE','不能把模拟证据带到实际执行中。');
  return report;
}
function route(req,key,path,f){
  const {actor,store:{db},method}=req;owner(actor);
  if(method==='GET'&&path==='/handover'){
    if(f.id)return open(db,key,f.id);
    const task=string(f.task||'',240,true),before=integer(Number(f.before||0));
    const items=db.prepare(`SELECT seq,id,run_id AS runId,task,member,kind,digest,at FROM handovers
      WHERE scope=? AND (?='' OR task=?) AND (?=0 OR seq<?) ORDER BY seq DESC LIMIT 61`).all(key,task,task,before,before);
    return {items:items.slice(0,60),more:items.length>60};
  }
  if(method==='POST'&&path==='/handover/check'){
    object(f,[...names,'id']);
    return verify(req,key,f.id);
  }
  if(method==='POST'&&path==='/handover'){
    const fields=['done','todo','tests','failed','latest','next'];
    object(f,[...names,'runId','kind',...fields]);
    const kind=choice(f.kind,manual);
    const notes=Object.fromEntries(fields.map(n=>[n,safeText(string(f[n]||'',2400,!['todo','next'].includes(n)))]));
    const row=run(db,actor,f.runId);
    if(scope(actor,scopeOf(row))!==key)reject(404,'SCOPE','找不到本项目的运行。');
    return req.store.write(()=>{
      const item=save(db,row,kind,Date.now(),notes);push(db,key,'handover',item.id,{});return item;
    });
  }
  reject(404,'HANDOVER','没有此交接操作。');
}
module.exports={event,periodic,route,open,verify,resume,save};
