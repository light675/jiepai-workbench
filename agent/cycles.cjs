'use strict';
const {choice,integer,ensure,noCredentials,object,string,uuid,reject}=require('./contracts.cts');
const {project,owner}=require('./actors.cjs');
const {names,run,active,controlMode}=require('./records.cjs');
const {sub,journal}=require('./journal.cjs');
const {roster}=require('./teams.cjs');
const D=require('./dependencies.cjs'),H=require('./hosted.cjs'),L=require('./coordinator.cjs');
const C=require('./cycle-model.cjs'),E=require('./cycle-evidence.cjs'),P=require('./cycle-scheduler.cjs');
const keys=[...names,'id','version','action','reason','taskId','mode','priority','instruction'];
function detail(req,key,fields){
  const {store}=req,db=store.db;
  const rows=db.prepare('SELECT id,state,phase,created_at,updated_at FROM project_cycles WHERE scope=? ORDER BY rowid DESC LIMIT 50').all(key);
  const id=fields.id||rows[0]?.id;
  return {items:rows,current:id?C.details(store,C.load(store,key,id)):null,control:controlMode(db,key)};
}
function effects(req,c,f){
  const action=choice(f.action,['mode','priority','instruction','recheck','associate']),db=req.store.db;
  const impact={action,version:c.version,revision:c.revision,phase:c.data.phase,status:c.data.status};
  const {g,p,idx,extra}=E.recheck(db,c);
  if(action==='mode'){
    impact.from=c.spec.mode;impact.to=choice(f.mode,['stage','project']);
    ensure(impact.from!==impact.to);
    const selected=new Set(c.spec.items.map(x=>x.id));
    if(impact.to==='project')ensure(!extra&&p.tasks.every(t=>idx.parents.has(t.id)||t.status==='done'||selected.has(t.id)),
      '要切换全项目，须先纳入其余未完成的末级任务。');
    impact.notice=c.data.status==='gate'?'仍须确认已经停下的阶段。新模式只适用于之后的阶段。':
      '只影响尚未到达的阶段边界。已完成和在途的验收条件保持不变。';
  }else{
    const s=c.data.steps.find(x=>x.task===f.taskId);ensure(s,'计划中没有该项任务。');
    const t=p.tasks.find(x=>x.id===s.task);ensure(t,'任务已删除，保留原计划，请接管后另建计划。');
    impact.task=s.task;impact.run=s.run;impact.content=C.digest(t);impact.basis=C.basis(db,c.key,p,t,g);
    if(action==='priority'){
      impact.priority=integer(f.priority,0,999);ensure(!s.run&&s.status!=='passed');
      impact.notice='只调整尚未开始的任务顺序，预算、范围和截止时间不变。';
    }else if(action==='instruction'){
      impact.add=string(f.instruction,1800);noCredentials(impact.add);
      impact.affected=[...D.descendants(idx,[s.task])];
      impact.notice='关联运行结果将标为待复核，保留其他任务和原验收条件。完成的任务需要在原项目中手动撤回后重排。';
    }else{
      const r=s.run?run(db,c.actor,s.run):null;
      impact.runState=r?.status||null;impact.artifact=r?.artifact_digest||null;
      impact.notice=action==='associate'?'核对已结束的原执行并交给当前调度代次。保留原始交付，不会重新发起。':
        '重新绑定当前任务内容，沿用全部原验收标准及授权范围。已有尝试仍计入上限。';
      const item=c.spec.items.find(x=>x.id===s.task);
      if(action==='recheck'&&item?.delivery){
        const renewal=require('./bounded-delivery.cjs').renewal(req,c,s,item,impact,t);
        if(renewal)impact.renewal=renewal;
        impact.notice=renewal?'仅进度记录发生改变，任务还未执行。原预授权默认停用，可单独核对后再次授权本项。':
          '重新排期后停用本项自动合并，保留原验收依据，工程交付需人工核对。';
      }
    }
  }
  return {impact,proof:C.digest([c.key,c.id,c.h.revision,impact])};
}
function controls(req,c,op,after){
  const db=req.store.db;
  for(const step of c.data.steps.filter(s=>s.run)){
    const row=run(db,c.actor,step.run);
    if(!active.includes(row.status))continue;
    if(row.executor==='mock'){
      if(op==='pause'&&['running','queued'].includes(row.status)||op==='resume'&&row.status==='paused'||op==='cancel')
        require('./simulation.cjs').command(sub(req,{action:op}),row.id);
    }else if(op!=='resume'&&req.local.isLive(row.id)){
      after.push(()=>req.local.command({...req,body:{action:'cancel'}},row));
      if(op==='pause')P.held(step,'本机 CLI 已请求停止。请核对实际退出再从检查点新开运行。');
    }
  }
}
function adjust(req,c,f,after){
  const {impact,proof}=effects(req,c,f),db=req.store.db;
  if(proof!==f.proof)reject(409,'IMPACT','变更影响或任务已更新，请重新预览。');
  const step=c.data.steps.find(x=>x.task===impact.task),item=c.spec.items.find(x=>x.id===impact.task);
  if(f.action==='mode'){
    c.spec.mode=f.mode;
  }else if(f.action==='priority'){
    item.priority=f.priority;
  }else if(f.action==='instruction'){
    const data=D.addDirective(db,c.key,c.actor,c.s,{from:'user',taskId:f.taskId,source:c.id,text:f.instruction,kind:'user',status:'active'});
    for(const x of c.data.steps.filter(s=>data.affected.includes(s.task))){
      if(c.spec.items.find(t=>t.id===x.task)?.delivery)x.manualReview=true;
      P.held(x,'收到新指令，等待核对。');
    }
    c.data.phase=Math.min(c.data.phase,step.phase);
    c.data.activeGate=null;
    if(c.data.status!=='paused')c.data.status='running';
    c.data.note='已通知受影响的任务，旧交付保留供复核。';
    journal(db,c.key,'cycle.instruction',c.id,'user',{revision:data.revision,affected:data.affected});
  }else if(f.action==='associate'){
    ensure(step.hold&&step.run&&['succeeded','failed','cancelled'].includes(impact.runState),'先核对执行端退出。');
    const target=L.acquire(req.store,c.key);ensure(target,'请先恢复调度权。');
    ensure(item.basis===impact.basis,'任务内容已修改，不能沿用旧产物。');
    step.epoch=target.epoch;step.hold=false;step.status='running';step.reason='用户确认交接，等待重新核验。';
  }else{
    ensure(step.hold||step.status==='capacity'||step.status==='waiting','该项不需要重新排期。');
    const t=H.revision(db,c.h).project.tasks.find(x=>x.id===step.task);
    ensure(t?.status==='todo'&&step.round<item.maxRounds&&c.data.issued<c.spec.maxRuns,'请检查原任务与剩余轮数。');
    if(step.meeting){
      const r=require('./meetings.cjs').find(db,c.key,step.meeting);
      if(!['approved','declined','terminated'].includes(r.state))reject(409,'MEETING','请先结束复盘。');
      step.meeting=null;
    }
    if(step.run){
      const r=run(db,c.actor,step.run);
      if(active.includes(r.status))reject(409,'ACTIVE','请先核对并结束原工作。');
      if(r.decision==='pending'&&!r.stale_reason)reject(409,'REVIEW','原结果仍在等待验收，请核对后退回或接管。');
      if(r.applied==='pending')reject(409,'APPLICATION','原结果仍待回写。');
      const ticket=L.acquire(req.store,c.key);ensure(ticket,'请先恢复调度权。');
      E.record({...req,leadTicket:ticket},c,step,item,r,{pass:false,hold:true,status:r.status,reason:'用户核对后重新排期',score:0,checks:[],decisions:[],
        run:r.id,version:r.version,artifact:r.artifact_digest},req.store.testClock??Date.now());
    }
    if(f.renewalProof!==undefined){
      ensure(impact.renewal&&f.renewalProof===impact.renewal.proof,'更新后的授权范围、文件或测试需重新核对。');
      impact.renewed=true;
    }else if(item.delivery)step.manualReview=true;
    item.original=impact.content;item.basis=impact.basis;step.hold=false;step.status='queued';
    step.reason='已复核，保留原条件重新排期。';step.retryAt=0;step.stalled=0;step.started=Date.now();step.switched=[];
    c.data.phase=Math.min(step.phase,c.data.phase);
    c.data.activeGate=null;
    if(c.data.status!=='paused')c.data.status='running';
  }
  c.spec.changes.push({at:Date.now(),action:f.action,reason:f.reason,impact});
  C.revise(db,c,f.reason);
}
function verifyGate(req,c,f,final){
  const db=req.store.db;
  if(!c.data.activeGate||f.gate!==c.data.activeGate)reject(409,'STALE_GATE','请先查看当前阶段的证据。');
  const saved=db.prepare('SELECT * FROM cycle_gates WHERE id=? AND cycle_id=?').get(uuid(f.gate),c.id);
  const report=E.report(req,c,c.data.phase,final),old=C.unpack(saved.report,saved.digest);
  if(C.digest(old.sources||[])!==C.digest(report.sources))
    reject(409,'STALE_GATE','工程交付链已变化，请重新核验并查看最新依据。');
  if(C.digest(old.items)!==C.digest(report.items)||old.goal!==report.goal||old.limits!==report.limits||
    old.projectDigest!==report.projectDigest||old.hostRevision!==report.hostRevision||old.criteria!==report.criteria)
    reject(409,'STALE_GATE','任务、主本或验收依据已经改变，须重新核验。');
  C.gate(db,c,final?'user-signed':'user-confirmed','user',{verified:f.gate,proof:saved.digest,reason:f.reason,
    revision:c.revision,simulated:c.spec.simulated},Date.now());
}

