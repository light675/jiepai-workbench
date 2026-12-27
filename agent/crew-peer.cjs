'use strict';

// Text-only role calls on an already paired, authenticated worker. The packet cannot
// select an executable, working directory, provider URL, profile file or shell.
const fs=require('node:fs'),path=require('node:path');
const {ensure,reject,string,object,uuid,integer}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {stable}=require('../dist/project-access.js');
const {safeText}=require('./workbox.cjs');
const Roles=require('./role-models.cjs');
const Rights=require('./resource-policy.cjs');
const CLI=require('./cli.cjs');
const cleanCode=reason=>Object.hasOwn(CLI.messages,reason)?reason:'EXIT';
const status=msg=>Object.assign(Error(msg),{expose:true,code:'DEVICE_WAIT',waiting:true});
const wire=['type','session','epoch','id'];
function boundSelection(m,tool,check){
  const r=tool.resource;
  ensure(['codex','opencode'].includes(tool.type)&&check?.version);
  if(Roles.dynamic(r)){
    const selected=Roles.select({channel:r.channel,name:m.model,...(m.terms==='paid'?{billing:m.cents?{kind:'metered',upperCents:m.cents}:{kind:'accepted'}}:
      m.terms==='included'?{billing:{kind:'included'}}:{})},check.catalog,{cents:Number.MAX_SAFE_INTEGER});
    ensure(selected.terms===m.terms);
    return Roles.resolve(r,selected);
  }
  ensure(r.model===m.model&&r.terms===m.terms&&!Roles.codexRole(r));
  return r;
}
async function runText({tools,details,state,driver},packet,signal,timeoutMs){
  const tool=tools.find(x=>x.id===packet.adapter);
  const check=details.get(packet.adapter);
  ensure(tool&&check);
  const resource=boundSelection(packet,tool,check);
  const dir=fs.mkdtempSync(path.join(state,'dialog-'));
  try{
    const result=await driver.start({resource,version:check,signal,dir,onPid:()=>{},input:packet.input,emit:()=>{},
      timeoutMs:Math.min(timeoutMs,tool.timeout*1000)}).done;
    if(result.error)return {error:cleanCode(result.error)};
    Roles.confirm({...resource,roleSelected:true},result.observedModel);
    const payload=JSON.stringify(result.output);
    ensure(Buffer.byteLength(payload)<=98304);
    safeText(payload);
    return {output:result.output};
  }finally{
    try{if(!fs.lstatSync(dir).isSymbolicLink())fs.rmSync(dir,{force:true,recursive:true,maxRetries:3});}catch{}
  }
}
function worker({cfg,tools,can,meters,busy,connection}){
  const running=new Map(),seen=new Map();
  function cancel(){
    for(const job of running.values())job.abort();
  }
  function message(m){
    if(!['crew-call','crew-stop'].includes(m.type))return false;
    const id=uuid(m.id),peer=connection();
    if(m.type==='crew-stop'){
      object(m,wire);running.get(id)?.abort();return true;
    }
    const reply=out=>{if(peer&&peer===connection())peer.send('crew-result',{id,...out});};
    object(m,[...wire,'policy','input','model','terms','cents','adapter','expires']);
    const now=Date.now();
    for(const [token,expires] of seen)if(expires<=now)seen.delete(token);
    if(running.has(id))return true;
    if(!can()||seen.has(id)||m.expires<=now||m.expires>cfg.expires||m.expires>now+3601000){
      reply({error:'TERMS'});return true;
    }
    if(running.size+busy()>=cfg.parallel){reply({error:'BUSY'});return true;}
    try{
      const info=tools.capabilities(),a=info.adapters.find(x=>x.id===m.adapter);
      ensure(typeof tools.chat==='function'&&a?.quota&&['connected','tested'].includes(a.status)&&m.policy===info.policy);
      ensure(string(m.model,512)&&string(m.terms,32)&&integer(m.expires,1));
      if(m.cents!==null)integer(m.cents,1,1000000000);
      safeText(string(m.input,98304));
      require('./worker-tools.cjs').resources(tools.rules,meters());
    }catch{reply({error:'TERMS'});return true;}
    const controller=new AbortController();
    const expires=m.expires-now;
    seen.set(id,m.expires);running.set(id,controller);
    const timer=setTimeout(()=>controller.abort(),expires).unref();
    Promise.resolve().then(()=>tools.chat(m,controller.signal,expires)).then(
      result=>reply(result.error==='UNCONFIRMED'?result:controller.signal.aborted?{error:'CANCELLED'}:result),
      e=>reply({error:cleanCode(e.reason||e.code)})).catch(()=>{}).finally(()=>{clearTimeout(timer);running.delete(id);});
    return true;
  }
  return {message,cancel,count:()=>running.size};
}
function remoteChoice(req,key,memberId,gt){
  const {store,actor}=req,{db,network}=store;
  const pick=gt.selected(req,key,memberId);
  if(!network||!store.remoteJobs.enabled()||!pick?.source.remote)
    reject(403,'CHAT_DENIED','请在团队与资源中开启已配对节点的文本对话。');
  const team=require('./teams.cjs').state(db,key);
  ensure(team.enabled);
  const refs=Rights.validate(team.config),member=refs.members.get(memberId);
  ensure(member);
  const rights=Rights.inspect(team.config,member,refs,actor);
  const model=rights.models.find(x=>x.status==='configured');
  const node=model&&rights.nodes.find(n=>n.id===model.node&&n.enabled&&n.type==='remote');
  ensure(node?.grants.includes('read')&&(pick.source.localOnly||['network','inference'].some(x=>node.grants.includes(x))),'角色缺少远端模型权限。');
  const s=network.clients.get(node.id);
  const device=require('./nodes.cjs').scoped(db,actor,node.id);
  ensure(device?.status==='paired','该成员的工作端已取消配对。');
  if(!s?.metrics||s.at<=Date.now()-network.lifetime)throw status('工作端离线，等待重新连接。');
  network.assertCurrent(s);
  const adapter=s.info.adapters.find(a=>a.id===pick.source.adapter&&a.type===model.channel&&a.quota&&
    hash(stable(['remote',node.id,device.revision,s.info.policy,a.id,a.quota]))===pick.source.id&&['connected','tested'].includes(a.status)&&
    [a.quota,Rights.providerAccount(a.quota,model.name)].some(x=>Rights.quotaId(actor,x)===model.quota)&&
    (Roles.dynamic(a)?Roles.listed(a.catalog,model.name):a.model===model.name));
  ensure(adapter,'工作端没有与此角色匹配的在线模型，请重新扫描。');
  const selected=Roles.dynamic(adapter)?Roles.select(refs.models.get(model.id),adapter.catalog,{cents:Number.MAX_SAFE_INTEGER}):
    {model:model.name,terms:adapter.terms};
  ensure(!refs.models.get(model.id).endpoint,'请使用执行端已确认的模型来源。');
  const expires=Math.min(s.info.expires,Date.now()+adapter.timeout*1000);
  ensure(expires>Date.now(),'工作端许可已过期。');
  return {s,node,model:selected.model,team,member,packet:{policy:s.info.policy,adapter:adapter.id,model:selected.model,
    terms:selected.terms,cents:selected.cents??null,expires}};
}
function hub(network){
  const pending=new Map();
  function lost(s){
    for(const task of pending.values())if(task.s===s)task.finish({error:'UNCONFIRMED'});
  }
  function message(s,m){
    if(m.type!=='crew-result')return false;
    object(m,[...wire,'output','error']);
    const active=pending.get(uuid(m.id));
    if(active?.s!==s)return true;
    if(m.error)active.finish({error:m.error==='BUSY'?'BUSY':cleanCode(m.error)});
    else{
      ensure(m.output&&typeof m.output==='object'&&Buffer.byteLength(JSON.stringify(m.output))<=98304);
      active.finish({output:m.output});
    }
    return true;
  }
  function run({s,packet},id,input,signal){
    if(signal.aborted)return Promise.resolve({error:'CANCELLED'});
    network.assertCurrent(s);
    const slots=[...pending.values()].filter(x=>x.s===s).length+s.metrics.running.length;
    if(slots>=s.info.parallel)throw status('工作端仍在忙，等待空闲。');
    ensure(!pending.has(id));
    return new Promise(resolve=>{
      function finish(result){
        if(!pending.delete(id))return;
        clearTimeout(timeout);signal.removeEventListener('abort',stop);
        resolve(result);
      }
      function stop(){
        try{network.send(s,'crew-stop',{id});}catch{}
        clearTimeout(timeout);
        timeout=setTimeout(()=>finish({error:'UNCONFIRMED'}),12000).unref();
      }
      let timeout=setTimeout(stop,Math.max(1,packet.expires-Date.now())).unref();
      signal.addEventListener('abort',stop,{once:true});
      pending.set(id,{s,finish});
      try{if(!network.send(s,'crew-call',{id,...packet,input}))finish({error:'OFFLINE'});}
      catch{finish({error:'OFFLINE'});}
    });
  }
  return {run,message,lost};
}
module.exports={runText,worker,remoteChoice,hub,boundSelection};
