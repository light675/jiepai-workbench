'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {names,scope,scopeOf,event,run,record}=require('./records.cjs');
const {owner,role}=require('./actors.cjs');
const {uuid,string,integer,choice,ensure,object,reject}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {reserve,roster}=require('./teams.cjs');
const {push}=require('./stream.cjs');
const {compare,binding}=require('./bindings.cjs');
const {checkAvailable,checkEligibility}=require('./simulation.cjs');
const {safeText,regular,folder,inside}=require('./workbox.cjs');
const {location,baseline,working}=require('./engineering.cjs');
const files=require('./engineering-files.cjs'),git=require('./git-workspace.cjs');

function change(db,key,id){
  const row=db.prepare('SELECT * FROM changesets WHERE scope=? AND id=?').get(key,uuid(id));
  if(!row)reject(404,'CHANGE','找不到该候选，或无权访问该工程。');
  return {...row,base:JSON.parse(row.base),paths:JSON.parse(row.paths),sealed:JSON.parse(row.sealed||'null')};
}
function current(row,expected,states){
  if(row.version!==integer(expected,1)||states&&!states.includes(row.state))
    reject(409,'CHANGE_STATE','候选已更新或不允许此操作，请重新核对。');
}
function log(db,id,state,reason,closed=false){
  db.prepare('UPDATE changesets SET state=?,reason=?,version=version+1,changed_at=?,closed_at=? WHERE id=?')
    .run(state,reason,Date.now(),closed?Date.now():null,id);
  if(closed)db.prepare('DELETE FROM engineering_locks WHERE change_id=?').run(id);
  event(db,id,'engineering',{state,reason});
}
function insert(store,key,id,actor,details){
  const {db,engine}=store;
  const {source,baseline:digest,member,origin,paths,parent,includeDirty}=details;
  const {s,cfg}=engine.authorized(key,source,'propose');
  const base=baseline(cfg,s);
  if(base.digest!==digest)reject(409,'BASE_CHANGED','工程预览过期，请重新检查。');
  ensure(Array.isArray(paths)&&paths.length&&new Set(paths).size===paths.length);
  const dirty=base.git?.dirty.filter(x=>paths.includes(x.name)&&s.code.includes(x.name))||[];
  if(dirty.length&&!includeDirty)reject(409,'DIRTY','目标含未提交修改，须明确是否纳入并单独保护。');
  const state=origin==='manual'?'editing':'preparing',now=Date.now();
  const list=paths.map(n=>choice(n,s.files));
  require('./queue.cjs').conflictCheck(db,key,list,details.order);
  db.prepare(`INSERT INTO changesets(id,scope,source_id,member,origin,state,branch,base,paths,parent,reason,version,created_at,changed_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?,?)`).run(id,key,source,member,origin,state,base.git?'jiepai/'+id:null,stable(base),
      stable(list),parent||null,dirty.length?'已确认纳入指定文件中的用户改动':'已锁定写入范围',now,now);
  for(const name of list){
    const key=location(s,name);
    if(db.prepare('SELECT 1 FROM engineering_locks WHERE location=?').get(key))reject(409,'ENGINE_BUSY','另一候选已占用该文件。',{name});
    db.prepare('INSERT INTO engineering_locks VALUES(?,?,?,?)').run(key,id,name,now);
  }
  if(parent){
    const row=change(db,key,parent);
    if(row.source_id!==source||row.state!=='rejected')reject(409,'REPAIR','只能接续同一来源已驳回的修复单。');
    const result=db.prepare('UPDATE repair_requests SET successor=? WHERE change_id=? AND successor IS NULL').run(id,parent);
    if(!result.changes)reject(409,'REPAIR_CLAIMED','该修复单已经关联了后续运行。');
  }
  return change(db,key,id);
}
function prepare(store,key,id){
  const row=change(store.db,key,id);
  const {cfg,s}=store.engine.authorized(key,row.source_id,'propose'),paths=files.paths(store,id,true);
  if(baseline(cfg,s).digest!==row.base.digest)reject(409,'BASE_CHANGED','工程基线改变，停止初始化隔离副本。');
  fs.mkdirSync(paths.base,{mode:0o700});
  files.clone(s.root,paths.base,row.base.manifest);
  files.checkSame(files.manifest(paths.base,s),row.base.manifest);
  if(row.branch){
    const staged=git.protectIndex(cfg,s,row,paths.box,true);
    if(staged.length)store.write(()=>event(store.db,id,'protected-index',{files:staged}));
    git.create(cfg,s,paths.work,row.id,row.base);
  }
  else fs.mkdirSync(paths.work,{mode:0o700});
  files.clone(paths.base,paths.work,row.base.manifest);
  if(row.parent&&row.origin==='manual'){
    const prior=change(store.db,key,row.parent);
    if(prior.base.digest!==row.base.digest)reject(409,'REPAIR_BASE','修复基准已改变，不能自动沿用旧版。');
    const frozen=files.paths(store,prior.id);
    files.checkSame(prior.sealed.manifest,files.manifest(frozen.sealed,s));
    for(const item of prior.sealed.changed){
      ensure(row.paths.includes(item.name),'修复单需要保留此前的修改范围。');
      const dest=files.place(paths.work,item.name,true);
      if(files.entry(dest)){regular(dest);fs.unlinkSync(dest);}
      if(!item.after.missing)files.writeExclusive(dest,put=>files.check(files.bytes(frozen.sealed,item.name,put).sha256===item.after.sha256),item.after.mode);
    }
  }
  files.checkSame(files.manifest(s.root,s),row.base.manifest);
  return paths;
}
function activeRow(store,key,actor,row){
  const r=run(store.db,actor,row.id);
  if(r.retired_at!==null||r.stale_reason)reject(409,'RECHECK','原绑定失效或指令变更，需保留当前副本并重新委派。');
  compare(store.db,r.binding_id,r.revision);return r;
}
function diffText(from,to,changes){
  return changes.map(({name,before,after})=>{
    if(after.type!=='code')return {name,binary:true,old:before.sha256,next:after.sha256};
    const prev=files.plain(files.read(from,name,4*1024*1024)),next=files.plain(files.read(to,name,4*1024*1024));
    const a=prev.split('\n'),b=next.split('\n');
    let i=0,x=a.length,y=b.length;
    while(i<x&&i<y&&a[i]===b[i])i++;
    while(x>i&&y>i&&a[x-1]===b[y-1]){x--;y--;}
    const old=a.slice(i,x).join('\n'),text=b.slice(i,y).join('\n');
    return {name,line:i+1,binary:false,old:old.slice(0,4000),next:text.slice(0,4000),truncated:old.length>4000||text.length>4000};
  });
}
function requiresReview(name){
  return /(^|\/)(?:api|contracts?|migrations?|schema|interfaces?|public|protocols?|dependencies|db|package(-lock)?\.json|requirements\.txt|go\.mod|Cargo\.toml)(?:[./_-]|$)|\.(?:sql|proto|graphql|idl)$/i.test(name);
}
function freeze(store,key,row){
  const {s,cfg}=store.engine.authorized(key,row.source_id,'propose');
  const v=files.paths(store,row.id);
  files.cleanTree(v.work,s.files,!!row.branch);
  files.checkSame(row.base.manifest,files.manifest(v.base,s),'初始副本已变化。');
  const manifest=files.manifest(v.work,s),changed=files.differences(row.base.manifest,manifest),names=changed.map(x=>x.name);
  if(!names.length)reject(409,'NO_DIFF','没有可核对差异，不能提交。');
  if(changed.some(x=>!row.paths.includes(x.name)||x.after.missing))reject(403,'DIFF_SCOPE','发现越界变更或文件删除，请先恢复到授权范围。');
  // A changed target must not erase the worker's proposed copy. Store it, then block integration.
  const patch=diffText(v.base,v.work,changed);
  if(files.entry(v.sealed)){
    folder(v.sealed);
    files.cleanTree(v.sealed,s.files);
    fs.renameSync(v.sealed,path.join(v.box,'incomplete-'+randomUUID()));
  }
  fs.mkdirSync(v.sealed,{mode:0o700});
  files.clone(v.work,v.sealed,manifest);
  files.checkSame(manifest,files.manifest(v.sealed,s));
  const gitData=row.branch?git.commit(cfg,s,v.work,row.branch,row.base,names,v.sealed):null;
  const sensitive=names.filter(requiresReview);
  const snapshot={manifest,changed,patch,git:gitData,sensitive,base:row.base.digest};
  return {...snapshot,digest:hash(stable(snapshot))};
}
function capture(db,id,proof){
  db.prepare('UPDATE changesets SET sealed=? WHERE id=? AND sealed IS NULL').run(stable(proof),id);
  log(db,id,'submitted','已封存候选，等待独立测试和审计。');
}
function verify(store,key,row,{work=true,target=false}={}){
  const {s,cfg}=store.engine.authorized(key,row.source_id);
  const {digest,...body}=row.sealed||{};
  if(!digest||hash(stable(body))!==digest)reject(409,'NO_EVIDENCE','封存内容缺失或不一致。');
  const v=files.paths(store,row.id);
  files.checkSame(row.base.manifest,files.manifest(v.base,s),'基线副本变动。');
  files.checkSame(body.manifest,files.manifest(v.sealed,s),'封存差异丢失或已改变。');
  if(work&&!row.reclaimed_at){
    files.cleanTree(v.work,s.files,!!row.branch);
    files.checkSame(body.manifest,files.manifest(v.work,s),'作业副本与送审候选不同，需重新验收。');
  }
  if(row.branch){
    git.protectIndex(cfg,s,row,v.box);
    git.assertCandidate(cfg,s,row.branch,body.git);
  }
  if(target){
    git.assertBase(cfg,s,row.base);
    files.checkSame(row.base.manifest,files.manifest(s.root,s),'工程出现更新。已保留当前内容与候选副本。');
  }
  return {cfg,s,v};
}
function begin(req,key){
  const {store,actor,body}=req,{db}=store;owner(actor);
  object(body,[...names,'bindingId','expectedRevision','requestId','member','source','baseline','paths','includeDirty','confirmed','parent']);
  const requestId=uuid(body.requestId),fingerprint=hash(stable(body));
  const prior=db.prepare('SELECT id,request_hash FROM runs WHERE owner=? AND request_id=?').get(actor.owner,requestId);
  if(prior){
    if(prior.request_hash!==fingerprint)reject(409,'REQUEST_REUSED','同一请求已处理。');
    return show(req,key,prior.id);
  }
  ensure(body.confirmed===true);
  const id=randomUUID(),now=Date.now();
  store.write(()=>{
    const b=binding(db,actor,body.bindingId);
    if(scope(actor,scopeOf(b))!==key)reject(409,'CROSS_PROJECT','工程任务绑定不在本项目。');
    const snap=checkEligibility(db,actor,b,integer(body.expectedRevision,1));checkAvailable(db,b,snap);
    const member=choice(body.member,roster(db,key).ids);
    if(roster(db,key).team.enabled&&!role(db,key,member).grants.includes('write'))
      reject(403,'WRITE_GRANT','作业作者未获副本写入权限。');
    const previous=body.parent?run(db,actor,body.parent):null;
    if(previous&&previous.binding_id!==b.id)reject(409,'REPAIR','修复单与新委派不属于同一任务。');
    if(previous&&stable(JSON.parse(previous.input).acceptance)!==stable(JSON.parse(snap.input).acceptance))
      reject(409,'REPAIR_AC','修复单不能更换原验收条件，请单独确认变更并另行委派。');
    ensure(Array.isArray(body.paths));
    require('./context.cjs').bind(req,b,snap,{member,executor:'workspace',files:body.paths,simulated:false});
    db.prepare(`INSERT INTO runs(id,binding_id,snapshot_id,previous_id,owner,request_id,request_hash,mode,executor,status,created_at,started_at)
      VALUES(?,?,?,?,?,?,?,'stage','workspace','running',?,?)`)
      .run(id,b.id,snap.id,previous?.id||null,actor.owner,requestId,fingerprint,now,now);
    reserve(db,key,member,id);
    insert(store,key,id,actor,{...body,member,origin:'manual',includeDirty:body.includeDirty===true});
    require('./dependencies.cjs').capture(db,id,snap.cooperation,{engineering:body.source,baseline:body.baseline,simulation:false});
    event(db,id,'queued',{member,source:body.source,executor:'workspace'});
  });
  try{
    prepare(store,key,id);
    store.write(()=>event(db,id,'running',{reason:'人工编辑隔离副本，未启动模型。'}));
  }catch(e){
    store.write(()=>{
      log(db,id,'failed','创建作业副本失败，已保留现场。',true);
      db.prepare("UPDATE runs SET status='failed',finished_at=?,reason='无法建立隔离副本' WHERE id=?").run(Date.now(),id);
      event(db,id,'failed',{reason:'检查授权、基准和文件占用。'});
      if(body.parent)db.prepare('UPDATE repair_requests SET successor=NULL WHERE successor=?').run(id);
    });throw e;
  }
  return show(req,key,id);
}

