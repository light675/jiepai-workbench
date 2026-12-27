'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {binding}=require('./bindings.cjs');
const {scope,scopeOf,names}=require('./records.cjs');
const {state}=require('./teams.cjs');
const {validate,inspect:effective}=require('./resource-policy.cjs');
const Spaces=require('./local-spaces.cjs');
const {directory}=require('./opencode-profile.cjs');
const {config,match,agyCompanion}=require('./permit.cjs');
const Roles=require('./role-models.cjs');
const {info,prompt,messages}=require('./cli.cjs');
const files=require('./workbox.cjs');
const {checkEligibility,checkAvailable}=require('./simulation.cjs');
const {stable}=require('../dist/project-access.js');
const {object,uuid,string,integer,reject,ensure}=require('./contracts.cts');
const deny=()=>reject(403,'NO_GRANT','未获得本项目的本机授权，或授权已失效。');
const fingerprint=resource=>hash(stable(resource));
function setup(store,flags,policyFile,driver){
  const {db}=store;
  const attempts=new Map(),probing=new Map();
  const localHost=require('./ollama-host.cjs').host(policyFile,store.folder);
  function policy(key){
    if(!flags.real)reject(403,'REAL_OFF','未开启本机真实执行器。');
    return Spaces.scope(config(policyFile,store.folder),key,store);
  }
  function grant(key,cfg){
    const row=db.prepare('SELECT id,expires_at FROM execution_grants WHERE scope=? AND policy_hash=? AND disabled_at IS NULL AND expires_at>?')
      .get(key,cfg.policyHash,Date.now());
    if(!row)deny();
    if(cfg.spaces)cfg.files=Spaces.files(cfg);
    return row;
  }
  function recordProbe(grantId,resource,stage,detail){
    const id=randomUUID();
    db.prepare('INSERT INTO execution_probes VALUES(?,?,?,?,?,?,?)')
      .run(id,grantId,resource.id,fingerprint(resource),Date.now(),stage,stable(detail));
    return id;
  }
  function latest(grantId,res){
    const row=db.prepare('SELECT * FROM execution_probes WHERE grant_id=? AND resource=? AND digest=? ORDER BY rowid DESC LIMIT 1')
      .get(grantId,res.id,fingerprint(res));
    if(!row)return null;
    const result={id:row.id,at:row.verified_at,stage:row.stage,...JSON.parse(row.details)};
    if(result.hostId&&!localHost.live(result.hostId))return null;
    return result;
  }
  function chooseModel(actor,member,refs,x,check,limits){
    const candidates=member.models.map(id=>refs.models.get(id)).filter(m=>match(x,m,refs.nodes.get(m.node),refs.accounts.get(m.account)));
    const account={provider:x.provider,alias:x.alias};
    return Roles.ordered({db,actor,member,account,candidates,catalog:check.catalog,limits,localOnly:check.localOnly===true});
  }
  function describe(req){
    const key=scope(req.actor,Object.fromEntries(req.url.searchParams));
    const base={available:false,authorized:false,fixture:driver.fixture,adapters:info};
    let cfg,g;
    try{
      cfg=policy(key);
      if(cfg.spaces)Object.assign(base,Spaces.view(cfg));
      base.available=true;g=grant(key,cfg);
    }
    catch(e){return {...base,reason:e.expose?e.message:'本机执行服务尚未就绪。',code:e.code||'SETUP'};}
    const t=state(db,key);
    const resources=cfg.resources.map(x=>{
      const check=latest(g.id,x),matches=[],meta=directory(x);
      if(t.enabled){
        const refs=validate(t.config);
        for(const m of t.config.members){
          const limits=effective(t.config,m,refs,req.actor);
          for(const model of limits.models){
            const node=refs.nodes.get(model.node),resource=refs.models.get(model.id);
            if(!match(x,resource,node,refs.accounts.get(resource.account)))continue;
            const rights=limits.nodes.find(n=>n.id===node.id)?.grants||[];
            if(Roles.dynamic(x)||Roles.codexRole(x)){
              let reason=blocked(rights,x,meta.localOnly),selected={},pick=resource,fallback;
              if(!reason&&check?.catalog){
                try{
                  const result=chooseModel(req.actor,m,refs,x,check,limits.limits);
                  pick=result.item;selected=result.selected;fallback=result.fallback;
                  const actual=limits.nodes.find(n=>n.id===pick.node);
                  reason=blocked(actual?.grants||[],x,meta.localOnly);
                  const balance=require('./capacity.cjs').balance(db,result.quota,Date.now());
                  if(!reason&&balance.blocked&&!require('./teams.cjs').studio(db,key))reason=balance.reason;
                }catch(e){reason=e.expose?e.message:'模型配置异常，请重新核对。';}
              }
              matches.push({member:m.id,model:pick.id,node:pick.node,reason,name:pick.name,terms:selected.terms,cents:selected.cents,fallback});
              break;
            }
            matches.push({member:m.id,model:model.id,node:node.id,reason:blocked(rights,x)});
          }
        }
      }
      return {id:x.id,model:x.model,account:x.alias,provider:x.provider,endpoint:x.endpoint,channel:x.channel,
        mode:x.mode,terms:x.terms,timeoutSec:x.timeoutSec,...meta,check,matches};
    });
    return {...base,authorized:true,expiresAt:g.expires_at,label:cfg.label,resources,files:cfg.files,write:cfg.write,
      teamRevision:t.revision,teamEnabled:t.enabled};
  }
  function blocked(rights,res,localOnly=false){
    if(!rights.includes('read'))return '缺少副本读取权';
    if(res.mode==='patch'&&!rights.includes('write'))return '缺少副本写入权';
    if(!localOnly&&res.terms!=='local'&&!rights.includes('network')&&!((Roles.dynamic(res)||Roles.codexRole(res))&&rights.includes('inference')))return '未授权外部模型联网';
    return '';
  }
  function activate(req){
    const {body,actor}=req;
    const key=scope(actor,body),cfg=policy(key),now=Date.now();
    if(cfg.spaces){
      object(body,[...names,'space','confirmed']);
      return store.write(()=>{
        const result=Spaces.activate(db,key,cfg,actor,body,now);
        const team=require('./teams.cjs').initialize(req,key,cfg);
        return {...result,revision:team.revision};
      });
    }
    object(body,[...names,'code']);
    const fail=attempts.get(cfg.codeHash)||{at:now,n:0};
    if(now-fail.at>60000){fail.n=0;fail.at=now;}
    if(fail.n>=6)reject(429,'COOLDOWN','尝试次数过多，请稍后再试。');
    const code=hash(string(body.code,128).trim());
    if(code!==cfg.codeHash){fail.n++;attempts.set(cfg.codeHash,fail);deny();}
    return store.write(()=>{
      const old=db.prepare('SELECT * FROM execution_grants WHERE code_hash=?').get(code);
      if(old){
        if(old.scope===key&&!old.disabled_at&&old.policy_hash===cfg.policyHash)return {authorized:true,expiresAt:old.expires_at};
        deny();
      }
      db.prepare('INSERT INTO execution_grants(id,scope,owner,code_hash,policy_hash,created_at,expires_at) VALUES(?,?,?,?,?,?,?)')
        .run(randomUUID(),key,actor.owner,code,cfg.policyHash,now,cfg.expiresAt);
      return {authorized:true,expiresAt:cfg.expiresAt};
    });
  }
  function revoke(req){
    object(req.body,names);
    const key=scope(req.actor,req.body);
    store.write(()=>db.prepare('UPDATE execution_grants SET disabled_at=? WHERE scope=? AND disabled_at IS NULL').run(Date.now(),key));
    for(const p of probing.values())if(p.key===key)p.signal.abort();
    return key;
  }

  async function probe(req){
    const {body,actor}=req;
    object(body,[...names,'resource']);
    const key=scope(actor,body),cfg=policy(key),g=grant(key,cfg);
    const resource=cfg.resources.find(x=>x.id===body.resource);
    if(!resource)deny();
    if(probing.has(g.id))reject(409,'CHECKING','正在检查节点，请等待当前检查完成。');
    const temp=fs.mkdtempSync(path.join(store.folder,'probe-'));
    const signal=new AbortController();
    const timeout=setTimeout(()=>signal.abort(),Math.min(55000,cfg.expiresAt-Date.now()));
    probing.set(g.id,{key,signal});
    let details,stage='connected';
    try{
      try{
        const local=cfg.spaces&&!driver.fixture&&directory(resource).localOnly?await localHost.probe(resource,signal.signal):null;
        details=await driver.probe(local?{...resource,installedLocal:local.models}:resource,temp,signal.signal);
        if(local){
          if(!localHost.live(local.id))throw Object.assign(Error(),{reason:'OFFLINE'});
          details={...details,hostId:local.id,installedLocal:local.models};
        }
      }
      catch(e){stage='failed';details={error:e.reason||'CAPABILITY',reason:messages[e.reason]||messages.CAPABILITY,fixture:driver.fixture};}
      if(signal.signal.aborted||grant(key,policy(key)).id!==g.id)deny();
      req.verify?.();
      store.write(()=>recordProbe(g.id,resource,stage,details));
      return latest(g.id,resource);
    }finally{
      clearTimeout(timeout);probing.delete(g.id);
      // Only fresh, server-created CLI metadata. Never follow a user-provided directory.
      if(path.dirname(temp)===store.folder&&/^probe-[a-z0-9]{6}$/i.test(path.basename(temp))&&
         fs.existsSync(temp)&&!fs.lstatSync(temp).isSymbolicLink()){
        try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:2});}catch{/* Excluded from backups. */ }
      }
    }
  }
  function authorize(actor,key,resId,mId,modelId,teamRevision,checkId){
    const cfg=policy(key),g=grant(key,cfg);
    const resource=cfg.resources.find(x=>x.id===resId);
    const team=state(db,key);
    if(!resource||!team.enabled)deny();
    if(team.revision!==teamRevision)reject(409,'TEAM_CHANGED','团队或模型配置已变化，必须重新预览。');
    const refs=validate(team.config),m=refs.members.get(mId),model=refs.models.get(modelId);
    if(!m||!m.models.includes(modelId)||!model)deny();
    const node=refs.nodes.get(model.node),account=refs.accounts.get(model.account);
    if(!match(resource,model,node,account))deny();
    const rights=effective(team.config,m,refs,actor);
    const reason=blocked(rights.nodes.find(n=>n.id===node.id)?.grants||[],resource,directory(resource).localOnly);
    if(reason)reject(403,'PERMISSION',reason);
    const check=latest(g.id,resource);
    if(!check||check.fixture!==driver.fixture||check.stage==='failed'||check.at<Date.now()-10*60000||check.id!==checkId)
      reject(409,'PROBE_REQUIRED','请重新核对程序、登录与模型，检查结果最多有效十分钟。');
    if(Roles.dynamic(resource)||Roles.codexRole(resource)){
      const pick=chooseModel(actor,m,refs,resource,check,rights.limits);
      if(pick.item.id!==model.id)reject(403,'MODEL_DENIED','当前候选与角色指派不符，模型或额度可能已变动，请重新预览。');
      const resolved=Roles.resolve(resource,pick.selected);
      if(check.hostId)resolved.installedLocal=check.installedLocal;
      rights.models.find(x=>x.id===model.id).quota=pick.quota;
      return {resource:resolved,permitResource:resource,cfg,g,check,team,rights,model,node,m,account,fallback:pick.fallback};
    }
    return {resource,cfg,g,check,team,rights,model,node,m,account};
  }
  function validatePlan(req,enqueue=false){
    const {body,actor}=req;
    const keys=['bindingId','expectedRevision','resource','member','model','teamRevision','checkId','files','write'];
    object(body,enqueue?[...keys,'requestId','executor','mode','proof','confirmed','previousId']:keys);
    const b=binding(db,actor,body.bindingId),key=scope(actor,scopeOf(b));
    const snap=checkEligibility(db,actor,b,integer(body.expectedRevision,1),{order:req.order,preview:!enqueue});
    checkAvailable(db,b,snap);
    const grantData=authorize(actor,key,string(body.resource,60),uuid(body.member),uuid(body.model),integer(body.teamRevision,1),uuid(body.checkId));
    const {resource,cfg,g,check,rights,model,node,m}=grantData;
    const chosen=body.files===undefined?(cfg.spaces?['README.md']:cfg.files):body.files;
    const write=body.write===undefined?(resource.mode==='patch'?cfg.write:[]):body.write;
    if(!Array.isArray(chosen)||chosen.some(x=>!cfg.files.includes(x))||!Array.isArray(write)||
       write.some(x=>!chosen.includes(x)||!cfg.write.includes(x))||new Set(write).size!==write.length||
       (resource.mode==='patch')!==!!write.length)reject(403,'FILE_DENIED','文件选择须在授权清单内，写入范围必须包含在所选输入中。');
    const snapshot=files.inspect(cfg.root,chosen);
    const memory=require('./context.cjs').bind(req,b,snap,{member:m.id,executor:resource.channel,node:node.id,model:resource.model,
      files:chosen,simulated:driver.fixture});
    if(req.iteration)snap.cooperation.iteration=req.iteration;
    const input=prompt({...JSON.parse(snap.input),cooperation:snap.cooperation},snapshot,write);
    const size=Buffer.byteLength(input);
    if(size>rights.limits.tokens)reject(409,'INPUT_BUDGET','输入超过预算预检上限，请减少上下文或提高成员的 Token 预算。');
    const limits=rights.models.find(x=>x.id===model.id);
    const plan={resource:resource.id,channel:resource.channel,model:resource.model,member:m.id,modelId:model.id,node:node.id,
      nodeName:node.name,mode:resource.mode,terms:resource.terms,checkId:check.id,teamRevision:body.teamRevision,
      label:cfg.label,quota:limits.quota,parallel:limits.parallel,timeoutMs:Math.min(resource.timeoutSec*1000,rights.limits.minutes*60000),
      inputDigest:hash(input),inputBytes:size,inputLimit:rights.limits.tokens,memory:require('./context.cjs').report(memory),
      files:snapshot.manifest,write,target:snapshot.digest,install:check.install};
    if(grantData.fallback)plan.fallback=grantData.fallback;
    if(resource.terms==='paid')plan.upperCents=resource.cents;
    const engineering=store.engine?.selectLocal(key,cfg.root,chosen,write);
    if(engineering)plan.engineering=engineering;
    const proof=hash(stable([key,snap.id,snap.digest,plan,g.id]));
    if(enqueue){
      ensure(body.confirmed===true,'需要明确确认本次调用范围。');
      ensure(body.executor===resource.channel,'执行器与授权资源不匹配。');
      if(body.proof!==proof)reject(409,'BASE_CHANGED','委派快照、资源或授权文件已改变，请重新预览。');
    }
    return {...grantData,key,plan,b,snap,proof,input,snapshot};
  }
  function preview(req){
    const {plan,input,proof,g}=validatePlan(req);
    return {plan,input,proof,expiresAt:g.expires_at,fixture:driver.fixture};
  }
  function recheck(job){
    const cfg=policy(job.key),g=grant(job.key,cfg);
    if(g.id!==job.g.id||state(db,job.key).revision!==job.plan.teamRevision||job.check?.hostId&&!localHost.live(job.check.hostId))deny();
    return cfg;
  }
  // Metadata only. Never activate a directory or look up project files to list models.
  function inventory(){
    if(!flags.real)reject(403,'REAL_OFF','尚未配置工作端程序许可。');
    const cfg=config(policyFile,store.folder);
    if(!cfg.spaces)reject(403,'SPACE_SCOPE','全局扫描需要独立工作区程序许可。');
    try{
      const agy=agyCompanion(policyFile,cfg,store.folder);
      if(agy)cfg.resources.push(agy);
    }catch{
      // A moved, malformed or expired optional installation never disables the other tools.
      cfg.agyUnavailable=true;
    }
    return cfg;
  }
  async function inspectTool(id,policyHash){
    const cfg=inventory(),resource=cfg.resources.find(r=>r.id===id);
    if(cfg.policyHash!==policyHash||!resource)deny();
    const temp=fs.mkdtempSync(path.join(store.folder,'probe-'));
    const signal=new AbortController(),p=Symbol();
    const timer=setTimeout(()=>signal.abort(),Math.min(55000,cfg.expiresAt-Date.now()));
    probing.set(p,{signal});
    try{
      const local=!driver.fixture&&directory(resource).localOnly?await localHost.probe(resource,signal.signal):null;
      const details=await driver.probe(local?{...resource,installedLocal:local.models}:resource,temp,signal.signal);
      if(local){
        if(!localHost.live(local.id))throw Object.assign(Error(),{reason:'OFFLINE'});
        Object.assign(details,{hostId:local.id,installedLocal:local.models});
      }
      const current=inventory();
      if(signal.signal.aborted||current.policyHash!==policyHash||
        !current.resources.some(r=>r.id===id&&fingerprint(r)===fingerprint(resource)))deny();
      return {...details,id:randomUUID(),at:Date.now(),stage:'connected'};
    }finally{
      clearTimeout(timer);probing.delete(p);
      if(path.dirname(temp)===store.folder&&/^probe-[a-z0-9]{6}$/i.test(path.basename(temp))&&
         fs.existsSync(temp)&&!fs.lstatSync(temp).isSymbolicLink()){
        try{fs.rmSync(temp,{recursive:true,force:true,maxRetries:2});}catch{/* excluded from backup */}
      }
    }
  }
  return {policy,grant,activate,describe,probe,preview,validatePlan,recordProbe,revoke,recheck,latest,authorize,
    inventory,inspectTool,liveHost:localHost.live,
    close(){for(const x of probing.values())x.signal.abort();localHost.stop();}};
}
module.exports={setup};
