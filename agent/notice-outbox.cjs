'use strict';
const {randomUUID}=require('node:crypto'),{hash}=require('./database.cjs'),{stable}=require('../dist/project-access.js');
const {object,ensure,reject,choice,uuid,integer,string,noCredentials}=require('./contracts.cts');
const R=require('./records.cjs'),N=require('./notice-routes.cjs'),C=require('./notice-content.cjs');
const A=require('./automation-policy.cjs'),S=require('./schedule.cjs'),signals=require('./project-signals.cjs');
const {owner,requireLead}=require('./actors.cjs');
const snapshot=t=>({id:t.id,revision:t.revision,channel:t.channel,connection:t.connection_revision,destination:t.destination,transport:t.config.transport});
const row=(db,key,id)=>db.prepare('SELECT * FROM notice_outbox WHERE scope=? AND id=?').get(key,uuid(id));
const sendingFields=[...R.names,'target','revision','kind','text','intent','original'];
const actorOf=(t,name)=>({owner:t.owner,source:t.source,member:name});
function permitted(store,key,kind,actor){
  return N.targets(store.db,key).filter(t=>t.purpose==='project'&&t.config.events.includes(kind)&&N.usable(store,t,A.clock(store),actor)).map(snapshot);
}
function remaining(db,t,now){
  const day=S.wall(now,t.config.tz).slice(0,10);
  const {n}=db.prepare('SELECT count(*) n FROM notice_outbox WHERE target=? AND sent_day=? AND started IS NOT NULL').get(t.id,day);
  return {day,remaining:Math.max(0,t.config.limit-n),limit:t.config.limit};
}
function capture(store,e,options={}){
  const {db}=store,now=A.clock(store),pending=[];
  if(!C.kinds.includes(e.kind))return pending;
  const selected=options.targets;
  const targets=N.targets(db,e.scope);
  for(const t of targets){
    const p=t.config;
    if(!N.usable(store,t,now,options.actor))continue;
    if(selected&&!selected.some(s=>s.id===t.id&&s.revision===t.revision&&s.connection===t.connection_revision&&s.channel===t.channel))continue;
    if(t.purpose==='test'?!options.test:options.test||!p.events.includes(e.kind))continue;
    if(options.test&&!selected)continue;
    const content=options.content||C.message(db,e.scope,t,e.kind);
    const body=C.validate(C.envelope(e,t,content),t),encoded=stable(body);
    const fingerprint=C.digest([e.kind,content,t.id]),id=randomUUID(),deliveryKey=C.digest([t.id,e.scope,e.id]);
    const duplicate=!options.manual&&p.dedupSeconds>0&&db.prepare(`SELECT 1 FROM notice_outbox WHERE scope=? AND target=? AND revision=?
      AND fingerprint=? AND created>=? AND status NOT IN ('frozen','suppressed','failed') LIMIT 1`)
      .get(e.scope,t.id,t.revision,fingerprint,now-p.dedupSeconds*1000);
    const quiet=C.quiet(p,now),paused=A.paused(db,t.scope,t);
    const state=duplicate?'suppressed':paused?'frozen':'queued';
    const reason=duplicate?'相同摘要在去重期内。':paused?'项目已暂停或停止。':quiet?'等待静默时段结束。':'已登记，等待投递。';
    const actor=A.by(options.actor||'scheduler'),next=state!=='queued'?null:quiet||now;
    const result=db.prepare(`INSERT INTO notice_outbox(id,scope,target,revision,event_id,kind,created,actor,seat,transport,purpose,delivery_key,original,
      envelope,digest,fingerprint,status,reason,next_at,changed) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(scope,event_id,target) DO NOTHING`)
      .run(id,e.scope,t.id,t.revision,e.id,e.kind,now,actor,options.actor?.seat||null,p.transport,t.purpose,deliveryKey,options.original||null,
        encoded,hash(encoded),fingerprint,state,reason,next,now);
    if(result.changes){
      pending.push(id);
      N.log(db,actorOf(t,actor),e.scope,state,{kind:e.kind,digest:hash(encoded),next,original:options.original||null},t.id,id,now);
    }
  }
  if(selected&&pending.length!==selected.length)N.blocked();
  return pending;
}
function preview(req,key,save=false){
  const {body:b,store,actor}=req,{db}=store,now=A.clock(store);
  object(b,save?[...sendingFields,'proof','confirmed','requestId','acknowledgeRisk']:sendingFields);noCredentials(b);
  const intent=choice(b.intent,['test','send','resend']),test=intent==='test';
  requireLead(db,key,actor);
  const t=N.target(db,key,b.target);
  if(!t||!N.usable(store,t,now,actor)||integer(b.revision,1)!==t.revision)N.blocked();
  if(A.paused(db,key,actor))reject(409,'PAUSED','暂停期间禁止发送。');
  const kind=choice(b.kind,C.kinds),p=t.config;
  if(actor.member&&(!p.delegate||intent!=='send'||kind!=='custom'))reject(403,'DELEGATE','席位仅可发送用户允许的自定义消息。');
  let content,uncertain=false;
  if(intent==='resend'){
    owner(actor);
    const prior=row(db,key,b.original);
    if(!prior||prior.target!==t.id||prior.transport!==p.transport||!['unknown','failed','frozen'].includes(prior.status)||
      prior.purpose!==t.purpose||prior.kind!==kind||hash(prior.envelope)!==prior.digest||b.text||
      db.prepare("SELECT id FROM notice_outbox WHERE original=?").get(prior.id))N.blocked();
    const original=C.validate(JSON.parse(prior.envelope),t);
    content={title:original.title,summary:original.summary};uncertain=prior.status==='unknown';
  }else{
    ensure(!b.original&&(test?t.purpose==='test'&&kind==='custom'&&!b.text:t.purpose==='project'));
    ensure(test||kind==='custom'&&string(b.text,160)||kind!=='custom'&&!b.text,'请为自定义消息填写简短说明。');
    content=C.message(db,key,t,kind,b.text||'',test);
  }
  if(t.purpose==='project'&&!p.events.includes(kind))N.blocked();
  const quiet=C.quiet(p,now),budget=remaining(db,t,now);
  const proof=C.digest([key,actor.seat||'user',intent,snapshot(t),kind,b.original||null,content,uncertain]);
  const rendered=p.transport==='oracle'?require('./oracle-bot.cjs').render({...content,targetRef:t.destination,kind},t.purpose):null;
  return {proof,kind,intent,uncertain,target:snapshot(t),purpose:t.purpose,content,rendered,quiet,budget,expires:p.expires,sent:false};
}
function submit(req,key){
  const {store,actor,body:b}=req,{db}=store,now=A.clock(store);
  const id=uuid(b.requestId),digest=C.digest([actor.seat||'user',b]);
  requireLead(db,key,actor);
  return store.write(()=>{
    const previous=db.prepare('SELECT * FROM notice_requests WHERE scope=? AND id=?').get(key,id);
    if(previous){
      if(previous.digest!==digest)reject(409,'REQUEST_REUSED','请勿复用其他请求编号。');
      return {id:previous.outbox,replay:true};
    }
    const v=preview(req,key,true);
    if(b.proof!==v.proof)N.blocked();
    ensure(b.confirmed===true&&(!v.uncertain||b.acknowledgeRisk===true),'请核对目标和可能的重复投递风险。');
    const response=signals.signal(db,key,v.kind,v.target.id,'notice.'+b.intent,now,'manual/'+id,
      {targets:[v.target],content:v.content,manual:true,test:v.purpose==='test',actor,original:b.original||null,depth:2});
    if(!response?.pending?.length)N.blocked();
    const [outbox]=response.pending;
    db.prepare('INSERT INTO notice_requests VALUES(?,?,?,?,?,?)').run(id,key,A.by(actor),now,digest,outbox);
    return {id:outbox,replay:false};
  });
}
function timers(store,now){
  const {db}=store;
  const targets=db.prepare(`SELECT id,scope FROM notice_targets WHERE enabled=1 AND
    (next_progress<=? OR next_daily<=?) ORDER BY changed LIMIT 120`).all(now,now);
  for(const r of targets)store.write(()=>{
    const t=N.target(db,r.scope,r.id),p=t.config;
    if(t.expires<=now){
      N.hold(store,actorOf(t,'scheduler'),t.scope,'通知授权已到期。',t.id,now);
      db.prepare('UPDATE notice_targets SET enabled=0,next_progress=NULL,next_daily=NULL,changed=? WHERE id=?').run(now,t.id);
      return;
    }
    const enabled=N.usable(store,t,now)&&!A.paused(db,t.scope,t);
    let progress=t.next_progress,daily=t.next_daily;
    for(const [kind,time] of [['progress',progress],['daily',daily]]){
      if(!time||time>now)continue;
      const next=kind==='progress'?time+(Math.floor((now-time)/(p.minutes*S.minute))+1)*p.minutes*S.minute:C.nextDaily(now,p.tz,p.dailyAt);
      if(kind==='progress')progress=next;else daily=next;
      if(enabled)signals.signal(db,t.scope,kind,t.id,'notice.timer',now,'timer/'+t.id+'/'+t.revision+'/'+kind+'/'+time,{targets:[snapshot(t)]});
      else N.log(db,actorOf(t,'scheduler'),t.scope,'skipped',{kind,time},t.id,null,now);
    }
    db.prepare('UPDATE notice_targets SET next_progress=?,next_daily=?,changed=? WHERE id=?').run(progress,daily,now,t.id);
  });
}
module.exports={actorOf,snapshot,row,permitted,remaining,capture,preview,submit,timers};
