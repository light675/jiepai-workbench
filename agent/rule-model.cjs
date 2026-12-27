'use strict';
const {randomUUID}=require('node:crypto');
const {object,ensure,string,choice,uuid,integer,reject,noCredentials}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js'),{hash}=require('./database.cjs');
const A=require('./automation-policy.cjs'),E=require('./rule-evidence.cjs'),L=require('./rule-language.cjs');
const S=require('./schedule.cjs'),R=require('./records.cjs'),H=require('./hosted.cjs'),T=require('./teams.cjs');
const {owner,project,requireLead}=require('./actors.cjs'),signals=require('./project-signals.cjs');
const fields=[...R.names,'id','spec','expectedRevision','policyRevision'];
const from=' FROM rules r JOIN rule_versions v ON r.id=v.rule_id AND v.revision=r.revision ';
const select='SELECT r.*,v.author,v.seat,v.grant_revision,v.team_revision,v.action,v.spec,v.proof'+from;
const current=(db,key,id)=>db.prepare(select+' WHERE r.scope=? AND r.id=?').get(key,uuid(id));
const stamp=body=>hash(stable(body));
const deny=()=>reject(403,'RULE_DENIED','请核对项目授权、委托范围和当前席位。');
const stale=()=>reject(409,'RULE_CHANGED','规则、托管修订或授权已变化，请重新核对。');
const triggers=signals.kinds.filter(x=>!['daily','progress','custom'].includes(x));
function budget(db,p,now){
  const day=S.wall(now,p.spec.tz).slice(0,10);
  const counts=db.prepare("SELECT count(*) issued FROM rule_fires WHERE scope=? AND day=? AND started IS NOT NULL").get(p.scope,day);
  const active=db.prepare("SELECT count(*) n FROM rule_fires WHERE scope=? AND state='running'").get(p.scope).n;
  return {day,limit:p.spec.daily,remaining:Math.max(0,p.spec.daily-counts.issued),active,parallel:p.spec.parallel};
}
function exact(req,key,type,intent){
  const {store}=req;
  owner(req.actor);
  ensure(intent&&R.scope(req.actor,intent)===key,'必须在所属项目生成待执行计划。');
  if(type==='cycle'){
    const m=require('./cycle-model.cjs');
    object(intent,m.fields);
    const result=m.preview({...req,body:intent},key);
    if(result.deliveryProof)reject(403,'DELIVERY_PERMISSION','预授权工程合并只允许用户直接核对后启动。');
    if(result.blockers.length)reject(409,'ACTIVE','在途工作需要先确认。');
    const {mode,executor,maxRuns,simulated,items,deadline,network}=result.spec;
    return {proof:result.proof,mode,executor,maxRuns,simulated,tasks:items.length,deadline,network};
  }
  if(!store.remoteJobs?.enabled())reject(403,'DISPATCH_OFF','请先在独立主控中启用节点派工。');
  const out=require('./node-plans.cjs').preview({...req,body:intent},key);
  const {task,member,strategy,workspace,deadline,options}=out.plan;
  return {proof:out.proof,task,member,strategy,workspace,deadline,targets:options.map(t=>t.node),selection:out.selection.reason};
}
function action(req,key,raw,p,sched){
  const type=choice(raw?.type,A.actions);
  if(!p.spec.allow.includes(type)||req.actor.member&&!p.spec.delegated.includes(type))deny();
  if(type==='notice'){
    object(raw,['type','kind']);
    const kind=choice(raw.kind,['daily','progress']);
    const destinations=req.store.notices?.permitted(key,kind,req.actor);
    if(!destinations?.length)reject(409,'NO_NOTICE','请先为此类通知选择已授权的目标。');
    return {value:{type,kind,targets:destinations},effect:{targets:destinations}};
  }
  if(type==='cycle'||type==='device'){
    object(raw,['type','intent','proof']);
    const effect=exact(req,key,type,raw.intent);
    if(effect.proof!==raw.proof)stale();
    ensure(effect.deadline>sched.start&&effect.deadline<=p.expires,'计划截止时间必须晚于开始时间并在授权期内。');
    return {value:{type,intent:raw.intent,proof:effect.proof},effect};
  }
  object(raw,['type']);
  return {value:{type},effect:{local:true}};
}
function editable(req,key,id,expected,p){
  const {store:{db},actor}=req;
  requireLead(db,key,actor);
  const row=id===null?null:current(db,key,id);
  if(id!==null&&!row||(row?.revision||0)!==integer(expected)||row?.state==='revoked')stale();
  if(row&&actor.member&&(!p.spec.delegated.includes(row.action)||row.author!==actor.member))deny();
  return row;
}
function preview(req,key,save=false){
  const {body:b,store,actor}=req,{db}=store,now=A.clock(store);
  object(b,save?[...fields,'confirmed','proof','requestId']:fields);
  const p=A.usable(store,key,actor,now);
  if(integer(b.policyRevision)!==p.revision)stale();
  const row=editable(req,key,b.id,b.expectedRevision,p);
  if(row&&db.prepare("SELECT id FROM rule_fires WHERE rule_id=? AND state='running'").get(row.id))
    reject(409,'RULE_ACTIVE','先核对在途执行，或停用后再创建新规则。');
  const spec=b.spec;
  object(spec,['name','template','action','schedule','filters','combine','dependencies','stableSeconds','maxRuns','parallel','overlap','stop','event']);
  noCredentials(spec);
  const template=choice(spec.template,L.templates.map(t=>t.id));
  const name=string(spec.name,100).trim(),s=S.normalize(spec.schedule);
  ensure(!/[\r\n\t]/.test(name)&&s.end>now&&s.end<=p.expires,'请核对规则名称和有效期，结束时间不得晚于项目授权。');
  const timed=['once','interval'].includes(s.kind),upcoming=S.upcoming(s,now);
  if(timed)ensure(upcoming.length,'生效范围内没有后续触发时刻。');
  const team=T.state(db,key).revision;
  let seatDeadline=null;
  if(actor.member){
    const seat=db.prepare('SELECT * FROM seat_grants WHERE id=? AND scope=? AND revoked_at IS NULL').get(actor.seat,key);
    if(!seat||seat.deadline<=Math.max(now,Date.now())||seat.revision!==team)deny();
    seatDeadline=seat.deadline;
    ensure(s.start<seatDeadline,'当前席位将在规则开始前到期。');
  }
  const {value:act,effect}=action(req,key,spec.action,p,s);
  ensure(template==='custom'||L.templates.find(t=>t.id===template).type===act.type,'模板与实际动作不符。');
  const event=s.kind==='event'?choice(spec.event,triggers):null;
  if(!event)ensure(spec.event==null);
  const ctx=E.snapshot(db,key),selectTask=id=>{ensure(ctx.ids.has(string(id)),'找不到关联任务。');return id;};
  const dependencies=require('./node-wire.cjs').list(spec.dependencies,selectTask,64);
  ensure(s.kind!=='dependency'||dependencies.length,'需要指定前置任务。');
  ensure(Array.isArray(spec.filters)&&spec.filters.length<=12);
  const filters=spec.filters.map(f=>{
    object(f,['field','op','value']);
    const field=choice(f.field,E.fields);
    return {field,op:choice(f.op,Object.keys(E.ops)),value:integer(f.value,0,field==='progress'?100:10000000)};
  });
  ensure(s.kind!=='condition'||filters.length,'请增加至少一个判断条件。');
  const stop={kind:choice(spec.stop?.kind,['complete','task','limit'])};
  object(spec.stop,stop.kind==='task'?['kind','task']:['kind']);
  if(stop.kind==='task')stop.task=selectTask(spec.stop.task);
  const maxRuns=integer(spec.maxRuns,1,100000),parallel=integer(spec.parallel,1,p.spec.parallel);
  if(s.kind==='once'||['device','cycle'].includes(act.type))ensure(maxRuns===1&&parallel===1,'单次时间或已核对的计划仅可提交一次。');
  const value={name,template,action:act,schedule:spec.schedule,filters,combine:choice(spec.combine,['any','all']),dependencies,
    stableSeconds:integer(spec.stableSeconds,0,86400),maxRuns,parallel,overlap:choice(spec.overlap,['merge','skip','queue']),stop,event};
  if(!['condition','dependency'].includes(s.kind))ensure(value.stableSeconds===0,'只有条件与前置完成触发可以设置稳定时间。');
  const test=E.evaluate(value,ctx);
  ensure(!test.stop,'终止条件已满足。');
  const observed=budget(db,p,now);
  const proof=stamp([key,b.id,b.expectedRevision,p.revision,ctx.h.id,ctx.h.revision,team,actor.seat||'user',value]);
  return {id:b.id,expectedRevision:b.expectedRevision,policyRevision:p.revision,spec:value,proof,upcoming,seatDeadline,
    budget:observed,teamRevision:team,hostId:ctx.h.id,hostRevision:ctx.h.revision,effect,test,metrics:ctx.metrics,
    first:timed?upcoming[0].at:null,authority:A.by(actor),now};
}
function record(db,key,b,req,row,time,info){
  const id=row?.id||randomUUID(),revision=(row?.revision||0)+1,author=A.by(req.actor);
  const spec=info.spec,state=info.state;
  const cursor=db.prepare('SELECT coalesce(max(seq),0) n FROM automation_signals WHERE scope=?').get(key).n;
  if(!row){
    if(db.prepare("SELECT count(*) n FROM rules WHERE scope=? AND state='enabled'").get(key).n>=128)reject(409,'RULE_MAX','请先停用不需要的规则。');
    db.prepare('INSERT INTO rules(id,scope,host_id,revision,state,reason,cursor,next_at,created,changed) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id,key,info.hostId,revision,state,'等待触发',cursor,info.first,time,time);
  }else{
    db.prepare(`UPDATE rules SET state=?,revision=?,reason=?,cursor=?,next_at=?,truth=0,edge_since=NULL,issued=0,
      last_check=NULL,last_issue=NULL,changed=?,host_id=? WHERE id=?`).run(state,revision,info.reason||'等待触发',cursor,info.first,time,info.hostId,id);
    db.prepare("UPDATE rule_fires SET state='cancelled',reason='规则版本已更换',ended=?,changed=? WHERE rule_id=? AND state IN ('waiting','queued')")
      .run(time,time,id);
  }
  db.prepare('INSERT INTO rule_versions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id,key,revision,author,req.actor.seat||null,time,b.requestId,stamp(b),info.policyRevision,info.teamRevision,
      spec.action.type,state,stable(spec),info.proof);
  A.audit(db,key,state,{id,revision},req.actor,{proof:info.proof,action:spec.action.type,grant:info.policyRevision},time);
  return {id,state,revision,replay:false};
}
function save(req,key,mode){
  const {store,actor,body:b}=req,{db}=store;
  const request=uuid(b.requestId);
  ensure(b.confirmed===true,'需要用户或已授权总设计师确认。');
  return store.write(()=>{
    const old=db.prepare('SELECT * FROM rule_versions WHERE scope=? AND request_id=?').get(key,request);
    if(old){
      if(old.request_hash!==stamp(b)||old.author!==A.by(actor)||old.seat!==(actor.seat||null)||
        old.state!==({save:'enabled',disable:'disabled',revoke:'revoked'})[mode])reject(409,'REQUEST_REUSED','同一请求编号只允许一种操作。');
      return {id:old.rule_id,state:old.state,revision:old.revision,replay:true};
    }
    const now=A.clock(store);
    if(mode==='save'){
      const result=preview(req,key,true);
      if(result.proof!==b.proof)stale();
      return record(db,key,b,req,b.id?current(db,key,b.id):null,now,{...result,state:'enabled'});
    }
    object(b,[...R.names,'id','expectedRevision','requestId','confirmed']);
    const p=actor.member?A.usable(store,key,actor):A.get(db,key);
    const row=editable(req,key,uuid(b.id),b.expectedRevision,p);
    const state=mode==='disable'?'disabled':'revoked';
    return record(db,key,b,req,row,now,{first:null,state,hostId:row.host_id,policyRevision:row.grant_revision,
      teamRevision:row.team_revision,proof:row.proof,spec:JSON.parse(row.spec),reason:state==='disabled'?'已手动停用':'已撤销，保留审计记录'});
  });
}
function view(req,key){
  const {store,actor}=req,{db}=store,p=A.get(db,key),now=A.clock(store);
  if(actor.member)requireLead(db,key,actor);
  const rules=db.prepare(select+' WHERE r.scope=? ORDER BY r.changed DESC').all(key)
    .filter(r=>!actor.member||r.author===actor.member&&p.spec.delegated.includes(r.action))
    .map(r=>({id:r.id,revision:r.revision,hostId:r.host_id,state:r.state,reason:r.reason,nextAt:r.next_at,checked:r.last_check,
      author:r.author,changed:r.changed,issued:r.issued,grant:r.grant_revision,spec:JSON.parse(r.spec)}));
  const h=H.current(db,key);
  const byId=new Set(rules.map(x=>x.id));
  const where=actor.member?' AND rule_id IN (SELECT id FROM rules WHERE scope=? AND state<>\'revoked\')':'';
  const fires=db.prepare('SELECT * FROM rule_fires WHERE scope=?'+where+' ORDER BY rowid DESC LIMIT 120').all(key,...actor.member?[key]:[])
    .filter(r=>!actor.member||byId.has(r.rule_id)).map(r=>({...r,result:r.result?JSON.parse(r.result):null}));
  const audit=db.prepare('SELECT * FROM automation_audit WHERE scope=? ORDER BY seq DESC LIMIT 100').all(key)
    .filter(r=>!actor.member||byId.has(r.rule_id)).map(r=>({...r,data:JSON.parse(r.data)}));
  const versions=db.prepare('SELECT rule_id id,revision,author,at,action,state,grant_revision grantRevision,proof FROM rule_versions WHERE scope=? ORDER BY rowid DESC LIMIT 120').all(key)
    .filter(r=>!actor.member||byId.has(r.id));
  return {rules,fires,audit,versions,enabled:!!store.automation?.enabled,policy:A.publicInfo(p),budget:budget(db,p,now),now,paused:A.paused(db,key,actor),
    resources:actor.member?[]:A.resources(store,key,actor),host:h?{id:h.id,status:h.status,revision:h.revision}:null,
    templates:L.templates,triggers,fields:E.fields,actions:A.actions,delegated:A.delegated};
}
function route(req,path){
  const {fields:b,key}=project(req),{method,store,actor}=req;
  if(method==='GET'){
    if(path==='/rules')return view(req,key);
    if(path==='/rules/backup'){owner(actor);return E.download(store.db,key,b.id);}
    if(path==='/rules/version'){
      owner(actor);
      const v=store.db.prepare('SELECT * FROM rule_versions WHERE scope=? AND rule_id=? AND revision=?').get(key,uuid(b.id),integer(Number(b.revision),1));
      if(!v)reject(404,'RULE_VERSION','找不到该规则版本。');
      return {...v,spec:JSON.parse(v.spec)};
    }
  }else if(method==='POST'){
    if(path==='/rules/policy')return A.change(req,key);
    if(path==='/rules/parse'){
      requireLead(store.db,key,actor);
      object(b,[...R.names,'input','tz']);
      const p=A.get(store.db,key),now=A.clock(store);
      return L.parse(b.input,b.tz||p.spec.tz,now,p.enabled&&p.expires>now?p.expires:undefined);
    }
    if(path==='/rules/preview')return preview(req,key);
    if(['/rules/save','/rules/disable','/rules/revoke'].includes(path))return save(req,key,path.slice(7));
  }
  reject(404,'RULE','找不到指定规则操作。');
}
module.exports={current,select,preview,route,budget,stamp,triggers};
