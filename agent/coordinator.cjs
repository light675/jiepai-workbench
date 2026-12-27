'use strict';
const {randomUUID,randomInt}=require('node:crypto');
const {ensure,choice,reject,integer,uuid}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {roster}=require('./teams.cjs');
const {journal}=require('./journal.cjs');
const windowMs=20000;
const stale=()=>reject(409,'LEADER_EPOCH','调度权已转移或过期，请重新核对在途工作。');
const current=(db,key)=>db.prepare('SELECT * FROM coordinator_leases WHERE scope=?').get(key);
function initialize(store){
  store.boot=randomUUID();
  store.sessions=new Map();
}
function log(db,row,now,context){
  db.prepare(`INSERT INTO coordinator_events(scope,epoch,holder,session_id,line,state,note,at,context)
    VALUES(?,?,?,?,?,?,?,?,?)`).run(row.scope,row.epoch,row.holder,row.session_id,row.line,row.state,row.note,now,stable(context));
  journal(db,row.scope,'coordinator.'+row.state,row.session_id,row.holder,{generation:row.epoch,line:row.line},now);
}
function handover(db,key){
  const previous=db.prepare('SELECT seq FROM project_journal WHERE scope=? ORDER BY seq DESC LIMIT 1').get(key);
  const running=db.prepare("SELECT work,kind FROM capacity_holds WHERE scope=? AND state='held' ORDER BY rowid").all(key);
  const h=require('./hosted.cjs').current(db,key),plan=require('./dependencies.cjs').graph(db,key);
  return {journal:previous?.seq||0,active:running,host:h?.id||null,revision:h?.revision||0,plan:plan.revision};
}
function claim(store,key,{expected,line='primary',session=randomUUID(),explicit=false,note='正常启动'},now=store.testClock??Date.now()){
  const {db,boot}=store;ensure(db.isTransaction);uuid(boot);uuid(session);
  choice(line,['primary','backup']);integer(expected);
  const prev=current(db,key);
  if((prev?.epoch||0)!==expected)stale();
  if(!explicit){
    if(prev?.state==='held'||prev?.state==='active'&&prev.expires>now||prev?.cooldown>now)stale();
    const required=(prev?.failures||0)>=2?'backup':'primary';
    if(line!==required)stale();
  }
  const {team,lead}=roster(db,key);
  const epoch=expected+1;
  const context=handover(db,key);
  db.prepare(`INSERT INTO coordinator_leases VALUES(?,?,?,?,?,?,?,'active',?,?,?,0,?)
    ON CONFLICT(scope) DO UPDATE SET epoch=excluded.epoch,holder=excluded.holder,team_revision=excluded.team_revision,
    session_id=excluded.session_id,boot=excluded.boot,line=excluded.line,state='active',expires=excluded.expires,
    heartbeat=excluded.heartbeat,failures=excluded.failures,cooldown=0,note=excluded.note WHERE epoch=?`)
    .run(key,epoch,lead,team.revision,session,boot,line,now+windowMs,now,explicit?0:prev?.failures||0,note,expected);
  const row=current(db,key);
  if(row.session_id!==session||row.epoch!==epoch)stale();
  log(db,row,now,context);return row;
}
function verify(store,key,ticket,now=store.testClock??Date.now()){
  const row=current(store.db,key);
  if(!ticket||!row||row.epoch!==ticket.epoch||row.boot!==store.boot||ticket.boot!==row.boot||row.session_id!==ticket.session_id||
     row.scope!==ticket.scope||row.state!=='active'||row.expires<=now||row.heartbeat>now+2000)stale();
  const team=roster(store.db,key);
  if(team.lead!==row.holder||row.team_revision!==team.team.revision)stale();
  return row;
}
function heartbeat(store,key,ticket,now=store.testClock??Date.now()){
  const {db}=store;ensure(db.isTransaction);
  const row=verify(store,key,ticket,now);
  if(row.expires-now>windowMs*0.6)return row;
  const updated=db.prepare(`UPDATE coordinator_leases SET heartbeat=?,expires=? WHERE scope=? AND epoch=? AND session_id=?
    AND boot=? AND state='active' AND expires>?`).run(now,now+windowMs,key,row.epoch,row.session_id,store.boot,now);
  if(!updated.changes)stale();
  return current(db,key);
}
function stop(store,key,ticket,reason,now=store.testClock??Date.now(),failure=false,jitter=randomInt(501)){
  const {db}=store;ensure(db.isTransaction);
  const row=current(db,key);
  if(!row||ticket?.epoch!==row.epoch||ticket.session_id!==row.session_id)stale();
  if(failure)verify(store,key,ticket,now);
  const count=failure?row.failures+1:row.failures;
  const wait=failure&&count<4;
  const pause=wait?Math.min(60000,1000*2**(count-1))+jitter:0;
  db.prepare("UPDATE coordinator_leases SET state=?,epoch=epoch+1,expires=?,heartbeat=?,cooldown=?,failures=?,note=? WHERE scope=? AND epoch=?")
    .run(wait?'cooling':'held',now,now,wait?now+pause:0,count,reason,key,row.epoch);
  const value=current(db,key);
  log(db,value,now,handover(db,key));
  return value;
}
// Only the active service owns the SQLite writer lock. On a fresh boot it can fence
// the previous coordinator, while unresolved executor processes stay reserved.
function recover(store,now=Date.now()){
  initialize(store);
  store.write(()=>{
    for(const row of store.db.prepare("SELECT * FROM coordinator_leases WHERE state='active'").all()){
      const r=stop(store,row.scope,row,'主控重开，旧代次失效，先核对在途记录。',now);
      store.db.prepare("UPDATE coordinator_leases SET state='cooling',cooldown=? WHERE scope=? AND epoch=?")
        .run(now+1000,row.scope,r.epoch);
      log(store.db,current(store.db,row.scope),now,handover(store.db,row.scope));
    }
  });
}
function acquire(store,key,now=store.testClock??Date.now()){
  const prev=current(store.db,key);
  if(prev?.state==='held'||prev?.cooldown>now)return null;
  if(prev?.state==='active'&&prev.expires>now){
    const ticket=store.sessions.get(key);
    if(!ticket||prev.boot!==store.boot||ticket.session_id!==prev.session_id)return null;
    const team=roster(store.db,key);
    if(prev.holder!==team.lead||prev.team_revision!==team.team.revision){
      stop(store,key,prev,'团队或总设计师发生变化，需要用户核对。',now);return null;
    }
    return heartbeat(store,key,ticket,now);
  }
  const line=prev?.failures>=2?'backup':'primary';
  const result=claim(store,key,{expected:prev?.epoch||0,line,note:prev?line==='primary'?'优先恢复主调度实例':'主实例重复故障，启用备用实例':'首次获得调度权'},now);
  store.sessions.set(key,result);
  return result;
}
function guard(req,key){
  if(req.leadTicket)verify(req.store,key,req.leadTicket,req.clock??req.store.testClock??Date.now());
}
module.exports={current,claim,heartbeat,stop,verify,recover,initialize,acquire,handover,guard,windowMs};
