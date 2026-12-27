'use strict';
// Local, offline authoring only. This module is deliberately not exposed by the HTTP service.
const fs=require('node:fs'),path=require('node:path');
const {ensure,object,integer}=require('./contracts.cts');
const {checkedPath}=require('./database.cjs');
const {privateFile,validate}=require('./hub.cjs');
const {readOptions}=require('./node-worker.cjs');
const {authorized}=require('./worker-tools.cjs');
const {binaryHash,resource,executable}=require('./permit.cjs');
const W=require('./node-wire.cjs'),S=require('./ssh-access.cjs'),F=require('./workbox.cjs');
function input(name){
  return JSON.parse(privateFile(path.resolve(name),true).toString('utf8').replace(/^\uFEFF/,''));
}
function fresh(file,body){
  const out=checkedPath(path.resolve(file));
  F.folder(path.dirname(out));
  fs.writeFileSync(out,JSON.stringify(body,null,2)+'\n',{mode:0o600,flag:'wx',flush:true});
  return out;
}
function pin(tool){
  if(tool.type==='check'){
    const sha256=W.digest(privateFile(tool.script,false,65536));
    ensure(!tool.sha256||tool.sha256===sha256,'本机检查程序与已确认版本不同。');
    return {...tool,sha256};
  }
  if(!['opencode','codex','agy'].includes(tool.type))return tool;
  const r=resource(tool.resource,false,true);
  ensure(path.isAbsolute(tool.resource.exe));
  const exe=executable(r.exe,r.channel,r.binaryHash);
  return {...tool,resource:{...r,binaryHash:binaryHash(exe)}};
}
function prepare(file,source,destination,minutes){
  const {cfg,keys}=readOptions(file);
  const draft=input(source);
  object(draft,['adapters','roots','parallel','limits','terminal','reconnect','telemetry']);
  ensure(draft.telemetry===undefined||typeof draft.telemetry==='boolean');
  ensure(Array.isArray(draft.adapters)&&Array.isArray(draft.roots));
  const result={...cfg,roots:draft.roots,adapters:draft.adapters.map(pin),parallel:integer(draft.parallel,1,12),
    limits:draft.limits||{},terminal:draft.terminal||null,reconnect:draft.reconnect,telemetry:draft.telemetry===true,
    expires:Date.now()+integer(minutes,1,43200)*60000};
  ensure(typeof result.reconnect==='boolean');
  const state=checkedPath(cfg.state),out=checkedPath(path.resolve(destination));
  ensure(!F.inside(state,out)&&path.dirname(out)===path.dirname(path.resolve(file)),'请在设备私有配置目录另存新文件。');
  for(const r of result.roots)if(r.dir){
    const root=F.folder(checkedPath(r.dir));
    ensure(!F.inside(root,out)&&!F.inside(root,path.resolve(source))&&!F.inside(root,path.resolve(file))&&
      (!result.terminal||!F.inside(root,result.terminal)),'请将配置保存在工作区之外。');
  }
  if(result.terminal)ensure(S.tunnelConfig(result.terminal).expires>Date.now(),'终端本机许可已过期。');
  fs.mkdirSync(state,{mode:0o700,recursive:true});
  const caps=authorized(result).capabilities();
  for(const r of result.roots)if(r.modes.includes('fixed')){
    const m=caps.roots.find(x=>x.id===r.id);
    ensure(m?.modes.includes('fixed')&&m.entries===r.files.length,'固定目录清单未通过校验。');
  }
  const dest=fresh(out,result);
  return {file:dest,id:keys.id,fingerprint:W.fingerprint(keys.publicKey),tools:caps.adapters.map(a=>[a.id,a.status]),
    roots:caps.roots.map(r=>[r.id,r.files.length,r.modes]),expires:caps.expires,policy:caps.policy};
}
function consoleProfile(source,dir){
  const {entries}=input(source);
  const key=W.random(),value={entries,accessHash:W.digest(key)},folder=checkedPath(path.resolve(dir));
  fs.mkdirSync(folder,{mode:0o700});
  const profile=fresh(path.join(folder,'terminal.json'),value);
  const cfg=S.consoleConfig(profile);
  ensure(cfg.entries.length&&cfg.entries.every(e=>e.expires>Date.now()),'配置中缺少有效授权。');
  const access=path.join(folder,'terminal.secret');
  fs.writeFileSync(access,key+'\n',{mode:0o600,flag:'wx',flush:true});
  return {profile,access,count:cfg.entries.length};
}
function check(type,file){
  const ref=checkedPath(path.resolve(file));
  if(type==='controller'){
    const c=validate(input(ref));
    if(c.terminalConfig)ensure(S.consoleConfig(c.terminalConfig).accessHash!==c.accessHash);
    return {type,origin:c.origin,bind:c.bind,dispatch:c.dispatch===true,terminal:!!c.terminalConfig};
  }
  if(type==='tunnel'){
    const {listen,target,reconnect,startup,expires}=S.tunnelConfig(ref);
    ensure(expires>Date.now());return {type,listen,target,reconnect,startup,expires};
  }
  if(type==='gate'){
    const {user,role,root,read,create,expires}=require('./ssh-gate.cjs').authorize(input(ref));
    ensure(expires>Date.now()&&!F.inside(root,ref));
    for(const name of read)F.readText(root,name);
    return {type,user,role,read:read.length,create:create.length,expires};
  }
  if(type==='terminal'){
    const {entries}=S.consoleConfig(ref);
    ensure(entries.length&&entries.every(e=>e.expires>Date.now()));
    return {type,devices:entries.map(e=>({device:e.id,port:e.listen,expires:e.expires}))};
  }
  if(type==='node'){
    const {cfg,keys}=readOptions(ref);
    const c=authorized(cfg).capabilities();
    ensure(c.expires>Date.now());
    if(cfg.terminal)check('tunnel',cfg.terminal);
    for(const a of cfg.adapters)if(a.resource)executable(a.resource.exe,a.type,a.resource.binaryHash);
    ensure(!c.adapters.some(a=>a.status==='unavailable')&&cfg.roots.every((r,i)=>r.modes.length===c.roots[i].modes.length));
    return {type,id:keys.id,policy:c.policy,expires:c.expires,roots:c.roots.length,tools:c.adapters.length};
  }
  throw Error('不支持的检查项');
}
if(require.main===module){
  try{
    const [op,...args]=process.argv.slice(2);
    const result=op==='prepare'&&args.length===4?prepare(args[0],args[1],args[2],Number(args[3])):
      op==='terminal'&&args.length===2?consoleProfile(...args):op==='check'&&args.length===2?check(...args):null;
    ensure(result,'用法见部署与设备管理。');
    console.log(JSON.stringify(result,null,2));
  }catch(e){console.error(e.expose?e.message:'校验未通过。请核对路径、权限、文件格式和输出位置。');process.exitCode=1;}
}
module.exports={prepare,consoleProfile,check};
