'use strict';
// Optional operator-only profile. No credentials, API URLs or executable paths come from a project.
const fs=require('node:fs'),path=require('node:path');
const {ensure,object,string}=require('./contracts.cts');
const {folder}=require('./workbox.cjs');
const {identifier}=require('./role-models.cjs');
const safeId=k=>/^[a-zA-Z0-9][a-zA-Z0-9_.+-]{0,79}$/.test(k)&&!['constructor','prototype','__proto__'].includes(k);
function privateDir(dir){
  const p=folder(dir);
  ensure(process.platform==='win32'||!(fs.statSync(p).mode&0o077));
  return p;
}
function materialize(profile,model,env,config){
  object(profile,['providers','loginData','localOnly']);
  if(profile.localOnly===true){
    ensure(!profile.loginData);
    env.OPENCODE_DISABLE_MODELS_FETCH='1';
    for(const k of Object.keys(env))if(/^(?:https?|no)_proxy$/i.test(k))delete env[k];
    env.NO_PROXY='localhost,127.0.0.1';
  }
  const catalog=model==='@role',selected=model.split('/')[0];
  if(profile.loginData){
    const p=privateDir(profile.loginData);
    ensure(path.basename(p)==='jiepai-opencode');
    env.XDG_DATA_HOME=p;
  }
  const providers=profile.providers??{};
  ensure(providers&&typeof providers==='object'&&!Array.isArray(providers));
  const custom=Object.create(null);
  for(const [id,entry] of Object.entries(providers)){
    ensure(safeId(id));object(entry,['env','endpoint','models','key']);
    if(!catalog&&selected!==id)continue;
    if(profile.localOnly===true)ensure(!entry.env&&entry.endpoint);
    if(entry.env){
      ensure(typeof entry.env==='object'&&!Array.isArray(entry.env));
      for(const [key,value] of Object.entries(entry.env)){
        ensure(/^[A-Z][A-Z0-9_]{0,60}_(?:API_KEY|ACCESS_KEY_ID|SECRET_ACCESS_KEY|AUTH_TOKEN|SESSION_TOKEN|TOKEN|API_TOKEN)$/.test(key)
          &&!/^(?:OPENCODE_(?:SERVER|CONFIG)|GIT|NPM|NODE|JIEPAI|SSH|PATH|CODEX)_/.test(key));
        ensure(!/[\r\n]/.test(string(value,8192))&&!Object.hasOwn(env,key));
        env[key]=value;
      }
    }
    if(entry.endpoint||entry.models||entry.key){
      const u=new URL(string(entry.endpoint,512));
      if(profile.localOnly===true)ensure(['127.0.0.1','[::1]','localhost'].includes(u.hostname));
      ensure((u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','[::1]','localhost'].includes(u.hostname))&&
        !u.username&&!u.password&&!u.search&&!u.hash&&!/[{}]/.test(entry.endpoint));
      ensure(Array.isArray(entry.models)&&entry.models.length&&entry.models.length<=8192);
      const models=Object.create(null);
      for(const name of entry.models){
        identifier(id+'/'+name);
        ensure(!name.includes('#')&&!['constructor','prototype','__proto__'].includes(name));
        models[name]={name};
      }
      const settings={baseURL:u.href};
      if(entry.key!==undefined){
        ensure(!/[\r\n{}]/.test(string(entry.key,8192)));
        settings.apiKey=entry.key;
      }
      custom[id]={package:'@opencode/ai/providers/openai-compatible',settings,models};
    }
  }
  if(profile.localOnly===true){
    const choices=Object.entries(custom).flatMap(([id,p])=>Object.keys(p.models).map(name=>id+'/'+name));
    ensure(choices.length&&(catalog||choices.includes(model.split('#')[0])));
  }
  if(Object.keys(custom).length)env.OPENCODE_CONFIG_CONTENT=JSON.stringify({...config,providers:custom});
}
function apply(resource,env,config){
  const file=resource.profileFile||process.env.JIEPAI_OPENCODE_PROFILE;
  if(!file)return;
  try{
    ensure(path.isAbsolute(file));
    privateDir(path.dirname(file));
    const data=require('./hub.cjs').privateFile(file,true,512*1024);
    const profile=JSON.parse(data.toString('utf8').replace(/^\uFEFF/,''));
    materialize(profile,resource.model,env,config);
    return require('node:crypto').createHash('sha256').update(data).digest('hex');
  }catch{
    throw Object.assign(Error('请在工作端核对 OpenCode 专用账号配置与权限。'),{reason:'PROFILE'});
  }
}
module.exports={apply,materialize};
