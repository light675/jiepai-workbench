'use strict';
const {object,ensure,reject,string,integer,uuid,choice,noCredentials}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const R=require('../dist/agent-roster.js');
const available=Object.keys(R.rights).filter(k=>k!=='coordinate');
const bool=value=>ensure(typeof value==='boolean','启用状态无效。');
function set(list,validate,label='选项'){
  ensure(Array.isArray(list),label+'必须为列表。');
  list.forEach(x=>validate(x));
  ensure(list.length===new Set(list).size,label+'不能重复。');
  return list;
}
function inventory(list,keys){
  ensure(Array.isArray(list));
  const ids=new Map();
  for(const x of list){
    object(x,['id',...keys]);
    if(ids.has(uuid(x.id)))reject(422,'IDENTITY','标识重复，请重新创建。');
    ids.set(x.id,x);
  }
  return ids;
}
function pick(map,key){
  const value=map.get(key);
  if(!value)reject(422,'REFERENCE','成员或资源已不存在，请更新关联。');
  return value;
}
function permissions(list,rights=available){
  set(list,v=>{
    if(!rights.includes(v))reject(403,'GRANT','权限超过当前职责允许的范围。');
  },'授权范围');
}
function budget(x){
  integer(x.parallel,1,10000);integer(x.tokens,1,1000000000);integer(x.minutes,1,10080);integer(x.cents,0,1000000000);
}
const normalize=value=>value.trim().normalize('NFKC').toLowerCase();
function quotaId(actor,account){
  return hash(stable([actor.owner,normalize(account.provider),normalize(account.alias)]));
}
// Different OpenCode provider IDs use distinct upstream accounts. One provider/alias
// remains a single pool across roles, devices, models and projects.
function providerAccount(account,name){
  const vendor=name.split('/')[0].toLowerCase();
  if(normalize(account.provider)!=='opencode'||vendor==='opencode'||!name.includes('/')||!/^[a-z0-9][a-z0-9_.+-]*$/.test(vendor))return account;
  return {provider:vendor,alias:account.alias};
}
function endpoint(x){
  string(x.endpoint,500,true);
  if(!x.endpoint)return;
  if(x.channel==='agy')reject(422,'ENDPOINT','agy 使用本机登录，不接受自定义接口地址。');
  let url;
  try{url=new URL(x.endpoint);}catch{reject(422,'ENDPOINT','请填写完整服务地址。');}
  const local=['127.0.0.1','[::1]','localhost'].includes(url.hostname);
  if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||local&&url.protocol==='http:')||
    (x.channel==='ollama'&&!local)||!/^\/[a-zA-Z0-9./_-]*$/.test(url.pathname))
    reject(422,'ENDPOINT','只可填写无凭据、无查询参数的 HTTPS 或本机服务地址。');
}
function graph(members){
  const leads=[...members.values()].filter(m=>m.kind==='director');
  if(leads.length!==1||leads[0].parent||leads[0].temporary||leads[0].candidate)
    reject(422,'DIRECTOR','团队必须保留且仅保留一名常驻总设计师，无需设置上级。');
  for(const key of ['parent','proxy']){
    const visited=new Set();
    for(const m of members.values()){
      if(key==='parent'&&!m.parent&&m.id!==leads[0].id)reject(422,'ROOT','请为每位成员设置汇报人。');
      const path=new Set();
      for(let next=m;next&&!visited.has(next.id);next=next[key]?pick(members,next[key]):null){
        if(path.has(next.id))reject(422,'CYCLE',key==='parent'?'汇报关系存在环。':'代理关系存在环。');
        path.add(next.id);
      }
      for(const id of path)visited.add(id);
    }
  }
  return leads[0].id;
}
function validate(team){
  object(team,['name','members','nodes','accounts','models','tools','parallel','tokens','minutes','cents']);
  string(team.name,80);budget(team);
  const members=inventory(team.members,['kind','role','name','description','color','avatar','persona','parent','proxy','temporary','candidate',
    'grants','models','nodes','toolIds','parallel','tokens','minutes','cents','fallback']);
  const nodes=inventory(team.nodes,['name','type','grants','parallel','enabled']);
  const accounts=inventory(team.accounts,['provider','alias']);
  const models=inventory(team.models,['name','channel','account','node','endpoint','enabled','parallel','billing']);
  const tools=inventory(team.tools,['name','type','version','source','scope','roles','nodes','needs','enabled']);
  set([...members.keys(),...nodes.keys(),...accounts.keys(),...models.keys(),...tools.keys()],uuid,'对象标识');
  for(const n of nodes.values()){
    string(n.name,80);choice(n.type,['local','remote']);permissions(n.grants);integer(n.parallel,1,10000);bool(n.enabled);
  }
  const aliases=new Set();
  for(const a of accounts.values()){
    for(const v of [a.provider,a.alias])ensure(/^[\p{L}\p{N}_. -]+$/u.test(string(v,60)),'请使用简短的供应方与账号别名，不填写凭据。');
    const key=quotaId({owner:''},a);
    ensure(!aliases.has(key),'同一账号请复用已有条目。');aliases.add(key);
  }
  for(const x of models.values()){
    string(x.name,x.channel==='opencode'?512:160);require('./role-models.cjs').declaration(x);
    choice(x.channel,Object.keys(R.channels));pick(accounts,x.account);pick(nodes,x.node);
    endpoint(x);bool(x.enabled);integer(x.parallel,1,10000);
  }
  for(const x of tools.values()){
    string(x.name,80);string(x.version,50);string(x.source,280);string(x.scope,240);
    choice(x.type,Object.keys(R.tools));set(x.roles,v=>choice(v,Object.keys(R.roles)));
    set(x.nodes,n=>pick(nodes,n));permissions(x.needs,available.filter(k=>k!=='inference'));bool(x.enabled);
    ensure(x.roles.length&&x.nodes.length&&x.needs.length,'请为工具指定职责、节点和所需权限。');
  }
  for(const m of members.values()){
    choice(m.kind,Object.keys(R.roles));string(m.role,50);string(m.name,50);
    ensure(m.kind==='custom'?normalize(m.role)!=='总设计师':m.role===R.roles[m.kind][0],'请以职责模板设置成员角色。');
    string(m.description,1000);string(m.avatar,12,true);string(m.persona,2000,true);choice(m.color,Object.keys(R.colors));
    bool(m.temporary);bool(m.candidate);ensure(!(m.candidate&&m.temporary),'临时成员不能成为接管候选。');
    for(const k of ['parent','proxy'])if(m[k]!=='')uuid(m[k]);
    if(m.fallback!==undefined)bool(m.fallback);
    budget(m);permissions(m.grants,R.maximum(m.kind));
    set(m.nodes,id=>pick(nodes,id));
    set(m.models,id=>{
      const model=pick(models,id);
      if(!m.nodes.includes(model.node))reject(403,'NODE_DENIED','模型所在节点不在成员授权范围。');
    });
    set(m.toolIds,id=>{
      const tool=pick(tools,id);
      if(!tool.roles.includes(m.kind)||!tool.needs.every(k=>m.grants.includes(k))||
        !tool.nodes.some(n=>m.nodes.includes(n)&&tool.needs.every(k=>nodes.get(n).grants.includes(k))))
        reject(403,'TOOL_DENIED','工具超出成员职责、节点或授权范围。');
    });
  }
  noCredentials(team);
  return {members,nodes,models,accounts,tools,lead:graph(members)};
}
function inspect(team,m,refs,actor){
  const limits={};
  for(const k of ['parallel','minutes','cents','tokens'])limits[k]=Math.min(team[k],m[k]);
  const nodes=m.nodes.map(id=>{
    const node=refs.nodes.get(id);
    const grants=m.grants.filter(k=>k==='coordinate'||node.grants.includes(k));
    const tools=m.toolIds.filter(key=>{
      const tool=refs.tools.get(key);
      return node.enabled&&tool.enabled&&tool.nodes.includes(id)&&tool.needs.every(n=>grants.includes(n));
    });
    return {id,name:node.name,type:node.type,enabled:node.enabled,grants:node.enabled?grants:[],tools,parallel:Math.min(node.parallel,limits.parallel)};
  });
  const models=m.models.map(id=>{
    const x=refs.models.get(id),node=nodes.find(n=>n.id===x.node);
    return {id,name:x.name,channel:x.channel,node:x.node,quota:quotaId(actor,refs.accounts.get(x.account)),
      parallel:Math.min(x.parallel,node.parallel),status:x.enabled&&node.enabled?'configured':'disabled',
      reason:!node.enabled?'节点已停用':!x.enabled?'模型已停用':'仅已配置，尚未验证真实连接',verified:false};
  });
  return {id:m.id,nodes,models,limits,roleMax:R.maximum(m.kind),grants:m.grants};
}
function probe(team,actor,input){
  object(input,['member','model','toolIds','real']);
  const refs=validate(team),m=pick(refs.members,uuid(input.member));
  const effective=inspect(team,m,refs,actor);
  const model=effective.models.find(x=>x.id===uuid(input.model));
  if(!model)reject(403,'MODEL_DENIED','模型不在用户指定的候选范围。');
  const node=effective.nodes.find(n=>n.id===model.node);
  set(input.toolIds,uuid);
  if(model.status==='disabled')reject(409,'DISABLED_RESOURCE',model.reason);
  if(!input.toolIds.every(id=>node.tools.includes(id)))reject(403,'TOOL_DENIED','目标节点未获准使用该工具。');
  bool(input.real);
  if(input.real)reject(409,'NOT_VERIFIED','资源未完成真实联调，未发起模型调用。');
  return {simulated:true,verified:false,message:'模拟检查通过，仅核对成员、候选模型与工具权限，未连接真实资源。',node,model};
}
module.exports={validate,inspect,probe,quotaId,providerAccount,normalize,inventory,pick,budget,set,permissions};
