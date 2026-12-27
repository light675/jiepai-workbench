'use strict';
// '@role' is only a host capability. It must never reach the external program.
const {object,string,choice,integer,ensure,reject,noCredentials}=require('./contracts.cts');
const marker='@role';
const dynamic=r=>r?.terms==='role'&&(r.type||r.channel)==='opencode'&&r.model===marker;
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
  choice(b.kind,['included','metered']);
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
  if(model.billing?.kind==='included')return {model:name,terms:'included'};
  if(free(name))return {model:name,terms:'free'};
  reject(409,'TERMS','请在角色设置核对该 OpenCode 模型的账号计费方式，未发起调用。');
}
function resolve(resource,selected){
  ensure(dynamic(resource)&&selected.model!==marker);
  return {...resource,...selected,roleSelected:true};
}
function confirm(resource,report){
  if(!resource.roleSelected||!report)return;
  const target=base(resource.model),short=target.slice(target.indexOf('/')+1);
  if(report!==resource.model&&report!==target&&report!==short&&report!==resource.model.slice(resource.model.indexOf('/')+1))
    throw Object.assign(Error('OpenCode 回报的模型与角色选择不一致。'),{reason:'MODEL_MISMATCH'});
}
module.exports={marker,dynamic,identifier,free,listed,parse,declaration,select,resolve,confirm};
