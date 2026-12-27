'use strict';
const {randomUUID,randomInt}=require('node:crypto');
const {reject,ensure}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {run,active,controlMode}=require('./records.cjs');
const {journal,sub}=require('./journal.cjs');
const {roster}=require('./teams.cjs');
const S=require('./simulation.cjs'),D=require('./dependencies.cjs'),H=require('./hosted.cjs');
const M=require('./matching.cjs'),L=require('./coordinator.cjs');
const C=require('./cycle-model.cjs'),E=require('./cycle-evidence.cjs');
const busy=['BUDGET','BUSY','ORDER_EXISTS','CAPACITY','SERIAL','WRITE_BUSY','PENDING_REVIEW','PROBE_REQUIRED'];
const retryable=['OFFLINE','TIMEOUT','OVERLOAD','NO_MODEL','QUOTA'];
const state=(step,status,reason)=>Object.assign(step,{status,reason});
const held=(step,note)=>{step.hold=true;state(step,'recheck',note);};
const gateBlocked=(c,message)=>Object.assign(c.data,{status:'held',note:message});
const activeSteps=c=>c.data.steps.filter(x=>x.phase===c.data.phase);
function instructions(c,step,item){
  return [item.goal,'总体目标 '+c.spec.goal,'限制 '+c.spec.limits,'交付要求 '+c.spec.acceptance].join('\n');
}
function context(c,step,item){
  return {cycle:c.id,revision:c.revision,phase:step.phase,round:step.round+1,previous:step.previous,feedback:step.accounted?step.reason:'',
    best:step.best||null,constraints:c.spec.limits,maxRuns:c.spec.maxRuns,remainingRounds:item.maxRounds-step.round,
    deadline:item.deadline||c.spec.deadline,criteria:item.criteria.map(({label,kind,file})=>({label,kind,file:file||null})),
    plan:step.round?'根据前次证据改进方案，避免重复相同失败。':'按所选范围建立基线并检查交付。'};
}
function candidates(req,c,item,b){
  const {local}=req;
  return item.candidates.map(v=>{
    try{
      const cfg=local.policy.policy(c.key),g=local.policy.grant(c.key,cfg);
      if(g.id!==v.grant||cfg.policyHash!==v.policy||!!local.driver.fixture!==v.fixture)
        reject(409,'PERMISSION','执行授权已变更，请重新核对。');
      const resource=cfg.resources.find(x=>x.id===v.resource);
      if(!resource)reject(409,'PERMISSION','候选资源已被撤销。');
      const check=local.policy.latest(g.id,resource);
      if(!check||check.stage==='failed')reject(409,'PROBE_REQUIRED','候选资源需要重新探测。');
      const body={...b,member:v.member,model:v.model,resource:v.resource,teamRevision:c.spec.teamRevision,
        checkId:check.id,files:item.files,write:item.write};
      const job=local.policy.validatePlan({...req,body});
      if(job.plan.install!==v.installation||job.plan.target!==v.baseline||job.plan.node!==v.node||
        job.plan.model!==v.name||job.plan.terms!==v.terms||job.plan.channel!==v.channel)
        reject(409,'BASE_CHANGED','授权文件、模型或工程已改变。');
      if(item.criteria.some(x=>x.kind==='engineering')&&!job.plan.engineering)
        reject(409,'NO_ENGINEERING','正式工程交付尚未就绪。');
      local.admission(job);
      return {...M.fromJob(job,v.fixture),dispatch:{...body,proof:job.proof,executor:v.channel,confirmed:true}};
    }catch(e){
      if(!e.expose||!['PROBE_REQUIRED','PERMISSION','CAPACITY','DENIED','NO_MODEL'].includes(e.code))throw e;
      return {model:v.name,modelId:v.model,node:v.node,quota:'',member:v.member,terms:v.terms,seconds:0,reasons:[e.message]};
    }
  });
}
function launch(req,c,step,item,now){
  const {db}=req.store;
  L.verify(req.store,c.key,req.leadTicket,now);
  const h=H.current(db,c.key),ctx=H.context(db,h,item.id);
  if(ctx.parent&&ctx.parent.status==='done')reject(409,'PARENT','母任务已确认，请先核对拆分。');
  const accepted=item.criteria.map(x=>x.label);
  const binding=require('./bindings.cjs').bind(sub(req,{...c.s,source:c.actor.source,taskId:item.id,goal:instructions(c,step,item),
    acceptance:accepted,context:ctx,confirmed:true}));
  if(binding.blocks.length)reject(409,'DEPENDENCY',binding.blocks.join('。'));
  const b={bindingId:binding.bindingId,expectedRevision:binding.revision};
  const before=step.previous?run(db,c.actor,step.previous):null;
  const previous=before&&before.snapshot_id===binding.snapshotId&&
    (['failed','cancelled'].includes(before.status)||['rejected','needs_recheck'].includes(before.decision))?before:null;
  const recipe=context(c,step,item),opt={...req,iteration:recipe};
  const simulation=c.spec.executor==='mock',scenario=item.scenarios?.[Math.min(step.round,item.scenarios.length-1)];
  const expected=item.delivery&&!step.manualReview?require('./bounded-delivery.cjs').before(req,c,item,step,now):null;
  const options=simulation?[M.mock(c.actor,item.member,scenario==='delay'?31:3)]:candidates(opt,c,item,b);
  if(step.switched.length&&!item.critical)for(const x of options){
    if(!step.switched.includes(x.modelId))continue;
    const current=x.quota&&require('./capacity.cjs').balance(db,x.quota,now);
    if(current?.kind==='reported'&&current.remaining>0&&current.at>=(step.switchedAt||0))
      step.switched=step.switched.filter(v=>v!==x.modelId);
    else x.reasons=['此前候选出现限额或模型错误，保留检查点'];
  }
  const criteria={...item,strict:true,deadline:Math.min(item.deadline||Infinity,c.spec.deadline)};
  const pick=M.choose(opt,c.key,criteria,options,now);
  const route={difficulty:item.difficulty,critical:item.critical,strict:true,deadline:criteria.deadline,
    reason:pick.reason,route:pick.trace,assignment:M.priority({rank:item.priority,created_at:step.started,deadline:criteria.deadline},now)};
  const body={...b,requestId:randomUUID(),mode:c.spec.mode,member:pick.entry.member};
  const call={...opt,capacity:route};
  let result;
  if(simulation){
    result=S.dispatch(sub(call,{...body,executor:'mock',scenario:scenario==='incomplete'?'success':scenario}),{previous});
  }else{
    result=req.local.dispatch(sub(call,{...body,...pick.entry.dispatch,...(previous?{previousId:previous.id}:{})}));
  }
  const actual=run(db,c.actor,result.id),snap=JSON.parse(actual.dispatch_context);
  if(expected){
    const engine=JSON.parse(actual.plan).engineering;
    ensure(engine?.source===item.delivery.source&&engine.baseline===expected,'工程基线发生变化，请重新核对。');
  }
  delete step.inspection;
  delete step.integration;
  if(!c.spec.simulated&&snap.prerequisites.some(x=>x.source==='simulation'))reject(409,'SIMULATED','模拟前置不能用于真实执行。');
  step.round++;step.revision=c.revision;step.run=result.id;step.snapshot=binding.snapshotId;step.epoch=req.leadTicket.epoch;
  step.provenance={model:pick.entry.model,node:pick.entry.node,member:pick.entry.member,requestId:result.requestId,
    recipe,teamRevision:c.spec.teamRevision,selected:pick.index,route:pick.trace};
  step.version=null;step.plan=recipe.plan;step.retryAt=0;
  c.data.issued++;
  state(step,'running',pick.reason);
  journal(db,c.key,'cycle.dispatched',c.id,c.spec.lead,{task:item.id,run:result.id,epoch:step.epoch,revision:c.revision},now);
}
function meeting(req,c,step,item,now){
  const {lead,tester,auditor,secretary}=c.spec;
  const members=[...new Set([lead,secretary,tester,auditor,step.provenance.member].filter(Boolean))];
  if(c.spec.meetingBudget<members.length){
    held(step,'无进展，会议预算不足以覆盖独立首轮，已保留现场。');return;
  }
  const topic='无进展复盘 · '+item.title.slice(0,180)+' · 第 '+step.round+' 轮 · '+step.reason.slice(0,300)+'。请比较失败方案、原证据和保留的最佳结果后决定。';
  const body={...c.s,members,taskId:item.id,chair:lead,secretary,rounds:2,budget:c.spec.meetingBudget,topic};
  const r=require('./meetings.cjs').meetings({...sub(req,body),actor:{...c.actor,member:lead,scope:c.key},method:'POST'},c.key,body);
  step.meeting=r.id;step.hold=true;state(step,'meeting','等待专题会独立意见与裁决，未自动调用未授权的发言资源。');
  journal(req.store.db,c.key,'cycle.conference',c.id,lead,{meeting:r.id,budget:r.budget,task:item.id,round:step.round},now);
}
function afterAttempt(req,c,step,item,result,r,now){
  if(result.hold||result.pass)return;
  if(r.plan&&['QUOTA','NO_MODEL'].includes(r.outcome)){
    const plan=JSON.parse(r.plan);
    require('./checkpoints.cjs').save(req.store.db,r,'capacity',now);
    if(!item.critical&&item.candidates.length>1){
      step.switchedAt=now;
      if(!step.switched.includes(plan.modelId))step.switched.push(plan.modelId);
      if(step.switched.length===item.candidates.length)step.switched=[];
    }
  }
  if(step.stalled>=c.spec.stall){
    meeting(req,c,step,item,now);return;
  }
  if(step.round>=item.maxRounds||c.data.issued>=c.spec.maxRuns){
    held(step,'已到授权上限，失败证据和最佳尝试已保留。');return;
  }
  const delay=retryable.includes(result.outcome)?Math.min(60000,1000*2**Math.min(5,step.stalled))+randomInt(501):250;
  step.retryAt=now+delay;
  if(r.outcome==='QUOTA')state(step,'capacity','额度受限，已保存交接，等待核对或授权候选。');
}
function settle(req,c,step,item,now){
  const db=req.store.db;
  if(!step.run||step.hold)return;
  const r=run(db,c.actor,step.run);
  if(step.epoch!==req.leadTicket.epoch){
    held(step,'调度实例已换代，请先核对旧运行状态和交接记录。');return;
  }
  if(r.status==='interrupted'){held(step,'中断待核对，原执行未确认退出。');return;}
  if(active.includes(r.status)){state(step,r.status==='queued'?'queued-run':r.status,r.reason);return;}
  const proof=E.result(req,c,step,item,r);
  if(proof.pending){
    if(item.delivery&&!step.manualReview)require('./verified-merge.cjs').inspect(req,c,step,item,r,now);
    else state(step,'acceptance',proof.reason);
    return;
  }
  if(item.delivery&&proof.pass&&r.change_state==='merged'){
    const v=require('./delivery.cjs').latest(db,c.key,item.delivery.source);
    ensure(v?.change_id===r.id&&v.operation==='merge','当前工程交付与迭代任务不匹配。');
    step.integration={source:v.source_id,id:v.id,digest:v.digest,revision:v.revision};
  }
  E.record(req,c,step,item,r,proof,now);
  afterAttempt(req,c,step,item,proof,r,now);
}

