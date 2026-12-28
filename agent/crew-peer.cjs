'use strict';

// Role calls on a paired, authenticated worker. Execution additionally requires
// explicit worker opt-in and an approved project reference, never a raw path,
// executable, provider URL, profile file or command supplied by the hub.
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
const workTime=600000;
const enabled=()=>process.env.JIEPAI_CREW_WORK==='1';
function workDirectory(work){
  try{
    ensure(enabled());
    const cwd=require('./direct-work.cjs').resolveWorker(work);
    ensure(typeof cwd==='string'&&path.isAbsolute(cwd));
    return cwd;
  }catch{throw Object.assign(Error('工程目录不可用。'),{reason:'WORKSPACE'});}
}
function boundSelection(m,tool,check){
  const r=tool.resource;
  ensure(['codex','opencode','agy'].includes(tool.type)&&r.channel===tool.type&&check?.version);
  if(Roles.subscription(r)){
    ensure(r.mode==='read'&&r.endpoint===''&&m.terms==='subscription'&&m.cents===null);
    if(!check.catalog?.includes(Roles.subscriptionId(r,m.model)))throw Object.assign(Error(),{reason:'NO_MODEL'});
    return Roles.resolve(r,{model:m.model,terms:'subscription'});
  }
  if(Roles.dynamic(r)){
    const selected=Roles.select({channel:r.channel,name:m.model,...(m.terms==='paid'?{billing:m.cents?{kind:'metered',upperCents:m.cents}:{kind:'accepted'}}:
      m.terms==='included'?{billing:{kind:'included'}}:{})},check.catalog,{cents:Number.MAX_SAFE_INTEGER});
    ensure(selected.terms===m.terms);
    return Roles.resolve(r,selected);
  }
  ensure(tool.type!=='agy'&&r.model===m.model&&r.terms===m.terms&&!Roles.codexRole(r));
  return r;
}
// Only an explicit rate limit from a free provider before the first event
// can be retried. Never replay a partial answer, command, charge or write.
async function freeAttempt({resource,workDir,deadline,signal,current},call){
  const first=await call();
  if(!workDir||resource.channel!=='opencode'||resource.terms!=='free'||!Roles.free(resource.model)||
     first.error!=='QUOTA'||first.rateLimitedBeforeStart!==true||deadline-Date.now()<=30000||!current?.())return first;
  await require('node:timers/promises').setTimeout(15000,undefined,{signal});
  signal.throwIfAborted();
  if(!current()||Date.now()>=deadline)return {error:'CANCELLED'};
  return call();
}
async function runText({tools,details,state,driver},packet,signal,timeoutMs,{onText,current}={}){
  const deadline=Date.now()+timeoutMs;
  const tool=tools.find(x=>x.id===packet.adapter);
  const check=details.get(packet.adapter);
  ensure(tool&&check);
  const selected=boundSelection(packet,tool,check);
  // Resolve after any cold probe and immediately before spawning. The temporary
  // credentials/config directory is never the project and is the only cleanup target.
  const workDir=packet.work===undefined?undefined:workDirectory(packet.work);
  // A legacy fixed adapter has no role catalog. Preserve its original provider
  // profile and require the driver to verify the exact model probed on this host.
  const resource=workDir&&!selected.roleSelected?{...selected,fixedRoleSelected:true}:selected;
  return freeAttempt({resource,workDir,deadline:Math.min(deadline,packet.expires||deadline),signal,
    current:()=>current?.()&&details.get(packet.adapter)===check},async()=>{
    signal.throwIfAborted();
    if(workDir&&workDirectory(packet.work)!==workDir)return {error:'WORKSPACE'};
    const dir=fs.mkdtempSync(path.join(state,'dialog-'));
    try{
      const result=await driver.start({resource,version:check,signal,dir,...(workDir?{workDir}:{}),
        onPid:()=>{},input:packet.input,emit:()=>{},onText,
        timeoutMs:Math.max(1,Math.min(deadline-Date.now(),Math.max(tool.timeout*1000,workDir?workTime:0)))}).done;
      if(result.error)return {error:workDir&&result.error==='BUSY'?'UNCONFIRMED':cleanCode(result.error),
        ...(result.rateLimitedBeforeStart?{rateLimitedBeforeStart:true}:{})};
      Roles.confirm({...resource,roleSelected:true},result.observedModel);
      const payload=JSON.stringify(result.output);
      ensure(Buffer.byteLength(payload)<=98304);
      safeText(payload);
      return {output:result.output};
    }finally{
      try{if(!fs.lstatSync(dir).isSymbolicLink())fs.rmSync(dir,{force:true,recursive:true,maxRetries:3});}catch{}
    }
  }).then(out=>out.error?{error:out.error}:out);
}
function worker({cfg,tools,can,meters,busy,connection}){
  const running=new Map(),seen=new Map(),directories=new Set();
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
    object(m,[...wire,'policy','input','model','terms','cents','adapter','expires','stream','work']);
    if(m.stream!==undefined)ensure(typeof m.stream==='string'&&/^[a-f0-9]{64}$/.test(m.stream));
    const now=Date.now();
    for(const [token,expires] of seen)if(expires<=now)seen.delete(token);
    if(running.has(id))return true;
    if(!can()||seen.has(id)||m.expires<=now||m.expires>cfg.expires||m.expires>now+3601000){
      reply({error:'TERMS'});return true;
    }
    if(m.work!==undefined){
      try{
        ensure(enabled());
        require('./direct-work.cjs').validateWork(m.work);
      }catch{reply({error:'WORKSPACE'});return true;}
    }
    // A duplicate directory import may have a different project scope. Lock
    // the filesystem identity through cancellation and child process exit.
    const directory=m.work?.identity;
    if(running.size+busy()>=cfg.parallel||directories.has(directory)){reply({error:'BUSY'});return true;}
    try{
      const info=tools.capabilities(),a=info.adapters.find(x=>x.id===m.adapter);
      ensure(typeof tools.chat==='function'&&a?.quota&&['connected','tested','configured','unavailable'].includes(a.status)&&m.policy===info.policy);
      if(Roles.subscription(a))ensure(Roles.subscriptionId(a,m.model)&&m.terms==='subscription'&&m.cents===null);
      ensure(string(m.model,512)&&string(m.terms,32)&&integer(m.expires,1));
      if(m.cents!==null)integer(m.cents,1,1000000000);
      safeText(string(m.input,98304));
      require('./worker-tools.cjs').resources(tools.rules,meters());
    }catch{reply({error:'TERMS'});return true;}
    const controller=new AbortController();
    const expires=m.expires-now;
    seen.set(id,m.expires);running.set(id,controller);
    if(directory)directories.add(directory);
    const timer=setTimeout(()=>controller.abort(),expires).unref();
    const current=()=>!!peer&&peer===connection()&&running.get(id)===controller&&can()&&
      !controller.signal.aborted&&Date.now()<m.expires;
    let seq=0,last=0,total=0,waiting,flushTimer;
    function flush(){
      clearTimeout(flushTimer);flushTimer=null;
      if(!waiting||!current()||seq>=512||total+Buffer.byteLength(waiting)>8*1024*1024)return;
      last=Date.now();total+=Buffer.byteLength(waiting);
      try{peer.send('crew-result',{id,stream:m.stream,seq:++seq,text:waiting});}
      catch{/* Preview delivery cannot fail the underlying invocation. */}
      waiting=null;
    }
    // Coalesce cumulative snapshots to stay below the node's message limit
    // even with twelve simultaneous roles. Only a final frame completes a call.
    const onText=m.stream?text=>{
      if(typeof text!=='string'||!text||Buffer.byteLength(text)>98304||controller.signal.aborted||running.get(id)!==controller)return;
      try{waiting=safeText(text);}catch{return;}
      if(Date.now()-last>=400)flush();
      else if(!flushTimer)flushTimer=setTimeout(flush,400-(Date.now()-last)).unref();
    }:undefined;
    const onProbe=()=>{if(current())peer.pulse?.();};
    Promise.resolve().then(()=>tools.chat(m,controller.signal,expires,{onText,current,onProbe})).then(
      result=>{
        if(!result.error&&waiting)flush();
        // Only a refusal before launch can be retried as BUSY. Once admitted,
        // the CLI might already have modified the user's project.
        if(directory&&result.error==='BUSY'){reply({error:'UNCONFIRMED'});return;}
        reply(result.error==='UNCONFIRMED'?result:controller.signal.aborted?{error:'CANCELLED'}:result);
      },
      e=>reply({error:controller.signal.aborted?'CANCELLED':cleanCode(e.reason||e.code)}))
      .catch(()=>{}).finally(()=>{
        clearTimeout(flushTimer);clearTimeout(timer);running.delete(id);
        if(directory)directories.delete(directory);
      });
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
    hash(stable(['remote',node.id,device.revision,s.info.policy,a.id,a.quota]))===pick.source.id&&
    [a.quota,Rights.providerAccount(a.quota,model.name)].some(x=>Rights.quotaId(actor,x)===model.quota));
  ensure(adapter,'工作端没有与此角色匹配的在线模型，请重新扫描。');
  const cold=s.crewStream&&['configured','unavailable'].includes(adapter.status);
  ensure(cold||['connected','tested'].includes(adapter.status),'工作端未确认模型目录，请重新扫描。');
  // A stored selection can route the first request after a restart. The worker
  // must still probe this exact adapter and validate the slug before inference.
  const catalog=cold?pick.source.catalog:adapter.catalog;
  const item=refs.models.get(model.id);
  ensure(item.name===pick.model.name&&!item.endpoint,'请使用执行端已确认的模型来源。');
  let selected={model:model.name,terms:adapter.terms};
  if(Roles.dynamic(adapter))selected=Roles.select(item,catalog,{cents:Number.MAX_SAFE_INTEGER});
  else if(Roles.subscription(adapter)){
    ensure(!item.billing&&catalog?.includes(Roles.subscriptionId(adapter,model.name)),'请刷新工作端的订阅模型目录。');
  }else ensure(adapter.model===model.name,'工作端的固定模型已改变。');
  const expires=Math.min(s.info.expires,Date.now()+adapter.timeout*1000);
  ensure(expires>Date.now(),'工作端许可已过期。');
  return {s,scope:key,node,model:selected.model,team,member,packet:{policy:s.info.policy,adapter:adapter.id,model:selected.model,
    terms:selected.terms,cents:selected.cents??null,expires}};
}
function hub(network){
  const pending=new Map();
  function lost(s){
    for(const task of pending.values())if(task.s===s)task.finish({error:'UNCONFIRMED'});
  }
  function message(s,m){
    if(m.type!=='crew-result')return false;
    const active=pending.get(uuid(m.id));
    if(!active||active.s!==s||active.session!==m.session||active.epoch!==m.epoch||
       s.session!==active.session||s.epoch!==active.epoch||s.id!==active.node)return true;
    if(Object.hasOwn(m,'stream')){
      object(m,[...wire,'stream','seq','text']);
      if(!active.stream||m.stream!==active.stream||active.stopping||active.expires<=Date.now()||
          active.policy!==s.info.policy||integer(m.seq,1,512)<=active.seq)return true;
      const size=Buffer.byteLength(string(m.text,98304,true));
      if(!size||size>98304||active.bytes+size>8*1024*1024)return true;
      active.bytes+=size;active.seq=m.seq;
      network.assertCurrent(s);
      // Previews never commit model output or execute a proposed action.
      try{Promise.resolve(active.onText(safeText(m.text))).catch(()=>{});}catch{/* Suppress invalid previews. */}
      return true;
    }
    object(m,[...wire,'output','error']);
    if(m.error)active.finish({error:m.error==='BUSY'?'BUSY':cleanCode(m.error)});
    else if(active.stopping)active.finish({error:'CANCELLED'});
    else{
      ensure(m.output&&typeof m.output==='object'&&Buffer.byteLength(JSON.stringify(m.output))<=98304);
      active.finish({output:m.output});
    }
    return true;
  }
  function run({s,packet,scope},id,input,signal,{onText,work}={}){
    if(signal.aborted)return Promise.resolve({error:'CANCELLED'});
    network.assertCurrent(s);
    // Never downgrade a real engineering call into a text reply. Old workers can
    // still receive discussion calls without any new fields on their wire.
    if(Object.hasOwn(packet,'work'))return Promise.resolve({error:'WORKSPACE'});
    if(work!==undefined){
      try{
        // The grant binds the project to an import-specific workspace scope,
        // which differs from the chat scope used for stream correlation.
        ensure(s.crewWork===true&&typeof scope==='string'&&/^[a-f0-9]{64}$/.test(scope));
        require('./direct-work.cjs').validateWork(work);
        const now=Date.now();
        ensure(packet.expires>now&&s.info.expires>now);
        packet={...packet,work,expires:Math.min(s.info.expires,Math.max(packet.expires,now+workTime))};
      }catch{return Promise.resolve({error:'WORKSPACE'});}
    }
    const slots=[...pending.values()].filter(x=>x.s===s).length+s.metrics.running.length;
    if(slots>=s.info.parallel)throw status('工作端仍在忙，等待空闲。');
    ensure(!pending.has(id));
    return new Promise(resolve=>{
      const stream=s.crewStream&&scope&&typeof onText==='function'?
        hash(stable([scope,s.id,s.session,s.epoch,id,packet.policy])):null;
      const job={s,finish,session:s.session,epoch:s.epoch,node:s.id,policy:packet.policy,expires:packet.expires,
        stream,onText,seq:0,bytes:0,stopping:false};
      function finish(result){
        if(pending.get(id)!==job)return;
        pending.delete(id);
        clearTimeout(timeout);signal.removeEventListener('abort',stop);
        resolve(result);
      }
      function stop(){
        if(job.stopping||pending.get(id)!==job)return;
        job.stopping=true;
        try{network.send(s,'crew-stop',{id});}catch{}
        clearTimeout(timeout);
        timeout=setTimeout(()=>finish({error:'UNCONFIRMED'}),12000).unref();
      }
      let timeout=setTimeout(stop,Math.max(1,packet.expires-Date.now())).unref();
      signal.addEventListener('abort',stop,{once:true});
      pending.set(id,job);
      try{if(!network.send(s,'crew-call',{id,...packet,input,...stream?{stream}:{}}))finish({error:'OFFLINE'});}
      catch{finish({error:'OFFLINE'});}
    });
  }
  return {run,message,lost};
}
module.exports={freeAttempt,runText,worker,remoteChoice,hub,boundSelection};
