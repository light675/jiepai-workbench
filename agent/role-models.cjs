'use strict';
// '@role' is only a host capability. It must never reach the external program.
const {object,string,choice,integer,ensure,reject,noCredentials}=require('./contracts.cts');
const marker='@role';
const codexRole=r=>r.channel==='codex'&&r.terms==='subscription'&&r.model===marker;
const codexId=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(s)&&!s.includes('..');
const agyRole=r=>r?.channel==='agy'&&r.terms==='subscription'&&r.model===marker;
const agyId=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(s)&&!s.includes('..');
const dynamic=r=>r?.terms==='role'&&(r.type||r.channel)==='opencode'&&r.model===marker;
// OpenCode supports provider IDs and separate billing. Subscription tools use
// exact CLI slugs and cannot accept billing, a URL or a provider override.
const subscription=r=>r?.terms==='subscription'&&r.model===marker&&['codex','agy'].includes(r.type||r.channel);
const catalogRole=r=>dynamic(r)||subscription(r);
function subscriptionId(r,name){
  ensure(subscription(r)&&((r.type||r.channel)==='agy'?agyId(name):codexId(name)));
  noCredentials(name);
  return name;
}
const pattern=/^[A-Za-z0-9][A-Za-z0-9_.+-]*\/[\p{L}\p{N}_.+:@~ -]+(?:\/[\p{L}\p{N}_.+:@~ -]+)*(?:#[A-Za-z0-9_.+:@-]+)?$/u;
function identifier(s){
  string(s,512);
  ensure(pattern.test(s)&&s.trim()===s&&!s.includes('..')&&s.split(/[/#]/).every(x=>x.trim()===x&&x!=='.'),
    '请填写完整 OpenCode 标识，例如 provider/model。');
  noCredentials(s);
  return s;
}
const base=s=>s.split('#')[0];
const free=s=>/^opencode\/(?:[a-z0-9._-]+-free|big-pickle)$/i.test(base(s));
const listed=(catalog,id)=>Array.isArray(catalog)&&(catalog.includes(id)||catalog.includes(base(id)));
function parse(source){
  const ids=new Set();
  // Only complete IDs on stdout. Never publish diagnostic messages, local paths or stderr.
  for(const line of source.split(/\r?\n/)){
    try{ids.add(identifier(line.trim()));}catch{/* CLI banner or an unsupported entry */}
  }
  const models=[...ids].sort();
  ensure(models.length<=8192&&Buffer.byteLength(JSON.stringify(models))<=512*1024,'OpenCode 模型清单超出单设备上限。');
  return models;
}
function declaration(model){
  if(model.billing===undefined)return;
  ensure(model.channel==='opencode','计费声明仅用于 OpenCode。');
  const b=model.billing;
  object(b,b?.kind==='metered'?['kind','upperCents']:['kind']);
  choice(b.kind,['included','metered','accepted']);
  if(b.kind==='metered')integer(b.upperCents,1,1000000000);
}
function select(model,catalog,limits){
  const name=identifier(model.name);
  if(!listed(catalog,name))reject(409,'NO_MODEL','当前角色指定的 '+name+' 不在该工作端的 OpenCode 目录。请重新探测或在团队中更换模型。');
  declaration(model);
  if(model.billing?.kind==='metered'){
    const cents=model.billing.upperCents;
    if(!limits||cents>limits.cents)reject(409,'BUDGET','供应方单次费用上限超过团队或成员预算。');
    return {model:name,terms:'paid',cents};
  }
  // Explicit per-model consent to provider billing. Unknown cost is never recorded as zero.
  if(model.billing?.kind==='accepted')return {model:name,terms:'paid',cents:null};
  if(model.billing?.kind==='included')return {model:name,terms:'included'};
  if(free(name))return {model:name,terms:'free'};
  reject(409,'TERMS','请在角色设置核对该 OpenCode 模型的账号计费方式，未发起调用。');
}
// Only a definite quota refusal or a reported, exhausted balance may promote a standby.
// No switch after the caller has confirmed the proof, even if a provider returns 429 mid-run.
function ordered({db,actor,member,account,candidates,catalog,limits,localOnly=false}){
  const {quotaId,providerAccount}=require('./resource-policy.cjs');
  const {balance}=require('./capacity.cjs');
  const now=Date.now();
  function option(m){
    ensure(!m.endpoint,'按角色选模使用执行端的 OpenCode 服务配置，请移除模型资源中的接口地址。');
    let selected;
    if(localOnly){
      if(!listed(catalog,identifier(m.name)))reject(409,'NO_MODEL','本机模型不在已核验的本地目录。');
      selected={model:m.name,terms:'local'};
    }else selected=select(m,catalog,limits);
    return {item:m,selected,quota:quotaId(actor,providerAccount(account,m.name))};
  }
  if(!candidates.length)reject(403,'MODEL_DENIED','请先在团队中配置当前角色的模型。');
  if(candidates[0].channel==='agy'){
    const item=candidates[0];
    if(!agyId(item.name)||!catalog.includes(item.name))reject(409,'NO_MODEL','当前 agy 账号未列出该模型，请刷新目录后重新选择。');
    ensure(!item.endpoint&&!item.billing,'agy 使用工作端登录，不能覆盖接口或计费方式。');
    return {item,quota:quotaId(actor,account),selected:{model:item.name,terms:'subscription'}};
  }
  if(candidates[0].channel==='codex'){
    const item=candidates[0];
    if(!codexId(item.name)||!catalog.includes(item.name))reject(409,'NO_MODEL','本机 Codex 账号未列出该模型，请重新核对目录。');
    return {item,quota:quotaId(actor,account),selected:{model:item.name,terms:'subscription'}};
  }
  const preferred=option(candidates[0]);
  if(!member.fallback||candidates.length<2||localOnly)return preferred;
  const initial=balance(db,preferred.quota,now);
  if(!initial.blocked)return preferred;
  const sample=db.prepare('SELECT locked FROM quota_samples WHERE quota=? AND revision=?').get(preferred.quota,initial.revision);
  if(!sample?.locked&&!(initial.kind==='reported'&&initial.remaining===0&&!initial.active))return preferred;
  for(const model of candidates.slice(1)){
    if(model.node!==preferred.item.node||model.billing?.kind==='metered'||model.endpoint||!listed(catalog,model.name)||
       (!free(model.name)&&model.billing?.kind!=='included'))continue;
    let next;
    try{next=option(model);}catch(e){if(e.expose)continue;throw e;}
    if(!['free','included'].includes(next.selected.terms)||next.quota===preferred.quota)continue;
    const alt=balance(db,next.quota,now);
    if(alt.blocked||alt.revision&&alt.active>=alt.parallel)continue;
    return {...next,fallback:{from:preferred.item.name,reason:initial.reason}};
  }
  return preferred;
}
function resolve(resource,selected){
  ensure((dynamic(resource)||codexRole(resource)||agyRole(resource))&&selected.model!==marker);
  if(subscription(resource))ensure(selected.terms==='subscription'&&subscriptionId(resource,selected.model));
  if(agyRole(resource))ensure(agyId(selected.model)&&selected.terms==='subscription'&&resource.mode==='read');
  return {...resource,...selected,roleSelected:true};
}
function confirm(resource,report){
  if(!resource.roleSelected||!report)return;
  const selected=require('./reasoning.cjs').target(resource);
  const target=base(selected),short=target.slice(target.indexOf('/')+1);
  if(report!==selected&&report!==target&&report!==short&&report!==selected.slice(selected.indexOf('/')+1))
    throw Object.assign(Error('工作端回报的模型与角色选择不一致。'),{reason:'MODEL_MISMATCH'});
}
module.exports={marker,dynamic,codexRole,codexId,agyRole,agyId,subscription,subscriptionId,catalogRole,identifier,free,listed,parse,declaration,select,ordered,resolve,confirm};