function attempt(req,c,step,after,fn){
  const db=req.store.db,copy=structuredClone(step),count=c.data.issued,at=after.length;
  db.exec('SAVEPOINT single_task');
  try{fn();db.exec('RELEASE single_task');}
  catch(e){
    db.exec('ROLLBACK TO single_task; RELEASE single_task');after.length=at;
    for(const k of Object.keys(step))delete step[k];
    Object.assign(step,copy);c.data.issued=count;
    if(!e.expose||e.code==='LEADER_EPOCH')throw e;
    if(['DEPENDENCY','BLOCKED'].includes(e.code))state(step,'waiting',e.message);
    else if(busy.includes(e.code)){
      state(step,e.code==='BUDGET'||e.code==='PROBE_REQUIRED'?'capacity':'waiting',e.message);
      if(e.details?.trace)step.waiting=e.details.trace;
    }else held(step,e.message);
  }
}
function closePhase(req,c,now){
  const db=req.store.db,phase=c.data.phase;
  const report=E.report(req,c,phase);
  const id=C.gate(db,c,'phase-verified','rule:all',report,now);
  for(const step of activeSteps(c)){
    const r=run(db,c.actor,step.previous);
    require('./checkpoints.cjs').save(db,r,'phase',now);
  }
  c.data.activeGate=id;
  if(c.spec.mode==='stage'){
    c.data.status='gate';c.data.note='阶段证据已归档，等待用户确认。';
  }else if(phase===c.spec.phases){
    final(req,c,now);
  }else{
    c.data.phase++;c.data.activeGate=null;
    c.data.note='已归档上一阶段，进入第 '+c.data.phase+' 阶段。';
  }
}
function final(req,c,now){
  const report=E.report(req,c,c.data.phase,true);
  const id=C.gate(req.store.db,c,'final-review','rule:all',report,now);
  c.data.activeGate=id;c.data.status='final';c.data.note='等待用户核对并签收最终成果。';
}
function notice(c,check){
  for(const step of c.data.steps){
    if(check.affected.has(step.task)&&step.status!=='recheck'){
      held(step,'原始任务、前置或任务约束已变化，请核对计划。');
    }
  }
  if(check.extra)gateBlocked(c,'项目增加了未纳入的任务，请核对范围。已有证据保留。');
  if(c.data.steps.some(s=>s.phase<c.data.phase&&s.hold))
    gateBlocked(c,'已通过阶段的交付发生变化，请重新核对。');
}
// Only refresh capabilities for a resource named in the approved plan. A healthy
// executable cannot establish a new balance for an opaque provider.
function refreshCandidate(req,c,item,step,after,now){
  if(!item.candidates||step.status!=='capacity'||!req.flags.real)return;
  const {local,store}=req,db=store.db;
  const locks=store.refreshing||(store.refreshing=new Set());
  if(locks.has(c.key))return;
  try{
    const cfg=local.policy.policy(c.key),g=local.policy.grant(c.key,cfg);
    for(const v of item.critical?item.candidates.slice(0,1):item.candidates){
      if(v.grant!==g.id||v.policy!==cfg.policyHash||(!c.spec.network&&v.terms!=='local'))continue;
      const resource=cfg.resources.find(r=>r.id===v.resource);
      const check=resource&&local.policy.latest(g.id,resource);
      if(!check||check.stage==='failed'||check.install!==v.installation)continue;
      const quota=require('./resource-policy.cjs').quotaId(c.actor,resource);
      const balance=require('./capacity.cjs').balance(db,quota,now);
      const due=[balance.resetAt,balance.until].filter(t=>t&&t<=now);
      const reset=balance.blocked&&due.length&&check.at<Math.max(...due);
      const stale=!balance.blocked&&check.at<Date.now()-600000;
      if(!reset&&!stale)continue;
      if(db.prepare("SELECT 1 FROM project_journal WHERE scope=? AND kind='cycle.probe' AND ref=? LIMIT 1").get(c.key,check.id))continue;
      const trigger=reset?'读数到期，探测不代表余额已恢复':'能力核对已过期';
      after.push(()=>{
        if(locks.has(c.key))return;
        locks.add(c.key);
        const verify=()=>{
          L.verify(store,c.key,req.leadTicket);
          const a=C.load(store,c.key,c.id);
          if(!allowed(db,a)||a.data.status!=='running'||a.revision!==c.revision||a.spec.deadline<=Date.now())
            reject(409,'PLAN_CHANGED','计划已停止，忽略本次探测。');
        };
        Promise.resolve().then(()=>{
          verify();
          store.write(()=>journal(db,c.key,'cycle.probe',check.id,'scheduler',{resource:resource.id,trigger,task:item.id,cycle:c.id}));
          return local.policy.probe({...req,verify,body:{...c.s,resource:resource.id}});
        }).catch(()=>{
          // If the issuer changed, the next owner must check this one-shot attempt.
          if(!db.isOpen)return;
          try{
            verify();
            store.write(()=>journal(db,c.key,'cycle.probe-interrupted',check.id,'scheduler',{cycle:c.id,task:item.id}));
          }catch{/* Revocation and shutdown invalidate all further writes. */}
        }).finally(()=>locks.delete(c.key));
      });
      return;
    }
  }catch(e){if(!e.expose)throw e;}
}
function progress(req,c,now,after){
  const {db}=req.store;
  L.verify(req.store,c.key,req.leadTicket,now);
  const team=roster(db,c.key);
  if(c.spec.teamRevision!==team.team.revision||team.lead!==c.spec.lead)return gateBlocked(c,'团队或总设计师发生变化，请接管后重新确认授权。');
  const check=E.recheck(db,c);
  notice(c,check);
  if(c.data.status!=='running')return;
  const steps=activeSteps(c),by=new Map(c.spec.items.map(x=>[x.id,x]));
  for(const step of steps.filter(x=>x.run))attempt(req,c,step,after,()=>settle(req,c,step,by.get(step.task),now));
  if(steps.length&&steps.every(x=>x.status==='passed')){
    closePhase(req,c,now);return;
  }
  if(c.spec.deadline<=now)return gateBlocked(c,'计划期限已到，停止新工作。请核实在途作业和保留的交付。');
  if(c.data.issued>=c.spec.maxRuns&&!steps.some(x=>x.run)){
    gateBlocked(c,'已达到总调用上限，最佳结果和全部失败记录已保留。');return;
  }
  const ordered=M.sort(steps.filter(x=>!x.run&&!x.hold&&x.status!=='passed'&&x.retryAt<=now).map(step=>{
    const item=by.get(step.task);
    return {created_at:step.started,rank:item.priority,deadline:item.deadline||c.spec.deadline,step,item};
  }),now);
  let used=steps.filter(x=>x.run&&!x.hold).length;
  for(const {step,item} of ordered){
    if(c.data.issued>=c.spec.maxRuns||used>=c.spec.parallel)break;
    if(step.round>=item.maxRounds){held(step,'本任务已达到授权上限。');continue;}
    if(item.deadline&&now>=item.deadline){held(step,'任务截止时间已过。');continue;}
    attempt(req,c,step,after,()=>launch(req,c,step,item,now));
    if(!step.run)refreshCandidate(req,c,item,step,after,now);
    if(step.run){delete step.waiting;used++;}
  }
  const count=steps.filter(x=>x.status==='passed').length;
  c.data.note='第 '+c.data.phase+' 阶段 · 通过 '+count+' / '+steps.length+' · 已用 '+c.data.issued+' / '+c.spec.maxRuns+' 次派工';
}
function allowed(db,c){
  return controlMode(db,c.key)==='open'&&!db.prepare("SELECT 1 FROM project_guards WHERE owner=? AND source=? AND mode='stopped'").get(c.actor.owner,c.actor.source);
}
function pulse(req,now=Date.now()){
  const {store}=req,{db}=store;
  const rows=db.prepare("SELECT id,scope,created_at,updated_at,data FROM project_cycles WHERE state='running'").all();
  if(!rows.length)return;
  const sorted=M.sort(rows.map(r=>{
    const a=JSON.parse(r.data);
    return {...r,rank:a.rank||0,deadline:a.deadline||null,created_at:a.waitSince||r.created_at};
  }),now);
  for(const row of sorted){
    const after=[];
    let ticket;
    try{
      store.write(()=>{
        const c=C.load(store,row.scope,row.id);
        if(c.data.status!=='running'||!allowed(db,c))return;
        if(store.automation&&require('./rule-scheduler.cjs').revoked(store,c.key,c.id,now))return;
        ticket=L.acquire(store,c.key,now);
        if(!ticket)return;
        const call={...req,actor:c.actor,method:'POST',leadTicket:ticket,clock:now,onCommit:fn=>after.push(fn)};
        const used=c.data.issued;
        try{progress(call,c,now,after);}
        catch(err){
          if(!err.expose||err.code==='LEADER_EPOCH')throw err;
          gateBlocked(c,err.message);
        }
        L.verify(store,c.key,ticket,now);
        if(c.data.issued>used)c.data.waitSince=now;
        C.save(store,c,null,c.spec.lead,now);
      });
    }catch(err){
      if(err.code==='LEADER_EPOCH')continue;
      if(err.errcode)throw err;
      // A failing coordinator must not bring down unrelated projects.
      store.write(()=>{
        const master=L.acquire(store,row.scope,now);
        if(master)L.stop(store,row.scope,master,'调度检查异常，保留现场并冷却。',now,true);
      });
      continue;
    }
    for(const done of after)done();
  }
}
module.exports={pulse,progress,notice,allowed,final,closePhase,held,activeSteps};
