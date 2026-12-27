'use strict';
const {randomUUID}=require('node:crypto'),{hash}=require('./database.cjs');
const {ensure,object,integer,choice,uuid,reject,noCredentials}=require('./contracts.cts');
const {owner}=require('./actors.cjs'),R=require('./records.cjs'),H=require('./hosted.cjs');
const {stable}=require('../dist/project-access.js');
const S=require('./schedule.cjs'),W=require('./node-wire.cjs');
const {push}=require('./stream.cjs');
const actions=['inspect','review','backup','notice','cycle','device'];
const delegated=['inspect','review','backup','notice'];
const clock=store=>store.testClock??Date.now();
const by=actor=>typeof actor==='string'?actor:actor?.member||'user';
const draft=()=>({enabled:false,expires:0,tz:'Asia/Shanghai',daily:12,parallel:1,allow:[],delegated:[],window:null,noPaid:null,nodes:[]});
function audit(db,key,kind,subject,who,detail={},at=Date.now()){
  ensure(db.isTransaction);
  const id=randomUUID();
  const seq=db.prepare('INSERT INTO automation_audit(id,scope,rule_id,revision,fire_id,actor,kind,at,data) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(id,key,subject?.rule_id||subject?.id||null,subject?.revision??null,subject?.rule_id?subject.id:null,by(who),kind,at,stable(detail)).lastInsertRowid;
  push(db,key,'automation',id,{seq,kind},at);
}
function get(db,key){
  const p=db.prepare('SELECT * FROM automation_policies WHERE scope=? ORDER BY revision DESC LIMIT 1').get(key);
  if(!p)return {scope:key,revision:0,enabled:0,spec:draft()};
  if(hash(p.policy)!==p.digest)reject(409,'POLICY_CHANGED','自动化授权摘要不符，已停止派发。');
  return {...p,spec:JSON.parse(p.policy)};
}
const publicInfo=p=>({revision:p.revision,updated:p.updated||null,hostId:p.host_id||null,spec:p.spec});
function meter(store,id,now=clock(store)){
  if(id==='local')return {live:true,...(store.sensor?.read()||require('./device-power.cjs').unknown())};
  const c=store.network?.clients.get(id),online=!!(c?.metrics&&c.at>now-store.network.lifetime);
  return {live:online,...(online&&c.metrics.power||require('./device-power.cjs').unknown())};
}
function resources(store,key,actor){
  const list=[{id:'local',name:'主控本机',...meter(store,'local')}];
  if(store.network){
    const rows=store.db.prepare("SELECT * FROM devices WHERE owner=? AND source=? AND status='paired'").all(actor.owner,actor.source);
    for(const n of rows)if(require('./nodes.cjs').access(store.db,key,n).active)list.push({id:n.id,name:n.name,...meter(store,n.id)});
  }
  return list;
}
function normalize(req,key,raw){
  object(raw,Object.keys(draft()));noCredentials(raw);
  const {actor,store}=req,now=clock(store);
  ensure(typeof raw.enabled==='boolean');
  const list=resources(store,key,actor);
  S.wall(now,raw.tz);
  const p={...draft(),enabled:raw.enabled,tz:raw.tz,
    expires:integer(raw.expires,raw.enabled?now+1000:0,now+366*S.day),daily:integer(raw.daily,1,1440),parallel:integer(raw.parallel,1,12),
    window:raw.window?S.period(raw.window):null,noPaid:raw.noPaid?S.period(raw.noPaid):null};
  p.allow=W.list(raw.allow,k=>choice(k,actions));
  p.delegated=W.list(raw.delegated,k=>choice(choice(k,delegated),p.allow));
  if(p.enabled)ensure(p.allow.length,'请选择至少一项已授权动作。');
  p.nodes=W.list(raw.nodes,r=>{
    object(r,['id','window','noPaid','ac','minBattery','busyLimit','base','idleLimit']);
    const current=list.find(x=>x.id===r.id);
    ensure(current,'设备需要在本项目授权。');
    const base=integer(r.base,1,12),busyLimit=integer(r.busyLimit,0,base),idleLimit=integer(r.idleLimit,base,12);
    ensure(typeof r.ac==='boolean');
    const minBattery=integer(r.minBattery,0,100);
    if(p.enabled&&r.ac)ensure(current.ac!==null,'暂时没有可信的外接电源读数。');
    if(p.enabled&&minBattery)ensure(current.battery!==null,'暂时没有可信的电池电量。');
    if(p.enabled&&(idleLimit!==base||busyLimit!==base))ensure(current.idle!==null,'暂时没有可信的用户活动读数。');
    return {id:r.id,base,busyLimit,idleLimit,ac:r.ac,minBattery,window:r.window?S.period(r.window):null,noPaid:r.noPaid?S.period(r.noPaid):null};
  });
  return p;
}
function paused(db,key,actor){
  return R.controlMode(db,key)!=='open'||!!db.prepare("SELECT 1 FROM project_guards WHERE owner=? AND source=? AND mode='stopped'").get(actor.owner,actor.source);
}
function freeze(store,key,reason,actor='system',at=clock(store)){
  const {db}=store;
  const affected=db.prepare("SELECT * FROM rules WHERE scope=? AND state='enabled'").all(key);
  for(const r of affected){
    db.prepare("UPDATE rules SET state='disabled',reason=?,next_at=NULL,changed=? WHERE id=?").run(reason,at,r.id);
    audit(db,key,'disabled',r,actor,{reason},at);
  }
  db.prepare("UPDATE rules SET state='disabled',reason=?,changed=? WHERE scope=? AND state='finished' AND id IN (SELECT rule_id FROM rule_fires WHERE scope=? AND state='running')")
    .run(reason,at,key,key);
  db.prepare("UPDATE rule_fires SET state='cancelled',reason=?,ended=?,changed=? WHERE scope=? AND state IN ('queued','waiting')")
    .run(reason,at,at,key);
}
function change(req,key){
  const {body:b,actor,store}=req,{db}=store;
  owner(actor);object(b,[...R.names,'hostId','spec','expectedRevision','confirmed']);ensure(b.confirmed===true);
  return store.write(()=>{
    const prev=get(db,key),h=H.current(db,key),now=clock(store);
    if(prev.revision!==integer(b.expectedRevision))reject(409,'POLICY_CHANGED','自动化授权已更新，请重新预览。');
    const stop=b.spec?.enabled===false;
    if(stop)object(b.spec,['enabled']);
    const p=stop?{...prev.spec,enabled:false}:normalize(req,key,b.spec);
    if(p.enabled&&!store.automation?.enabled)reject(403,'AUTOMATION_OFF','服务已停用自动化。');
    const host=stop?prev.host_id:h?.id;
    if(!host||host!==uuid(b.hostId)||!stop&&h.status!=='active')reject(409,'HOST_STATE','只有已托管的项目才能设置后台规则。');
    if(p.enabled&&paused(db,key,actor))reject(409,'PAUSED','当前已暂停或停止。');
    const value=stable(p),revision=prev.revision+1;
    db.prepare('INSERT INTO automation_policies VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(key,revision,actor.owner,actor.source,b.instance,b.generation,b.projectId,host,'user',now,+p.enabled,p.expires,value,hash(value));
    freeze(store,key,p.enabled?'授权范围已更新，请重新确认规则。':'项目自动化已关闭。',actor,now);
    audit(db,key,'policy',null,actor,{revision,host,enabled:p.enabled,digest:hash(value)},now);
    return publicInfo(get(db,key));
  });
}
function usable(store,key,actor,now=clock(store)){
  if(!store.automation?.enabled)reject(403,'AUTOMATION_OFF','服务已停用自动化。');
  const {db}=store,p=get(db,key),h=H.current(db,key);
  if(!p.enabled||!p.spec.enabled||p.expires<=now||p.owner!==actor.owner||p.source!==actor.source||p.host_id!==h?.id||h.status!=='active')
    reject(409,'NO_AUTOMATION','请先确认项目托管和有效的自动化授权。');
  if(paused(db,key,actor))reject(409,'PAUSED','派发已暂停或停止。');
  return p;
}
function windowCheck(p,id,now,power,paid=false){
  const s=S.wall(now,p.tz),node=p.nodes.find(x=>x.id===id);
  if(!S.inside(s,p.window))return {reason:'等待项目工作时段'};
  if(paid&&(p.noPaid&&S.inside(s,p.noPaid)||node?.noPaid&&S.inside(s,node.noPaid)))return {reason:'当前禁止付费调用'};
  if(!node)return {limit:null};
  if(!S.inside(s,node.window))return {reason:'等待设备工作时段'};
  if(node.ac&&power?.ac!==true)return {reason:'等待外接电源或有效读数'};
  if(node.minBattery&&(power?.battery==null||power.battery<node.minBattery))return {reason:'电量不足或无法核对'};
  if((node.idleLimit!==node.base||node.busyLimit!==node.base)&&power?.idle==null)return {reason:'用户活动状态未知，保留等待'};
  const limit=power?.idle===true?node.idleLimit:power?.idle===false?node.busyLimit:node.base;
  return {limit,reason:limit?'':'用户正在使用设备，已暂停新增调用'};
}
function capacity(store,key,job,now){
  if(!store.automation)return '';
  const db=store.db,p=get(db,key);
  if(!p.enabled||p.expires<=now||H.current(db,key)?.id!==p.host_id)return '';
  const id=job.local?'local':job.node;
  const state=windowCheck(p.spec,id,now,meter(store,id,now),job.terms==='paid');
  if(state.reason)return state.reason;
  if(state.limit){
    const count=db.prepare("SELECT count(*) n FROM capacity_holds WHERE scope=? AND state='held' AND "+(job.local?
      "json_extract(proof,'$.local')=1":"node=?")).get(key,...job.local?[]:[id]).n;
    if(count>=state.limit)return '设备工作时段并发已满';
  }
  return '';
}
module.exports={actions,delegated,clock,by,audit,draft,get,publicInfo,meter,resources,normalize,paused,freeze,change,usable,windowCheck,capacity};
