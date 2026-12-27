'use strict';
const {randomUUID}=require('node:crypto');
const {validateWorkspace,workspaceCounts,today}=require('../dist/data.js');
const P=require('../dist/project-access.js');
const {stable}=P;
const {hash}=require('./database.cjs');
const {names,scope,scopeOf,run,record,event}=require('./records.cjs');
const {object,string,ensure,integer,uuid,reject,noCredentials}=require('./contracts.cts');
const {project:select,owner}=require('./actors.cjs');
const deps=require('./dependencies.cjs');
const {journal,sub}=require('./journal.cjs');
const fields=[...names,'hostId','expectedRevision','digest'];
const live="('prepared','active','draining')";
const current=(db,key)=>db.prepare('SELECT * FROM hosted_projects WHERE scope=? AND status IN '+live).get(key);
const token=d=>{ensure(/^[a-f0-9]{64}$/.test(string(d,64)));return d;};
const workspace=p=>({version:3,role:p.role||'general',selected:p.id,projects:[p]});
const checksum=p=>hash(stable(p));
function normalize(p,id){
  ensure(p?.id===id,'仅能处理当前选定的项目。');
  let checked;
  try{checked=validateWorkspace(workspace(p)).projects[0];}
  catch(e){reject(422,'PROJECT_FORMAT','无法按个人版格式校验项目，请检查关联、日期、进度点与记录编号。');}
  const nodes=[checked];
  let count=0;
  while(nodes.length){
    const value=nodes.pop();
    if(!value||typeof value!=='object')continue;
    ensure(++count<=80000,'项目超出单次托管范围。');
    for(const [k,v] of Object.entries(value)){
      if(/^(?:__proto__|prototype|constructor|api[_-]?key|private[_-]?key|access[_-]?token|token|password|secret|cookies?)$/i.test(k))
        reject(422,'PRIVATE','项目中存在配置或凭据字段，请先移除。');
      if(v&&typeof v==='object')nodes.push(v);
    }
  }
  noCredentials(checked);
  const markers=new Set();
  for(const task of checked.tasks){
    for(const point of task.progressLog){
      if(!point.applyId)continue;
      ensure(typeof point.applyId==='string'&&!markers.has(point.applyId),'进度标记重复或损坏。');
      markers.add(point.applyId);
    }
  }
  ensure(Buffer.byteLength(stable(checked))<=6*1024*1024,'单个托管项目不能超过 6 MiB。');
  return checked;
}
function manifest(p){
  const map=group=>p[group].map(x=>({id:x.id,number:x.number,task:x.task||'',parent:x.parent||'',dependency:x.dependency||''}));
  const links={tasks:map('tasks'),requirements:map('requirements'),defects:map('defects')};
  const counts=workspaceCounts([p]);
  const completion=Object.fromEntries(['tasks','requirements','defects'].map(k=>[k,p[k].filter(x=>x.status==='done').length]));
  return {id:p.id,name:p.name,role:p.role,dates:[p.start,p.due],counts,completion,links,
    digest:checksum(p),logDigest:checksum(p.tasks.map(t=>[t.id,t.progressLog])),references:checksum(links)};
}
function revision(db,h,n=h.revision){
  const r=db.prepare('SELECT * FROM hosted_revisions WHERE host_id=? AND revision=?').get(h.id,n);
  if(!r||hash(r.value)!==r.digest)reject(409,'HOST_DAMAGED','托管修订缺失或已改变，请先核对备份。');
  return {project:JSON.parse(r.value),digest:r.digest,revision:n,reason:r.reason,at:r.at,by:r.actor};
}
function read(db,h){
  if(!h)return {status:'personal'};
  const r=revision(db,h);
  return {id:h.id,status:h.status,...r,summary:manifest(r.project),rawDigest:h.raw_digest,exportDigest:h.export_digest};
}
function match(db,key,f,allowed=['active']){
  const h=current(db,key);
  if(!h||h.id!==uuid(f.hostId)||!allowed.includes(h.status))
    reject(409,'HOST_STATE','写入端已变化或正在切换，请先核对来源。');
  if(h.revision!==integer(f.expectedRevision,1)||revision(db,h).digest!==token(f.digest))
    reject(409,'HOST_REVISION','托管版本已更新，请保留草稿并刷新核对。',{revision:h.revision});
  return h;
}
function catalog(p,g){
  const old=new Map(g.tasks.map(t=>[t.id,t.extra]));
  return p.tasks.map(t=>{
    const {id,title,parent,dependency,status,priority,phase,due,completedOn,progressLog,...semantic}=t;
    const fingerprint=checksum([semantic,p.requirements.filter(r=>r.task===id),p.defects.filter(r=>r.task===id)]);
    return {projectId:p.id,id,title,parent,dependency,status,priority,phase,due,completedOn,
      extra:(old.get(id)||[]).filter(k=>k!==dependency),fingerprint};
  });
}
function graphGuard(db,key,tasks){
  const h=current(db,key);if(!h)return;
  if(h.status!=='active')reject(409,'SWITCH_PENDING','切换期间不可修改排期。');
  const master=catalog(revision(db,h).project,{tasks});
  if(checksum(master)!==checksum(tasks))reject(409,'HOST_GRAPH','排期必须匹配最新托管主本。');
}
function bindingGuard(db,actor,body,input){
  const other=db.prepare('SELECT id FROM hosted_projects WHERE owner=? AND source=? AND instance=? AND generation<>? AND status IN '+live)
    .get(actor.owner,actor.source,body.instance,body.generation);
  if(other)reject(409,'HOST_GENERATION','仍有托管项目，请先核对原工作区，禁止替换绑定。');
  const h=current(db,scope(actor,body));if(!h)return;
  if(h.status!=='active')reject(409,'SWITCH_PENDING','项目正在进行来源切换。');
  const ctx=context(db,h,body.taskId);
  if(stable(ctx)!==stable(input.context))reject(409,'HOST_TASK','任务与托管项目不符，请先刷新工作区。');
}
function context(db,h,taskId){
  try{return P.context(workspace(revision(db,h).project),h.project_id,taskId);}
  catch(e){if(e.expose)throw e;reject(409,'HOST_TASK','托管任务或关联已变化。');}
}
function canDispatch(db,key,b,snap){
  const h=current(db,key);if(!h)return;
  if(h.status!=='active'||stable(context(db,h,b.task_id))!==stable(JSON.parse(snap.input).context))
    reject(409,'HOST_TASK','写入端或任务已更新，请使用托管主本重新核对。');
}
function locks(db,key,actor,f){
  const args=deps.bindingsOf(actor,f),items=[];
  const active=db.prepare("SELECT COUNT(*) n FROM runs r JOIN bindings b ON r.binding_id=b.id LEFT JOIN reviews v ON v.run_id=r.id LEFT JOIN applications a ON a.review_id=v.id"+
    deps.where+" AND (r.status IN ('queued','running','paused','pausing','stopping','interrupted') OR v.decision='pending' OR a.status IN ('pending','failed'))").get(...args).n;
  if(db.prepare('PRAGMA user_version').get().user_version>=11){
    const working=db.prepare("SELECT count(*) n FROM crew_jobs WHERE scope=? AND state IN ('queued','running','waiting','stopping','paused')").get(key).n;
    const windows=db.prepare("SELECT count(*) n FROM studio_windows WHERE scope=? AND state='running'").get(key).n;
    if(working)items.push({type:'请在聊天中停止执行中的角色工作',n:working});
    if(windows)items.push({type:'请在工作区菜单关闭 Windows 测试',n:windows});
  }
  if(active)items.push({type:'存在在途、待验收或待回写运行',n:active});
  for(const [type,table,condition] of [
    ['派工单','work_orders','state IN '+deps.openStates],
    ['待核实的任务提案','goal_drafts',"state='pending'"],
    ['自主迭代','project_cycles',"state NOT IN ('signed','stopped','takeover')"],
    ['模型调用','conversation_calls',"state IN ('running','stopping','interrupted')"],
    ['工程作业','changesets','closed_at IS NULL'],['业务恢复','restore_actions',"status IN ('pending','conflict')"],
    ['未决交付','delivery_intents',"status IN ('pending','uncertain')"],
    ['未结束专题会','conferences',"state NOT IN ('approved','declined','terminated')"]
  ]){
    const n=db.prepare('SELECT COUNT(*) n FROM '+table+' WHERE scope=? AND '+condition).get(key).n;
    if(n)items.push({type,n});
  }
  return items;
}
function idle(db,key,actor,f){
  const active=locks(db,key,actor,f);
  if(active.length)reject(409,'HOST_BUSY','请先核对并处理在途工作。',{active});
}
function check(req,key){
  const {store:{db},actor,body:f}=req;
  const p=normalize(f.project,f.projectId),base=deps.graph(db,key);
  const tasks=catalog(p,base);deps.index(tasks);
  if(current(db,key))reject(409,'HOST_EXISTS','当前项目已有托管操作。');
  const blockers=locks(db,key,actor,f),summary=manifest(p);
  const missing=base.tasks.filter(t=>t.extra.length&&!tasks.some(x=>x.id===t.id));
  if(missing.length)blockers.push({type:'附加前置丢失，请在任务依赖页手工核对',n:missing.length});
  const data={summary,rawDigest:token(f.rawDigest),graphRevision:base.revision,extra:tasks.filter(t=>t.extra.length).map(t=>[t.id,t.extra]),
    version:integer(f.version,1,3),blockers};
  return {data,p,proof:checksum([key,data])};
}
function sync(req,h,p,drop=false){
  const g=deps.graph(req.store.db,h.scope);
  const ids=new Set(p.tasks.map(t=>t.id)),tasks=catalog(p,g);
  const lost=g.tasks.filter(t=>!ids.has(t.id)&&(t.extra.length||g.tasks.some(v=>v.extra.includes(t.id)||v.dependency===t.id)));
  if(lost.length&&!drop)reject(409,'LOST_LINK','删除会移除排期关联。请核对后再确认。',{lost:lost.map(t=>t.title)});
  if(drop)for(const t of tasks)t.extra=t.extra.filter(id=>ids.has(id));
  return deps.saveGraph({...sub(req,{...scopeOf(h),tasks,serial:g.serial,expectedRevision:g.revision,drop}),hostCommit:true},h.scope);
}
function prepare(req,key){
  const {store,body:f,actor}=req,{db}=store;
  object(f,[...names,'project','rawDigest','version','requestId','proof','confirmed']);
  ensure(f.confirmed===true);const request=uuid(f.requestId);
  return store.write(()=>{
    const old=db.prepare('SELECT * FROM hosted_projects WHERE scope=? AND request_id=?').get(key,request);
    if(old){
      if(old.proof!==f.proof||old.raw_digest!==f.rawDigest||checksum(normalize(f.project,f.projectId))!==revision(db,old,1).digest)
        reject(409,'REQUEST','迁移请求编号不允许复用。');
      return read(db,old);
    }
    const {p,data,proof}=check(req,key);
    if(proof!==f.proof||data.blockers.length)reject(409,'HOST_CHECK','迁移条件变化或尚有未处理的工作。',data.blockers);
    const id=randomUUID(),at=Date.now();
    db.prepare(`INSERT INTO hosted_projects(id,scope,owner,source,instance,generation,project_id,status,revision,raw_digest,migration,proof,request_id,created_at,changed_at)
      VALUES(?,?,?,?,?,?,?,'prepared',1,?,?,?,?,?,?)`)
      .run(id,key,...deps.bindingsOf(actor,f),data.rawDigest,stable(data),proof,request,at,at);
    db.prepare('INSERT INTO hosted_revisions VALUES(?,?,?,?,?,?,?,?,?)').run(id,1,data.summary.digest,stable(p),'用户确认迁移','user',at,request,proof);
    journal(db,key,'hosting.prepared',id,actor,{digest:data.summary.digest,counts:data.summary.counts});
    return read(db,current(db,key));
  });
}

