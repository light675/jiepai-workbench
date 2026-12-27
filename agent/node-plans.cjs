'use strict';
const {randomUUID}=require('node:crypto');
const {stable}=require('../dist/project-access.js');
const {hash}=require('./database.cjs'),{ensure,reject,object,uuid,choice,integer}=require('./contracts.cts');
const {project,role}=require('./actors.cjs'),{binding}=require('./bindings.cjs');
const R=require('./records.cjs'),T=require('./teams.cjs'),E=require('./resource-policy.cjs'),S=require('./simulation.cjs');
const D=require('./nodes.cjs'),P=require('./node-packet.cjs'),W=require('./node-wire.cjs');
const matching=require('./matching.cjs'),Context=require('./context.cjs'),F=require('./workbox.cjs');
const fields=[...R.names,'bindingId','expectedRevision','member','teamRevision','strategy','targets','mode','workspace','root','adapter','files',
  'write','difficulty','deadline','critical','previousId','priority'];
const Roles=require('./role-models.cjs');
const deny=()=>reject(403,'NODE_DENIED','请核对设备、账号、团队与工程授权。');
function planOf(row){
  if(!row||hash(row.plan)!==row.proof)reject(409,'PLAN_CHANGED','节点快照已缺失或改变。');
  return JSON.parse(row.plan);
}
function available(req,key,id,cap,a,member,team,write){
  const network=Roles.dynamic(a)&&member.grants.includes('inference')?'inference':'network';
  const needs=['read',...a.type==='check'?['test']:[],...write.length?['write']:[],...a.terms&&a.terms!=='local'?[network]:[]];
  const quota=E.quotaId(req.actor,a.quota||{provider:'节点检查',alias:id});
  const base={modelId:a.id,quota,max:cap.parallel,timeout:a.timeout};
  if(!team.enabled){
    const grants=require('../dist/agent-roster.js').maximum(member.kind);
    if(!needs.every(k=>grants.includes(k))||needs.includes('network')||needs.includes('inference')||Roles.dynamic(a))deny();
    return base;
  }
  const rights=E.inspect(team.config,member,E.validate(team.config),req.actor);
  const node=rights.nodes.find(x=>x.id===id&&x.enabled&&x.type==='remote');
  if(!node||!needs.every(n=>node.grants.includes(n)))deny();
  base.max=Math.min(cap.parallel,node.parallel);
  base.timeout=Math.min(a.timeout,rights.limits.minutes*60);
  base.limit=rights.limits.tokens;
  if(a.model){
    const candidates=rights.models.filter(m=>m.node===id&&m.channel===a.type&&m.quota===quota&&m.status==='configured');
    let model=Roles.dynamic(a)?candidates[0]:candidates.find(m=>m.name===a.model);
    if(Roles.dynamic(a)){
      if(!model)reject(403,'MODEL_DENIED','请先在「团队成员」为该角色指定这台设备的 OpenCode 模型。');
      const saved=new Map(team.config.models.map(m=>[m.id,m]));
      const pick=Roles.ordered({db:req.store.db,actor:req.actor,member,account:a.quota,catalog:a.catalog,
        limits:rights.limits,candidates:candidates.map(x=>saved.get(x.id))});
      model=candidates.find(m=>m.id===pick.item.id);
      Object.assign(base,pick.selected,{roleSelected:true,quota:pick.quota});
      if(pick.fallback)base.fallback=pick.fallback;
    }
    if(!model)deny();
    base.modelId=model.id;base.max=Math.min(base.max,model.parallel);
  }
  return base;
}
function target(req,key,node,body,team,member,sync){
  const {store:{db},actor}=req;
  const d=D.scoped(db,actor,node);
  if(!d||d.status!=='paired'||hash(d.capabilities)!==d.digest)deny();
  const grant=D.access(db,key,d);
  if(!grant.active||!grant.policy.roots.includes(body.root)||!grant.policy.adapters.includes(body.adapter))deny();
  const cap=JSON.parse(d.capabilities);
  // A dormant CLI needs its real version and model list before a plan can be
  // sealed. Never mark it connected or manufacture a version for the preview.
  if(cold(req,node,cap,body))reject(409,'NODE_COLD','正在核对工作端工具。',{node,adapter:body.adapter});
  const {a,r}=P.pair(cap,body.root,body.adapter,body.workspace,body.write,body.files);
  const x=available(req,key,node,cap,a,member,team,body.write);
  const manifest=(sync||r).manifest,baseline=(sync||r).digest;
  return {node,name:cap.name,os:cap.os,arch:cap.arch,version:a.version,model:a.model||a.name,grade:a.grade,
    type:a.type,terms:a.terms||'local',policy:cap.policy,identity:d.revision,access:grant.revision,expires:Math.min(grant.expires,cap.expires),
    label:r.label,manifest,baseline,...x};
}
function content(req,b,snap,member,t){
  const input=JSON.parse(snap.input),model=['opencode','codex'].includes(t.type);
  if(!model)return {goal:'复核工程清单并返回原始证据。',acceptance:[],context:{},cooperation:{prerequisites:[],rules:[]}};
  Context.bind(req,b,snap,{member,executor:t.type,node:t.node,model:t.model,files:t.manifest.map(f=>f.name),simulated:false});
  const work={goal:input.goal,acceptance:input.acceptance,context:input.context,cooperation:snap.cooperation};
  const size=Buffer.byteLength(stable(work))+t.manifest.reduce((n,x)=>n+x.size,0)+4096;
  if(t.limit&&size>t.limit)reject(409,'INPUT_BUDGET','节点输入超过成员预算。');
  F.safeText(stable(work));
  return work;
}
function build(req,key,submit){
  const {actor,body:f,store}=req,{db}=store;
  object(f,submit?[...fields,'requestId','confirmed','proof']:fields);
  const b=binding(db,actor,f.bindingId);
  ensure(key===R.scope(actor,R.scopeOf(b)));
  const snap=S.checkEligibility(db,actor,b,integer(f.expectedRevision,1),{preview:!submit});
  S.checkAvailable(db,b,snap);
  const team=T.state(db,key),member=role(db,key,f.member);
  if(team.revision!==f.teamRevision)reject(409,'TEAM_CHANGED','请重新核对团队。');
  const strategy=choice(f.strategy,['fixed','prefer','candidates']),targets=W.list(f.targets,uuid,12);
  const workspace=choice(f.workspace,['sync','fixed']),mode=choice(f.mode,['stage','project']);
  const route=matching.policy(f),priority=integer(f.priority??50,0,999);
  ensure(route.deadline&&route.deadline>Date.now()&&route.deadline<=Date.now()+30*86400000,'请填写未来 30 天内的有效截止时间。');
  ensure(targets.length&&(strategy!=='fixed'||targets.length===1)&&(!route.critical||strategy==='fixed'),'核心任务只允许固定节点。');
  W.identifier(f.root);W.identifier(f.adapter);W.list(f.write,F.pathName,48);
  ensure(Array.isArray(f.files)&&(workspace==='sync'||!f.files.length));
  const sync=workspace==='sync'?P.upload(f.files):null;
  const options=targets.map(n=>target(req,key,n,f,team,member,sync)),first=options[0];
  if(options.some(o=>o.roleSelected))ensure(options.every(o=>o.roleSelected&&o.model===first.model&&o.terms===first.terms),
    '多个工作端的角色首选模型或计费方式不一致，请固定设备或统一配置。');
  ensure(options.every(o=>o.baseline===first.baseline&&o.type===first.type),'跨节点基准或适配器类型不一致，请缩小候选或重新同步。');
  const previous=f.previousId?R.run(db,actor,uuid(f.previousId)):null;
  if(previous){
    const old=db.prepare('SELECT * FROM node_jobs WHERE id=? AND scope=?').get(previous.id,key);
    if(!old||old.step!=='done'||!old.confirmed||old.receipt||previous.binding_id!==b.id||previous.snapshot_id!==snap.id||
      !['failed','cancelled'].includes(previous.status))reject(409,'NOT_FINISHED','上次进程、变更或副作用尚未核对，禁止转移。');
    if(db.prepare('SELECT 1 FROM runs WHERE previous_id=?').get(old.id))reject(409,'REUSED','该运行已有后续。');
    const p=planOf(old);
    ensure(p.root===f.root&&p.adapter===f.adapter&&p.member===f.member&&p.workspace===workspace&&
      p.baseline===first.baseline&&P.seal(f.write)===P.seal(p.write)&&p.critical===route.critical&&p.difficulty===route.difficulty&&
      targets.every(id=>p.options.some(x=>x.node===id)),'只可在原有范围及原始清单内重派。');
    if(old.device&&targets.some(id=>id!==old.device)&&p.strategy==='fixed')deny();
  }
  let work,inputDigest;
  for(const item of options){
    const data=content(req,b,snap,f.member,item),digest=P.seal(data);
    if(inputDigest&&digest!==inputDigest)reject(409,'CONTEXT_SCOPE','节点上下文不同，请选择固定设备。');
    inputDigest=digest;work=data;
  }
  const plan={...route,priority,scope:key,task:b.task_id,binding:b.id,revision:snap.revision,snapshot:snap.id,snapshotDigest:snap.digest,
    member:f.member,role:member.kind,teamRevision:team.revision,strategy,mode,workspace,root:f.root,adapter:f.adapter,options,
    baseline:first.baseline,write:f.write,files:f.files,work,inputDigest,dependency:P.seal(snap.cooperation),previousId:previous?.id||null};
  return {plan,proof:P.seal(plan),snap,b};
}
function view(p){
  const {files,work,...meta}=p;
  return {...meta,context:work.cooperation.memory?Context.report(work.cooperation.memory):null,
    transfer:p.workspace==='sync'?'向选中设备同步清单内文件':'核对设备固定工作区，保持原件不变',
    returns:'回传所选原文、结果、差异与过程摘要，用于复验。不会自动合并。'};
}
function preview(req,key){
  const {plan,proof}=build(req,key,false);
  return {proof,plan:view(plan),selection:select(req,key,plan)};
}
function cold(req,node,cap,plan){
  const s=req.store.network?.clients.get(node);
  return s?.crewStream&&s.info.policy===cap.policy&&
    cap.adapters.some(a=>a.id===plan.adapter&&a.quota&&a.status==='configured')&&
    cap.roots.some(r=>r.id===plan.root&&r.actions.includes(plan.adapter)&&r.modes.includes(plan.workspace)&&
      (plan.workspace!=='fixed'||!plan.baseline||r.digest===plan.baseline));
}
function current(req,key,plan,item,onCold){
  const {store:{db},actor}=req;
  const b=D.scoped(db,actor,item.node);
  if(!b||b.status!=='paired'||item.identity!==b.revision||hash(b.capabilities)!==b.digest)return '设备身份已变化';
  const grant=D.access(db,key,b);
  if(!grant.active||grant.revision!==item.access)return '授权已到期或变化';
  const cap=JSON.parse(b.capabilities);
  if(item.policy!==cap.policy)return '本机授权已改变';
  const a=cap.adapters.find(x=>x.id===plan.adapter);
  if(onCold&&grant.policy.roots.includes(plan.root)&&grant.policy.adapters.includes(plan.adapter)&&
      cold(req,item.node,cap,plan)){
    onCold(item.node,plan.adapter);
    return '等待核对工作端工具';
  }
  if(!a||!['connected','tested'].includes(a.status)||item.version!==a.version)return '工具已变化';
  if(item.roleSelected){
    if(!Roles.dynamic(a)||!Roles.listed(a.catalog,item.model))return '角色选择的模型已不在工作端目录';
    if(T.state(db,key).revision!==plan.teamRevision)return '角色选择已变化，请重新预览';
  }else if(item.model!==(a.model||a.name))return '工具已变化';
  const r=cap.roots.find(x=>x.id===plan.root);
  if(!r||!r.modes.includes(plan.workspace)||plan.workspace==='fixed'&&item.baseline!==r.digest)return '文件基准已变化';
  return '';
}
function validate(req,row,plan){
  const {store:{db},actor}=req;
  const r=R.run(db,actor,row.id);
  if(r.stale_reason||r.snapshot_id!==plan.snapshot||r.retired_at!=null||T.state(db,row.scope).revision!==plan.teamRevision)
    reject(409,'STALE','派工条件已变化。');
  const snap=S.checkEligibility(db,actor,r,plan.revision,{continuing:row.step==='committed'});
  const work=content(req,r,snap,plan.member,plan.options[0]);
  if(snap.digest!==plan.snapshotDigest||P.seal(work)!==plan.inputDigest||P.seal(snap.cooperation)!==plan.dependency)
    reject(409,'CONTEXT_CHANGED','任务或上下文已变化。');
  return r;
}
function select(req,key,plan,now=Date.now(),onCold){
  const {store}=req,{db,network}=store;
  const options=plan.options.map(item=>{
    const s=network.clients.get(item.node),m=s?.metrics;
    const error=current(req,key,plan,item,onCold),reasons=error?[error]:[];
    if(!m||s.at<=now-network.lifetime)reasons.push('节点离线或心跳过期');
    if(s?.probe)reasons.push('设备正在检查账号可用性');
    if(now+item.timeout*1000+1000>=item.expires)reasons.push('授权时间不足');
    const count=db.prepare("SELECT count(*) AS n FROM node_jobs WHERE device=? AND step IN ('offered','committed')").get(item.node).n;
    if(count>=item.max||m?.running?.length>=item.max)reasons.push('节点已有在途作业');
    return {model:item.model,modelId:item.modelId,node:item.node,quota:item.quota,member:plan.member,role:plan.role,terms:item.terms,
      seconds:item.timeout,local:false,grade:item.grade,load:Math.max(count,m?.running?.length||0)/item.max,simulated:false,
      tokens:['check','inventory'].includes(item.type)?0:null,cents:item.cents??(item.terms==='paid'?null:0),reasons,
      metrics:{cpu:m?.load??null,memory:m?.freeMB??null,disk:m?.diskMB??null,power:m?.power||null}};
  });
  try{
    const out=matching.choose(req,key,{...plan,strict:plan.critical},options,now);
    if(plan.strategy==='prefer'&&out.trace[0].eligible){
      out.entry=options[0];out.index=0;out.reason='首选设备满足能力、授权、额度和时段要求。';
    }
    return out;
  }catch(e){
    if(e.code!=='BUDGET')throw e;
    return {entry:null,trace:e.details?.trace||[],reason:e.message};
  }
}
function enqueue(req,key){
  const {actor,store,body:f}=req,{db}=store;
  return store.write(()=>{
    const request=uuid(f.requestId),fingerprint=P.seal(f);
    const prior=db.prepare('SELECT request_hash,id FROM runs WHERE owner=? AND request_id=?').get(actor.owner,request);
    if(prior){
      if(prior.request_hash!==fingerprint)reject(409,'REQUEST_REUSED','同一编号不能对应不同任务。');
      return R.record(R.run(db,actor,prior.id));
    }
    ensure(f.confirmed===true,'请核对设备、传输与预算再确认。');
    const {plan:p,proof,snap,b}=build(req,key,true);
    if(proof!==f.proof)reject(409,'PLAN_CHANGED','输入、授权或基准变化，请重新预览。');
    require('./queue.cjs').conflictCheck(db,key,p.write);
    const id=randomUUID(),now=Date.now();
    db.prepare(`INSERT INTO runs(id,binding_id,snapshot_id,previous_id,owner,request_id,request_hash,mode,executor,status,created_at,reason)
      VALUES(?,?,?,?,?,?,?,?,'node','queued',?,'等待授权设备就绪。')`)
      .run(id,b.id,snap.id,p.previousId,actor.owner,request,fingerprint,p.mode,now);
    T.reserve(db,key,p.member,id);
    db.prepare(`INSERT INTO node_jobs(id,scope,member,strategy,plan,proof,step,deadline,changed) VALUES(?,?,?,?,?,?,'waiting',?,?)`)
      .run(id,key,p.member,p.strategy,stable(p),proof,p.deadline,now);
    require('./dependencies.cjs').capture(db,id,snap.cooperation,{write:p.write,baseline:p.baseline,simulation:false,
      targets:p.options.map(x=>x.node),model:p.options[0].model,stopAfterMs:p.options[0].timeout*1000});
    R.event(db,id,'queued',{executor:'node',member:p.member,baseline:p.baseline,strategy:p.strategy,proof});
    D.audit(db,actor,key,null,'job-queued',{id,strategy:p.strategy,proof});
    return R.record(R.run(db,actor,id));
  });
}
module.exports={planOf,view,preview,enqueue,validate,select,current};
