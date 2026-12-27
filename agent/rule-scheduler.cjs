'use strict';
const {randomUUID}=require('node:crypto');
const {ensure,reject}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js'),{hash}=require('./database.cjs');
const A=require('./automation-policy.cjs'),M=require('./rule-model.cjs'),S=require('./schedule.cjs'),E=require('./rule-evidence.cjs');
const R=require('./records.cjs'),H=require('./hosted.cjs'),T=require('./teams.cjs'),L=require('./coordinator.cjs');
const signal=require('./project-signals.cjs'),{sub,journal}=require('./journal.cjs');
const state=(db,r,status,reason,now)=>{
  if(r.state===status&&r.reason===reason)return;
  db.prepare("UPDATE rules SET state=?,reason=?,next_at=CASE WHEN ?='enabled' THEN next_at ELSE NULL END,changed=? WHERE id=?")
    .run(status,reason,status,now,r.id);
  r.reason=reason;r.state=status;
  if(status==='enabled')return;
  db.prepare("UPDATE rule_fires SET state='cancelled',reason=?,ended=?,changed=? WHERE rule_id=? AND state IN ('queued','waiting')")
    .run(reason,now,now,r.id);
  A.audit(db,r.scope,status,r,'scheduler',{reason},now);
};
function settle(db,f,status,reason,now,result=null,work=null){
  if(f.state===status&&f.reason===reason)return;
  const raw=result?stable(result):null,done=!['running','queued','waiting'].includes(status);
  db.prepare('UPDATE rule_fires SET state=?,reason=?,changed=?,ended=?,work=coalesce(?,work),result=?,digest=? WHERE id=?')
    .run(status,reason,now,done?now:null,work,raw,raw?hash(raw):null,f.id);
  A.audit(db,f.scope,status,f,'scheduler',{reason,work:work||f.work||null,digest:raw?hash(raw):null},now);
  if(status==='failed')signal.signal(db,f.scope,'failure',f.id,'automation.failed',now,'failed/'+f.id,{depth:f.depth});
}
function valid(store,p,r,now){
  const {db}=store;
  if(!p.enabled||p.revision!==r.grant_revision||p.expires<=now||p.host_id!==r.host_id||!p.spec.allow.includes(r.action))return '自动化授权已过期或更新。';
  const h=H.current(db,r.scope);
  if(h?.id!==r.host_id||h.status!=='active')return '主本已转移。';
  if(r.team_revision!==T.state(db,r.scope).revision)return '团队版本已变化。';
  if(r.seat){
    const seat=db.prepare('SELECT * FROM seat_grants WHERE id=? AND scope=? AND revoked_at IS NULL').get(r.seat,r.scope);
    if(!p.spec.delegated.includes(r.action)||!seat||seat.deadline<=Math.max(now,Date.now())||r.author!==seat.member||
      !require('./actors.cjs').canLead(db,r.scope,{member:r.author}))return '委托席位已变更、撤销或到期。';
  }
  return '';
}
// A submitted job belongs to its original grant. Closing a rule never implicitly re-authorizes it.
function revoked(store,key,work,now=A.clock(store)){
  const {db}=store;
  const f=db.prepare("SELECT * FROM rule_fires WHERE scope=? AND work=? AND state='running'").get(key,work);
  if(!f)return '';
  const r=M.current(db,key,f.rule_id);
  if(!r||r.revision!==f.revision||!['enabled','finished'].includes(r.state))return '原规则已停用、撤销或更换。';
  return valid(store,A.get(db,key),r,now);
}
function reconcile(store,key,now){
  const {db}=store;
  for(const f of db.prepare("SELECT * FROM rule_fires WHERE scope=? AND state='running'").all(key)){
    if(f.action==='cycle'){
      const c=db.prepare('SELECT state FROM project_cycles WHERE scope=? AND id=?').get(key,f.work);
      if(!c){settle(db,f,'unknown','计划记录不可核对，禁止重新提交。',now);continue;}
      const stop=revoked(store,key,f.work,now);
      if(!['stopped','signed','takeover'].includes(c.state)){
        if(!stop)continue;
        require('./cycles.cjs').interrupt(store,key,stop);
        c.state='stopped';
      }
      settle(db,f,c.state==='signed'?'done':'cancelled',c.state==='signed'?'已由用户签收。':'已停止自动迭代或由用户接管。',now,{cycle:c.state});
    }else if(f.action==='device'){
      const n=db.prepare('SELECT r.status,j.step,j.confirmed,j.outcome FROM node_jobs j JOIN runs r ON j.id=r.id WHERE j.id=? AND j.scope=?').get(f.work,key);
      if(!n){settle(db,f,'unknown','作业记录不可核对，禁止重新提交。',now);continue;}
      if(n.step!=='done'){
        if(n.status==='interrupted')settle(db,f,'running','设备中断待核对，禁止重派。',now);
        continue;
      }
      const status=!n.confirmed?'unknown':n.status==='succeeded'?'done':n.status==='cancelled'?'cancelled':'failed';
      settle(db,f,status,status==='unknown'?'设备结果待人工核对。':'设备作业已有结束记录。',now,n);
    }else settle(db,f,'unknown','上次结果无法核对，禁止重新执行。',now);
  }
}
function register(db,r,s,t,now,extra=''){
  const id=randomUUID(),source=t.source;
  const count=db.prepare(`SELECT count(*) n,coalesce(sum(state='running'),0) running FROM rule_fires
    WHERE rule_id=? AND state IN ('queued','waiting','running')`).get(r.id);
  let status='queued',reason=extra||t.reason||'已登记，等待执行';
  if(t.skip||extra){status='skipped';}
  else if(count.n>=s.parallel&&s.overlap==='skip'){status='skipped';reason='并发冲突，按约定跳过。';}
  else if(count.n>=s.parallel&&s.overlap==='merge'&&count.n>count.running){status='merged';reason='已合并到待执行项。';}
  else if(count.n>=256){status='skipped';reason='等待记录达到安全上限，请核对并发与时段。';}
  else if(count.n>=s.parallel)reason=s.overlap==='merge'?'并发已满，预留一次合并执行。':'并发已满，按顺序排队。';
  const out=db.prepare(`INSERT INTO rule_fires(id,scope,rule_id,revision,slot,planned,occurred,source,depth,state,reason,action,request_id,changed,ended)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(rule_id,slot) DO NOTHING`)
    .run(id,r.scope,r.id,r.revision,t.slot,t.planned,now,source,t.depth||1,status,reason,r.action,randomUUID(),now,status==='queued'?null:now);
  if(!out.changes)return;
  A.audit(db,r.scope,status,{id,rule_id:r.id,revision:r.revision},'scheduler',{source,reason,slot:t.slot,planned:t.planned},now);
  state(db,r,'enabled',reason,now);
}
function triggers(db,r,s,sch,ok,now){
  const filter=ok?'':'触发时组合条件或前置任务尚未满足。';
  if(sch.kind==='interval'||sch.kind==='once'){
    const due=S.due(sch,r.next_at,now);
    if(!due)return;
    const reason=due.skip?'已错过触发时间，按约定跳过。':due.missed?(sch.missed==='merge'?'已按约定合并错过的计划。':'已跳过先前时刻，仅处理当前计划。'):'计划已到时。';
    register(db,r,s,{slot:'time/'+due.planned,source:sch.kind,...due,reason},now,filter||
      (!S.inside(S.wall(due.planned,sch.tz),sch.window)?'计划时间在允许窗口外。':''));
    if(due.first!==due.planned)A.audit(db,r.scope,'catch-up',r,'scheduler',{from:due.first,through:due.planned,mode:sch.missed},now);
    db.prepare('UPDATE rules SET next_at=? WHERE id=?').run(due.next,r.id);
    r.next_at=due.next;
    return;
  }
  if(sch.kind==='event'){
    const events=db.prepare('SELECT * FROM automation_signals WHERE scope=? AND seq>? AND kind=? AND at<=? ORDER BY seq LIMIT 64')
      .all(r.scope,r.cursor,s.event,now);
    for(const e of events){
      if(e.at>=sch.start)register(db,r,s,{slot:'event/'+e.id,source:e.source,planned:e.at,depth:e.depth+1},now,
        e.depth>=2?'已达到自触发深度上限。':filter);
      r.cursor=e.seq;
    }
    if(events.length)db.prepare('UPDATE rules SET cursor=? WHERE id=?').run(r.cursor,r.id);
    return;
  }
  let edge=r.edge_since,truth=r.truth,generation=r.generation;
  if(Boolean(truth)===ok)edge=null;
  else{
    if(edge===null)edge=now;
    if(now-edge>=s.stableSeconds*1000){
      truth=Number(ok);edge=null;
      if(ok){
        generation++;
        register(db,r,s,{slot:'edge/'+generation,source:sch.kind,planned:now},now);
      }
    }
  }
  if(r.truth!==truth||r.edge_since!==edge)db.prepare('UPDATE rules SET truth=?,edge_since=?,generation=? WHERE id=?')
    .run(truth,edge,generation,r.id);
}
function execute(req,key,ctx,f,s,now){
  const {store,actor}=req,{db}=store,a=s.action;
  if(a.type==='notice'){
    const response=signal.signal(db,key,a.kind,f.id,'automation.report',now,'report/'+f.id,{targets:a.targets,actor});
    if(!response?.pending?.length)reject(409,'NO_NOTICE','投递目标、事件或权限已变化，请重新核对。');
    return {result:{outbox:response.pending,metrics:ctx.metrics},reason:'已加入通知队列，接收状态请看通知记录。'};
  }
  if(a.type==='cycle'||a.type==='device'){
    const call=sub(req,{...a.intent,proof:a.proof,requestId:f.request_id,confirmed:true});
    ensure(!actor.member&&R.scope(actor,a.intent)===key);
    if(a.type==='device'&&!store.remoteJobs?.enabled())reject(403,'DISPATCH_OFF','派工已关闭。');
    if((a.intent.plan?.deadline??a.intent.deadline)<=now)reject(409,'DEADLINE','原计划时限已到。');
    const work=a.type==='cycle'?require('./cycle-model.cjs').start(call,key):require('./node-plans.cjs').enqueue(call,key);
    return {work:work.id,result:{id:work.id,proof:a.proof},reason:a.type==='cycle'?'已启动原计划，保留用户签收。':'已登记原作业，等待设备核对。'};
  }
  const result=a.type==='backup'?E.backup(db,key,ctx,f,now):a.type==='review'?E.review(db,key,ctx):ctx.report;
  journal(db,key,'automation.'+a.type,f.id,actor,{revision:ctx.h.revision,digest:hash(stable(result))},now);
  return {result,reason:a.type==='backup'?'备份已保存且摘要一致。':a.type==='review'?'证据复核已完成。':'已核对主本和任务关系。'};
}
function issue(req,r,s,ctx,p,f,now){
  const {store}=req,{db}=store,key=r.scope;
  const quota=M.budget(db,p,now);
  const running=db.prepare("SELECT count(*) n FROM rule_fires WHERE rule_id=? AND state='running'").get(r.id).n;
  const window=A.windowCheck(p.spec,['cycle','device'].includes(r.action)?'': 'local',now,A.meter(store,'local',now));
  let wait=window.reason||(!S.inside(S.wall(now,s.schedule.tz),s.schedule.window)?'等待规则工作时段':
    !quota.remaining?'今日触发额度已用完':quota.active>=quota.parallel?'项目并发已满':running>=s.parallel?'规则并发已满':'');
  if(!wait&&!E.evaluate(s,ctx).ok){
    settle(db,f,'skipped','执行前条件已改变，未执行。',now);return true;
  }
  if(wait){
    if(s.overlap==='skip'&&wait.endsWith('并发已满')){settle(db,f,'skipped',wait+'，按约定跳过。',now);return true;}
    settle(db,f,'waiting',wait,now);
    state(db,r,'enabled',wait,now);return false;
  }
  L.verify(store,key,req.leadTicket,now);
  db.prepare("UPDATE rule_fires SET started=?,day=? WHERE id=?").run(now,quota.day,f.id);
  db.prepare("UPDATE rules SET issued=issued+1,last_issue=? WHERE id=?").run(now,r.id);
  r.issued++;
  db.exec('SAVEPOINT rule_action');
  try{
    const response=signal.nested(db,f.depth,()=>execute(req,key,ctx,f,s,now));
    settle(db,f,response.work?'running':'done',response.reason,now,response.result,response.work);
    state(db,r,'enabled',response.reason,now);
    db.exec('RELEASE rule_action');
  }catch(e){
    db.exec('ROLLBACK TO rule_action; RELEASE rule_action');
    if(!e.expose)throw e;
    const code=/^[A-Z0-9_]+$/.test(e.code)?e.code:'INVALID';
    const reason='执行条件变化，已停止此规则，请核对后再确认。';
    settle(db,f,'failed',reason,now,{code});
    state(db,r,'invalid',reason,now);
    return false;
  }
  return true;
}
function evaluate(req,r,p,ctx,now){
  const {store}=req,{db}=store,key=r.scope,s=JSON.parse(r.spec),sch=S.normalize(s.schedule);
  const deny=valid(store,p,r,now);
  if(deny)return state(db,r,'invalid',deny,now);
  if(sch.end<=now)return state(db,r,'finished','规则有效期已结束。',now);
  if(now<sch.start)return;
  const check=E.evaluate(s,ctx);
  if(check.invalid)return state(db,r,'invalid',check.invalid,now);
  if(check.stop)return state(db,r,'finished','已满足终止条件。',now);
  if(r.issued>=s.maxRuns)return state(db,r,'finished','达到约定执行次数。',now);
  if(!r.last_check||now-r.last_check>=60000)db.prepare('UPDATE rules SET last_check=? WHERE id=?').run(now,r.id);
  triggers(db,r,s,sch,check.ok,now);
  const rows=db.prepare("SELECT * FROM rule_fires WHERE rule_id=? AND state IN ('waiting','queued') ORDER BY planned,rowid LIMIT 8").all(r.id);
  const actor={owner:p.owner,source:p.source,...r.seat?{member:r.author,scope:key,seat:r.seat}:{}};
  for(const f of rows){
    if(r.issued>=s.maxRuns)break;
    if(!issue({...req,actor},r,s,ctx,p,f,now))break;
  }
  if(r.state!=='enabled')return;
  if(r.issued>=s.maxRuns)return state(db,r,'finished','达到约定执行次数。',now);
  if(['once','interval'].includes(sch.kind)&&r.next_at===null&&
    !db.prepare("SELECT 1 FROM rule_fires WHERE rule_id=? AND state IN ('waiting','queued')").get(r.id))
    state(db,r,'finished','计划内时刻已结束。',now);
}
function create(store,env,manualClock){
  const {db}=store,detach=signal.attach(store);
  store.sensor=require('./device-power.cjs').start(env.JIEPAI_SENSOR==='1');
  let previous=null;
  function pulse(req,now){
    if(!manualClock&&previous!==null&&now>=previous&&now-previous<760)return;
    previous=now;
    const enabled=env.JIEPAI_AUTOMATION!=='0';
    const projects=db.prepare("SELECT scope FROM rules WHERE state='enabled' UNION SELECT scope FROM rule_fires WHERE state='running'").all();
    for(const {scope:key} of projects){
      try{
        store.write(()=>{
          if(!enabled)A.freeze(store,key,'服务已关闭自动化。','system',now);
          reconcile(store,key,now);
          const p=A.get(db,key);
          if(!enabled||A.paused(db,key,p))return;
          const rules=db.prepare(M.select+" WHERE r.scope=? AND r.state='enabled' ORDER BY coalesce(r.last_issue,0),r.created,r.id").all(key);
          if(!rules.length)return;
          const ticket=L.acquire(store,key,now);
          if(!ticket)return;
          let ctx;
          for(const r of rules){
            const error=valid(store,p,r,now);
            if(error){state(db,r,'invalid',error,now);continue;}
            const scheduled=r.next_at;
            if(scheduled>now&&!db.prepare("SELECT 1 FROM rule_fires WHERE rule_id=? AND state IN ('waiting','queued')").get(r.id))continue;
            ctx??=E.snapshot(db,key);
            evaluate({...req,method:'POST',leadTicket:ticket,clock:now},r,p,ctx,now);
          }
          L.verify(store,key,ticket,now);
        });
      }catch(err){
        if(err.code==='LEADER_EPOCH')continue;
        if(err.errcode)throw err;
        store.write(()=>A.freeze(store,key,'调度核对失败，已冻结规则并保留记录。','scheduler',now));
      }
    }
  }
  return {pulse,enabled:env.JIEPAI_AUTOMATION!=='0',close(){detach();store.sensor.close();}};
}
module.exports={create,revoked,register,settle,triggers,valid};
