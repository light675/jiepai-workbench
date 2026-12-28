'use strict';
// Overrides are local to an applied project member and model, never a shared CLI profile.
// A job takes one snapshot, including reconnects, continuations and correction attempts.
const {ensure,choice,reject}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const T=require('./teams.cjs'),R=require('./reasoning.cjs');
const prefix=(member,channel,model)=>'effort/member/'+hash(JSON.stringify([member,channel,model]))+'/';
function read(db,key,member,channel,model){
  const tag=prefix(member,channel,model);
  return db.prepare('SELECT id FROM crew_receipts WHERE scope=? AND id GLOB ?').get(key,tag+'*')?.id.slice(tag.length)||'default';
}
// These are role preferences, never a CLI flag, variant or model suffix.
const preferences=Object.freeze({
  'pref-low':'推理偏好为低。优先直接处理，核实关键事实。',
  'pref-medium':'推理偏好为中。分析主要条件，检查结果与常见边界。',
  'pref-high':'推理偏好为高。比较可行方案，核对依赖、风险和关键边界。',
  'pref-ultra':'推理偏好为极高。充分评估备选方案和反例，独立交叉验证关键结论。'
});
const prefer=value=>Object.hasOwn(preferences,value);
function instruction(effort,input){
  return prefer(effort.value)?preferences[effort.value]+'\n'+input:input;
}
function describe(req,key,team,library,gt,m){
  const model=team.config.models.find(x=>x.id===m.models[0]&&x.enabled);
  if(!model)return {model:'',channel:'',value:'default',levels:[],available:false,defaultLevel:'',hint:'请先为成员配置模型'};
  const {channel,name}=model;
  const source=library&&gt.sourceForMember?.(library,team,m.id)?.source;
  const value=read(req.store.db,key,m.id,channel,name);
  const resource={channel,model:name,effort:value};
  const outdated=source?.remote&&req.store.network?.clients.get(source.nodeId)?.crewEffort===false;
  const valid=source?.catalog.includes(name)&&!outdated;
  const {levels:native,defaultLevel,hint}=valid?R.levels(resource,source):
    {levels:[],defaultLevel:'',hint:outdated?'请更新执行端后刷新目录':'请刷新 AI 工具目录并核对团队选模'};
  const preference=!!valid&&!native.length;
  const levels=preference?Object.keys(preferences):prefer(value)?[...native,value]:native;
  const stale=value!=='default'&&!levels.includes(value);
  return {model:name,channel,value,levels,defaultLevel,preference:preference||prefer(value),available:levels.length>0||stale,
    effectiveModel:!stale&&!prefer(value)&&value!=='default'?R.effectiveModel(resource,source):name,
    hint:stale?'原档位不可用，请重选或恢复跟随模型':preference||prefer(value)?'偏好写入角色指令，不更改模型原生参数。':hint};
}
function list(req,key,gt,team,library){
  if(!team.enabled)return {};
  return Object.fromEntries(team.config.members.map(m=>[m.id,describe(req,key,team,library,gt,m)]));
}
function change(req,key,gt){
  const {body:f,store:{db}}=req,{team,ids}=T.roster(db,key);
  ensure(team.enabled&&T.studio(db,key),'请先应用项目团队。');
  const member=choice(f.member,ids);
  const current=describe(req,key,team,gt.library(req),gt,team.config.members.find(x=>x.id===member));
  if(!current.model||current.model!==f.model||current.channel!==f.channel||current.value!==f.expected)
    reject(409,'EFFORT_CHANGED','项目成员、模型或强度已更新，请刷新后再选。');
  ensure(current.available&&typeof f.value==='string'&&(f.value==='default'||current.levels.includes(f.value)),
    '该模型没有这个推理档位，请刷新 AI 工具目录。');
  const tag=prefix(member,current.channel,current.model);
  db.prepare('DELETE FROM crew_receipts WHERE scope=? AND id GLOB ?').run(key,tag+'*');
  if(f.value!=='default')db.prepare('INSERT INTO crew_receipts(scope,id,at) VALUES(?,?,?)').run(key,tag+f.value,Date.now());
}
function snapshot(db,key,member,auth,remote){
  const src=remote?{channel:remote.channel,model:remote.model}:auth.resource;
  const value=read(db,key,member,src.channel,src.model);
  if(prefer(value))return {value,model:src.model,resource:src,preference:preferences[value]};
  if(value==='default')return {value,model:src.model,resource:src,
    defaultLevel:R.levels(src,remote?remote.source:auth.check).defaultLevel};
  const check=remote?remote.source:auth.check,resource={...src,effort:value};
  R.validate(resource,value,check);
  return {value,model:R.effectiveModel(resource,check),resource};
}
function bind(remote,{value}){
  if(value==='default'||prefer(value))return remote;
  return {...remote,packet:{...remote.packet,effort:value}};
}
function record(db,key,id,{value,defaultLevel}){
  const tag='effort/job/'+id+'/';
  db.prepare('DELETE FROM crew_receipts WHERE scope=? AND id GLOB ?').run(key,tag+'*');
  const stamp=defaultLevel?value+'/'+defaultLevel:value;
  db.prepare('INSERT INTO crew_receipts(scope,id,at) VALUES(?,?,?)').run(key,tag+stamp,Date.now());
}
function history(db,key,jobs){
  // Use bounded index ranges, including in projects with years of older receipts.
  const find=db.prepare('SELECT id FROM crew_receipts WHERE scope=? AND id>=? AND id<?');
  for(const j of jobs)if(j.model){
    const tag='effort/job/'+j.id;
    const row=find.get(key,tag+'/',tag+'0');
    if(row){
      const [value,defaultLevel]=row.id.slice(tag.length+1).split('/');
      j.effort=value;
      if(defaultLevel)j.defaultLevel=defaultLevel;
    }
  }
}
module.exports={instruction,change,list,snapshot,bind,record,history};
