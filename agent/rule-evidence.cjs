'use strict';
const R=require('./records.cjs'),D=require('./dependencies.cjs'),H=require('./hosted.cjs');
const {ensure,uuid,reject}=require('./contracts.cts');
const {hash}=require('./database.cjs'),{stable}=require('../dist/project-access.js');
const {validateWorkspace}=require('../dist/data.js');
const fields=['progress','open','defects','failures','active','pending','blocked'];
const ops={lt:(n,x)=>n<x,gt:(n,x)=>n>x,le:(n,x)=>n<=x,ge:(n,x)=>n>=x,eq:(n,x)=>n===x};
function snapshot(db,key,h=H.current(db,key)){
  if(!h||h.status!=='active')reject(409,'NO_HOST','项目尚未托管或正在退回。');
  const {project:p,digest,revision}=H.revision(db,h);
  const graph=D.graph(db,key),idx=D.index(graph.tasks),ids=new Set(p.tasks.map(t=>t.id));
  ensure(ids.size===idx.by.size&&p.tasks.every(t=>idx.by.get(t.id)?.status===t.status),'任务与主本不一致，请重新核对。');
  const where=D.bindingsOf(h,h);
  const records=db.prepare(`SELECT b.task_id,r.id,r.status,rv.decision,ap.action,ap.status applied,ap.settled_note,st.reason stale_reason
    FROM runs r JOIN bindings b ON b.id=r.binding_id AND r.owner=b.owner
    LEFT JOIN artifacts a ON a.run_id=r.id LEFT JOIN reviews rv ON rv.run_id=r.id AND rv.artifact_version=a.version
    LEFT JOIN applications ap ON ap.review_id=rv.id LEFT JOIN stale_runs st ON st.run_id=r.id`+D.where+' ORDER BY r.rowid').all(...where);
  const pending=new Set(db.prepare("SELECT DISTINCT task_id FROM task_directives WHERE scope=? AND status='pending'").all(key).map(x=>x.task_id));
  const latest=new Map(records.map(r=>[r.task_id,r])),valid=new Map();
  function confirmed(id){
    if(valid.has(id))return valid.get(id);
    valid.set(id,false);
    if(idx.by.get(id)?.status!=='done'||pending.has(id)||latest.has(id)&&!D.passed(latest.get(id)))return false;
    for(const k of idx.needs.get(id))if(!confirmed(k))return false;
    valid.set(id,true);return true;
  }
  const leaves=p.tasks.filter(t=>!idx.parents.has(t.id)),done=leaves.filter(t=>t.status==='done').length;
  const blocked=leaves.filter(t=>t.status!=='done'&&[...idx.needs.get(t.id)].some(id=>!confirmed(id))).length;
  const metrics={progress:leaves.length?Math.round(done/leaves.length*100):0,open:leaves.length-done,
    defects:p.defects.filter(t=>t.status!=='done').length,blocked,
    failures:records.filter(r=>r.status==='failed').length,active:records.filter(r=>R.active.includes(r.status)).length,
    pending:records.filter(r=>r.decision==='pending'&&!r.stale_reason).length};
  const report={hostId:h.id,revision,digest,graph:graph.revision,total:leaves.length,done,
    parents:p.tasks.filter(t=>idx.parents.has(t.id)&&t.status!=='done').length,metrics};
  return {p,h,ids,records,report,metrics,confirmed,complete:!!ids.size&&p.tasks.every(t=>confirmed(t.id))};
}
function evaluate(s,ctx){
  const {confirmed,ids,metrics,complete}=ctx;
  if([...s.dependencies,...s.stop.task?[s.stop.task]:[]].some(id=>!ids.has(id)))return {invalid:'关联的任务已移除。'};
  if(s.stop.kind==='complete'&&complete||s.stop.kind==='task'&&confirmed(s.stop.task))return {stop:true};
  const values=s.filters.map(f=>ops[f.op](metrics[f.field],f.value));
  const filters=!values.length||(s.combine==='any'?values.some(Boolean):values.every(Boolean));
  const ready=s.dependencies.every(confirmed);
  return {ok:ready&&filters,filters,ready,values};
}
function review(db,key,ctx){
  const evidence=db.prepare(`SELECT a.* FROM assurance a JOIN changesets c ON c.id=a.change_id WHERE c.scope=? ORDER BY a.seq`).all(key);
  const counts=new Map(),bad=[];
  for(const x of evidence){
    if(x.digest!==hash(stable([x.id,x.actor,x.kind,x.candidate,x.decision,x.criterion,x.payload,x.team_revision,x.at]))){
      bad.push(x.id);continue;
    }
    const index=x.kind+' '+x.decision;
    counts.set(index,(counts.get(index)||0)+1);
  }
  const remaining=ctx.records.filter(x=>x.decision==='pending'&&!x.stale_reason);
  const issues=ctx.records.filter(x=>x.stale_reason||x.settled_note||x.decision==='rejected'||x.status==='failed');
  return {...ctx.report,records:ctx.records.length,verifiedDigests:evidence.length-bad.length,byOutcome:Object.fromEntries(counts),
    invalid:bad.length,invalidIds:bad.slice(-12),remaining:remaining.length,issues:issues.length,attention:[...remaining,...issues].slice(-12).map(x=>x.id),
    note:bad.length?'证据摘要不匹配，需人工核查。':!evidence.length?'暂无工程验收证据。':'仅核对现有证据，不代替测试、审计或用户签收。'};
}
function download(db,key,id){
  const entry=db.prepare('SELECT * FROM automation_backups WHERE scope=? AND fire_id=?').get(key,uuid(id));
  if(!entry)reject(404,'BACKUP','找不到此项目的备份。');
  if(entry.digest!==hash(entry.workspace)||entry.bytes!==Buffer.byteLength(entry.workspace)||!validateWorkspace(JSON.parse(entry.workspace)))
    reject(409,'BACKUP_DAMAGED','备份验证未通过，禁止导入。');
  return entry;
}
function backup(db,key,ctx,fire,now){
  const value=stable(H.workspace(ctx.p)),digest=hash(value),bytes=Buffer.byteLength(value);
  db.prepare('INSERT INTO automation_backups VALUES(?,?,?,?,?,?,?,?)')
    .run(fire.id,key,ctx.h.id,ctx.h.revision,now,digest,bytes,value);
  const result=download(db,key,fire.id);
  ensure(hash(stable(JSON.parse(result.workspace).projects[0]))===ctx.report.digest,'备份与主本不符。');
  return {...ctx.report,backupId:fire.id,checksum:digest,bytes};
}
module.exports={fields,ops,snapshot,evaluate,review,backup,download};
