'use strict';
const {randomUUID}=require('node:crypto');
const {reject,ensure,object,string,uuid,noCredentials,choice}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {stable,blocks,diff}=require('../dist/project-access.js');
const linkKeys=['id','title','status','completedOn','description'];
const taskKeys=[...linkKeys,'priority','start','due','phase','parent','dependency','milestone','progressLog','subject','studyType','drawing','revision','review','moduleName','branch'];
function validateContext(ctx) {
  object(ctx,['project','kind','task','children','parent','predecessor','requirements','defects']);
  ensure(ctx.kind==='tasks');
  object(ctx.project,['id','name','start','due']);
  string(ctx.project.id);string(ctx.project.name,1000);
  for(const value of Object.values(ctx.project))string(value,1000,true);
  const record=(r,keys)=>{
    object(r,keys);
    string(r.id);string(r.title,1000);
    choice(r.status,['todo','done']);
    for(const [k,v] of Object.entries(r)) if(k!=='progressLog' && k!=='milestone')string(v,32000,true);
  };
  const t=ctx.task;
  record(t,taskKeys);
  ensure(typeof t.milestone==='boolean' && Array.isArray(t.progressLog));
  for(const point of t.progressLog){
    object(point,['note','recordedAt','applyId']);
    string(point.note,32000);string(point.recordedAt,50);
    ensure(Number.isFinite(Date.parse(point.recordedAt)));
    if(point.applyId!==undefined)uuid(point.applyId);
  }
  for (const [key,ref] of [['parent',t.parent],['predecessor',t.dependency]]) {
    string(ref,240,true);
    if (!ref) {ensure(ctx[key]===null);continue;}
    record(ctx[key],linkKeys);
    ensure(ctx[key].id===ref && ref!==t.id,'任务前置或母任务标识不匹配。');
  }
  for (const k of ['children','requirements','defects']) {
    ensure(Array.isArray(ctx[k]));
    const keys=['id','title','status'];
    if(k==='requirements')keys.push('description','task','version','priority','due');
    if(k==='defects')keys.push('description','task','severity','due');
    for(const r of ctx[k]) {record(r,keys);if(k!=='children')ensure(r.task===t.id);}
    ensure(new Set(ctx[k].map(r=>r.id)).size===ctx[k].length);
  }
}
function acceptInput(body,actor) {
  object(body,['source','instance','generation','projectId','taskId','context','goal','acceptance','confirmed']);
  ensure(body.confirmed===true,'需预览并确认项目与任务。');
  const {context,source,instance,generation,projectId,taskId}=body;
  uuid(instance);uuid(generation);string(projectId);string(taskId);
  ensure(actor.source===source,'工作区来源不符。');
  validateContext(context);
  ensure(context.project.id===projectId && context.task.id===taskId,'任务与当前项目不符。');
  const goal=string(body.goal,4000).trim();
  ensure(Array.isArray(body.acceptance) && body.acceptance.length>0 && body.acceptance.length<=32,'请提供 1 至 32 条验收条件。');
  const acceptance=body.acceptance.map((check,i)=>({id:'AC-'+(i+1),check:string(check,2000).trim()}));
  const input={context,goal,acceptance,policy:'personal-confirm-v1',baseline:'personal-v3'};
  noCredentials(input);
  return input;
}
function binding(db,actor,id,active=true) {
  const row=db.prepare('SELECT * FROM bindings WHERE id=? AND owner=? AND source=?').get(uuid(id),actor.owner,actor.source);
  if (!row) reject(404,'MISSING_BINDING','找不到当前工作区的绑定。');
  if (active && row.retired_at!==null) reject(409,'RETIRED','工作区已更换，请重新绑定。');
  return row;
}
function latest(db,bindingId) {
  return db.prepare('SELECT * FROM snapshots WHERE binding_id=? ORDER BY revision DESC LIMIT 1').get(bindingId);
}
function compare(db,bindingId,revision) {
  const current=latest(db,bindingId);
  if (current?.revision!==revision) {
    const old=db.prepare('SELECT input FROM snapshots WHERE binding_id=? AND revision=?').get(bindingId,revision);
    const changed=old && current ?diff(JSON.parse(old.input),JSON.parse(current.input)):['baseline'];
    reject(409,'STALE_REVISION','委派已更新，请重新预览。',{revision:current?.revision,changed});
  }
  return current;
}
function bind({store,actor,body}) {
  const input=acceptInput(body,actor);
  const {source,instance,generation,projectId,taskId}=body;
  const {db}=store;
  const raw=stable(input),digest=hash(raw);
  return store.write(()=>{
    if(store.version>=8)require('./hosted.cjs').bindingGuard(db,actor,body,input);
    const scope=[actor.owner,source,instance];
    if (db.prepare('SELECT id FROM bindings WHERE owner=? AND source=? AND instance=? AND generation=? AND retired_at IS NOT NULL LIMIT 1').get(...scope,generation))
      reject(409,'RETIRED','旧工作区已停用，请刷新后核对。');
    const now=Date.now();
    db.prepare('UPDATE bindings SET retired_at=? WHERE owner=? AND source=? AND instance=? AND generation<>? AND retired_at IS NULL')
      .run(now,...scope,generation);
    const args=[...scope,generation,projectId,taskId];
    let id=db.prepare('SELECT id FROM bindings WHERE owner=? AND source=? AND instance=? AND generation=? AND project_id=? AND task_id=?').get(...args)?.id;
    if(!id) {
      id=randomUUID();
      db.prepare("INSERT INTO bindings(id,owner,source,instance,generation,project_id,task_id,kind,baseline,created_at) VALUES(?,?,?,?,?,?,?,'tasks',?,?)")
        .run(id,...args,input.baseline,now);
    }
    let snap=latest(db,id);
    if (!snap || snap.digest!==digest){
      if(snap && db.prepare("SELECT id FROM runs WHERE binding_id=? AND status IN ('queued','running','pausing','paused','stopping','interrupted')").get(id))
        reject(409,'BUSY','已有活动运行，请先核对或取消后再变更委派。');
      const rev=(snap?.revision??0)+1;
      db.prepare('INSERT INTO snapshots(id,binding_id,revision,digest,input,author,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(randomUUID(),id,rev,digest,raw,actor.owner,now);
      snap=latest(db,id);
    }
    return {bindingId:id,snapshotId:snap.id,revision:snap.revision,digest,blocks:blocks(input.context)};
  });
}
module.exports={bind,binding,latest,compare,validateContext,acceptInput};
