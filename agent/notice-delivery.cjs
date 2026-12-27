'use strict';
const {randomInt}=require('node:crypto');
const {hash}=require('./database.cjs');
const {ensure,object,reject}=require('./contracts.cts');
const A=require('./automation-policy.cjs'),R=require('./records.cjs'),S=require('./schedule.cjs');
const N=require('./notice-routes.cjs'),O=require('./notice-outbox.cjs'),C=require('./notice-content.cjs');
const {owner}=require('./actors.cjs');
const maximum=3;
const unknown='接收结果未知，请核对回执，系统不会自动重发。';
function mark(db,t,row,status,reason,now,next=null,receipt=null){
  const observed=receipt?.at||null;
  // Preserve a verifiable fingerprint instead of saving arbitrary remote response text.
  const evidence=receipt?(row.transport==='simulation'?receipt.receiptId:'ref-'+hash(receipt.receiptId)):null;
  const result=db.prepare(`UPDATE notice_outbox SET status=?,reason=?,next_at=?,changed=?,receipt=?,observed=? WHERE id=? AND status=?`)
    .run(status,reason,next,now,evidence,observed,row.id,row.status);
  if(result.changes)N.log(db,O.actorOf(t,'delivery'),row.scope,status,{reason,next,attempt:row.attempts,receipt:evidence,observed,
    ...(row.transport==='oracle'&&receipt?.proof?{proof:receipt.proof}:{})},t.id,row.id,now);
}
function reset(store){
  const {db}=store;
  store.write(()=>{
    const pending=db.prepare("SELECT * FROM notice_outbox WHERE status='sending'").all();
    for(const row of pending)mark(db,N.target(db,row.scope,row.target),row,'unknown',unknown,A.clock(store));
  });
}
function ready(store,row,now){
  const {db}=store,t=N.target(db,row.scope,row.target);
  if(!t||row.revision!==t.revision||!N.usable(store,t,now)||t.purpose!==row.purpose||t.config.transport!==row.transport||
    hash(row.envelope)!==row.digest||row.delivery_key!==C.digest([row.target,row.scope,row.event_id]))return null;
  if(t.purpose==='project'&&!t.config.events.includes(row.kind))return null;
  if(row.seat){
    const seat=db.prepare('SELECT * FROM seat_grants WHERE scope=? AND id=? AND revoked_at IS NULL').get(row.scope,row.seat);
    if(!seat||seat.owner!==t.owner||seat.member!==row.actor||seat.deadline<=Math.max(now,Date.now())||
      seat.revision!==require('./teams.cjs').state(db,t.scope).revision||!require('./actors.cjs').canLead(db,t.scope,{member:row.actor}))return null;
  }
  if(row.event_id.startsWith('report/')){
    const fire=db.prepare('SELECT * FROM rule_fires WHERE scope=? AND id=?').get(row.scope,row.event_id.slice(7));
    if(!fire)return null;
    const r=require('./rule-model.cjs').current(db,row.scope,fire.rule_id);
    if(!r||!['enabled','finished'].includes(r.state)||r.revision!==fire.revision||
      require('./rule-scheduler.cjs').valid(store,A.get(db,row.scope),r,now))return null;
  }
  return t;
}
function reserve(store,id,now){
  const {db}=store;
  return store.write(()=>{
    const row=db.prepare("SELECT * FROM notice_outbox WHERE id=? AND status IN ('queued','retry') AND next_at<=?").get(id,now);
    if(!row)return;
    const t=ready(store,row,now);
    if(!t)return mark(db,N.target(db,row.scope,row.target),row,'frozen','路由已改变、授权失效或内容核对失败。',now);
    if(A.paused(db,t.scope,t))return mark(db,t,row,'frozen','项目已暂停或停止。',now);
    const p=t.config,budget=O.remaining(db,t,now);
    const delay=C.quiet(p,now);
    if(delay)return mark(db,t,row,row.status,'等待静默时段结束。',now,delay);
    if(!budget.remaining&&!row.sent_day)return mark(db,t,row,row.status,'当日投递次数用尽。',now,C.nextDaily(now,p.tz,'00:00'));
    if(row.sent_day&&row.sent_day!==budget.day)return mark(db,t,row,'frozen','重试跨越预算日，请手动复核。',now);
    const c=N.connection(db,t,p.transport);
    const message=C.validate(JSON.parse(row.envelope),t);
    if(row.transport==='oracle'&&(message.title.length+message.summary.length)>store.oracle.maximumCharacters)
      return mark(db,t,row,'failed','超过已核实的长度上限，未发送。',now);
    db.prepare(`UPDATE notice_outbox SET status='sending',attempts=attempts+1,sent_day=?,started=coalesce(started,?),
      changed=?,reason='正在核对投递回执。',next_at=NULL WHERE id=?`).run(budget.day,now,now,row.id);
    N.log(db,O.actorOf(t,'delivery'),t.scope,'sending',{attempt:row.attempts+1},t.id,row.id,now);
    return {id:row.id,scope:row.scope,attempt:row.attempts+1,transport:row.transport,mode:c.config.mode,
      payload:{requestId:row.delivery_key,digest:row.digest,message}};
  });
}
function finish(store,job,reply,lookup=false){
  const {db}=store,now=A.clock(store);
  return store.write(()=>{
    const row=O.row(db,job.scope,job.id);
    if(!row||row.attempts!==job.attempt||row.status!==(lookup?'unknown':'sending'))return {status:row?.status||'unavailable'};
    const t=N.target(db,row.scope,row.target);
    let status='unknown',reason=unknown,next=null,receipt=null;
    if(reply?.state==='accepted'&&reply.digest===row.digest&&Number.isSafeInteger(reply.at)&&reply.at>0&&
       typeof reply.receiptId==='string'&&reply.receiptId.trim()&&reply.receiptId.length<=512&&
       (job.transport!=='simulation'||/^sim-[0-9a-f-]{36}$/.test(reply.receiptId))){
      status=job.transport==='simulation'?'simulated':'accepted';
      reason=status==='simulated'?'模拟端已接收，未发送到 QQ。':'Bot 已接收。';
      receipt=reply;
    }else if(!lookup&&reply?.state==='not-accepted'&&['unavailable','rate','refused'].includes(reply.reason)){
      const backoff=Math.max(1000*2**(row.attempts-1)+randomInt(701),
        Number.isSafeInteger(reply.after)&&reply.after>0?reply.after:0);
      if(reply.retryable===true&&row.attempts<maximum&&now+backoff<t.expires&&N.usable(store,t,now)){
        status='retry';reason='已确认未被接收，等待有限重试。';next=now+backoff;
      }else{
        status='failed';reason='已确认未投递，已停止自动重试。';
      }
    }
    mark(db,t,row,status,reason,now,next,receipt);
    return {status,reason};
  });
}
function create(store){
  const {db}=store,sim=require('./notice-simulator.cjs').create(store);
  const running=new Map();
  let closed=false;
  reset(store);
  async function perform(job,lookup=false){
    const controller=new AbortController();
    const adapter=job.transport==='simulation'?sim:store.oracle;
    const timeout=job.transport==='simulation'?1200:26000;
    let timer;
    running.set(job.id,controller);
    try{
      const outcome=await Promise.race([
        new Promise(resolve=>{
          timer=setTimeout(()=>controller.abort(),timeout);
          controller.signal.addEventListener('abort',()=>resolve({state:'unknown'}),{once:true});
        }),
        Promise.resolve().then(()=>{
          if(closed||controller.signal.aborted)return {state:'unknown'};
          const current=O.row(db,job.scope,job.id),t=current&&ready(store,current,A.clock(store));
          if(!t||A.paused(db,t.scope,t)||current.status!==(lookup?'unknown':'sending'))return {state:'unknown'};
          if(lookup)return adapter.reconcile?.({requestId:job.payload.requestId,digest:job.payload.digest},controller.signal);
          const payload=job.transport==='simulation'?{...job.payload,mode:job.mode,attempt:job.attempt}:job.payload;
          return adapter.deliver(payload,controller.signal);
        }).catch(()=>({state:'unknown'}))
      ]);
      if(!closed)return finish(store,job,outcome,lookup);
      return {status:'unknown'};
    }finally{clearTimeout(timer);running.delete(job.id);}
  }
  function pulse(now){
    if(closed||running.size>=4)return;
    const rows=db.prepare("SELECT id FROM notice_outbox WHERE status IN ('queued','retry') AND next_at<=? ORDER BY next_at,created,rowid LIMIT 24").all(now);
    for(const row of rows){
      if(running.size>=4)break;
      if(running.has(row.id))continue;
      let job;
      try{job=reserve(store,row.id,now);}catch(e){
        if(e.errcode)throw e;
        store.write(()=>{
          const bad=db.prepare("SELECT * FROM notice_outbox WHERE id=?").get(row.id);
          const t=db.prepare('SELECT * FROM notice_targets WHERE id=?').get(bad.target);
          mark(db,t,bad,'frozen','消息校验失败，请核对配置。',now);
        });continue;
      }
      if(job)perform(job).catch(()=>{
        // A storage failure must not trigger a second network attempt. Startup recovery classifies sending as unknown.
        if(!closed)try{finish(store,job,{state:'unknown'});}catch{}
      });
    }
  }
  async function reconcile(req,key){
    const {actor,body:b}=req;
    owner(actor);object(b,[...R.names,'id','confirmed']);ensure(b.confirmed===true);
    const r=O.row(db,key,b.id),t=r&&ready(store,r,A.clock(store));
    if(!r||r.status!=='unknown'||!t||running.has(r.id)||running.size>=4||A.paused(db,key,actor))N.blocked();
    if(r.transport==='oracle'&&!store.oracle?.reconcile)reject(409,'RECEIPT_UNAVAILABLE','当前契约没有获准的回执查询能力。');
    store.write(()=>N.log(db,actor,key,'reconcile',{},t.id,r.id,A.clock(store)));
    return perform({scope:key,id:r.id,attempt:r.attempts,transport:r.transport,payload:{requestId:r.delivery_key,digest:r.digest}},true);
  }
  return {pulse,reconcile,close(){closed=true;for(const c of running.values())c.abort();sim.close();}};
}
module.exports={create,ready,reset,finish,maximum};