function command(req,key,preview){
  const {body:f,store,actor}=req,{db}=store;
  object(f,preview?keys:[...keys,'proof','confirmed','gate','renewalProof']);
  if(f.renewalProof!==undefined)ensure(f.action==='recheck'&&!preview);
  const after=[];
  const out=store.write(()=>{
    const c=C.load(store,key,f.id),s=c.data;
    C.live(c,f.version);
    if(preview)return effects(req,c,f);
    ensure(f.confirmed===true,'需明确确认。');
    const reason=string(f.reason,500);noCredentials(reason);
    const op=choice(f.action,['mode','priority','instruction','recheck','associate','pause','resume','takeover','stop','confirm','startNext','sign','verify']);
    if(!['stop','takeover','pause'].includes(op)){
      if(!P.allowed(db,c))reject(409,'PAUSED','项目已暂停或紧急停止。');
      const team=roster(db,key);
      if(team.team.revision!==c.spec.teamRevision||team.lead!==c.spec.lead)reject(409,'TEAM_CHANGED','团队已更换，请先接管核对。');
    }
    if(op==='stop'||op==='takeover'){
      if(op==='stop')controls(req,c,'cancel',after);
      s.status=op==='stop'?'stopped':'takeover';
      s.note=op==='stop'?'已停止调度，请核对尚未退出的执行。':'已移交用户。原执行与成果保留，不再自动审核和写入。';
      C.gate(db,c,s.status,'user',{reason,active:s.steps.filter(x=>x.run).map(x=>x.run)},Date.now());
    }else if(op==='pause'){
      ensure(s.status==='running');controls(req,c,'pause',after);s.status='paused';s.note='已暂停，保留原执行状态。';
    }else if(op==='resume'){
      ensure(['paused','held'].includes(s.status)&&c.spec.deadline>Date.now(),'当前不能恢复，请核对异常和时限。');
      controls(req,c,'resume',after);s.status='running';s.note='等待复核后继续。';
    }else if(op==='confirm'){
      ensure(s.status==='gate');verifyGate(req,c,f,false);
      if(s.phase===c.spec.phases)P.final(req,c,Date.now());
      else{s.status='ready';s.note='本阶段已确认，等待用户开启下一阶段。';}
    }else if(op==='startNext'){
      ensure(s.status==='ready'&&s.phase<c.spec.phases&&c.spec.deadline>Date.now());
      E.report(req,c,s.phase);s.phase++;s.status='running';s.activeGate=null;s.note='用户已开启新阶段。';
    }else if(op==='sign'){
      ensure(s.status==='final','只能签收待确认的最终成果。');
      verifyGate(req,c,f,true);s.status='signed';s.note=c.spec.simulated?'用户已签收演练结果，不代表正式工程交付。':'用户已签收最终成果。';
    }else if(op==='verify'){
      ensure(['final','gate','held'].includes(s.status));
      if(s.status==='final')P.final(req,c,Date.now());
      else{
        const report=E.report(req,c,s.phase);
        s.activeGate=C.gate(db,c,'phase-verified','rule:all',report,Date.now());
        s.status='gate';s.note='已重新核实当前阶段，等待用户确认。';
      }
    }else adjust(req,c,f,after);
    C.save(store,c,op,actor,Date.now(),{reason});return C.present(c);
  });
  for(const callback of after)callback();
  return out;
}
function interrupt(store,key,reason){
  const {db}=store,open=C.current(db,key);
  if(!open)return;
  const c=C.load(store,key,open.id);
  c.data.status='stopped';c.data.note=reason;
  C.gate(db,c,'emergency','user',{reason,active:c.data.steps.filter(x=>x.run).map(x=>x.run)},Date.now());
  C.save(store,c,'emergency','user');
}
function route(req,path){
  const {key,fields}=project(req);owner(req.actor);
  if(req.method==='GET'&&path==='/cycles/status'){
    const r=C.current(req.store.db,key);
    if(!r)return {active:false};
    const c=C.load(req.store,key,r.id);
    return {active:true,id:c.id,mode:c.spec.mode,status:c.data.status,simulated:c.spec.simulated,
      phase:c.data.phase,phases:c.spec.phases,version:c.version};
  }
  if(req.method==='GET'&&path==='/cycles')return detail(req,key,fields);
  if(req.method==='POST'){
    if(path==='/cycles/preview'){object(fields,C.fields);return C.preview(req,key);}
    if(path==='/cycles/start')return C.start(req,key);
    if(path==='/cycles/impact')return command(req,key,true);
    if(path==='/cycles/action')return command(req,key,false);
  }
  reject(404,'CYCLE','无此迭代操作。');
}
module.exports={route,interrupt,pulse:P.pulse};
