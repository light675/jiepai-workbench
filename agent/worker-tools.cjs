'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {object,ensure,integer,choice,string,reject}=require('./contracts.cts');
const {checkedPath}=require('./database.cjs');
const {privateFile}=require('./hub.cjs');
const W=require('./node-wire.cjs'),F=require('./workbox.cjs'),P=require('./node-packet.cjs');
const {launch}=require('./managed-process.cjs');
const CLI=require('./cli.cjs'),permit=require('./permit.cjs');
const {stable}=require('../dist/project-access.js');
function limits(value={}){
  object(value,['maxLoad','minFreeMB','minDiskMB','from','to']);
  return {maxLoad:integer(value.maxLoad??100,1,100),minFreeMB:integer(value.minFreeMB??0,0,1e11),
    minDiskMB:integer(value.minDiskMB??0,0,1e11),from:integer(value.from??0,0,1439),to:integer(value.to??0,0,1439)};
}
function resources(rule,meters,now=new Date()){
  const min=now.getHours()*60+now.getMinutes();
  if(rule.from!==rule.to&&!(rule.from<rule.to?min>=rule.from&&min<rule.to:min>=rule.from||min<rule.to)||
    rule.maxLoad<100&&(meters.load==null||meters.load>rule.maxLoad)||meters.freeMB<rule.minFreeMB||
    rule.minDiskMB>0&&(meters.diskMB==null||meters.diskMB<rule.minDiskMB))reject(409,'RESOURCE','本机资源或时段不允许工作。');
}
const issue=reason=>Object.assign(new Error('节点操作中止'),{reason});
const Roles=require('./role-models.cjs');
const isModel=x=>['opencode','codex','agy'].includes(x.type);
function recipe(a){
  const bytes=privateFile(a.script,false,65536);
  ensure(W.digest(bytes)===W.checksum(a.sha256),'本机检查程序版本已变化。');
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
function tool(a){
  const common=['id','name','type','grade','timeout'];
  W.identifier(a.id);W.label(a.name);
  choice(a.type,['inventory','check','opencode','codex','agy']);
  choice(a.grade,['S','A','B','C']);integer(a.timeout,1,3600);
  if(isModel(a)){
    object(a,[...common,'resource']);
    const r=permit.resource(a.resource,false,true);
    ensure(path.isAbsolute(a.resource.exe)&&r.channel===a.type&&r.timeoutSec===a.timeout&&r.binaryHash&&r.id===a.id);
    return {...a,resource:r};
  }
  object(a,[...common,...a.type==='check'?['script','sha256']:[]]);
  if(a.type==='check'){
    ensure(path.isAbsolute(a.script)&&a.script.endsWith('.cjs'));
    recipe(a);
  }
  return a;
}
function authorized(cfg){
  const state=F.folder(checkedPath(cfg.state));
  const version=process.versions.node;
  ensure(Array.isArray(cfg.adapters)&&cfg.adapters.length<=32);
  const tools=cfg.adapters.map(tool),rules=limits(cfg.limits);
  const roots=W.list(cfg.roots,r=>{
    object(r,['id','label','files','write','actions','modes','dir']);
    W.identifier(r.id);W.label(r.label);
    const modes=W.list(r.modes,v=>choice(v,['sync','fixed']));
    const dir=modes.includes('fixed')?F.folder(checkedPath(r.dir)):null;
    ensure(modes.length&&(dir||!r.dir));
    if(dir){
      ensure(!F.inside(state,dir)&&!F.inside(dir,state)&&!F.inside(dir,path.resolve(__dirname,'..')));
      for(const f of [cfg.keys,cfg.ca,...tools.flatMap(a=>[a.script||a.resource?.exe,a.resource?.profileFile])].filter(Boolean))ensure(!F.inside(dir,f));
    }
    const files=W.list(r.files,F.pathName,48).sort();
    ensure(files.length);
    return {id:r.id,label:r.label,files,dir,modes,write:W.list(r.write,n=>choice(n,files),48),
      actions:W.list(r.actions,id=>choice(id,tools.map(t=>t.id)))};
  });
  const policy=P.seal([cfg.origin,cfg.name,cfg.parallel,cfg.expires,tools,roots,rules]);
  const details=new Map();
  const driver=CLI.cli();
  const cap=a=>{
    const {id,name,type,timeout,grade}=a;
    const base={id,name,type,timeout,grade,version,status:'connected',write:false};
    if(!isModel(a)){
      if(type==='check'){
        try{recipe(a);}catch{base.status='unavailable';}
        base.version='node-'+version+'-'+a.sha256.slice(0,10);
      }
      return base;
    }
    const r=a.resource,det=details.get(id);
    return {...base,...(Roles.catalogRole(r)?{catalog:det?.catalog||[]}:{}),model:r.model,terms:r.terms,write:r.mode==='patch',version:det?.version||'待检查',
      status:det?.version?(det.tested?'tested':'connected'):det?'unavailable':'configured',
      quota:{alias:r.alias,provider:r.provider}};
  };
  const capability=r=>{
    let snap=null;
    if(r.dir)try{snap=F.inspect(r.dir,r.files);}catch{/* A moved or sensitive file suspends fixed mode. */}
    const manifest=snap?.manifest||[];
    return {id:r.id,label:r.label,modes:r.modes.filter(x=>x==='sync'||snap),files:r.files,write:r.write,
      entries:manifest.length,bytes:manifest.reduce((n,x)=>n+x.size,0),digest:snap?.digest||P.seal([]),actions:r.actions,manifest};
  };
  function capabilities(){
    return W.capabilities({name:cfg.name,os:process.platform,arch:process.arch,version,expires:cfg.expires,parallel:cfg.parallel,policy,
      roots:roots.map(capability),adapters:tools.map(cap),terminal:cfg.terminal?'available':'disabled'});
  }
  async function probe(id,signal){
    for(const a of tools.filter(x=>isModel(x)&&(!id||x.id===id))){
      signal?.throwIfAborted();
      if(cfg.expires<=Date.now())break;
      const root=fs.mkdtempSync(path.join(state,'probe-'));
      try{
        const deadline=AbortSignal.timeout(Math.max(1,Math.min(60000,cfg.expires-Date.now())));
        const result=await driver.probe(a.resource,root,signal?AbortSignal.any([deadline,signal]):deadline);
        signal?.throwIfAborted();
        deadline.throwIfAborted();
        details.set(a.id,result);
        // Validate while we can still discard a bad directory. Otherwise a
        // malformed upstream response poisons every subsequent heartbeat.
        if(id)return capabilities();
      }catch(e){
        signal?.throwIfAborted();
        details.set(a.id,{version:null,catalogWarning:W.catalogWarning(e?.catalogWarning)||W.catalogWarning(e?.reason)});
        if(signal)throw e;
      }
      finally{fs.rmSync(root,{recursive:true,force:true,maxRetries:3});}
    }
    return capabilities();
  }
  function validate(task,id,meters){
    const info=capabilities(),{sync,a,r}=P.inspect(task,info,id);
    resources(rules,meters);
    const root=roots.find(x=>x.id===r.id),program=tools.find(x=>x.id===a.id);
    const snapshot=sync||F.unchanged(root.dir,r.files,r.digest);
    if(Roles.dynamic(a)){
      // An authenticated hub can select only a current ID, never a provider URL or command.
      const select={model:task.roleModel,terms:task.roleTerms,...task.upperCents?{cents:task.upperCents}:{}};
      return {program:{...program,resource:Roles.resolve(program.resource,select)},root,snapshot,contract:{...a,model:task.roleModel}};
    }
    return {program,root,snapshot,contract:a};
  }
  async function execute(task,id,meters,{signal,onPid,log}){
    const started=Date.now(),{program,root,snapshot,contract}=validate(task,id,meters);
    const box=F.makeCopy(state,task.id,snapshot);
    const names=snapshot.manifest.map(f=>f.name);
    const verify=()=>{
      if(signal.aborted)throw issue('CANCELLED');
      if(task.expires<=Date.now())throw issue('EXPIRED');
      if(task.mode==='fixed')F.unchanged(root.dir,root.files,task.baseline);
    };
    verify();
    log('工作副本已按清单校验 · '+names.length+' 个文件');
    let exit;
    const timeoutMs=task.timeout*1000;
    if(isModel(program)){
      const input=CLI.prompt(task.work,snapshot,task.write),version=details.get(program.id);
      const cp=driver.start({version,resource:program.resource,onPid,signal,dir:box.privateDir,
        input,timeoutMs,emit:x=>log(x.note)});
      exit=await cp.done;
    }else if(program.type==='check'){
      // Only locally reviewed, hash-pinned checker source is executed. No task content becomes program text or flags.
      let output=null;
      const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SystemRoot|windir|LANG|LC_ALL)$/i.test(k)));
      const args=['--permission',...names.map(n=>'--allow-fs-read='+F.fileAt(box.work,n).file),'--input-type=commonjs','-'];
      const cp=launch({exe:process.execPath,args,cwd:box.work,env,onPid,signal,timeoutMs,limit:128*1024,stdin:recipe(program),
        onLine:line=>{
          const msg=JSON.parse(line);
          if(msg.note!==undefined){object(msg,['note']);log(F.safeText(string(msg.note,240)));return;}
          ensure(!output);output=P.result(msg);
        }});
      const raw=await cp.done;
      exit={code:raw.code,output,error:!raw.confirmed?'UNCONFIRMED':raw.stopReason||raw.error||(raw.code!==0?'CHECK_FAILED':'')};
    }else{
      const proof=snapshot.files.find(f=>f.text.trim().length>=3);
      ensure(proof,'清单没有足够的原文可作证据。');
      const evidence=proof.text.trim().slice(0,240);
      exit={code:0,output:{summary:'已逐个复核 '+names.length+' 份文件的字节数、UTF-8 编码和摘要。未执行代码或运行项目测试。',
        file:proof.name,evidence,edits:[]}};
    }
    if(exit.error)throw issue(exit.error);
    verify();
    const output=P.result(exit.output);
    const diff=F.collect(box,snapshot,output,task.write);
    verify();
    const after=F.unchanged(box.work,names,diff.digest);
    if(isModel(program)&&!program.resource.roleSelected)details.get(program.id).tested=true;
    const simple=s=>s.files.map(({name,text})=>({name,text}));
    const result={output,diff,baseline:task.baseline,adapter:program.id,version:contract.version,run:task.id,
      ...(task.roleModel?{roleModel:task.roleModel}:{}),
      proof:P.seal([task.id,program.id,contract.version,task.baseline,output,diff,...task.roleModel?[task.roleModel]:[]]),code:0,stats:exit.stats||null,
      reportedModel:exit.observedModel&&exit.observedModel===contract.model?exit.observedModel:null,elapsed:Date.now()-started,
      reads:simple(snapshot),after:simple(after)};
    ensure(Buffer.byteLength(stable(result))<=3000000,'回执过大。');
    return result;
  }
  // A team can start several roles with one adapter. Share only its cold
  // catalog lookup, never a role process, model selection or explicit scan.
  const warming=new Map();
  function coldProbe(id,signal){
    signal.throwIfAborted();
    let batch=warming.get(id);
    if(!batch){
      batch={controller:new AbortController(),users:0};
      warming.set(id,batch);
      batch.ready=probe(id,batch.controller.signal).finally(()=>{
        if(warming.get(id)===batch)warming.delete(id);
      });
    }
    batch.users++;
    return new Promise((resolve,reject)=>{
      const cancel=()=>{
        reject(signal.reason);
        if(--batch.users===0&&warming.get(id)===batch){
          // A replacement arriving before the driver exits needs a new probe.
          warming.delete(id);
          batch.controller.abort();
        }
      };
      if(signal.aborted)cancel();
      else signal.addEventListener('abort',cancel,{once:true});
      batch.ready.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));
    });
  }
  async function chat(packet,signal,timeout,options){
    const {adapter,expires}=packet;
    const program=tools.find(t=>t.id===adapter&&isModel(t));
    ensure(program&&expires<=cfg.expires&&expires>Date.now());
    if(!details.get(adapter)?.version){
      await coldProbe(adapter,signal);
      signal.throwIfAborted();
      options?.onProbe?.();
    }
    signal.throwIfAborted();
    ensure(expires>Date.now()&&options?.current?.()!==false);
    if(options?.terminal)return require('./crew-peer.cjs').openRole({tools,details,state,driver},packet,signal,options.terminal);
    return require('./crew-peer.cjs').runText({tools,details,state,driver},packet,signal,
      Math.min(timeout,expires-Date.now()),options);
  }
  const catalogWarning=id=>W.catalogWarning(details.get(id)?.catalogWarning);
  const reasoning=id=>details.get(id)?.reasoning;
  return {capabilities,probe,validate,execute,rules,chat,catalogWarning,reasoning};
}
module.exports={authorized,limits,resources};
