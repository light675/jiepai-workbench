'use strict';
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {ensure,object,string,integer,choice,reject,noCredentials}=require('./contracts.cts');
const {scope,scopeOf,names,event,joined}=require('./records.cjs');
const {stable}=require('../dist/project-access.js');
const {push}=require('./stream.cjs');
const openStates="('proposed','queued','assigned','claimable','running','held','waiting','blocked','decision','paused','interrupted','handover','review')";
function graph(db,key){
  const row=db.prepare('SELECT * FROM planning_context WHERE scope=?').get(key);
  return row?{revision:row.revision,serial:!!row.serial,tasks:JSON.parse(row.graph),at:row.updated_at}:{revision:0,serial:false,tasks:[],at:null};
}
function index(tasks){
  const by=new Map(tasks.map(t=>[t.id,t])),needs=new Map(),next=new Map(),parents=new Set();
  for(const t of tasks){needs.set(t.id,new Set());next.set(t.id,new Set());}
  const edge=(to,from)=>{
    if(!by.has(from)||!by.has(to))reject(409,'DANGLING','关联的任务已不存在或不属于当前项目。');
    if(from===to)reject(409,'SELF','不能将任务设为自己的前置或母任务。');
    needs.get(to).add(from);next.get(from).add(to);
  };
  for(const t of tasks){
    if(t.parent){edge(t.parent,t.id);parents.add(t.parent);}
    if(t.dependency)edge(t.id,t.dependency);
    for(const id of t.extra)edge(t.id,id);
  }
  // Topological check also includes the implicit "parent waits on each child" edges.
  const degree=new Map(tasks.map(t=>[t.id,needs.get(t.id).size])),stack=tasks.filter(t=>!degree.get(t.id)).map(t=>t.id);
  for(let i=0;i<stack.length;i++)for(const id of next.get(stack[i])){
    degree.set(id,degree.get(id)-1);if(!degree.get(id))stack.push(id);
  }
  if(stack.length!==tasks.length)reject(409,'CYCLE','存在循环或母子任务互相等待，未保存，请解除其中一条前置。');
  return {by,needs,next,parents};
}
function validate(tasks,project){
  ensure(Array.isArray(tasks)&&tasks.length<=3000);
  const ids=new Set();
  for(const t of tasks){
    object(t,['id','projectId','parent','dependency','status','title','extra','phase','priority','due','completedOn','fingerprint']);
    if(t.projectId!==project)reject(409,'CROSS_PROJECT','任务来自其他项目，不能接入。');
    string(t.id);string(t.title,1000);choice(t.status,['todo','done']);
    ensure(!ids.has(t.id),'任务标识重复。');ids.add(t.id);
    for(const field of ['parent','dependency','phase','priority','due','completedOn'])string(t[field]??'',1000,true);
    if(t.fingerprint!==undefined)ensure(/^[a-f0-9]{64}$/.test(t.fingerprint));
    ensure(Array.isArray(t.extra)&&t.extra.length<=100&&new Set(t.extra).size===t.extra.length&&!t.extra.includes(t.dependency),
      '附加前置重复、超过上限或与直接前置相同。');
    for(const id of t.extra)string(id);
  }
  noCredentials(tasks);return index(tasks);
}
function descendants(idx,roots){
  const ids=new Set(roots);
  for(const id of ids)for(const child of idx.next.get(id)||[])ids.add(child);
  return ids;
}
function bindingsOf(actor,x){return [actor.owner,actor.source,x.instance,x.generation,x.projectId??x.project_id];}
const where=' WHERE b.owner=? AND b.source=? AND b.instance=? AND b.generation=? AND b.project_id=?';
function invalidate(db,key,actor,x,roots,cause,reason,idx=index(graph(db,key).tasks),keep=null){
  const affected=descendants(idx,roots);
  const rows=db.prepare('SELECT r.id,b.task_id FROM runs r JOIN bindings b ON b.id=r.binding_id'+where+
    " AND r.status NOT IN ('failed','cancelled') AND b.retired_at IS NULL").all(...bindingsOf(actor,x));
  for(const row of rows){
    if(row.id===keep||!affected.has(row.task_id))continue;
    const result=db.prepare('INSERT OR IGNORE INTO stale_runs VALUES(?,?,?,?,?)').run(row.id,key,cause,reason,Date.now());
    if(!result.changes)continue;
    db.prepare("UPDATE reviews SET decision='needs_recheck',reason=? WHERE run_id=? AND decision='pending'").run(reason,row.id);
    event(db,row.id,'recheck',{cause,reason});
  }
  for(const row of db.prepare("SELECT id,task_id FROM work_orders WHERE scope=? AND run_id IS NULL AND state IN "+openStates).all(key)){
    if(!affected.has(row.task_id))continue;
    db.prepare("UPDATE work_orders SET held=1,state=CASE WHEN state='proposed' THEN state ELSE 'decision' END,reason=?,version=version+1,updated_at=? WHERE id=?")
      .run(reason,Date.now(),row.id);
  }
  return [...affected];
}
function saveGraph(req,key){
  const {actor,body,store}=req,db=store.db;
  object(body,[...names,'tasks','expectedRevision','serial','drop']);
  ensure(typeof body.serial==='boolean');
  const idx=validate(body.tasks,body.projectId);
  return store.write(()=>{
    if(!req.hostCommit)require('./hosted.cjs').graphGuard(db,key,body.tasks);
    const old=graph(db,key),prev=index(old.tasks);
    if(old.revision!==integer(body.expectedRevision))reject(409,'PLAN_CHANGED','排期已更新，请重新打开核对。');
    const changed=new Set(),lost=[];
    for(const t of old.tasks){
      const fresh=idx.by.get(t.id);
      if(!fresh){changed.add(t.id);if(t.extra.length||prev.next.get(t.id).size)lost.push(t.id);continue;}
      const fields=['title','parent','dependency','priority','phase','due','extra','fingerprint'];
      if(fields.some(k=>stable(fresh[k])!==stable(t[k]))||fresh.status!==t.status&&fresh.status!=='done')changed.add(t.id);
      if(fresh.status==='done'&&t.status==='todo'){
        const active=db.prepare('SELECT r.id FROM runs r JOIN bindings b ON b.id=r.binding_id'+where+
          " AND b.task_id=? AND r.status IN ('queued','running','paused','pausing','stopping','interrupted')").get(...bindingsOf(actor,body),t.id);
        if(active)changed.add(t.id);
      }
    }
    for(const t of body.tasks)if(!prev.by.has(t.id)&&t.parent&&prev.by.has(t.parent))changed.add(t.parent);
    if(lost.length&&body.drop!==true)reject(409,'LOST_LINK','部分任务已删除。请核对待删除的关联，明确确认后才会移除。',{lost});
    if(stable(body.tasks)===stable(old.tasks)&&body.serial===old.serial&&old.revision)return old;
    const revision=old.revision+1,now=Date.now();
    let affected=[];
    if(changed.size)affected=invalidate(db,key,actor,body,descendants(prev,changed),'plan-'+revision,'任务、父子关系或前置条件改变，请重新核对。',idx);
    db.prepare(`INSERT INTO planning_context(scope,revision,graph,serial,updated_at) VALUES(?,?,?,?,?)
      ON CONFLICT(scope) DO UPDATE SET revision=excluded.revision,graph=excluded.graph,serial=excluded.serial,updated_at=excluded.updated_at`)
      .run(key,revision,stable(body.tasks),Number(body.serial),now);
    push(db,key,'plan',String(revision),{changed:[...changed],affected,serial:body.serial});
    return graph(db,key);
  });
}
function latestRun(db,actor,x,id){
  return db.prepare(joined+where+' AND b.task_id=? ORDER BY r.rowid DESC LIMIT 1').get(...bindingsOf(actor,x),id);
}
function passed(r){return r&&!r.stale_reason&&!r.settled_note&&r.status==='succeeded'&&r.decision==='accepted'&&r.action==='complete'&&r.applied==='applied';}
function pending(db,key,id){
  return db.prepare("SELECT id,body FROM task_directives WHERE scope=? AND task_id=? AND status='pending' LIMIT 1").get(key,id);
}
function directives(db,key,id){
  return db.prepare("SELECT id,revision,actor,source,kind,body,reason FROM task_directives WHERE scope=? AND task_id=? AND status='active' ORDER BY revision").all(key,id);
}
function addDirective(db,key,actor,x,{id=randomUUID(),taskId,kind,from,source,text,status='pending'}){
  string(taskId);string(text,4000);noCredentials(text);
  const idx=index(graph(db,key).tasks);
  if(idx.by.size&&!idx.by.has(taskId))reject(409,'DANGLING','任务不在当前排期中。');
  const rev=db.prepare('SELECT coalesce(max(revision),0)+1 n FROM task_directives WHERE scope=? AND task_id=?').get(key,taskId).n;
  db.prepare('INSERT INTO task_directives(id,scope,task_id,revision,kind,actor,source,body,status,at) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id,key,taskId,rev,kind,from,source,text,status,Date.now());
  const affected=status==='proposed'?[]:invalidate(db,key,actor,x,[taskId],id,'任务指令已修订至 r'+rev+'，请核对新要求。',idx);
  push(db,key,'directive',id,{taskId,kind,from,revision:rev,status,affected});
  return {id,taskId,revision:rev,affected};
}
function guard(db,actor,b,{order='',current='',preview=false}={}){
  const key=scope(actor,scopeOf(b)),g=graph(db,key);
  const stop=db.prepare("SELECT mode FROM project_guards WHERE owner=? AND source=?").get(actor.owner,actor.source);
  if(stop?.mode==='stopped')reject(409,'EMERGENCY','所有项目已紧急停止，需用户核对后在全局恢复。');
  const task=b.task_id;
  if(current&&db.prepare('SELECT 1 FROM stale_runs WHERE run_id=?').get(current))
    reject(409,'RECHECK','指令或依赖发生变化，不能继续旧运行。');
  if(pending(db,key,task))reject(409,'DIRECTIVE','有待处理的用户指令，请先请总设计师重排。');
  const open=db.prepare('SELECT id,run_id FROM work_orders WHERE scope=? AND task_id=? AND state IN '+openStates).get(key,task);
  if(open&&open.id!==order&&open.run_id!==current)reject(409,'ORDER_EXISTS','任务已在派工队列中，请从该单操作。');
  const prerequisites=[],rules=directives(db,key,task);
  if(!g.revision){
    const snapshot=db.prepare('SELECT input FROM snapshots WHERE binding_id=? ORDER BY revision DESC LIMIT 1').get(b.binding_id||b.id);
    const pred=snapshot&&JSON.parse(snapshot.input).context.predecessor;
    if(pred){
      const r=latestRun(db,actor,b,pred.id);
      if(pending(db,key,pred.id)||r&&!passed(r))
        reject(409,'DEPENDENCY','等待「'+pred.title+'」对应委派完成审核及回写。');
      if(r)prerequisites.push({taskId:pred.id,title:pred.title,runId:r.id,artifact:r.artifact_digest,version:r.version,
        source:r.simulated?'simulation':'executor'});
    }
  }
  if(g.revision){
    const idx=index(g.tasks),t=idx.by.get(task);
    if(!t)reject(409,'OUTSIDE_PLAN','任务不在最新排期。请同步当前个人项目。');
    if(t.status==='done'||idx.parents.has(task))reject(409,'NOT_LEAF','请选择未完成的末级任务，母任务须单独确认。');
    const visited=new Set();
    function verify(id){
      if(visited.has(id))return;
      visited.add(id);
      const item=idx.by.get(id),r=latestRun(db,actor,b,id);
      if(item.status!=='done'||pending(db,key,id)||r&&!passed(r))
        reject(409,'DEPENDENCY','等待「'+item.title+'」确认完成并通过必要的验收与回写。',{taskId:id});
      prerequisites.push({taskId:id,title:item.title,runId:r?.id||null,artifact:r?.artifact_digest||null,version:r?.version||null,
        source:r?(r.simulated?'simulation':'executor'):'personal'});
      for(const child of idx.needs.get(id))verify(child);
    }
    for(const id of idx.needs.get(task))verify(id);
    if(!current&&!preview&&g.serial&&db.prepare('SELECT r.id FROM runs r JOIN bindings b ON b.id=r.binding_id'+where+
      " AND r.status IN ('queued','running','paused','pausing','stopping','interrupted') AND r.id<>? LIMIT 1")
      .get(...bindingsOf(actor,b),current))reject(409,'SERIAL','已切换串行，等待上一项运行结束。');
  }
  const notices=db.prepare(`SELECT id,code,revision,body,source,affected FROM bulletins b WHERE scope=?
    AND NOT EXISTS(SELECT 1 FROM bulletins z WHERE z.supersedes=b.id) ORDER BY rowid`).all(key)
    .filter(x=>!JSON.parse(x.affected).length||JSON.parse(x.affected).includes(task));
  return {key,version:g.revision,task,prerequisites,rules,notices};
}
function capture(db,id,context,extra={}){
  const input=stable({...context,...extra});
  db.prepare('INSERT INTO run_contexts VALUES(?,?,?,?,?,?)').run(id,context.key,context.version,input,hash(input),Date.now());
  require('./context.cjs').record(db,id,context.memory);
}
function applied(db,row,undone){
  const key=scope(row,scopeOf(row)),g=graph(db,key);
  const t=g.tasks.find(t=>t.id===row.task_id);
  if(!t||row.action!=='complete'||undone||row.stale_reason||latestRun(db,row,row,row.task_id)?.id!==row.id)return;
  t.status='done';
  db.prepare('UPDATE planning_context SET graph=?,revision=revision+1,updated_at=? WHERE scope=?').run(stable(g.tasks),Date.now(),key);
  push(db,key,'plan',String(g.revision+1),{source:row.id,taskId:row.task_id});
}
module.exports={index,graph,saveGraph,openStates,guard,passed,applied,capture,latestRun,addDirective,directives,invalidate,bindingsOf,where,descendants};
