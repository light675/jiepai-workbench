'use strict';
// Keep only confirmed CLI level IDs. Never publish provider settings, model
// descriptions, arbitrary variants (which can change headers/body) or secrets.
const ids=['none','minimal','low','medium','high','xhigh','max','ultra','persistent'];
const valid=x=>ids.includes(x);
const unique=items=>ids.filter(id=>items.includes(id));
const agyFamily=model=>/^([A-Za-z0-9][A-Za-z0-9_.-]*)-(none|low|medium|high|xhigh|max)$/.exec(model);
const bad=()=>{throw Object.assign(Error('当前模型或 CLI 不支持所选推理强度，请刷新目录后重选。'),
  {status:409,code:'EFFORT',reason:'EFFORT',expose:true});};
function shape(channel,model,row,names){
  if(!Array.isArray(row?.levels)||row.levels.length>32||typeof model!=='string'||
      !['codex','agy','opencode'].includes(channel))return;
  let levels=unique(row.levels),defaultLevel=levels.includes(row.defaultLevel)?row.defaultLevel:'';
  if(channel==='agy'){
    const family=agyFamily(model);
    if(!family)return;
    levels=levels.filter(id=>names.has(family[1]+'-'+id));
    if(!levels.includes(family[2])||levels.length<2)return;
    defaultLevel=family[2];
  }
  if(channel==='opencode'&&model.includes('#'))return;
  if(levels.length)return {levels,defaultLevel};
}
function verified(raw,catalog,channel){
  const result={};
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||!Array.isArray(catalog))return result;
  const names=new Set(catalog);
  let size=0;
  for(const model of names){
    if(typeof model!=='string'||!model||model.length>512||Object.hasOwn(Object.prototype,model)||!Object.hasOwn(raw,model))continue;
    const row=shape(channel,model,raw[model],names);
    if(!row)continue;
    size+=Buffer.byteLength(JSON.stringify([model,row]));
    if(size>128*1024)break;
    result[model]=row;
  }
  return result;
}
function codex(entries,catalog,help){
  if(!/--(?:effort|config)\b/.test(help))return {};
  const raw=Object.create(null);
  for(const m of entries){
    if(!Array.isArray(m?.supported_reasoning_levels))continue;
    raw[m.slug]={levels:m.supported_reasoning_levels.map(v=>typeof v==='string'?v:v?.effort),
      defaultLevel:m.default_reasoning_level};
  }
  return verified(raw,catalog,'codex');
}
function agy(catalog,help){
  const line=help.split(/\r?\n/).find(s=>/^\s*--effort\b/.test(s));
  if(!line)return {};
  const supported=line.split(/[^\w]+/).filter(valid);
  const allowed=supported.length?supported:ids;
  const raw=Object.fromEntries(catalog.map(model=>[model,{levels:allowed}]));
  return verified(raw,catalog,'agy');
}
function opencode(catalog,help,rows=[]){
  if(!/#variant\b/i.test(help))return {};
  const raw=Object.create(null);
  for(const name of catalog){
    const [base,id]=name.split('#');
    if(valid(id))(raw[base]??={levels:[]}).levels.push(id);
  }
  for(const row of rows){
    if(row?.enabled===false||!Array.isArray(row?.variants))continue;
    const id=row.providerID+'/'+row.modelID;
    const options=raw[id]??={levels:[]};
    for(const v of row.variants){
      const level=v?.id;
      if(!valid(level)||v.enabled===false||v.disabled||v.settings?.reasoningEffort&&v.settings.reasoningEffort!==level)continue;
      options.levels.push(level);
    }
    if(valid(row.settings?.reasoningEffort))options.defaultLevel=row.settings.reasoningEffort;
  }
  return verified(raw,catalog,'opencode');
}
function levels({channel,model},check){
  const catalog=check?.catalog??(check?.fixedModel?[check.fixedModel]:[]);
  const data=check?.reasoning;
  const row=data&&Object.hasOwn(data,model)&&Array.isArray(catalog)&&catalog.includes(model)&&
    shape(channel,model,data[model],new Set(catalog));
  if(row)return {...row,hint:channel==='agy'?'按当前账号已列出的同系列模型切换档位。':'只影响该成员之后发起的请求。'};
  const hint=channel==='opencode'&&model.includes('#')?'当前模型 ID 已指定变体。':
    '当前工具未提供可核实的推理档位，沿用模型默认设置。';
  return {levels:[],defaultLevel:'',hint};
}
function validate(resource,value,check){
  if(value===undefined||value==='default')return 'default';
  if(!valid(value)||!levels(resource,check).levels.includes(value))bad();
  return value;
}
// All call sites that launch a process must use effectiveModel(). target()
// is also used to match the final receipt after its checks have completed.
function target({channel,model,effort}){
  if(effort===undefined||effort==='default'||channel==='codex')return model;
  if(!valid(effort))bad();
  if(channel==='agy')return (agyFamily(model)?.[1]||bad())+'-'+effort;
  if(channel==='opencode'&&!model.includes('#'))return model+'#'+effort;
  bad();
}
function effectiveModel(resource,check){
  validate(resource,resource.effort,check);
  return target(resource);
}
module.exports={levels,validate,effectiveModel,target,verified,codex,agy,opencode};