function manual(req,key,row){
  const {actor,store,body}=req;owner(actor);
  ensure(row.origin==='manual');
  current(row,body.version,['editing']);
  activeRow(store,key,actor,row);working(store.db,key,actor);
  return store.engine.authorized(key,row.source_id,'propose');
}
function upload(req,key,row){
  const {store,body}=req;
  object(body,[...names,'version','name','upload','offset','total','data']);
  const {s}=manual(req,key,row),v=files.paths(store,row.id);
  const name=choice(body.name,row.paths),offset=integer(body.offset),total=integer(body.total,0,s.code.includes(name)?4*1024*1024:1024*1024*1024);
  const data=Buffer.from(string(body.data,360000,true),'base64');
  ensure(data.toString('base64')===body.data&&offset+data.length<=total&&(data.length||!total));
  const temp=path.join(v.box,'upload-'+uuid(body.upload)+'-'+hash(name+':'+total));
  if(!offset&&!files.entry(temp)){
    files.screen(data);
    fs.writeFileSync(temp,data,{flag:'wx',mode:0o600});
  }
  else{
    const current=regular(temp).size;
    if(current!==offset)reject(409,'UPLOAD_POSITION','上传位置已变化，请重新提交文件。');
    const tail=Buffer.alloc(Math.min(offset,4096)),fd=fs.openSync(temp,'r');
    try{ensure(fs.readSync(fd,tail,0,tail.length,offset-tail.length)===tail.length);}finally{fs.closeSync(fd);}
    try{files.screen(data,tail);}
    catch(e){regular(temp);fs.unlinkSync(temp);throw e;}
    fs.appendFileSync(temp,data);
  }
  const size=regular(temp).size;
  ensure(size===offset+data.length);
  if(size!==total)return {offset:size,done:false};
  if(s.code.includes(name))files.plain(fs.readFileSync(temp));
  const target=files.place(v.work,name,true),prev=files.entry(target);
  if(prev)regular(target);
  fs.chmodSync(temp,prev?prev.mode&0o777:0o644);
  fs.renameSync(temp,target);
  const receipt=files.bytes(v.work,name);
  store.write(()=>{
    log(store.db,row.id,'editing','已更新副本 '+name);
    event(store.db,row.id,'engineering-upload',{name,bytes:size,digest:receipt.sha256});
  });
  return {offset:size,done:true,version:row.version+1,file:receipt};
}
function seal(req,key,row){
  const {store,body,actor}=req,{db}=store;
  object(body,[...names,'summary','version','limitations']);
  manual(req,key,row);
  const summary=safeText(string(body.summary,1600)),limitations=safeText(string(body.limitations||'',1400,true));
  const r=run(db,actor,row.id);
  const proof=freeze(store,key,row);
  const input=JSON.parse(r.input),raw=stable({title:input.context.task.title,summary,limitations,snapshot:r.snapshot_id,revision:r.revision,
    model:null,executor:'workspace',simulated:false,verifiedCode:false,files:proof.manifest.items,engineering:proof.digest,
    checks:input.acceptance.map(x=>({...x,result:'等待独立验证'}))});
  const digest=hash(raw),version='work-'+digest.slice(0,16),at=Date.now();
  store.write(()=>{
    capture(db,row.id,proof);
    db.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?,?,?)').run(row.id,version,digest,raw,row.member,0,at);
    db.prepare("INSERT INTO reviews VALUES(?,?,?,'system','pending','',?)").run(randomUUID(),row.id,version,at);
    db.prepare("UPDATE runs SET status='succeeded',reason='副本已封存，待独立验证。',finished_at=? WHERE id=?").run(at,row.id);
    event(db,row.id,'artifact',{version,digest,source:row.source_id},at);
    event(db,row.id,'succeeded',{version,review:'pending'},at);
  });
  return show(req,key,row.id);
}
function show(req,key,id){
  const {store,actor}=req,{db}=store;
  const row=change(db,key,id),r=run(db,actor,row.id),input=JSON.parse(r.input);
  if(actor.member&&actor.member!==row.member&&!['director','tester','auditor'].includes(role(db,key,actor.member).kind))
    reject(403,'ENGINE_READ','只有执行成员及负责核对的席位能查看差异。');
  const repair=db.prepare('SELECT id,details,successor FROM repair_requests WHERE change_id=?').get(row.id);
  const ledger=db.prepare('SELECT seq,id,kind,actor,team_revision AS team,decision,criterion,payload,digest,at FROM assurance WHERE change_id=? ORDER BY seq DESC').all(row.id);
  const staged=path.join(store.folder,'engineering',row.id,'staged');
  return {id:row.id,source:row.source_id,state:row.state,version:row.version,origin:row.origin,simulated:!!r.fixture,member:row.member,
    staged:!actor.member&&fs.existsSync(staged)?staged:null,
    branch:row.branch,paths:row.paths,base:row.base,proposal:row.sealed,reason:row.reason,parent:row.parent,
    workspace:actor.member||row.reclaimed_at?null:path.join(store.folder,'engineering',row.id,'work'),
    reclaimed:row.reclaimed_at,task:r.task_id,title:input.context.task.title,goal:input.goal,acceptance:input.acceptance,
    artifact:r.artifact_digest,artifactVersion:r.version,recheck:r.stale_reason||
      (r.retired_at?'旧项目已被替换。':require('./bindings.cjs').latest(db,r.binding_id)?.revision!==r.revision?'任务委派修订已更新。':''),decision:r.decision,
    repair:repair?{...repair,details:JSON.parse(repair.details)}:null,
    ledger:ledger.map(x=>({...x,payload:JSON.parse(x.payload)}))};
}
function cancel(req,key,row){
  const {body,actor,store:{db}}=req;owner(actor);
  object(body,[...names,'version','reason']);current(row,body.version,['editing','interrupted','failed','submitted','approved']);
  const reason=safeText(string(body.reason,1200));
  req.store.write(()=>{
    if(db.prepare("SELECT 1 FROM delivery_intents WHERE change_id=? AND status IN ('pending','uncertain')").get(row.id))
      reject(409,'BUSY','请先核对交付现场。');
    if(row.sealed){
      const r=run(db,actor,row.id);
      if(!['needs_recheck','pending'].includes(r.decision))reject(409,'REVIEWED','结论已经确定。');
      if(r.decision==='pending'&&!r.retired_at&&!r.stale_reason&&require('./bindings.cjs').latest(db,r.binding_id)?.revision===r.revision)
        reject(409,'REVIEW','请退回成果并建立关联修复单。');
      db.prepare("UPDATE reviews SET decision='needs_recheck',reason=?,at=? WHERE id=?").run(reason,Date.now(),r.review_id);
    }else{
      ensure(row.origin==='manual');
      db.prepare("UPDATE runs SET status='cancelled',reason=?,finished_at=? WHERE id=?").run(reason,Date.now(),row.id);
    }
    if(row.parent)db.prepare('UPDATE repair_requests SET successor=NULL WHERE successor=?').run(row.id);
    log(db,row.id,'cancelled',reason,true);event(db,row.id,'cancelled',{reason,kept:!!row.sealed});
  });
  return show(req,key,row.id);
}
function reclaim(req,key,row){
  const {store,actor,body}=req;owner(actor);
  object(body,[...names,'version','confirmed','digest']);
  current(row,body.version,['merged','rejected']);
  ensure(body.confirmed===true&&!row.reclaimed_at&&body.digest===row.sealed?.digest);
  store.engine.authorized(key,row.source_id,'reclaim');
  const {cfg,s,v}=verify(store,key,row);
  const expected=path.resolve(store.folder,'engineering',uuid(row.id),'work');
  files.check(path.resolve(v.work)===expected&&inside(store.folder,expected)&&folder(v.work)===expected);
  if(row.branch){
    git.verifyWorktree(cfg,s,v.work,row.branch);
    files.cleanTree(v.work,s.files,true);
    git.git(cfg,s.root,['worktree','remove','--force',expected]);
  }else files.removeCopy(v.work,s.files);
  files.check(!files.entry(expected),'回收未完成，已保留封存内容。');
  store.write(()=>{
    store.db.prepare('UPDATE changesets SET reclaimed_at=?,version=version+1 WHERE id=?').run(Date.now(),row.id);
    event(store.db,row.id,'reclaimed',{branch:row.branch});
  });
  return show(req,key,row.id);
}
function route(req,key,path,f){
  const {store,actor,method}=req,{db}=store;
  if(path==='/changes'&&method==='GET'){
    if(f.id)return show(req,key,f.id);
    owner(actor);
    const before=integer(Number(f.before||0));
    const rows=db.prepare(`SELECT cs.rowid AS seq,cs.id,cs.source_id AS source,cs.member,cs.state,cs.origin,cs.branch,cs.version,cs.reason,
      cs.changed_at AS at,b.task_id AS task,le.fixture,rr.successor FROM changesets cs JOIN runs r ON r.id=cs.id
      JOIN bindings b ON b.id=r.binding_id LEFT JOIN local_executions le ON le.run_id=r.id
      LEFT JOIN repair_requests rr ON rr.change_id=cs.id WHERE cs.scope=? AND (?=0 OR cs.rowid<?) ORDER BY cs.rowid DESC LIMIT 81`)
      .all(key,before,before);
    return {items:rows.slice(0,80),more:rows.length>80};
  }
  if(path==='/changes'&&method==='POST')return begin(req,key);
  const match=path.match(/^\/changes\/([a-f0-9-]+)\/(upload|seal|cancel|reclaim|resume)$/);
  if(!match||method!=='POST')reject(404,'CHANGE','找不到候选操作。');
  const row=change(db,key,match[1]);
  if(match[2]==='resume'){
    owner(actor);object(f,[...names,'version','confirmed']);current(row,f.version,['interrupted']);
    ensure(row.origin==='manual'&&f.confirmed===true);activeRow(store,key,actor,row);working(db,key,actor);
    const {s}=store.engine.authorized(key,row.source_id,'propose'),v=files.paths(store,row.id);
    files.checkSame(row.base.manifest,files.manifest(v.base,s));files.cleanTree(v.work,s.files,!!row.branch);
    store.write(()=>{
      db.prepare("UPDATE runs SET status='running',reason='已核对手工作业' WHERE id=?").run(row.id);
      log(db,row.id,'editing','原副本已核对');event(db,row.id,'running',{reason:'人工恢复'});
    });
    return show(req,key,row.id);
  }
  return ({upload,seal,cancel,reclaim})[match[2]](req,key,row);
}
function recover(store){
  const {db}=store;
  store.write(()=>{
    for(const row of db.prepare("SELECT id FROM changesets WHERE state='editing' AND origin='manual'").all()){
      db.prepare("UPDATE runs SET status='interrupted',reason='服务重启，需核对本机副本' WHERE id=?").run(row.id);
      log(db,row.id,'interrupted','手工作业保留，需要核对。');event(db,row.id,'interrupted',{reason:'服务曾中断'});
    }
    db.prepare("UPDATE delivery_intents SET status='uncertain',reason='服务曾中断，必须核对交付现场。' WHERE status='pending'").run();
    db.prepare("UPDATE external_reviews SET state='interrupted' WHERE state='running'").run();
  });
}
function stageLocal(store,job,box){
  const row=change(store.db,job.key,job.id),v=files.paths(store,job.id);
  for(const name of row.paths)files.stage(v.work,name,files.read(box.work,name));
  return freeze(store,job.key,row);
}
module.exports={route,change,show,log,current,verify,insert,prepare,activeRow,capture,stageLocal,recover,diffText,requiresReview};
