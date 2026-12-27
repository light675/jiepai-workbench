'use strict';
const {owner,project,requireLead}=require('./actors.cjs');
const {ensure,object,reject}=require('./contracts.cts');
const R=require('./records.cjs'),A=require('./automation-policy.cjs'),C=require('./notice-content.cjs');
const N=require('./notice-routes.cjs'),O=require('./notice-outbox.cjs'),D=require('./notice-delivery.cjs');
const K=require('./notice-contract.cts');
function summary(req,key){
  const {store,actor}=req,{db}=store,now=A.clock(store);
  requireLead(db,key,actor);
  const items=N.targets(db,key).filter(t=>!actor.member||t.config.delegate&&N.usable(store,t,now,actor)).map(t=>({
    id:t.id,revision:t.revision,spec:{...t.config,enabled:!!t.enabled},connectionRevision:t.connection_revision,
    budget:O.remaining(db,t,now),active:N.usable(store,t,now,actor),nextProgress:t.next_progress,nextDaily:t.next_daily
  }));
  if(actor.member)return {items,kinds:['custom'],now};
  const connections=N.transports.map(transport=>{
    const c=N.connection(db,actor,transport);
    const count=c?db.prepare('SELECT count(*) n FROM notice_targets WHERE channel=? AND enabled=1').get(c.id).n:0;
    const {authorityDigest,...config}=c?.config||{enabled:false};
    return {transport,revision:c?.revision||0,targets:count,config,...N.status(store,c||{transport,config:{}},now)};
  });
  const rows=db.prepare(`SELECT id,target,revision,kind,created,actor,transport,purpose,original,envelope,digest,status,
    reason,attempts,next_at AS nextAt,started,changed,receipt,observed FROM notice_outbox WHERE scope=? ORDER BY rowid DESC LIMIT 160`)
    .all(key).map(({envelope,...r})=>({...r,content:C.digest(JSON.parse(envelope))===r.digest?JSON.parse(envelope):null}));
  const counts=Object.fromEntries(db.prepare('SELECT status,count(*) n FROM notice_outbox WHERE scope=? GROUP BY status').all(key).map(r=>[r.status,r.n]));
  const audit=db.prepare(`SELECT seq,target,outbox,at,actor,operation,data FROM notice_log
    WHERE owner=? AND source=? AND (scope=? OR scope IS NULL) ORDER BY seq DESC LIMIT 120`).all(actor.owner,actor.source,key)
    .map(r=>({...r,data:JSON.parse(r.data)}));
  return {enabled:store.notices.enabled,items,connections,kinds:C.kinds,labels:C.labels,templates:C.templates,
    simulations:require('./notice-simulator.cjs').modes,outbox:rows,counts,audit,now,unverified:store.oracle?.status()?null:K.unavailable,paused:A.paused(db,key,actor)};
}
function create(store,env){
  const {db}=store,driver=D.create(store),enabled=env.JIEPAI_NOTICES!=='0';
  const freeze=(key,reason)=>N.suspend(store,key,reason);
  const freezeAll=reason=>{
    for(const {scope} of db.prepare("SELECT DISTINCT scope FROM notice_targets WHERE enabled=1").all())freeze(scope,reason);
  };
  if(!enabled)store.write(()=>freezeAll('服务已关闭通知投递，需核对后重新启用。'));
  let last;
  function pulse(now,manual){
    if(!enabled||!manual&&last!=null&&now>=last&&now-last<450)return;
    last=now;
    O.timers(store,now);driver.pulse(now);
  }
  function route(req,path){
    const {actor,body:b}=req,{key}=project(req);
    if(req.method==='GET'&&path==='/notifications')return summary(req,key);
    if(req.method==='POST'){
      if(path==='/notifications/connection')return N.configure(req,key);
      if(path==='/notifications/route')return N.save(req,key);
      if(path==='/notifications/check')return N.check(req);
      if(path==='/notifications/preview')return O.preview(req,key);
      if(path==='/notifications/submit')return O.submit(req,key);
      if(path==='/notifications/reconcile')return driver.reconcile(req,key);
      if(path==='/notifications/freeze'){
        owner(actor);object(b,[...R.names,'confirmed']);ensure(b.confirmed===true);
        return store.write(()=>{freeze(key,'用户已停止项目通知。');return {frozen:true};});
      }
    }
    reject(404,'NOTICES','找不到此通知操作。');
  }
  return {enabled,pulse,route,freeze,freezeAll,capture:(e,options)=>O.capture(store,e,options),
    permitted:(key,kind,actor)=>O.permitted(store,key,kind,actor),close:driver.close};
}
module.exports={create,summary};
