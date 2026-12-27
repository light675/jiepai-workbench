'use strict';
const {randomUUID}=require('node:crypto');
const {stable}=require('../dist/project-access.js');
const {hash}=require('./database.cjs');
const {ensure,object,string,integer,choice,uuid,reject,noCredentials}=require('./contracts.cts');
const {scope,scopeOf,names,run,active,controlMode}=require('./records.cjs');
const {roster}=require('./teams.cjs');
const {role,canLead,requireLead,owner}=require('./actors.cjs');
const {binding,compare}=require('./bindings.cjs');
const plan=require('./dependencies.cjs');
const sim=require('./simulation.cjs');
const {pathName}=require('./workbox.cjs');
const {push}=require('./stream.cjs');
const leaseMs=30000;
const matching=require('./matching.cjs');
const queued=['queued','claimable','waiting','blocked','assigned'];
const activeSql=' WHERE state IN '+plan.openStates;
const columns=['state','reason','rank','member','method','held','run_id','lease','lease_until','team_revision','instructions','claimed_at'];
const canonical=x=>pathName(x).normalize('NFC').toLowerCase();
const conflict=(x,y)=>x===y||x.startsWith(y+'/')||y.startsWith(x+'/');
function conflictCheck(db,key,paths,order=''){
  if(!paths.length)return;
  const locks=db.prepare('SELECT resource FROM write_claims WHERE scope=? AND order_id<>?').all(key,order);
  for(const row of db.prepare("SELECT plan FROM node_jobs WHERE scope=? AND step<>'done'").all(key))
    locks.push(...JSON.parse(row.plan).write.map(resource=>({resource:canonical(resource)})));
  for(const row of db.prepare(`SELECT le.plan FROM local_executions le JOIN runs r ON r.id=le.run_id
    JOIN execution_grants g ON g.id=le.grant_id WHERE g.scope=? AND r.status IN `+sim.liveStatus).all(key))
    locks.push(...JSON.parse(row.plan).write.map(resource=>({resource:canonical(resource)})));
  if(paths.some(n=>locks.some(i=>conflict(canonical(n),i.resource))))reject(409,'WRITE_BUSY','同一文件或模块正被占用，请等待执行端释放。');
}
function ticket(db,key,id){
  const row=db.prepare('SELECT * FROM work_orders WHERE id=? AND scope=?').get(uuid(id),key);
  if(!row)reject(404,'NO_ORDER','未找到本项目的派工单。');
  return row;
}
function present(row){
  const {executor,scenario,paths,mode,expectedRevision,candidates,by,previous}=JSON.parse(row.instructions);
  return {id:row.id,taskId:row.task_id,bindingId:row.binding_id,runId:row.run_id,state:row.state,reason:row.reason,rank:row.rank,
    method:row.method,member:row.member,role:row.role,origin:row.origin,revision:expectedRevision,teamRevision:row.team_revision,
    executor,scenario,paths,mode,by,previous,...matching.policy(JSON.parse(row.instructions)),eligible:candidates.map(x=>x.member),held:!!row.held,
    version:row.version,createdAt:row.created_at,updatedAt:row.updated_at,claimedAt:row.claimed_at,leaseUntil:row.lease_until,
    execution:row.execution||null};
}
function change(db,row,values,action,by='scheduler'){
  const keys=Object.keys(values).filter(k=>columns.includes(k)&&values[k]!==row[k]);
  if(!keys.length)return row;
  const result=db.prepare('UPDATE work_orders SET '+keys.map(k=>k+'=?').join(',')+',updated_at=?,version=version+1 WHERE id=? AND version=?')
    .run(...keys.map(k=>values[k]),Date.now(),row.id,row.version);
  if(!result.changes)reject(409,'ORDER_CHANGED','派工单已更新，请刷新后核对。');
  push(db,row.scope,'order',row.id,{action,by,taskId:row.task_id,previous:row.state,state:values.state||row.state,
    member:values.member||row.member,revision:row.version+1});
  return ticket(db,row.scope,row.id);
}
function release(db,row){
  db.prepare('DELETE FROM write_claims WHERE order_id=? AND lease=?').run(row.id,row.lease);
  return {lease:null,lease_until:null};
}
function enqueue(req,key){
  const {actor,store,body}=req,db=store.db;
  require('./coordinator.cjs').guard(req,key);
  object(body,[...names,'requestId','bindingId','expectedRevision','planRevision','teamRevision','method','role','member',
    'executor','mode','scenario','paths','candidates','previous','confirmation','priority','difficulty','critical','deadline']);
  const requestId=uuid(body.requestId),fingerprint=hash(stable([body,actor.member||'user']));
  return store.write(()=>{
    const prior=db.prepare('SELECT * FROM work_orders WHERE scope=? AND request_id=?').get(key,requestId);
    if(prior){
      if(prior.fingerprint!==fingerprint)reject(409,'REQUEST_REUSED','请求编号已被其他派工占用。');
      return present(prior);
    }
    const b=binding(db,actor,body.bindingId);
    if(scope(actor,scopeOf(b))!==key)reject(409,'CROSS_PROJECT','委派绑定属于不同的项目或来源。');
    const snap=compare(db,b.id,integer(body.expectedRevision,1)),g=plan.graph(db,key),idx=plan.index(g.tasks);
    if(g.revision!==integer(body.planRevision,1))reject(409,'PLAN_CHANGED','排期已更新，请核对后重新派工。');
    const task=idx.by.get(b.task_id),ctx=JSON.parse(snap.input).context;
    if(!task||task.status!=='todo'||idx.parents.has(task.id)||ctx.children.length||ctx.task.status!=='todo')
      reject(409,'NOT_LEAF','只允许对当前项目未完成的末级任务派工。');
    if(task.title!==ctx.task.title||task.dependency!==ctx.task.dependency||task.parent!==ctx.task.parent)
      reject(409,'PLAN_CHANGED','任务标题或关联与当前快照不同。');
    const {team,ids}=roster(db,key);
    if(team.revision!==integer(body.teamRevision))reject(409,'TEAM_CHANGED','成员或授权发生变化，请重选。');
    if(db.prepare('SELECT id FROM work_orders WHERE scope=? AND task_id=? AND state IN '+plan.openStates).get(key,b.task_id))
      reject(409,'ORDER_EXISTS','本任务已有未结束派工。');
    sim.checkAvailable(db,b,snap);
    const method=choice(body.method??'smart',['smart','assign','claim']);
    const member=method==='assign'?choice(body.member,ids):null;
    const roleName=string(body.role??'',80,true);
    ensure(!roleName||ids.some(id=>role(db,key,id).kind===roleName),'没有此职责的成员。');
    ensure(!member||!roleName||role(db,key,member).kind===roleName,'指定成员与任务职责不匹配。');
    const executor=choice(body.executor,['mock','codex','opencode']),mode=choice(body.mode,['stage','project']);
    let candidates=[],scenario=null;
    ensure(Array.isArray(body.paths)&&body.paths.length<=48);
    const paths=[...new Set(body.paths.map(canonical))];noCredentials(paths);
    if(executor==='mock'){
      if(!req.flags.simulate)reject(403,'SIMULATION_OFF','未开启模拟执行。');
      scenario=choice(body.scenario,sim.scenarios);
    }else{
      // The owner authorizes the exact prompt, input revision and individual eligible resources.
      owner(actor);
      ensure(body.confirmation===true&&Array.isArray(body.candidates)&&body.candidates.length&&body.candidates.length<=20);
      candidates=body.candidates.map(c=>{
        object(c,['resource','model','member','checkId','proof','files','write']);
        const job=req.local.policy.validatePlan({...req,body:{bindingId:b.id,expectedRevision:snap.revision,
          teamRevision:team.revision,resource:c.resource,model:c.model,member:c.member,checkId:c.checkId,files:c.files,write:c.write}});
        ensure(job.proof===c.proof&&job.plan.channel===executor&&(!member||member===c.member)&&
          (!roleName||role(db,key,c.member).kind===roleName),'预览或资源已变化。');
        for(const file of job.plan.write)if(!paths.includes(canonical(file)))paths.push(canonical(file));
        return c;
      });
    }
    if(body.previous){
      const previous=ticket(db,key,body.previous);
      ensure(previous.task_id===task.id&&['cancelled','failed','rejected','outdated','progress','conflict'].includes(previous.state),
        '只能从同任务已明确结束的运行新开派工。');
    }
    const id=randomUUID(),now=Date.now(),by=actor.member||'user';
    const origin=!actor.member?'user':canLead(db,key,actor)?'director':'proposal';
    const state=origin==='proposal'?'proposed':'queued';
    const instructions={executor,mode,scenario,paths,candidates,expectedRevision:snap.revision,by,previous:body.previous||null,...matching.policy(body)};
    const rank=origin==='proposal'?0:integer(body.priority??0,0,999);
    db.prepare(`INSERT INTO work_orders(id,scope,binding_id,task_id,snapshot_id,request_id,fingerprint,method,role,member,origin,
      instructions,state,reason,rank,team_revision,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1)`)
      .run(id,key,b.id,b.task_id,snap.id,requestId,fingerprint,method,roleName,member,origin,stable(instructions),state,
        state==='proposed'?'等待总设计师审批':'等待派发',rank,team.revision,now,now);
    push(db,key,'order',id,{taskId:b.task_id,origin,by,revision:snap.revision,method,member,plan:g.revision});
    return present(ticket(db,key,id));
  });
}
function select(db,row,info,claim){
  const {team,ids}=roster(db,row.scope);
  if(team.revision!==row.team_revision)reject(409,'TEAM_CHANGED','团队已更新，重新核对后再派工。');
  const picks=ids.filter(id=>(!row.member||row.member===id)&&(!row.role||role(db,row.scope,id).kind===row.role)&&
    (!claim||claim===id)&&(info.executor==='mock'||info.candidates.some(c=>c.member===id)));
  if(!picks.length)reject(409,'ROLE','未匹配到具备指定职责和已授权资源的成员。');
  const load=db.prepare(`SELECT w.member,count(*) AS n FROM work_orders w JOIN runs r ON r.id=w.run_id WHERE w.scope=?
    AND r.status IN `+sim.liveStatus+' GROUP BY w.member').all(row.scope);
  const loads=new Map(load.map(i=>[i.member,i.n]));
  if(team.enabled){
    for(const i of db.prepare(`SELECT a.member,count(*) AS n FROM team_assignments a JOIN runs r ON r.id=a.run_id
      WHERE a.scope=? AND r.status IN `+sim.liveStatus+' GROUP BY a.member').all(row.scope))loads.set(i.member,i.n);
  }
  const score=id=>{const m=role(db,row.scope,id);return (loads.get(id)||0)/m.parallel*20+(['engineer','tester','architect'].indexOf(m.kind)+4)%4;};
  const pick=picks.filter(id=>(loads.get(id)||0)<role(db,row.scope,id).parallel).sort((a,b)=>score(a)-score(b))[0];
  if(!pick)reject(409,'CAPACITY','符合职责的成员正在执行其他工作。');
  return pick;
}
function start(req,row,after,claim){
  const {store,flags}=req,{db}=store;
  const b=db.prepare('SELECT * FROM bindings WHERE id=?').get(row.binding_id);
  const actor={owner:b.owner,source:b.source},info=JSON.parse(row.instructions);
  if(!queued.includes(row.state)||row.run_id||row.held)reject(409,'NOT_QUEUED','派工已被领取、暂停或尚未审批。');
  if(row.method!=='claim'&&claim)reject(409,'NOT_CLAIMABLE','本单不允许自主领取。');
  if(controlMode(db,row.scope)!=='open')reject(409,'PAUSED','项目暂停或停止，等待用户恢复。');
  if(b.retired_at!==null)reject(409,'RETIRED','旧的项目来源已失效。');
  plan.guard(db,actor,b,{order:row.id});
  const snap=compare(db,b.id,info.expectedRevision);
  if(JSON.parse(snap.input).context.predecessor?.status==='todo')
    reject(409,'WAIT_SNAPSHOT','前置已解除，请在浏览器核对该任务的最新前置快照。');
  conflictCheck(db,row.scope,info.paths);
  if(row.method==='claim'&&!claim)return change(db,row,{state:'claimable',reason:'符合职责的成员可以领取。'},'ready');
  const primary=select(db,row,info,claim);
  const sub={...req,actor,store:{...store,write:f=>f()},order:row.id,onCommit:fn=>after.push(fn)};
  const {member,candidate,capacity}=matching.forOrder(sub,row,info,primary,claim);
  sub.capacity=capacity;
  const body={requestId:randomUUID(),bindingId:b.id,expectedRevision:info.expectedRevision,member,executor:info.executor,mode:info.mode};
  const r=info.executor==='mock'?sim.dispatch({...sub,body:{...body,scenario:info.scenario}}):
    req.local.dispatch({...sub,body:{...body,...candidate,teamRevision:row.team_revision,confirmed:true}});
  const lease=randomUUID(),now=Date.now();
  for(const path of info.paths)db.prepare('INSERT INTO write_claims VALUES(?,?,?,?,?)').run(row.id,row.scope,path,lease,now+leaseMs);
  return change(db,row,{member,run_id:r.id,lease,lease_until:now+leaseMs,claimed_at:now,state:'running',reason:'成员和写范围已预留，等待启动。'},
    claim?'claim':'start',member);
}
function settle(db,row,now){
  if(!row.run_id)return row;
  const who=db.prepare('SELECT owner,source FROM bindings WHERE id=?').get(row.binding_id),r=run(db,who,row.run_id);
  if(active.includes(r.status)){
    const expired=!row.lease||!row.lease_until||now>=row.lease_until;
    if(expired||row.state==='interrupted'||r.status==='interrupted')
      return change(db,row,{state:'interrupted',reason:'租约异常或执行中断。先核对原执行端，禁止重复领取。'},'uncertain');
    if(row.lease_until-now<leaseMs/2){
      const renewed=db.prepare("UPDATE work_orders SET lease_until=? WHERE id=? AND lease=? AND lease_until>? AND state<>'interrupted'")
        .run(now+leaseMs,row.id,row.lease,now);
      if(!renewed.changes)return change(db,row,{state:'interrupted',reason:'租约更新未完成，请核实原作业。'},'uncertain');
      db.prepare('UPDATE write_claims SET expires_at=? WHERE order_id=? AND lease=?').run(now+leaseMs,row.id,row.lease);
    }
    const state=r.status==='paused'?'paused':r.status==='stopping'?'handover':'running';
    return change(db,row,{state,reason:r.stale_reason||r.reason||'等待执行器启动'},'observe');
  }
  const state=r.stale_reason?'outdated':r.status==='cancelled'?'cancelled':r.status==='failed'?'failed':
    r.decision==='rejected'?'rejected':r.decision==='needs_recheck'?'outdated':r.applied==='conflict'?'conflict':
    plan.passed(r)?'complete':r.applied==='applied'?'progress':'review';
  const reason=r.stale_reason||r.conflict||r.settled_note||r.review_reason||({
    review:r.decision==='accepted'?'已验收，等待核对回写':'等待验收',complete:'已验收并完成回写',progress:'仅登记进度，尚未确认完成'
  })[state]||r.reason;
  return change(db,row,{state,reason,...release(db,row)},'observe');
}
function pulse(req,now=Date.now(),key=''){
  const {store}=req,{db}=store;
  const clause=activeSql+(key?' AND scope=?':'');
  const args=key?[key]:[];
  if(!db.prepare('SELECT 1 FROM work_orders'+clause+' LIMIT 1').get(...args))return;
  const after=[];
  store.write(()=>{
    const rows=matching.sort(db.prepare('SELECT * FROM work_orders'+clause+' ORDER BY rank DESC,created_at ASC,rowid ASC').all(...args),now);
    for(const row of rows)if(row.run_id)settle(db,row,now);
    let work=0;
    for(const row of rows){
      if(row.run_id||row.held||!queued.includes(row.state))continue;
      if(work>=32)break;
      const mark=after.length;
      db.exec('SAVEPOINT scheduling');
      try{const next=start(req,row,after);db.exec('RELEASE scheduling');if(next.run_id)work++;}
      catch(e){
        db.exec('ROLLBACK TO scheduling; RELEASE scheduling');after.length=mark;
        if(!e.expose)throw e;
        const wait=['BUDGET','CAPACITY','WRITE_BUSY','SERIAL','PAUSED','BUSY','DEPENDENCY','PENDING_REVIEW','EMERGENCY','WAIT_SNAPSHOT'].includes(e.code);
        const state=wait?(['WAIT_SNAPSHOT','DEPENDENCY'].includes(e.code)?'waiting':'queued'):'decision';
        change(db,row,{state,held:Number(!wait),reason:e.message},'block');
      }
    }
  });
  for(const f of after)f();
}
function action(req,key,id){
  const {actor,body,store}=req,{db}=store;
  object(body,[...names,'version','action','member','role','reason','context']);
  const op=choice(body.action,['approve','front','pause','resume','reassign','cancel','claim','takeover','check','refresh']);
  if(op!=='claim')requireLead(db,key,actor);
  const old=ticket(db,key,id);
  if(old.version!==integer(body.version,1))reject(409,'ORDER_CHANGED','派工已更新，请刷新后核对。');
  if(old.run_id){
    owner(actor);
    const row=run(db,actor,old.run_id);
    if(op==='check'&&row.status!=='interrupted'&&old.state==='interrupted'&&active.includes(row.status)){
      if(row.plan&&!req.local.isLive(row.id))reject(409,'NOT_LIVE','未核实原执行端，请使用运行详情核对。');
      return store.write(()=>{
        const now=Date.now(),next=now+leaseMs;
        db.prepare('UPDATE write_claims SET expires_at=? WHERE order_id=? AND lease=?').run(next,id,old.lease);
        return present(change(db,old,{lease_until:next,state:'running',reason:'原进程已核对，继续占用。'},'reconcile','user'));
      });
    }
    if(!['cancel','takeover','resume','pause'].includes(op)||!active.includes(row.status))
      reject(409,'CHECK_REQUIRED','已领取。改派前请停止并核实原作业，之后从保留的检查点新开派工。');
    const sub={...req,body:{action:op==='takeover'?'cancel':op}};
    if(row.plan)req.local.command(sub,row);else sim.command(sub,row.id);
    return store.write(()=>present(settle(db,old,Date.now())));
  }
  const after=[];
  const result=store.write(()=>{
    const by=actor.member||'user';
    if(!db.prepare('SELECT 1 FROM work_orders'+activeSql+' AND id=?').get(id))reject(409,'FINISHED','派工已经结束。');
    if(op==='claim'){
      if(actor.member&&body.member&&actor.member!==body.member)reject(403,'SEAT_SCOPE','不能代表其他成员领取。');
      const member=choice(actor.member||body.member,roster(db,key).ids);
      return present(start(req,old,after,member));
    }
    if(op==='refresh'){
      owner(actor);
      const info=JSON.parse(old.instructions);
      ensure(old.state==='waiting'&&info.executor==='mock'&&!old.held);
      const previous=JSON.parse(compare(db,old.binding_id,info.expectedRevision).input);
      const predecessor=previous.context.predecessor;
      if(predecessor?.status!=='todo'||body.context?.predecessor?.status!=='done')
        reject(409,'DEPENDENCY','请先确认直接前置。');
      Object.assign(predecessor,{status:'done',completedOn:body.context.predecessor.completedOn});
      ensure(stable(previous.context)===stable(body.context),'其他内容已变更，请重新预览。');
      const b=require('./bindings.cjs').bind({actor,store:{...store,write:f=>f()},body:{...scopeOf(binding(db,actor,old.binding_id)),
        taskId:old.task_id,source:actor.source,context:body.context,goal:previous.goal,acceptance:previous.acceptance.map(a=>a.check),confirmed:true}});
      info.expectedRevision=b.revision;
      db.prepare('UPDATE work_orders SET snapshot_id=? WHERE id=?').run(b.snapshotId,old.id);
      return present(change(db,old,{state:'queued',instructions:stable(info),reason:'已核实前置完成，按新快照排队'},op,by));
    }
    let patch;
    if(op==='cancel'||op==='takeover'){
      if(actor.member&&old.origin==='user')reject(403,'OWNER','不能撤销用户的派工。');
      patch={held:1,state:'cancelled',reason:op==='takeover'?'用户接管':'已取消未派发任务'};
    }else if(op==='approve'){
      ensure(old.state==='proposed','只有提议需要审批。');
      patch={held:0,state:'queued',reason:'提议已获批准'};
    }else{
      if(old.state==='proposed')reject(409,'APPROVAL','提议需要先审批。');
      if(actor.member&&old.origin==='user'&&op!=='front')reject(403,'OWNER','用户指令优先，请由用户修改。');
      if(op==='front')patch={rank:1+db.prepare('SELECT coalesce(max(rank),0) n FROM work_orders WHERE scope=?').get(key).n};
      else if(op==='pause')patch={held:1,state:'held',reason:'已暂停派发此任务'};
      else if(op==='resume')patch={held:0,state:'queued',reason:'已明确恢复，重新核验前置、修订与占用'};
      else if(op==='reassign'){
        const member=choice(body.member,roster(db,key).ids),info=JSON.parse(old.instructions);
        ensure(!old.role||role(db,key,member).kind===old.role,'职责不匹配。');
        ensure(info.executor==='mock'||info.candidates.some(c=>c.member===member),'新成员需要明确的资源预览授权。');
        patch={member,method:'assign',reason:'已改派，等待重新检查',team_revision:roster(db,key).team.revision};
      }else reject(409,'STATE','没有需要核实的运行。');
    }
    return present(change(db,old,patch,op,by));
  });
  for(const f of after)f();return result;
}
function list(req,key){
  const {actor,store:{db}}=req;
  const g=plan.graph(db,key);
  const orders=db.prepare('SELECT *, (SELECT status FROM runs WHERE runs.id=work_orders.run_id) execution FROM work_orders WHERE scope=? AND state IN '+plan.openStates+
    ' ORDER BY rank DESC,created_at').all(key);
  const history=db.prepare('SELECT * FROM work_orders WHERE scope=? AND state NOT IN '+plan.openStates+
    ' ORDER BY updated_at DESC LIMIT 100').all(key);
  const directives=db.prepare(`SELECT id,task_id AS taskId,revision,kind,actor,source,body,status,reason,at,resolved_by AS resolvedBy
    FROM task_directives WHERE scope=? ORDER BY rowid DESC LIMIT 200`).all(key);
  const global=db.prepare('SELECT mode FROM project_guards WHERE owner=? AND source=?').get(actor.owner,actor.source)?.mode||'open';
  const lead=canLead(db,key,actor);
  return {graph:g,control:controlMode(db,key),global,orders:[...orders,...history].map(present),directives:lead?directives:[],lead};
}
function freezeUnsent(db,reason){
  ensure(db.isTransaction);
  for(const row of db.prepare('SELECT * FROM work_orders WHERE run_id IS NULL AND held=0 AND state IN '+plan.openStates).all()){
    if(queued.includes(row.state))change(db,row,{state:'held',held:1,reason},'restored','system');
  }
}
module.exports={pulse,list,enqueue,action,present,ticket,conflictCheck,leaseMs,freezeUnsent};