function write(req,h,p,{reason,requestId=randomUUID(),by='user',fingerprint='',drop=false,source='manual'}){
  const db=req.store.db;
  ensure(db.isTransaction&&h.status==='active');
  require('./coordinator.cjs').guard(req,h.scope);
  const before=revision(db,h).project;
  const checked=normalize(p,h.project_id);
  const value=stable(checked),digest=hash(value),n=h.revision+1,at=Date.now();
  const prior=db.prepare('SELECT * FROM hosted_revisions WHERE host_id=? AND request_id=?').get(h.id,requestId);
  if(prior){
    if(prior.fingerprint!==fingerprint||prior.digest!==digest)reject(409,'REQUEST','编号已用于不同托管变更。');
    return read(db,current(db,h.scope));
  }
  const changed=db.prepare("UPDATE hosted_projects SET revision=?,changed_at=? WHERE id=? AND status='active' AND revision=?").run(n,at,h.id,h.revision);
  if(changed.changes!==1)reject(409,'HOST_REVISION','托管修订已经前移。');
  db.prepare('INSERT INTO hosted_revisions VALUES(?,?,?,?,?,?,?,?,?)').run(h.id,n,digest,value,reason,by,at,requestId,fingerprint);
  const updated=current(db,h.scope);
  sync(req,updated,checked,drop);
  const afterIdx=new Map(checked.tasks.map(x=>[x.id,x]));
  const roots=before.tasks.filter(x=>{
    const target=afterIdx.get(x.id);
    return !target||(x.status==='done'&&target.status!=='done')||(source==='manual'&&stable(x.progressLog)!==stable(target.progressLog));
  }).map(t=>t.id);
  if(roots.length)deps.invalidate(db,h.scope,req.actor,scopeOf(h),roots,requestId,'托管任务进度已被修改，须复核关联结果。');
  journal(db,h.scope,'hosting.saved',h.id,by,{revision:n,digest,source,requestId});
  if(source!=='secretary'&&req.store.version>=11)require('./studio.cjs').manual(req.store,h.scope,checked,requestId);
  return read(db,updated);
}
function personalEdit(req,key){
  const {store,body:f}=req,{db}=store;
  object(f,[...fields,'project','reason','requestId','drop']);
  const requestId=uuid(f.requestId),fingerprint=checksum(f);
  const note=string(f.reason,500);noCredentials(note);
  return store.write(()=>{
    const old=db.prepare('SELECT fingerprint FROM hosted_revisions WHERE host_id=? AND request_id=?').get(uuid(f.hostId),requestId);
    if(old){
      const h=current(db,key);
      if(old.fingerprint!==fingerprint||h?.id!==f.hostId)reject(409,'REQUEST','重复请求或托管项目已变化。');
      return read(db,h);
    }
    return write(req,match(db,key,f),f.project,{reason:note,requestId,drop:f.drop===true,fingerprint});
  });
}
function apply(req,key,f){
  object(f,[...fields,'runId']);
  const {store,actor}=req,{db}=store;
  return store.write(()=>{
    const row=run(db,actor,f.runId);
    if(scope(actor,scopeOf(row))!==key||row.decision!=='accepted'||!row.apply_id)
      reject(409,'APPLICATION','请先确认属于本项目的交付。');
    const now=current(db,key);
    if(!now||now.id!==f.hostId)reject(409,'HOST_STATE','请重新核对主本。');
    if(['applied','conflict'].includes(row.applied))return {run:record(row),host:read(db,now)};
    const h=match(db,key,f),p=revision(db,h).project;
    const app=require('./reviews.cjs').application;
    const call=(step,body)=>app({...sub(req,body),hostCommit:true},row.apply_id,step);
    const ack=(status,reason='')=>call('ack',{status,version:row.version,marker:row.apply_id,reason});
    const conflict=reason=>({run:ack('conflict',reason),host:read(db,h)});
    const task=p.tasks.find(t=>t.id===row.task_id),payload=JSON.parse(row.result);
    if(!task||row.retired_at||row.stale_reason||row.attempted_at||payload.applyId!==row.apply_id||payload.digest!==row.artifact_digest)
      return conflict('原任务或交付已变化，请核对托管主本。');
    const live=P.context(workspace(p),p.id,task.id);
    if(P.diff(live,JSON.parse(row.input).context).length||P.blocks(live).length)
      return conflict('任务、状态或关联项已更改，已保留当前内容。');
    call('prepare',{version:row.version,digest:row.digest,generation:row.generation});
    task.progressLog.push({applyId:row.apply_id,note:payload.note,recordedAt:payload.recordedAt});
    if(row.action==='complete'){task.status='done';task.completedOn=today();}
    const host=write(req,h,p,{reason:'采纳交付 '+row.id,requestId:row.apply_id,source:'application'});
    return {run:ack('applied'),host};
  });
}
function rollbackBusiness(req,key,f){
  const {store,actor}=req,{db}=store;
  object(f,[...fields,'id','applyId','kept','reason']);
  const reason=string(f.reason,500).trim();noCredentials(reason);
  return store.write(()=>{
    const item=db.prepare('SELECT * FROM restore_actions WHERE id=? AND apply_id=? AND scope=?').get(uuid(f.id),uuid(f.applyId),key);
    if(!item)reject(404,'RESTORE','无此业务复核。');
    const h=current(db,key);
    if(!h||h.id!==f.hostId)reject(409,'HOST_STATE','请重新核对主本。');
    if(!['pending','conflict'].includes(item.status))return {status:item.status,host:read(db,h)};
    match(db,key,f);
    const row=run(db,actor,item.run_id),p=revision(db,h).project;
    const task=p.tasks.find(t=>t.id===row.task_id);
    let status=f.kept===true?'kept':'conflict',host=read(db,h);
    if(!f.kept&&task&&row.applied==='applied'&&!row.retired_at&&row.apply_id===item.apply_id){
      const old=JSON.parse(row.input).context.task,last=task.progressLog.at(-1),payload=JSON.parse(row.result);
      const ctx=P.context(workspace(p),p.id,task.id);
      const original={...ctx.task,status:old.status,completedOn:old.completedOn,progressLog:ctx.task.progressLog.slice(0,-1)};
      if(last?.applyId===item.apply_id&&last.note===payload.note&&last.recordedAt===payload.recordedAt&&
        !ctx.children.length&&stable(original)===stable(old)&&(row.action==='complete'||task.status===old.status)){
        if(row.action==='complete'){task.status='todo';task.completedOn='';}
        task.progressLog.push({applyId:item.id,note:'工程回退 · '+item.stable_id.slice(0,8)+' · '+reason,recordedAt:new Date().toISOString()});
        host=write(req,h,p,{reason,requestId:item.id,source:'restore'});status='reopened';
      }
    }
    const detail=status==='conflict'?'原进度点已变化，请核对托管主本。':reason;
    db.prepare('UPDATE restore_actions SET status=?,recorded_at=?,detail=? WHERE id=?').run(status,Date.now(),detail,item.id);
    event(db,row.id,'business-restore',{id:item.id,decision:status,reason:detail});
    return {status,detail,host};
  });
}
function download(db,h){
  const r=revision(db,h),graph=deps.graph(db,h.scope);
  const data=workspace(r.project),digest=checksum(data);
  const extra=graph.tasks.filter(x=>x.extra.length).map(x=>({task:x.id,predecessors:x.extra}));
  const detail={id:h.id,revision:r.revision,digest,serial:graph.serial,extra,graphRevision:graph.revision,
    excluded:['附加前置、串行设置','运行与会话','知识库与检查点','工程版本与测试','席位、授权、节点和资源','长期目标与调度规则']};
  return {data,digest,detail,proof:checksum(detail)};
}
function transfer(req,key,op){
  const {store,body:f,actor}=req,{db}=store;
  object(f,[...fields,'confirmed','proof','rawDigest','exportDigest']);ensure(f.confirmed===true);
  return store.write(()=>{
    const h=db.prepare('SELECT * FROM hosted_projects WHERE scope=? AND id=?').get(key,uuid(f.hostId));
    if(!h)reject(404,'HOST','找不到托管操作。');
    const expected={activate:'prepared',abort:'prepared',release:'active',finish:'draining'}[op];
    const status={activate:'active',abort:'aborted',release:'draining',finish:'returned'}[op];
    if(h.status===status)return read(db,h);
    match(db,key,f,[expected]);
    if(op==='activate'){
      idle(db,key,actor,f);
      const migration=JSON.parse(h.migration),project=revision(db,h).project;
      if(f.proof!==h.proof||f.rawDigest!==h.raw_digest||checksum(migration.summary)!==checksum(manifest(project))||
         migration.graphRevision!==deps.graph(db,key).revision)reject(409,'HOST_CHECK','原件、映射或排期已变化，禁止切换。');
      sync(req,h,project);
    }
    let exported=h.export_digest;
    if(op==='release'){
      idle(db,key,actor,f);
      if(store.version>=11)db.prepare("UPDATE studio_windows SET state='expired' WHERE scope=? AND state='waiting'").run(key);
      if(store.automation)require('./automation-policy.cjs').freeze(store,key,'主本正在退回。',actor);
      store.notices?.freeze(key,'主本正在退回。');
      const v=download(db,h);
      if(v.proof!==f.proof||v.digest!==f.exportDigest)reject(409,'EXPORT','需要重新导出当前主本并核实文件。');
      exported=v.digest;
    }
    if(op==='finish'&&f.exportDigest!==h.export_digest)reject(409,'EXPORT','退回文件校验不一致。');
    db.prepare('UPDATE hosted_projects SET status=?,changed_at=?,export_digest=? WHERE id=? AND status=?')
      .run(status,Date.now(),exported,h.id,expected);
    journal(db,key,'hosting.'+status,h.id,actor,{revision:h.revision,status});
    return read(db,{...h,status,export_digest:exported});
  });
}
// Only descriptors from the local ledger can be reconciled. Never enumerate
// other workspaces or let a cache hit grant a write or a Windows test.
function batch({store:{db},actor,body}){
  object(body,['items']);
  ensure(Array.isArray(body.items)&&body.items.length>=1&&body.items.length<=48);
  const tag=require('./snapshot.cjs').hostingTag(db,actor);
  const seen=new Set(),items=[];
  let size=0;
  for(const entry of body.items){
    object(entry,[...names,'hostId','known']);
    const key=scope(actor,entry),id=uuid(entry.hostId);
    ensure(!seen.has(key));seen.add(key);
    const h=current(db,key);
    if(!h||h.id!==id)reject(409,'HOST_STATE','项目已切换或退回，请重新核对托管记录。');
    const k=entry.known;
    if(k){
      object(k,['revision','status','digest','rawDigest']);
      if(integer(k.revision,1)===h.revision&&h.status===k.status&&h.raw_digest===token(k.rawDigest)){
        const row=db.prepare('SELECT value,digest FROM hosted_revisions WHERE host_id=? AND revision=?').get(id,h.revision);
        if(!row||row.digest!==token(k.digest)||hash(row.value)!==row.digest)
          reject(409,'HOST_DAMAGED','托管修订缺失或已改变，请先核对备份。');
        items.push({id,same:true});continue;
      }
    }
    const host=read(db,h);
    size+=Buffer.byteLength(JSON.stringify(host));
    if(items.length&&size>6*1024*1024)break;
    items.push(host);
    if(size>=6*1024*1024)break;
  }
  return {tag,items};
}
function route(req,path){
  const {store:{db},actor,method}=req;
  if(method==='POST'&&path==='/host-snapshot'){owner(actor);return batch(req);}
  const {key,fields:f}=select(req);owner(actor);
  if(method==='GET'){
    const h=current(db,key);
    if(path==='/hosting/history-actions'){
      const panels={'存在在途、待验收或待回写运行':'queue','派工单':'queue','待核实的任务提案':'breakdowns','自主迭代':'cycles',
        '模型调用':'calls','工程作业':'engineering','业务恢复':'versions','未决交付':'engineering','未结束专题会':'meetings'};
      const items=locks(db,key,actor,f).filter(v=>Object.hasOwn(panels,v.type)).map(x=>({...x,panel:panels[x.type]}));
      const rules=db.prepare("SELECT count(*) n FROM rules WHERE scope=? AND state='enabled'").get(key).n;
      if(rules)items.push({type:'历史规则',panel:'rules',n:rules});
      return {items};
    }
    if(path==='/hosting'){
      if(!h&&f.hostId){
        const old=db.prepare('SELECT * FROM hosted_projects WHERE scope=? AND id=?').get(key,uuid(f.hostId));
        if(old)return read(db,old);
      }
      const view=read(db,h);
      if(h&&h.status==='prepared')view.proof=h.proof;
      return view;
    }
    if(path==='/hosting/history'){
      const items=db.prepare(`SELECT p.id,p.status,v.revision,v.digest,v.reason,v.at,v.actor FROM hosted_projects p
        JOIN hosted_revisions v ON v.host_id=p.id WHERE p.scope=? ORDER BY v.rowid DESC LIMIT 200`).all(key);
      return {items};
    }
    if(path==='/hosting/export'&&h&&['active','draining'].includes(h.status))return download(db,h);
  }
  if(method==='POST'){
    if(path==='/hosting/inspect'){
      object(f,[...names,'project','rawDigest','version']);
      const {data,proof}=check(req,key);return {...data,proof};
    }
    if(path==='/hosting/prepare')return prepare(req,key);
    if(path==='/hosting/save')return personalEdit(req,key);
    if(path==='/hosting/apply')return apply(req,key,f);
    if(path==='/hosting/recover')return rollbackBusiness(req,key,f);
    if(['/hosting/activate','/hosting/abort','/hosting/release','/hosting/finish'].includes(path))return transfer(req,key,path.split('/').at(-1));
  }
  reject(404,'HOSTING','找不到该托管操作或状态不适用。');
}
module.exports={route,current,revision,normalize,manifest,catalog,read,write,apply,match,context,workspace,canDispatch,graphGuard,bindingGuard,locks,checksum};
