'use strict';
const {randomUUID}=require('node:crypto'),{hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const {ensure,choice,integer,object,string,uuid,reject,noCredentials}=require('./contracts.cts');
const A=require('./automation-policy.cjs'),R=require('./records.cjs'),S=require('./schedule.cjs'),C=require('./notice-content.cjs');
const {owner}=require('./actors.cjs'),K=require('./notice-contract.cts'),{push}=require('./stream.cjs'),{modes}=require('./notice-simulator.cjs');
const {list}=require('./node-wire.cjs');
const transports=['simulation','oracle'];
const blocked=()=>reject(409,'NOTIFICATION_CHANGED','目标、授权或通知配置已变化，请重新核对。');
function log(db,who,key,operation,detail={},target=null,outbox=null,at=Date.now()){
  ensure(db.isTransaction);
  const id=randomUUID(),record=db.prepare('INSERT INTO notice_log(id,owner,source,scope,target,outbox,at,actor,operation,data) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(id,who.owner,who.source,key,target,outbox,at,who.member||'user',operation,stable(detail));
  if(key)push(db,key,'notification',id,{seq:record.lastInsertRowid,operation},at);
}
function decode(r){
  if(!r)return null;
  if(hash(r.spec)!==r.digest)blocked();
  return {...r,config:JSON.parse(r.spec)};
}
function connection(db,actor,transport){
  return decode(db.prepare('SELECT * FROM notice_connections WHERE owner=? AND source=? AND transport=? ORDER BY revision DESC LIMIT 1')
    .get(actor.owner,actor.source,choice(transport,transports)));
}
function status(store,c,now=A.clock(store)){
  const actual=c?.transport==='oracle';
  const setup=actual?store.oracle?.status():null;
  const available=actual?!!setup&&K.ready(store.oracle,c.config,Math.max(Date.now(),now)):true;
  const note=setup?(!setup.remaining?'本次通知许可次数已用完。':
    available?'已绑定甲骨文 DSH QQBot。可以只读检查当前连接。':'已载入独立许可，请先绑定本账号并重新核实授权。'):K.unavailable;
  return {connected:!!(c?.enabled&&available&&store.notices?.enabled),available,
    mode:actual?'oracle':'simulation',note:actual?note:'本机隔离演练，未连接 QQ。',
    ...(setup?{setup}:{}),missing:actual&&!setup?K.missing:[]};
}
const select=`SELECT t.*,r.spec,r.digest,r.connection_revision,r.expires FROM notice_targets t
  JOIN notice_routes r ON t.id=r.target AND t.revision=r.revision AND t.scope=r.scope`;
const target=(db,key,id)=>decode(db.prepare(select+' WHERE t.scope=? AND t.id=?').get(key,uuid(id)));
const targets=(db,key)=>db.prepare(select+' WHERE t.scope=? ORDER BY t.rowid').all(key).map(decode);
function usable(store,t,now=A.clock(store),ownerInfo=null){
  if(!t?.enabled||!t.config.enabled||t.expires<=now||!store.notices?.enabled)return false;
  if(ownerInfo&&(ownerInfo.owner!==t.owner||ownerInfo.source!==t.source))return false;
  const c=connection(store.db,t,t.config.transport);
  if(!c||c.id!==t.channel||t.connection_revision!==c.revision||!status(store,c,now).connected)return false;
  if(c.transport==='oracle'&&(!store.oracle.status()?.remaining||store.oracle.targets.get(t.destination)!==t.purpose))return false;
  return true;
}
function hold(store,who,key,reason,id=null,now=A.clock(store)){
  const {db}=store;
  const rows=db.prepare("SELECT id,target,status FROM notice_outbox WHERE scope=? AND status IN ('queued','retry','sending')"+(id?' AND target=?':'')).all(key,...id?[id]:[]);
  for(const row of rows){
    const state=row.status==='sending'?'unknown':'frozen';
    db.prepare('UPDATE notice_outbox SET status=?,reason=?,next_at=NULL,changed=? WHERE id=?').run(state,reason,now,row.id);
    log(db,who,key,state,{reason},row.target,row.id,now);
  }
}
function suspend(store,key,reason){
  const {db}=store,now=A.clock(store);
  const items=db.prepare('SELECT * FROM notice_targets WHERE scope=? AND enabled=1').all(key);
  for(const t of items){
    hold(store,{...t,member:'system'},key,reason,t.id,now);
    db.prepare('UPDATE notice_targets SET enabled=0,next_progress=NULL,next_daily=NULL,changed=? WHERE id=?').run(now,t.id);
    log(db,{...t,member:'system'},key,'suspend',{reason},t.id,null,now);
  }
}
function configure(req,key){
  const {store,body:b,actor}=req,{db}=store,now=A.clock(store);
  owner(actor);object(b,[...R.names,'expectedRevision','transport','profile','credentialRef','mode','enabled','confirmed','code']);noCredentials(b);
  const transport=choice(b.transport,transports);
  ensure(b.confirmed===true&&typeof b.enabled==='boolean');
  const spec={enabled:b.enabled};
  if(transport==='simulation'){
    ensure(b.profile===undefined&&b.credentialRef===undefined&&b.code===undefined);
    spec.mode=choice(b.mode,modes);
  }else{
    ensure(b.mode===undefined);
    spec.profile=C.alias(b.profile);
    const value=string(b.credentialRef,36);
    ensure(value.startsWith('vault:'),'请填入凭据库引用，不要粘贴密钥。');
    spec.credentialRef='vault:'+C.alias(value.slice(6));
    if(b.enabled&&store.oracle)spec.authorityDigest=store.oracle.activate(b.code);
    if(b.enabled&&!K.ready(store.oracle,spec,Math.max(now,Date.now())))reject(409,'ORACLE_UNVERIFIED',K.unavailable,K.missing);
  }
  if(b.enabled&&!store.notices?.enabled)reject(409,'DELIVERY_OFF','投递服务已关闭。');
  return store.write(()=>{
    const c=connection(db,actor,transport);
    if((c?.revision||0)!==integer(b.expectedRevision))blocked();
    const id=c?.id||randomUUID(),revision=b.expectedRevision+1,raw=stable(spec);
    db.prepare('INSERT INTO notice_connections VALUES(?,?,?,?,?,?,?,?,?)').run(actor.owner,actor.source,id,revision,transport,+spec.enabled,raw,hash(raw),now);
    const existing=db.prepare('SELECT * FROM notice_targets WHERE channel=? AND owner=? AND source=? AND enabled=1').all(id,actor.owner,actor.source);
    for(const r of existing){
      hold(store,actor,r.scope,'全局连接已更新，需重新授权目标。',r.id,now);
      db.prepare('UPDATE notice_targets SET enabled=0,next_progress=NULL,next_daily=NULL,changed=? WHERE id=?').run(now,r.id);
    }
    log(db,actor,null,'connection',{id,revision,transport,enabled:spec.enabled,affected:existing.length},null,null,now);
    return {id,revision,transport,enabled:spec.enabled,affected:existing.length};
  });
}
function validate(req,key,c,now){
  const {body:b,store,actor}=req,p=b.spec;
  object(p,['destination','transport','purpose','enabled','events','template','quiet','tz','minutes','dailyAt','dedupSeconds','limit','expires','delegate']);
  noCredentials(p);
  ensure(typeof p.enabled==='boolean'&&typeof p.delegate==='boolean');
  const destination=C.alias(p.destination),purpose=choice(p.purpose,['test','project']);
  const spec={enabled:p.enabled,transport:choice(p.transport,transports),destination,purpose,delegate:p.delegate,
    events:list(p.events,x=>choice(x,C.kinds)),template:choice(p.template,C.templates),
    quiet:p.quiet?S.period(p.quiet):null,tz:p.tz,minutes:integer(p.minutes,0,10080),dailyAt:string(p.dailyAt,5,true),
    dedupSeconds:integer(p.dedupSeconds,0,86400),limit:integer(p.limit,1,1440),expires:integer(p.expires,p.enabled?now+1000:0,now+366*S.day)};
  S.wall(now,p.tz);
  if(p.dailyAt)S.clock(p.dailyAt);
  if(p.enabled){
    if(A.paused(store.db,key,actor))reject(409,'PAUSED','当前项目已暂停或停止。');
    if(!status(store,c,now).connected)reject(409,'DELIVERY_OFF',p.transport==='oracle'?K.unavailable:'请先开启隔离演练连接。');
    if(c.transport==='oracle'&&(!store.oracle.status()?.remaining||store.oracle.targets.get(destination)!==purpose||
       spec.expires>store.oracle.validUntil||spec.limit>store.oracle.status().maximum))
      reject(403,'TARGET','目标、用途或时间超出已有授权。');
  }
  ensure(purpose==='project'?spec.events.length>0:!spec.events.length&&!spec.minutes&&!spec.dailyAt&&!spec.delegate,
    '项目目标需要选择事件。测试目标只能接收单条手动测试。');
  ensure(!spec.minutes||spec.events.includes('progress'),'定时汇报需开启进度事件。');
  ensure(!spec.dailyAt||spec.events.includes('daily'),'定时总结需开启日总结事件。');
  ensure(!spec.delegate||spec.events.includes('custom'),'总设计师自定义消息需要单独开启。');
  if(spec.quiet)ensure(!(spec.quiet.days.length===7&&spec.quiet.from===spec.quiet.to),'静默时段不能覆盖整周，请直接停用。');
  return spec;
}
function save(req,key){
  const {store,actor,body:b}=req,{db}=store,now=A.clock(store);
  owner(actor);object(b,[...R.names,'id','spec','expectedRevision','connectionRevision','confirmed']);
  ensure(b.confirmed===true);
  return store.write(()=>{
    const r=b.id===null?null:target(db,key,b.id);
    const disabling=b.spec?.enabled===false;
    if(b.id!==null&&!r||integer(b.expectedRevision)!==(r?.revision||0))blocked();
    if(disabling){ensure(r);object(b.spec,['enabled']);}
    const c=connection(db,actor,disabling?r.config.transport:b.spec?.transport);
    if(!c||integer(b.connectionRevision,1)!==c.revision)blocked();
    const spec=disabling?{...r.config,enabled:false}:validate(req,key,c,now);
    const id=r?.id||randomUUID(),revision=b.expectedRevision+1,raw=stable(spec);
    const progress=spec.enabled&&spec.minutes?now+spec.minutes*S.minute:null;
    const daily=spec.enabled&&spec.dailyAt?C.nextDaily(now,spec.tz,spec.dailyAt):null;
    if(r){
      if(r.destination!==spec.destination||r.purpose!==spec.purpose||r.channel!==c.id)blocked();
      hold(store,actor,key,'路由已变更或已停用，请重新核对。',id,now);
      db.prepare('UPDATE notice_targets SET enabled=?,revision=?,next_progress=?,next_daily=?,changed=? WHERE id=?')
        .run(+spec.enabled,revision,progress,daily,now,id);
    }else{
      if(db.prepare('SELECT 1 FROM notice_targets WHERE scope=? AND destination=? AND channel=?').get(key,spec.destination,c.id))
        reject(409,'DUPLICATE_TARGET','同项目目标已存在，不能混用测试和正式路由。');
      if(db.prepare('SELECT count(*) n FROM notice_targets WHERE scope=?').get(key).n>=64)reject(409,'TARGETS','项目目标已达上限。');
      db.prepare('INSERT INTO notice_targets VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id,key,actor.owner,actor.source,b.instance,b.generation,b.projectId,revision,c.id,spec.destination,spec.purpose,+spec.enabled,progress,daily,now);
    }
    db.prepare('INSERT INTO notice_routes VALUES(?,?,?,?,?,?,?,?,?)').run(id,revision,key,c.id,c.revision,now,spec.expires,raw,hash(raw));
    log(db,actor,key,'route',{revision,purpose:spec.purpose,enabled:spec.enabled,transport:spec.transport},id,null,now);
    return {id,revision,nextProgress:progress,nextDaily:daily};
  });
}
async function check(req){
  const {store,body:b,actor}=req;owner(actor);object(b,[...R.names,'transport']);
  const t=choice(b.transport,transports),c=connection(store.db,actor,t);
  const info=status(store,c||{transport:t,config:{}});
  if(t==='oracle'&&info.setup){
    const verified=await store.oracle.check().catch(()=>false);
    return {...info,verified,sent:false,note:verified?'已只读核实甲骨文连接、脚本和唯一私聊目标。未发送消息。':
      '本次无法确认现有脚本、私聊目标或 SSH 连接。未发送消息，请在主控端检查。'};
  }
  return {...info,sent:false};
}
module.exports={transports,connection,status,target,targets,usable,log,blocked,hold,suspend,configure,save,check};
