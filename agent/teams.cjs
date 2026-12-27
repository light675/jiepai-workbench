'use strict';
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {object,ensure,uuid,string,integer,reject,choice,noCredentials}=require('./contracts.cts');
const {validate,quotaId,normalize,probe,inspect}=require('./resource-policy.cjs');
const {stable}=require('../dist/project-access.js');
const R=require('../dist/agent-roster.js');
const fixedMembers=['alpha','beta','gamma','delta','sigma','echo','nova'];
function state(db,key,revision=0){
  const row=revision?db.prepare('SELECT * FROM team_versions WHERE scope=? AND revision=?').get(key,revision):
    db.prepare('SELECT * FROM team_versions WHERE scope=? ORDER BY revision DESC LIMIT 1').get(key);
  if(!row&&revision)reject(404,'TEAM_VERSION','找不到指定版本。');
  if(!row)return {revision:0,enabled:false,config:null};
  if(hash(row.payload)!==row.digest)reject(409,'TEAM_CORRUPT','团队配置校验失败，请检查版本备份。');
  return {revision:row.revision,enabled:!!row.enabled,config:JSON.parse(row.payload)};
}
function roster(db,key){
  const team=state(db,key);
  if(!team.enabled)return {ids:fixedMembers,lead:'alpha',team};
  const ids=team.config.members.map(x=>x.id);
  const lead=team.config.members.find(x=>x.kind==='director').id;
  return {ids,lead,team};
}
function reserve(db,key,member,runId){
  const {ids,team}=roster(db,key);
  choice(member,ids);
  if(!team.enabled)return;
  const m=team.config.members.find(x=>x.id===member);
  const {used,individual}=db.prepare(`SELECT COUNT(*) AS used, COUNT(CASE WHEN a.member=? THEN 1 END) AS individual
    FROM team_assignments a JOIN runs r ON a.run_id=r.id WHERE a.scope=?
    AND r.status IN ('queued','running','pausing','paused','stopping','interrupted')`).get(member,key);
  if(used>=team.config.parallel||individual>=m.parallel)
    reject(409,'CAPACITY','团队或成员已达并发上限。');
  db.prepare('INSERT INTO team_assignments(run_id,scope,revision,member) VALUES(?,?,?,?)').run(runId,key,team.revision,member);
}
function checkRelease(db,req,key,current,next,enabled){
  const ids=new Set(enabled?next.members.map(x=>x.id):fixedMembers);
  const {owner,source}=req.actor,{instance,generation,projectId}=req.body;
  const rows=db.prepare(`SELECT coalesce(a.member,s.member,n.member) AS member FROM runs r JOIN bindings b ON b.id=r.binding_id
    LEFT JOIN node_jobs n ON n.id=r.id
    LEFT JOIN team_assignments a ON a.run_id=r.id LEFT JOIN simulation s ON s.run_id=r.id
    LEFT JOIN reviews v ON v.run_id=r.id LEFT JOIN applications p ON p.review_id=v.id
    WHERE r.owner=? AND b.source=? AND b.instance=? AND b.generation=? AND b.project_id=?
    AND (r.status IN ('queued','running','pausing','paused','stopping','interrupted')
       OR v.decision='pending' OR p.status IN ('pending','failed'))`).all(owner,source,instance,generation,projectId);
  if(rows.some(row=>!ids.has(row.member)))reject(409,'OUTSTANDING','无法撤下仍有责任的成员。请先结束运行、验收或处理写回。');
  const past=new Set(current.config?.members.map(m=>m.id));
  for(const m of next.members)if(!past.has(m.id)&&req.body.action!=='restore'&&
      db.prepare('SELECT 1 FROM team_identities WHERE scope=? AND id=?').get(key,m.id))
    reject(409,'RETIRED_MEMBER','已归档成员只能通过还原相应版本重新启用。');
}
function publish(db,actor,key,config,enabled,revision,action){
  const now=Date.now(),payload=stable(config);
  db.prepare('INSERT INTO team_versions(scope,revision,enabled,payload,digest,action,saved_at) VALUES(?,?,?,?,?,?,?)')
    .run(key,revision,Number(enabled),payload,hash(payload),action,now);
  db.prepare('UPDATE team_identities SET archived_at=? WHERE scope=? AND archived_at IS NULL').run(now,key);
  for(const m of config.members)
    db.prepare(`INSERT INTO team_identities(scope,id,session_id,first_revision,archived_at) VALUES(?,?,?,?,NULL)
      ON CONFLICT(scope,id) DO UPDATE SET archived_at=NULL`).run(key,m.id,randomUUID(),revision);
  for(const account of config.accounts)
    db.prepare('INSERT OR IGNORE INTO quota_groups(id,owner,provider,account) VALUES(?,?,?,?)')
      .run(quotaId(actor,account),actor.owner,normalize(account.provider),normalize(account.alias));
}
function summary(db,actor,key,team,detail=false){
  const result={revision:team.revision,enabled:team.enabled,members:[],lead:'alpha'};
  if(detail){
    result.versions=db.prepare('SELECT revision,action,enabled,saved_at AS at FROM team_versions WHERE scope=? ORDER BY revision DESC').all(key);
    result.config=team.config;result.quotas=[];
  }
  if(!team.config||!detail&&!team.enabled)return result;
  const config=team.config,refs=validate(config);
  const sessions=new Map(db.prepare('SELECT id,session_id FROM team_identities WHERE scope=?').all(key).map(r=>[r.id,r.session_id]));
  result.lead=refs.lead;
  result.members=config.members.map(m=>{
    const {id,kind,name,role,description,color,avatar,parent,temporary,candidate,proxy}=m;
    return {id,kind,name,role,description,color,avatar,parent,temporary,candidate,proxy,session:sessions.get(id),effective:inspect(config,m,refs,actor)};
  });
  if(detail)result.quotas=config.accounts.map(a=>({account:a.id,...db.prepare(`SELECT id,used,remaining,
    reset_at AS resetAt,sampled_at AS sampledAt,quality,source FROM quota_groups WHERE id=? AND owner=?`).get(quotaId(actor,a),actor.owner)}));
  return result;
}
// Positive projection only. Free text, system paths, credentials, identities and device bindings stay in the project.
function portable(team){
  const ids=new Map(team.members.map((m,i)=>[m.id,i]));
  const index=id=>id?ids.get(id):null;
  const limits=x=>({parallel:x.parallel,tokens:x.tokens,minutes:x.minutes,cents:x.cents});
  return {format:'jiepai-team-v1',...limits(team),members:team.members.map(m=>({
    kind:m.kind,role:m.kind==='custom'&&/^[\p{L} ]{1,24}$/u.test(m.role)?m.role:R.roles[m.kind][0],
    color:m.color,temporary:m.temporary,candidate:m.candidate,parent:index(m.parent),proxy:index(m.proxy),
    grants:m.grants,...limits(m)
  }))};
}
function importTemplate(data){
  const budget=['parallel','tokens','minutes','cents'];
  object(data,['format','members',...budget]);
  ensure(data.format==='jiepai-team-v1'&&Array.isArray(data.members),'请选择节拍团队模板。');
  const keys=data.members.map(()=>randomUUID());
  const ref=x=>x===null?'':keys[integer(x,0,keys.length-1)];
  const members=data.members.map((x,i)=>{
    object(x,['kind','role','color','temporary','candidate','parent','proxy','grants',...budget]);
    choice(x.kind,Object.keys(R.roles));
    const m=R.member(x.kind,ref(x.parent),keys[i]);
    return {...m,...x,id:keys[i],name:m.name+' '+(i+1),parent:ref(x.parent),proxy:ref(x.proxy)};
  });
  noCredentials(data);
  const {format,...values}=data;
  const config={...R.preset('custom'),...values,members};
  validate(config);
  return config;
}
function teamRoute(req,key,operation){
  const {store,actor,body,url}=req,db=store.db;
  const fields=['instance','generation','projectId'];
  if(req.method==='GET'){
    const version=integer(Number(url.searchParams.get('revision')||0));
    const team=state(db,key,version);
    if(operation==='export'){
      if(!team.config)reject(409,'EMPTY_TEAM','请先保存团队。');
      return portable(team.config);
    }
    return summary(db,actor,key,team,operation!=='roster');
  }
  if(operation==='import'){
    object(body,[...fields,'template']);return {config:importTemplate(body.template)};
  }
  if(operation==='preview'){
    object(body,[...fields,'config']);validate(body.config);
    return summary(db,actor,key,{revision:0,enabled:true,config:body.config});
  }
  if(operation==='probe'){
    object(body,[...fields,'input']);
    const team=state(db,key);
    if(!team.enabled)reject(409,'NO_TEAM','请先启用团队。');
    return probe(team.config,actor,body.input);
  }
  return store.write(()=>{
    object(body,[...fields,'action','expectedRevision','config','version','member']);
    const current=state(db,key),revision=integer(body.expectedRevision);
    if(current.revision!==revision)reject(409,'TEAM_CHANGED','其他窗口已更改团队，未覆盖，请重新打开核对。');
    const action=choice(body.action,['save','disable','enable','restore','transfer']);
    let next=current.config,enabled=action!=='disable';
    if(action==='save')next=body.config;
    else if(action==='restore')next=state(db,key,integer(body.version,1)).config;
    else if(!next)reject(409,'NO_TEAM','尚未建立团队。');
    else if(action==='transfer'){
      ensure(current.enabled&&next.members.some(m=>m.id===uuid(body.member)&&m.candidate),'接管人不是有效候选。');
      next=R.transfer(next,body.member);
    }
    validate(next);
    if(action==='save'&&current.enabled&&current.config.members.some(m=>m.kind==='director'&&next.members.some(n=>n.id===m.id&&n.kind!=='director')))
      reject(409,'TRANSFER_REQUIRED','请通过候选接管操作变更现任总设计师。');
    checkRelease(db,req,key,current,next,enabled);
    publish(db,actor,key,next,enabled,revision+1,action);
    return summary(db,actor,key,state(db,key),true);
  });
}
module.exports={state,roster,reserve,fixedMembers,teamRoute,portable,importTemplate,summary};
