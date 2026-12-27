'use strict';
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {reject,ensure,object,choice,integer,uuid}=require('./contracts.cts');
const {binding,compare}=require('./bindings.cjs');
const {record,run,scope,scopeOf,active,names,event,controlMode,joined}=require('./records.cjs');
const {reserve}=require('./teams.cjs');
const {stable,blocks}=require('../dist/project-access.js');
const scenarios=['success','failure','delay','expired'];
const liveStatus="('queued','running','pausing','paused','stopping','interrupted')";
function enabled(flags) {
  if(!flags.simulate)reject(403,'SIMULATION_OFF','本机未启用模拟执行，请检查服务开关。');
}
function checkControl(db,actor,row){
  const mode=controlMode(db,scope(actor,scopeOf(row)));
  if(mode!=='open')reject(409,'PAUSED',mode==='paused'?'当前项目已暂停派发。':'项目已紧急停止，请先明确恢复派发。');
}
function transition(db,row,to,reason,at=Date.now()){
  const end=['cancelled','succeeded','failed'].includes(to)?at:null;
  db.prepare("UPDATE runs SET status=?,reason=?,finished_at=?,started_at=CASE WHEN ?='running' THEN COALESCE(started_at,?) ELSE started_at END WHERE id=?")
    .run(to,reason,end,to,at,row.id);
  event(db,row.id,to,{from:row.status,reason,simulated:true},at);
  require('./capacity.cjs').finish(db,row.id,to,{usage:{input:0,output:0},release:row.status==='queued'&&to==='cancelled'},at);
}
function checkEligibility(db,actor,row,revision,options={}) {
  const runningNode=options.continuing===true&&row.executor==='node'&&row.binding_id&&
    db.prepare("SELECT 1 FROM node_jobs WHERE id=? AND step='committed' AND terminate=0").get(row.id);
  if(!runningNode||controlMode(db,scope(actor,scopeOf(row)))!=='paused')checkControl(db,actor,row);
  if (row.retired_at!==null)reject(409,'RETIRED','当前绑定已失效，请重新确认。');
  const snap=compare(db,row.binding_id||row.id,revision);
  require('./hosted.cjs').canDispatch(db,scope(actor,scopeOf(row)),row,snap);
  const reasons=blocks(JSON.parse(snap.input).context);
  if(reasons.length)reject(409,'BLOCKED',reasons.join('。'),{reasons});
  snap.cooperation=require('./dependencies.cjs').guard(db,actor,row,{...options,current:row.binding_id?row.id:''});
  return snap;
}
function checkAvailable(db,b,snap){
  const current=db.prepare('SELECT id FROM runs WHERE binding_id=? AND status IN '+liveStatus).get(b.id);
  if(current) reject(409,'BUSY','任务已有活动运行。',{runId:current.id});
  const pending=db.prepare(`SELECT r.id FROM runs r JOIN reviews v ON v.run_id=r.id LEFT JOIN applications p ON p.review_id=v.id
    WHERE r.binding_id=? AND r.snapshot_id=? AND (v.decision='pending' OR p.status IN ('pending','failed'))
    AND NOT EXISTS (SELECT 1 FROM stale_runs st WHERE st.run_id=r.id) LIMIT 1`).get(b.id,snap.id);
  if(pending)reject(409,'PENDING_REVIEW','此版本还有待验收或待写回结果。',{runId:pending.id});
}
function dispatch(req,{previous=null}={}) {
  const {actor,flags,body,store}=req,db=store.db;
  enabled(flags);
  object(body,['requestId','bindingId','expectedRevision','executor','mode','scenario','member']);
  const requestId=uuid(body.requestId),revision=integer(body.expectedRevision,1);
  const executor=choice(body.executor,['mock']), mode=choice(body.mode,['stage','project']);
  const member=body.member,scenario=choice(body.scenario,scenarios);
  const digest=hash(stable({body,previous:previous?.id||null}));
  return store.write(()=>{
    const prior=db.prepare('SELECT id,request_hash FROM runs WHERE owner=? AND request_id=?').get(actor.owner,requestId);
    if(prior){
      if(prior.request_hash!==digest)reject(409,'REQUEST_REUSED','相同请求编号不能用于不同的委派。');
      return record(run(db,actor,prior.id));
    }
    const b=binding(db,actor,body.bindingId);
    if(previous){
      ensure(previous.binding_id===b.id && previous.revision===revision);
      if (!['failed','cancelled'].includes(previous.status) && !['rejected','needs_recheck'].includes(previous.decision))
        reject(409,'NOT_RETRYABLE','当前结果不能重试，请先核对或退回。');
      if (db.prepare('SELECT id FROM runs WHERE previous_id=?').get(previous.id))
        reject(409,'ALREADY_RETRIED','已有后续重试，请查看最新运行。');
    }
    const snap=checkEligibility(db,actor,b,revision,{order:req.order});
    checkAvailable(db,b,snap);
    require('./context.cjs').bind(req,b,snap,{member,executor,files:[],simulated:true});
    if(req.iteration)snap.cooperation.iteration=req.iteration;
    const now=Date.now(),id=randomUUID();
    db.prepare(`INSERT INTO runs(id,binding_id,snapshot_id,previous_id,owner,request_id,request_hash,mode,executor,status,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,'queued',?)`)
      .run(id,b.id,snap.id,previous?.id||null,actor.owner,requestId,digest,mode,executor,now);
    reserve(db,scope(actor,scopeOf(b)),member,id);
    require('./dependencies.cjs').capture(db,id,snap.cooperation,{order:req.order||null,simulation:true});
    const duration=scenario==='delay'?30000:1600;
    require('./capacity.cjs').reserveMock(req,scope(actor,scopeOf(b)),id,member,b.task_id,Math.ceil(duration/1000)+1);
    db.prepare('INSERT INTO simulation(run_id,scenario,member,remaining_ms,due_at) VALUES(?,?,?,?,?)').run(id,scenario,member,duration,now+180);
    event(db,id,'queued',{simulated:true,scenario,member,revision,previous:previous?.id||null},now);
    return record(run(db,actor,id));
  });
}
function command(req,id) {
  const {actor,store,body,flags}=req,db=store.db;
  const row=run(db,actor,id);
  if(row.executor!=='mock')reject(409,'EXECUTOR','当前操作不适用于此执行器。');
  const op=choice(body.action,['pause','resume','cancel','retry','reconcile']);
  if(op==='retry'){
    object(body,['action','requestId','scenario','member']);
    return dispatch({...req,body:{requestId:body.requestId,bindingId:row.binding_id,expectedRevision:row.revision,executor:'mock',
      mode:row.mode,scenario:body.scenario||row.scenario,member:body.member||row.member}},{previous:row});
  }
  object(body,['action']);
  return store.write(()=>{
    const now=Date.now();
    if(op==='cancel'){
      if (row.status==='cancelled')return record(row);
      if(!active.includes(row.status))reject(409,'FINISHED','运行已经结束，请查看结果。');
      simulation.cancel(db,row,'用户取消模拟运行',now);
    } else if(op==='pause') {
      if(!['queued','running'].includes(row.status))reject(409,'NOT_RUNNING','只有排队中或执行中的模拟任务可以暂停。');
      const remaining=row.status==='queued'?row.remaining_ms:Math.max(1,row.due_at-now);
      db.prepare('UPDATE simulation SET remaining_ms=? WHERE run_id=?').run(remaining,id);
      transition(db,row,'paused','用户已暂停模拟运行',now);
    } else {
      enabled(flags);
      if(row.status!==(op==='reconcile'?'interrupted':'paused'))reject(409,'STATE','运行状态已变化，请刷新。');
      checkEligibility(db,actor,row,row.revision);
      simulation.reconcile(db,row,now);
    }
    return record(run(db,actor,id));
  });
}
function control(req) {
  const {actor,store,body}=req,db=store.db;
  object(body,[...names,'mode']);
  const key=scope(actor,body),mode=choice(body.mode,['open','paused','stopped']);
  return store.write(()=>{
    const before=controlMode(db,key);
    if(mode==='open'&&db.prepare("SELECT 1 FROM project_guards WHERE owner=? AND source=? AND mode='stopped'").get(actor.owner,actor.source))
      reject(409,'EMERGENCY','全局派发已停止。请先在「控制与席位」核实并解除全局限制，再单独恢复项目。');
    if(before==='stopped' && mode==='paused')reject(409,'STOPPED','恢复前请先核对紧急停止。');
    const now=Date.now();
    db.prepare('INSERT INTO controls(scope,mode,changed_at,actor) VALUES(?,?,?,?) ON CONFLICT(scope) DO UPDATE SET mode=excluded.mode,changed_at=excluded.changed_at,actor=excluded.actor')
      .run(key,mode,now,actor.owner);
    if(mode!=='open')store.reviewer?.cancel(key);
    if(mode==='stopped'&&store.automation)require('./automation-policy.cjs').freeze(store,key,'项目已紧急停止。',actor);
    if(mode==='stopped')store.notices?.freeze(key,'项目已紧急停止。');
    if(mode==='stopped')require('./cycles.cjs').interrupt(store,key,'项目已紧急停止，保留全部轮次，不自动恢复。');
    const items=db.prepare(joined+` WHERE r.owner=? AND b.source=? AND b.instance=? AND b.generation=? AND b.project_id=? AND r.status IN `+liveStatus)
      .all(actor.owner,actor.source,body.instance,body.generation,body.projectId);
    let stopped=0;
    for(const row of items) {
      event(db,row.id,'project-control',{before,mode},now);
      if(mode==='stopped' && row.executor==='mock') {simulation.cancel(db,row,'项目紧急停止',now);stopped++;}
      if(mode!=='open'&&row.executor==='workspace'){
        if(row.status!=='interrupted'){
          const reason='工程已暂停，保留本机副本，恢复后请核对。';
          db.prepare("UPDATE runs SET status='interrupted',reason=? WHERE id=?").run(reason,row.id);
          require('./changesets.cjs').log(db,row.id,'interrupted',reason);
          event(db,row.id,'interrupted',{reason});
        }
        stopped++;
      }
    }
    require('./stream.cjs').push(db,key,'control',mode);
    return {mode,stopped,pending:mode==='stopped'?items.length-stopped:0};
  });
}
const simulation={
  probe(){return {kind:'mock',reachable:true,simulated:true,supports:['pause','resume','reconcile','cancel']};},
  start(db,row,now) {
    transition(db,row,'running','模拟器已启动，未运行真实工具',now);
    db.prepare('UPDATE simulation SET due_at=? WHERE run_id=?').run(now+row.remaining_ms,row.id);
    event(db,row.id,'simulation-input',{revision:row.revision,digest:row.digest,member:row.member},now);
  },
  observe(db,row,now) {
    if(row.scenario==='failure'){transition(db,row,'failed','模拟执行失败，未生成交付物。可选其他场景后重试。',now);return;}
    simulation.collect(db,row,now);
  },
  cancel(db,row,reason,now) { transition(db,row,'cancelled',reason,now); },
  reconcile(db,row,now) {
    transition(db,row,'queued',row.status==='paused'?'已继续模拟':'已核对隔离模拟，无外部进程，重新排队',now);
    db.prepare('UPDATE simulation SET due_at=? WHERE run_id=?').run(now+180,row.id);
  },
  collect(db,row,now) {
    const input=JSON.parse(row.input),expired=row.scenario==='expired';
    const payload={title:'模拟交付 · '+input.context.task.title,summary:'模拟完成「'+input.goal+'」的流程演练。未调用模型、执行命令或改动工程。',
      snapshot:row.snapshot_id,revision:expired?row.revision-1:row.revision,
      checks:input.acceptance.map(a=>({...a,result:'模拟演练，未实际测试'})),files:[],model:null};
    const raw=stable(payload),digest=hash(raw),version='sim-'+digest.slice(0,16);
    db.prepare("INSERT INTO artifacts(run_id,version,digest,payload,author,simulated,created_at) VALUES(?,?,?,?,?,1,?)")
      .run(row.id,version,digest,raw,row.member,now);
    db.prepare("INSERT INTO reviews(id,run_id,artifact_version,reviewer,decision,reason,at) VALUES(?,?,?,'system',?,?,?)")
      .run(randomUUID(),row.id,version,expired?'needs_recheck':'pending',expired?'模拟产物版本过期，请重新委派。':'',now);
    event(db,row.id,'artifact',{version,simulated:true,digest,expired},now);
    transition(db,row,'succeeded',expired?'模拟结果过期，禁止采纳':'已生成模拟结果，等待人工验收',now);
  }
};
function recover(store) {
  const db=store.db;
  store.write(()=>{
    for(const row of db.prepare("SELECT id,status FROM runs WHERE executor='mock' AND status IN ('running','queued','pausing','stopping')").all())
      transition(db,row,'interrupted','上次服务中断，请核对后恢复或取消。');
  });
}
function tick(store,flags,now=Date.now()) {
  if(!flags.simulate)return;
  const db=store.db;
  const rows=db.prepare(joined+" WHERE r.executor='mock' AND r.status IN ('queued','running') AND d.due_at<=? ORDER BY r.created_at LIMIT 64").all(now);
  if(!rows.length)return;
  store.write(()=>{
    for(const row of rows){
      const mode=controlMode(db,scope(row,scopeOf(row)));
      if(mode==='stopped'){simulation.cancel(db,row,'项目已紧急停止',now);continue;}
      if(row.retired_at!==null){simulation.cancel(db,row,'原工作区已更换',now);continue;}
      if(row.status==='queued'){
        if(mode!=='open')continue;
        try{require('./dependencies.cjs').guard(db,row,row,{current:row.id});}
        catch(err){if(!err.expose)throw err;simulation.cancel(db,row,err.message,now);continue;}
        simulation.start(db,row,now);
      }else simulation.observe(db,row,now);
    }
  });
}
module.exports={simulation,dispatch,command,control,tick,recover,scenarios,checkEligibility,checkAvailable,liveStatus};
