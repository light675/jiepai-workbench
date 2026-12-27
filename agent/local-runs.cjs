'use strict';
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {uuid,choice,reject,object,string,ensure,noCredentials}=require('./contracts.cts');
const {scope,scopeOf,record,run,event,active,controlMode}=require('./records.cjs');
const {reserve}=require('./teams.cjs');
const {liveStatus}=require('./simulation.cjs');
const {stable}=require('../dist/project-access.js');
const {setup}=require('./local-policy.cjs');
const {cli,messages}=require('./cli.cjs');
const files=require('./workbox.cjs');
function createLocal({store,flags,policyFile,driver=cli()}){
  const db=store.db,policy=setup(store,flags,policyFile,driver),jobs=new Map();
  let closed=false;
  function transition(id,status,reason,extra={}){
    const now=Date.now(),end=active.includes(status)?null:now;
    db.prepare("UPDATE runs SET status=?,reason=?,finished_at=?,started_at=CASE WHEN ?='running' THEN COALESCE(started_at,?) ELSE started_at END WHERE id=?")
      .run(status,reason,end,status,now,id);
    event(db,id,status,{reason,...extra},now);
    if(end){
      const detail=db.prepare('SELECT stats,outcome FROM local_executions WHERE run_id=?').get(id);
      require('./capacity.cjs').finish(db,id,status,{usage:JSON.parse(detail.stats||'null')?.usage,outcome:detail.outcome||''},now);
    }
  }
  function recover(){
    store.write(()=>{
      for(const row of db.prepare(`SELECT r.id FROM runs r JOIN local_executions e ON e.run_id=r.id
        WHERE r.status IN ('queued','running','stopping','pausing','paused')`).all())
        transition(row.id,'interrupted','执行服务曾中断。请核对节点进程与副本，不会自动重启。');
    });
  }
  function admission(job){
    const {plan,model,node}=job;
    const concurrent=db.prepare(`SELECT e.plan FROM local_executions e JOIN runs r ON e.run_id=r.id
      WHERE r.status IN `+liveStatus).all().map(r=>JSON.parse(r.plan));
    const calls=db.prepare("SELECT scope,provenance FROM conversation_calls WHERE state IN ('running','stopping','interrupted')").all();
    const sameTeam=calls.filter(c=>c.scope===job.key).map(row=>JSON.parse(row.provenance));
    if(job.team){
      const use=db.prepare(`SELECT a.member FROM team_assignments a JOIN runs r ON r.id=a.run_id
        WHERE a.scope=? AND r.status IN `+liveStatus).all(job.key).concat(sameTeam);
      if(use.length>=job.team.config.parallel||use.filter(i=>i.member===plan.member).length>=job.m.parallel)
        reject(409,'CAPACITY','成员或团队正在处理其他工作。');
    }
    concurrent.push(...calls.map(row=>JSON.parse(row.provenance)));
    if(concurrent.filter(r=>r.quota===plan.quota&&r.model===plan.model).length>=model.parallel||
       concurrent.filter(r=>r.node===plan.node).length>=node.parallel)
      reject(409,'CAPACITY','资源账号或节点已达到并发上限。');
  }
  function dispatch(req){
    const {body,actor}=req,requestId=uuid(body.requestId);
    const requestHash=hash(stable(body));
    const result=(req.onCommit?fn=>fn():store.write)(()=>{
      const prior=db.prepare('SELECT request_hash,id FROM runs WHERE owner=? AND request_id=?').get(actor.owner,requestId);
      if(prior){
        if(prior.request_hash!==requestHash)reject(409,'REQUEST_REUSED','请求号正在对应另一项操作。');
        return {response:record(run(db,actor,prior.id))};
      }
      const job=policy.validatePlan(req,true);
      const {b,key,snap,plan,g,check}=job;
      require('./queue.cjs').conflictCheck(db,key,plan.write,req.order);
      const previous=body.previousId?run(db,actor,body.previousId):null;
      if(previous){
        const manualRepair=previous.executor==='workspace'&&previous.change_state==='rejected'&&plan.engineering;
        ensure(previous.binding_id===b.id&&previous.snapshot_id===snap.id&&(previous.plan||manualRepair),'重试需要同一任务的同一版本。');
        if(!['failed','cancelled'].includes(previous.status)&&!['rejected','needs_recheck'].includes(previous.decision))
          reject(409,'NOT_RETRYABLE','请先核对当前运行的结果。');
        if(db.prepare('SELECT 1 FROM runs WHERE previous_id=?').get(previous.id))reject(409,'ALREADY_RETRIED','已有后续重试。');
      }
      admission(job);
      const id=randomUUID(),now=Date.now(),mode=choice(body.mode,['stage','project']);
      db.prepare(`INSERT INTO runs(id,binding_id,snapshot_id,previous_id,owner,request_id,request_hash,mode,executor,status,created_at)
        VALUES(?,?,?,?,?,?,?,?,?,'queued',?)`).run(id,b.id,snap.id,previous?.id||null,actor.owner,requestId,requestHash,mode,plan.channel,now);
      reserve(db,key,plan.member,id);
      require('./capacity.cjs').reserveExecution(req,key,id,job);
      if(plan.engineering)require('./changesets.cjs').insert(store,key,id,actor,{...plan.engineering,member:plan.member,
        parent:previous?.change_state==='rejected'?previous.id:null,origin:'cli',paths:plan.write,order:req.order});
      require('./dependencies.cjs').capture(db,id,snap.cooperation,{order:req.order||null,baseline:plan.target,
        write:plan.write,model:plan.model,stopAfterMs:plan.timeoutMs,simulation:driver.fixture});
      db.prepare('INSERT INTO local_executions(run_id,grant_id,target_digest,plan,program_version,fixture) VALUES(?,?,?,?,?,?)')
        .run(id,g.id,plan.target,stable(plan),check.version,Number(driver.fixture));
      event(db,id,'queued',{executor:plan.channel,member:plan.member,model:plan.model,version:check.version,baseline:plan.target,fixture:driver.fixture});
      return {response:record(run(db,actor,id)),job:{...job,id,actor,signal:new AbortController(),leadTicket:req.leadTicket,cycle:req.iteration?.cycle}};
    });
    if(result.job)(req.onCommit||((fn)=>fn()))(()=>{
      jobs.set(result.job.id,result.job);
      setImmediate(()=>execute(result.job).catch(()=>emergency(result.job)));
    });
    return result.response;
  }
  function emergency(job){
    if(closed)return;
    try{store.write(()=>transition(job.id,'interrupted','记录执行结果失败，请在本机核实副本和进程。'));}catch{/* Recovery on next service start. */}
    jobs.delete(job.id);
  }
  function stop(job,reason='CANCELLED'){
    if(!job||job.stop||closed)return;
    job.stop=reason;
    store.write(()=>transition(job.id,'stopping','已经请求停止，正在核实进程退出。',{cause:reason}));
    job.signal.abort();
  }
  function cancelled(job){
    if(job.stop||closed)throw Object.assign(Error('stopped'),{reason:job.stop||'CANCELLED'});
  }
  function assertLive(job){
    cancelled(job);
    policy.recheck(job);
    if(controlMode(db,job.key)==='stopped')throw Object.assign(Error('stopped'),{reason:'CANCELLED'});
    const row=run(db,job.actor,job.id);
    if(row.retired_at!==null||row.stale_reason)reject(409,'RETIRED','已停止旧工作区或过期的运行。');
  }
  function finalize(job,exit,error,box,diff){
    const {id,plan,snap,check}=job;
    const reason=exit?.error==='UNCONFIRMED'?'UNCONFIRMED':job.stop||exit?.error||error?.reason||error?.code;
    const outcome=reason||(!diff?'INVALID_OUTPUT':'OK');
    const stats={usage:exit?.stats??null,cost:null,reportedModel:exit?.observedModel===plan.model||exit?.observedModel&&plan.model.endsWith('/'+exit.observedModel)?exit.observedModel:null,sessionRef:exit?.sessionRef??null};
    store.write(()=>{
      db.prepare('UPDATE local_executions SET exit_code=?,exit_signal=?,outcome=?,stats=? WHERE run_id=?')
        .run(exit?.code??null,exit?.signal??null,outcome,stable(stats),id);
      event(db,id,'cli-exit',{code:exit?.code??null,signal:exit?.signal??null,outcome,note:'进程结果 · '+outcome});
      if(outcome!=='OK'){
        const status=outcome==='UNCONFIRMED'?'interrupted':outcome==='CANCELLED'?'cancelled':'failed';
        const note=messages[outcome]||(error?.expose?error.message:'未能生成可核实的交付，请检查授权文件与节点。');
        if(plan.engineering)require('./changesets.cjs').log(db,id,status,note,status!=='interrupted');
        transition(id,status,note,{cause:outcome});
        if(['LOGIN','NO_MODEL','QUOTA','CHANGE','OFFLINE'].includes(outcome)&&!job.permitResource)
          policy.recordProbe(job.g.id,job.resource,'failed',{error:outcome,reason:note,fixture:driver.fixture});
        return;
      }
      const input=JSON.parse(snap.input);
      const payload={title:input.context.task.title,summary:exit.output.summary,snapshot:snap.id,revision:snap.revision,
        model:plan.model,reportedModel:stats.reportedModel,executor:plan.channel,programVersion:check.version,
        mode:plan.mode,workspace:'jobs/'+id+'/work',environment:{os:process.platform,arch:process.arch,node:process.versions.node},
        files:diff.after,diff,baseline:plan.target,verifiedCode:false,fixture:driver.fixture,
        checks:input.acceptance.map(a=>({...a,result:'尚未独立验证'}))};
      if(plan.engineering){
        require('./changesets.cjs').capture(db,id,job.engineProof);
        payload.engineering=job.engineProof.digest;
      }
      const raw=stable(payload),digest=hash(raw),v=(driver.fixture?'fixture-':'cli-')+digest.slice(0,16);
      db.prepare('INSERT INTO artifacts(run_id,version,digest,payload,author,simulated,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(id,v,digest,raw,plan.member,Number(driver.fixture),Date.now());
      db.prepare("INSERT INTO reviews(id,run_id,artifact_version,reviewer,decision,reason,at) VALUES(?,?,?,'system','pending','',?)")
        .run(randomUUID(),id,v,Date.now());
      event(db,id,'artifact',{version:v,digest,files:diff.after.length,patches:diff.patches.length,fixture:driver.fixture});
      if(!job.permitResource)policy.recordProbe(job.g.id,job.resource,driver.fixture?'fixture':'tested',
        {version:check.version,install:check.install,auth:check.auth,fixture:driver.fixture,verified:!driver.fixture,run:id});
      transition(id,'succeeded',driver.fixture?'替身返回可核验产物，等待测试验收。':'已核对原始证据和副本，等待人工验收。未自动合并。');
    });
  }

  async function execute(job){
    const {id,plan}=job;
    if(closed)return;
    let box,exit,diff,error,guard;
    try{
      assertLive(job);
      if(job.leadTicket){
        require('./coordinator.cjs').verify(store,job.key,job.leadTicket);
        if(job.cycle){
          const c=require('./cycle-model.cjs').load(store,job.key,job.cycle);
          if(c.data.status!=='running'||!c.data.steps.some(s=>s.run===id&&!s.hold&&s.epoch===job.leadTicket.epoch))
            throw Object.assign(Error('迭代状态已变化，尚未启动进程。'),{reason:'CANCELLED'});
        }
      }
      if(controlMode(db,job.key)==='paused'){
        job.paused=true;return;
      }
      require('./dependencies.cjs').guard(db,job.actor,job.b,{current:id});
      job.paused=false;
      const names=plan.files.map(f=>f.name);
      const snapshot=files.unchanged(job.cfg.root,names,plan.target);
      if(plan.engineering)require('./changesets.cjs').prepare(store,job.key,id);
      box=files.makeCopy(store.folder,id,snapshot);
      store.write(()=>{
        event(db,id,'file-baseline',{digest:plan.target,note:'已核对 '+snapshot.files.length+' 个文件，隔离副本已建立。'});
        transition(id,'running',driver.fixture?'正在运行测试替身':'正在调用 '+plan.channel+' · '+plan.model);
      });
      guard=setInterval(()=>{
        if(closed||job.stop)return;
        try{assertLive(job);}catch{stop(job,'CANCELLED');}
      },500).unref();
      const handle=driver.start({resource:job.resource,version:job.check,dir:box.privateDir,signal:job.signal.signal,
        input:job.input,timeoutMs:Math.min(plan.timeoutMs,Math.max(1,job.cfg.expiresAt-Date.now())),
        onPid:pid=>{if(!closed)store.write(()=>db.prepare('UPDATE local_executions SET process_id=? WHERE run_id=?').run(pid,id));},
        emit:entry=>{if(!closed)store.write(()=>event(db,id,'cli-event',entry));}});
      job.handle=handle;
      exit=await handle.done;
      if(closed)return;
      if(!exit.error){
        assertLive(job);
        if(exit.observedModel&&exit.observedModel!==plan.model&&!plan.model.endsWith('/'+exit.observedModel)){
          exit.observedModel=null;
          reject(409,'MODEL_CHANGED','实际返回的模型与获准模型不一致。');
        }
        files.unchanged(job.cfg.root,names,plan.target);
        diff=driver.collect(box,snapshot,exit.output,plan.write);
        files.unchanged(job.cfg.root,names,plan.target);
        if(plan.engineering)job.engineProof=require('./changesets.cjs').stageLocal(store,job,box);
      }
    }catch(e){error=e;}
    finally{
      clearInterval(guard);
      if(!job.paused||error)jobs.delete(id);
    }
    if(!closed)finalize(job,exit,error,box,diff);
  }
  function command(req,row){
    const {body,actor}=req;
    if(body.action==='cancel'){
      object(body,['action']);
      if(row.status==='cancelled'||row.status==='stopping')return record(row);
      if(!jobs.has(row.id))reject(409,'CHECK_REQUIRED','未找到活动进程，请核对历史运行。');
      const job=jobs.get(row.id);stop(job);
      if(job.paused)setImmediate(()=>execute(job).catch(()=>emergency(job)));
    }else if(body.action==='reconcile'){
      object(body,['action','confirmedStopped','reason']);
      if(row.status!=='interrupted'||jobs.has(row.id))reject(409,'STATE','只有中断的本机运行需要人工核对。');
      if(!driver.reconcile(row.process_id))reject(409,'LIVE_CHILD','该进程号仍在使用，请在节点先核对。');
      ensure(body.confirmedStopped===true,'请先确认原进程已停止。');
      const note=string(body.reason,500).trim();noCredentials(note);
      store.write(()=>{
        event(db,row.id,'reconcile',{note});
        if(row.change_id)require('./changesets.cjs').log(db,row.id,'cancelled','人工核对已停止。',true);
        transition(row.id,'cancelled','经节点人工核对已停止。原副本保留，重试将新建运行。');
      });
    }else reject(409,'UNSUPPORTED','此 CLI 不支持原地暂停或续接，停止核对后可重新预览。');
    return record(run(db,actor,row.id));
  }
  function control(key,mode){
    for(const job of jobs.values())if(job.key===key){
      if(mode==='stopped')stop(job);
      if(mode!=='paused'&&job.paused){job.paused=false;setImmediate(()=>execute(job).catch(()=>emergency(job)));}
    }
  }
  function close(){
    closed=true;policy.close();
    for(const job of jobs.values())job.signal.abort();
    jobs.clear();
  }
  function route(req,path){
    if(req.method==='GET'&&path==='/execution')return policy.describe(req);
    if(req.method==='POST'){
      if(path==='/execution/activate')return policy.activate(req);
      if(path==='/execution/probe')return policy.probe(req);
      if(path==='/execution/preview')return policy.preview(req);
      if(path==='/execution/revoke'){
        const key=policy.revoke(req);
        control(key,'stopped');return {revoked:true};
      }
    }
    reject(404,'NOT_FOUND','未找到对应的本机操作。');
  }
  return {dispatch,recover,command,route,control,close,policy,driver,admission,isLive:id=>jobs.has(id),enabled:()=>!!(flags.real&&policyFile)};
}
module.exports={createLocal};
