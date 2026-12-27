'use strict';
const {randomUUID}=require('node:crypto');
const fs=require('node:fs'),path=require('node:path');
const {hash}=require('./database.cjs');
const {object,string,reject,ensure,integer,choice,uuid}=require('./contracts.cts');
const {names,scope,scopeOf,run,event,active}=require('./records.cjs');
const {owner}=require('./actors.cjs');
const {working,baseline,location}=require('./engineering.cjs');
const {stable}=require('../dist/project-access.js');
const {safeText}=require('./workbox.cjs');
const {push}=require('./stream.cjs');
const files=require('./engineering-files.cjs'),git=require('./git-workspace.cjs');
const changes=require('./changesets.cjs'),assurance=require('./assurance.cjs'),deps=require('./dependencies.cjs');

function version(db,key,id){
  const row=db.prepare('SELECT * FROM stable_versions WHERE scope=? AND id=?').get(key,uuid(id));
  if(!row)reject(404,'STABLE','找不到该稳定版。');
  const manifest=JSON.parse(row.manifest),evidence=JSON.parse(row.evidence);
  files.check(hash(stable(manifest.items))===manifest.digest&&hash(stable([manifest,evidence,row.revision]))===row.digest,'稳定版记录不完整。');
  return {...row,manifest,evidence};
}
function latest(db,key,id){
  const res=db.prepare('SELECT id FROM stable_versions WHERE scope=? AND source_id=? ORDER BY seq DESC LIMIT 1').get(key,id);
  return res?version(db,key,res.id):null;
}
function sameHead(cfg,s,revision,branch){
  if(!revision)return true;
  const actual=git.head(cfg,s.root);
  return actual.commit===revision&&actual.branch===branch;
}
function validateResult(r,store){
  const key=scope(r,scopeOf(r)),row=changes.change(store.db,key,r.id);
  if(row.state!=='merged')reject(409,'NOT_MERGED','先完成独立测试、审计、总设计师验收和工程交付。');
  const {cfg,s}=store.engine.authorized(key,row.source_id);
  const last=latest(store.db,key,row.source_id);
  if(!last||last.change_id!==r.id||last.operation!=='merge'||!sameHead(cfg,s,last.revision,last.evidence.branch))
    reject(409,'STABLE_CHANGED','工程稳定版已变化，请重新核对。');
  files.checkSame(last.manifest,files.manifest(s.root,s),'交付后原件已变化，无法直接签收。');
}
function target(store,key,v,kind){
  const original=changes.change(store.db,key,v.evidence.frozen);
  const area=files.paths(store,original.id);
  const useBase=kind==='base'||v.evidence.side==='base';
  return {row:original,dir:useBase?area.base:area.sealed,side:useBase?'base':'sealed',
    manifest:useBase?original.base.manifest:original.sealed.manifest};
}
function freezePlan(req,key,f){
  const {store,actor}=req,{db}=store;
  working(db,key,actor);
  const action=choice(f.action,['merge','restore']);
  const row=changes.change(db,key,f.id),source=row.source_id;
  const {cfg,s}=store.engine.authorized(key,source,action);
  const prior=latest(db,key,source);
  const busy=db.prepare("SELECT id,status FROM delivery_intents WHERE source_id=? AND status IN ('pending','uncertain')").get(source);
  if(busy)reject(409,'DELIVERY_BUSY','请先核对上次交付状态，禁止重复写入。',busy);
  let origin,from,to,revision=null,proof={},side='sealed',restore=null;
  if(action==='merge'){
    changes.current(row,f.version,['approved']);
    const r=changes.activeRow(store,key,actor,row);
    assurance.gate(store,row,r);
    proof=assurance.matrix(db,row,r);
    if(!proof.approved||r.fixture)reject(409,'PROOF_REQUIRED','请按当前版本与团队重新验收。');
    const {v}=changes.verify(store,key,row,{target:true});
    from=row.base;to=row.sealed.manifest;origin=v.sealed;revision=row.sealed.git?.revision||null;
  }else{
    const selected=version(db,key,f.stable);
    ensure(prior&&selected.source_id===source&&selected.change_id===row.id);
    const selection=choice(f.side,['base','stable']);
    const dest=target(store,key,selected,selection);
    files.checkSame(dest.manifest,files.manifest(dest.dir,s),'待恢复的文件副本缺失或已变更。');
    from=baseline(cfg,s);to=dest.manifest;side=dest.side;origin=dest.dir;
    if(!sameHead(cfg,s,prior.revision,prior.evidence.branch))
      reject(409,'HEAD_CHANGED','当前分支已经移动。请保留现有内容并另行核对。');
    const conflicts=files.differences(prior.manifest,from.manifest);
    if(conflicts.length)reject(409,'BOTH_VERSIONS','工作区有后续改动。已同时保留当前文件和目标版本，不会覆盖。',{
      current:conflicts.map(x=>x.after),desired:to.items.filter(y=>conflicts.some(x=>x.name===y.name))});
    const live=db.prepare('SELECT 1 FROM engineering_locks WHERE location=?');
    if(s.files.some(n=>live.get(location(s,n))))reject(409,'ENGINE_BUSY','有未完成的作业仍占用工程文件。');
    restore={id:selected.id,seq:selected.seq,side:selection};
    if(from.git?.dirty.some(x=>s.code.includes(x.name)))reject(409,'DIRTY','检测到新的暂存或工作区改动，不执行回退。');
  }
  const changed=files.differences(from.manifest,to);
  if(!changed.length)reject(409,'NO_DIFF','没有需要交付或恢复的改动。');
  const plan={action,id:row.id,version:row.version,source,base:from,manifest:to,revision,side,restore,
    prior:prior?.id||null,criteria:proof,candidate:row.sealed.digest,changes:changed};
  const digest=hash(stable([plan,cfg.digest,key]));
  return {row,origin,cfg,s,plan,proof:digest};
}
function recordRollback(store,actor,fields,key,id,plan){
  const db=store.db,ref=plan.restore;
  const q=`SELECT v.change_id,r.id AS run_id,b.task_id,ap.id AS apply_id FROM stable_versions v
      JOIN runs r ON r.id=v.change_id JOIN bindings b ON b.id=r.binding_id
      LEFT JOIN reviews rv ON rv.run_id=r.id LEFT JOIN applications ap ON ap.review_id=rv.id AND ap.status='applied'
      WHERE v.scope=? AND v.source_id=? AND v.operation='merge' AND v.seq`+(ref.side==='base'?'>=':'>')+'?';
  const rows=db.prepare(q).all(key,plan.source,ref.seq);
  const affected=deps.invalidate(db,key,actor,fields,rows.map(x=>x.task_id),id,'工程已恢复其他版本，请复核业务进度及依赖。');
  for(const row of rows){
    if(!row.apply_id)continue;
    if(db.prepare('SELECT 1 FROM restore_actions WHERE apply_id=?').get(row.apply_id))continue;
    db.prepare("INSERT INTO restore_actions VALUES(?,?,?,?,?,'pending',?,NULL,NULL)").run(randomUUID(),key,id,row.run_id,row.apply_id,Date.now());
  }
  return affected;
}
function finalize(req,key,id,plan,revision,changed,reason){
  const {store,actor,body}=req,{db}=store;
  const evidence={criteria:plan.criteria,branch:plan.base.git?.branch||null,baseline:plan.base.digest,source:plan.source,prior:plan.prior,
    restore:plan.restore,reason,candidate:plan.candidate,frozen:plan.id,side:plan.side,changes:changed};
  const digest=hash(stable([plan.manifest,evidence,revision])),at=Date.now();
  return store.write(()=>{
    db.prepare(`INSERT INTO stable_versions(id,scope,source_id,change_id,operation,parent,revision,manifest,digest,evidence,at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(id,key,plan.source,plan.id,plan.action,plan.prior,revision,stable(plan.manifest),digest,stable(evidence),at);
    if(plan.action==='merge')changes.log(db,plan.id,'merged','最终工程与获批版本一致，已登记稳定版。',true);
    const affected=plan.action==='restore'?recordRollback(store,actor,body,key,id,plan):[];
    const receipt={id,revision,digest,source:plan.source,action:plan.action,at,affected,verified:true};
    db.prepare("UPDATE delivery_intents SET status='done',receipt=? WHERE id=?").run(stable(receipt),id);
    event(db,plan.id,'delivery',receipt);push(db,key,'stable',id,{digest});
    return receipt;
  });
}

function commit(req,key,f){
  const {store,actor}=req,{db}=store,request=uuid(f.requestId);
  const fingerprint=hash(stable(f));
  const prior=db.prepare('SELECT * FROM delivery_intents WHERE scope=? AND request_id=?').get(key,request);
  if(prior){
    if(prior.fingerprint!==fingerprint)reject(409,'REUSED','相同交付编号不能用于不同请求。');
    if(prior.status==='done')return JSON.parse(prior.receipt);
    reject(409,'RECHECK','已有未完成或已放弃的交付，必须先核对。',{id:prior.id,status:prior.status});
  }
  ensure(f.confirmed===true);
  const reason=safeText(string(f.reason,1500));
  const {row,s,cfg,origin,plan,proof}=freezePlan(req,key,f);
  if(proof!==f.proof)reject(409,'PROOF','文件、审批或交付版本已变化，请重新预览。');
  const id=randomUUID();
  let gitData=plan.action==='merge'?row.sealed.git:null;
  const names=plan.changes.map(x=>x.name);
  if(plan.action==='restore'&&plan.base.git){
    const v=files.paths(store,id,true),branch=git.create(cfg,s,v.work,id,plan.base);
    files.clone(origin,v.work,plan.manifest);
    files.checkSame(plan.manifest,files.manifest(v.work,s));
    gitData=git.commit(cfg,s,v.work,branch,plan.base,names);
    plan.revision=gitData.revision;
    plan.restore.branch=branch;
  }
  if(plan.base.git)git.assertBase(cfg,s,plan.base);
  files.checkSame(plan.base.manifest,files.manifest(s.root,s));
  files.checkSame(plan.manifest,files.manifest(origin,s));
  if(store.engine.authorized(key,plan.source,plan.action).cfg.digest!==cfg.digest)
    reject(403,'GRANT','节点授权发生变化。');
  store.write(()=>{
    req.guardDelivery?.(plan);
    db.prepare(`INSERT INTO delivery_intents(id,scope,request_id,fingerprint,source_id,change_id,action,previous,status,plan,reason,at)
      VALUES(?,?,?,?,?,?,?,?,'pending',?,?,?)`).run(id,key,request,fingerprint,plan.source,plan.id,plan.action,plan.prior,stable(plan),reason,Date.now());
  });
  try{
    const steps=files.replace(s,origin,plan.base.manifest,plan.manifest,id);
    if(gitData)git.fastForward(cfg,s,plan.base,gitData);
    const final=files.manifest(s.root,s);
    files.checkSame(plan.manifest,final,'工程与送审版本不同，须重新复核最终内容。');
    if(gitData){
      const state=git.probe(cfg,s);
      files.check(state.branch===plan.base.git.branch&&state.commit===plan.revision&&
        !state.dirty.some(x=>names.includes(x.name)&&s.code.includes(x.name)),'目标分支或索引校验失败。');
    }
    files.finish(steps);
    return finalize(req,key,id,plan,plan.revision,names,reason);
  }catch(error){
    store.write(()=>db.prepare("UPDATE delivery_intents SET status='uncertain' WHERE id=? AND status='pending'").run(id));
    reject(409,'DELIVERY_UNCERTAIN','未能证明工程与获批版本一致。保留现场，禁止重复写入。',{id,cause:error.expose?error.message:'请核实文件与分支。'});
  }
}
function reconcile(req,key,f){
  const {store}=req,{db}=store;
  object(f,[...names,'id','confirmed','action','reason']);ensure(f.confirmed===true);
  const intent=db.prepare("SELECT * FROM delivery_intents WHERE id=? AND scope=? AND status='uncertain'").get(uuid(f.id),key);
  if(!intent)reject(409,'NOT_PENDING','没有需要核对的交付。');
  const plan=JSON.parse(intent.plan),{s,cfg}=store.engine.authorized(key,plan.source,plan.action);
  const note=safeText(string(f.reason,1400)),now=baseline(cfg,s);
  if(choice(f.action,['discard','verify'])==='discard'){
    if(now.digest!==plan.base.digest)reject(409,'PARTIAL','当前文件或分支不同于初始状态，不能解除交付锁。');
    store.write(()=>db.prepare("UPDATE delivery_intents SET status='discarded',reason=? WHERE id=?").run(intent.reason+'\n'+note,intent.id));
    return {id:intent.id,status:'discarded'};
  }
  files.checkSame(plan.manifest,now.manifest);
  if(plan.revision)files.check(sameHead(cfg,s,plan.revision,plan.base.git.branch)&&!now.git.dirty.some(x=>s.code.includes(x.name)&&plan.changes.some(y=>y.name===x.name)));
  if(plan.action==='merge'){
    const row=changes.change(db,key,plan.id);
    const r=changes.activeRow(store,key,req.actor,row);
    assurance.gate(store,row,r);
    if(row.state!=='approved'||!assurance.matrix(db,row,r).approved||row.version!==plan.version)
      reject(409,'APPROVAL_CHANGED','验收状态已改变，请人工核对。');
  }
  return finalize(req,key,intent.id,plan,plan.revision,plan.changes.map(x=>x.name),intent.reason+'\n核对记录 '+note);
}
function restores(req,key,path,fields){
  const {store:{db},actor}=req;
  const items=db.prepare(`SELECT a.id,a.stable_id AS stable,a.run_id AS runId,a.apply_id AS applyId,a.status,a.created_at AS at,
    a.detail,b.task_id AS task,p.action,p.payload FROM restore_actions a JOIN runs r ON r.id=a.run_id
    JOIN bindings b ON b.id=r.binding_id JOIN applications p ON p.id=a.apply_id WHERE a.scope=? ORDER BY a.rowid DESC`)
    .all(key).map(x=>({...x,original:JSON.parse(x.payload).note,payload:undefined}));
  if(path==='/restorations'&&req.method==='GET')return {items};
  if(require('./hosted.cjs').current(db,key))reject(409,'HOSTED','请从托管主本复核业务进度。');
  object(fields,[...names,'id','applyId','decision','reason']);
  ensure(path==='/restorations/ack'&&req.method==='POST');
  const item=items.find(x=>x.id===uuid(fields.id)&&x.applyId===uuid(fields.applyId));
  if(!item)reject(404,'RESTORE','无此业务回执。');
  const row=run(db,actor,item.runId);
  const decision=choice(fields.decision,['reopened','kept','conflict']),reason=safeText(string(fields.reason,600));
  if(row.retired_at&&decision==='reopened')reject(409,'RETIRED','旧工作区不能回写。');
  if(['kept','reopened'].includes(item.status))return item;
  return req.store.write(()=>{
    db.prepare('UPDATE restore_actions SET status=?,recorded_at=?,detail=? WHERE id=?').run(decision,Date.now(),reason,item.id);
    event(db,row.id,'business-restore',{id:item.id,decision,reason});return {...item,status:decision};
  });
}
function route(req,key,path,f){
  owner(req.actor);
  const {db}=req.store;
  if(path.startsWith('/restorations'))return restores(req,key,path,f);
  if(path==='/versions'&&req.method==='GET'){
    if(f.id)return version(db,key,f.id);
    const rows=db.prepare(`SELECT id,source_id AS source,change_id AS changeId,operation,revision,at,digest,seq
      FROM stable_versions WHERE scope=? ORDER BY seq DESC`).all(key);
    const pending=db.prepare("SELECT id,status,action,source_id AS source,at FROM delivery_intents WHERE scope=? AND status IN ('pending','uncertain')").all(key);
    return {items:rows,pending};
  }
  if(path==='/delivery/reconcile'&&req.method==='POST')return reconcile(req,key,f);
  const keys=[...names,'id','version','action','stable','side'];
  if(path==='/delivery/preview'&&req.method==='POST'){
    object(f,keys);
    const {plan,proof,s}=freezePlan(req,key,f);return {plan,proof,label:s.label,root:s.root};
  }
  if(path==='/delivery'&&req.method==='POST'){
    object(f,[...keys,'confirmed','reason','requestId','proof']);
    return commit(req,key,f);
  }
  reject(404,'VERSION','无对应版本操作。');
}
module.exports={route,latest,version,validateResult,freezePlan};
