'use strict';
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {randomUUID}=require('node:crypto');
const {checkedPath}=require('./database.cjs');
const {ensure,object,uuid,integer}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const W=require('./node-wire.cjs'),P=require('./node-packet.cjs'),F=require('./workbox.cjs');
const {alive}=require('./managed-process.cjs');
const terminal=new Set(['success','failed','cancelled','refused']);
const bounds=['id','lease','stamp','type','session','epoch'];
const stopCode=x=>/^[A-Z][A-Z_]{1,35}$/.test(x||'')?x:'EXECUTION';
function storage(cfg,device){
  const dir=F.folder(checkedPath(cfg.state));
  if(process.platform!=='win32')ensure(!(fs.statSync(dir).mode&0o077),'节点私有目录须为 700。');
  const main=path.join(dir,'tasks.sqlite'),name=path.join(dir,'worker-lock.sqlite');
  for(const file of [main,name])for(const s of ['','-shm','-wal','-journal'])if(fs.existsSync(file+s))F.regular(file+s);
  const lock=new DatabaseSync(name);
  let db;
  try{
    lock.exec('BEGIN IMMEDIATE');
    db=new DatabaseSync(main);
    db.exec(`PRAGMA synchronous=FULL;
      CREATE TABLE IF NOT EXISTS registry(device TEXT PRIMARY KEY, origin TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS jobs(
      id TEXT PRIMARY KEY,lease TEXT NOT NULL UNIQUE,stamp TEXT NOT NULL,request TEXT NOT NULL,
      state TEXT NOT NULL,pid INTEGER,seq INTEGER NOT NULL,logs TEXT NOT NULL,reason TEXT NOT NULL,
      entered INTEGER NOT NULL,changed INTEGER NOT NULL,expires INTEGER NOT NULL,receipt TEXT,digest TEXT) STRICT;`);
    const owner=db.prepare('SELECT * FROM registry').get();
    if(!owner)db.prepare('INSERT INTO registry VALUES(?,?)').run(device,cfg.origin);
    else ensure(owner.device===device&&owner.origin===cfg.origin,'节点运行库与设备身份不匹配。');
    db.prepare("UPDATE jobs SET state='uncertain',reason='RESTART',changed=?,seq=seq+1 WHERE state IN ('running','stopping')")
      .run(Date.now());
    return {db,close(){db.close();lock.close();}};
  }catch(e){db?.close();lock.close();throw e;}
}
function createWorker({cfg,keys,tools,check=()=>true,terminalDriver=null}){
  const storageState=storage(cfg,keys.id),{db}=storageState;
  const meters=require('./node-worker.cjs').meters(cfg.state);
  const handles=new Map(),notices=new Map(),watches=new Map();
  let client,ending=false,done,probing=null;
  const closed=new Promise(resolve=>{done=resolve;});
  const find=id=>db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
  const busy=()=>db.prepare("SELECT id,state,pid,seq,expires,changed FROM jobs WHERE state IN ('preparing','running','stopping','uncertain')").all();
  const monitorPower=require('./device-power.cjs').start(cfg.telemetry===true);
  const snapshot=()=>({running:busy().map(({id,state,pid,seq})=>({id,state,pid,seq})),terminal:terminalDriver?.state()||'disabled',power:monitorPower.read()});
  const can=()=>{try{return !ending&&check();}catch{return false;}};
  const crew=require('./crew-peer.cjs').worker({cfg,tools,can,meters,busy:()=>probing?cfg.parallel:busy().length,connection:()=>client});
  const roles=require('./role-wire.cjs').worker({cfg,tools,can,connection:()=>client});
  function notify(id){
    if(!client||ending||!db.isOpen)return;
    const r=find(id);
    if(!r)return;
    const packet={id,lease:r.lease,stamp:r.stamp,state:r.state,pid:r.pid,seq:r.seq,reason:r.reason,
      logs:JSON.parse(r.logs),receipt:r.receipt?JSON.parse(r.receipt):null,digest:r.digest};
    client.send('job',packet);
  }
  function flush(id){
    clearTimeout(notices.get(id));notices.delete(id);notify(id);
  }
  function change(id,state,reason='',pid=null,receipt=null){
    const row=find(id);
    if(!row||terminal.has(row.state))return;
    const text=receipt?stable(receipt):null;
    db.prepare('UPDATE jobs SET state=?,seq=seq+1,changed=?,reason=?,pid=?,receipt=?,digest=? WHERE id=?')
      .run(state,Date.now(),reason,pid,text,text?W.digest(text):null,id);
    if(terminal.has(state))watches.delete(id);
    flush(id);
  }
  function note(id,text){
    const r=find(id);
    const logs=JSON.parse(r.logs);
    if(logs.length>=64)return;
    logs.push({id:randomUUID(),seq:r.seq+1,text:F.safeText(String(text).trim().slice(0,240)),at:Date.now()});
    db.prepare('UPDATE jobs SET seq=seq+1,changed=?,logs=? WHERE id=?').run(Date.now(),stable(logs),id);
    if(!notices.has(id))notices.set(id,setTimeout(()=>flush(id),240).unref());
  }
  function stop(id,why='CANCELLED'){
    const r=find(id);
    if(!r||terminal.has(r.state))return;
    const handle=handles.get(id);
    if(!handle){
      if(r.state==='preparing')change(id,'cancelled',why);
      else notify(id);
      return;
    }
    if(!handle.signal.aborted){
      change(id,'stopping',why,r.pid);
      handle.abort(why);
    }else notify(id);
  }
  function finish(){
    if(!ending||handles.size||probing||!db.isOpen)return;
    for(const t of notices.values())clearTimeout(t);
    storageState.close();done();
  }
  async function run(task){
    const id=task.id;
    const controller=new AbortController(),signal=controller.signal;
    handles.set(id,controller);
    try{
      change(id,'running');
      const onPid=pid=>change(id,signal.aborted?'stopping':'running',signal.aborted?signal.reason:'',pid);
      const result=await tools.execute(task,keys.id,meters(),{signal,onPid,log:text=>note(id,text)});
      if(signal.aborted||Date.now()>=task.expires||!can())change(id,'cancelled',signal.reason||'EXPIRED');
      else change(id,'success','',null,result);
    }catch(e){
      const reason=stopCode(e.reason||e.code);
      if(reason==='UNCONFIRMED')change(id,'uncertain',reason,find(id).pid);
      else if(signal.aborted)change(id,'cancelled',signal.reason);
      else change(id,'failed',reason);
    }finally{
      handles.delete(id);
      if(!ending)client?.pulse();
      finish();
    }
  }
  function offer(task,stamp){
    const id=uuid(task.id),lease=uuid(task.lease);
    ensure(P.seal(task)===W.checksum(stamp)&&task.target===keys.id);
    const prior=find(id);
    if(prior){
      ensure(prior.lease===lease&&prior.stamp===stamp);
      notify(id);return;
    }
    let reason='';
    try{
      ensure(can());
      if(probing||busy().length+crew.count()>=cfg.parallel)throw {reason:'BUSY'};
      tools.validate(task,keys.id,meters());
    }catch(e){reason=stopCode(e.reason||e.code);}
    const now=Date.now();
    db.prepare(`INSERT INTO jobs(id,lease,stamp,request,state,seq,logs,reason,entered,changed,expires)
      VALUES(?,?,?,?,?,1,'[]',?,?,?,?)`)
      .run(id,lease,stamp,reason?'{}':stable(task),reason?'refused':'preparing',reason,now,now,integer(task.expires));
    if(!reason)watches.set(id,now);
    notify(id);
  }
  function message(msg){
    if(roles.message(msg)||crew.message(msg))return true;
    if(msg.type==='probe-adapter'){
      object(msg,['type','session','epoch','id','adapter','policy','detail','reasoning']);
      const source=client,ref={id:uuid(msg.id),adapter:W.identifier(msg.adapter)};
      const cap=tools.capabilities(),adapter=cap.adapters.find(a=>a.id===msg.adapter&&a.quota);
      ensure(msg.detail===undefined||(msg.detail===true&&require('./role-models.cjs').dynamic(adapter)));
      ensure(msg.reasoning===undefined||msg.reasoning===true);
      const reply=(result,warning)=>{
        if(ending||source!==client)return;
        const ok=['connected','tested'].includes(result?.status);
        if(msg.detail){
          if(ok)ref.catalogDigest=W.catalogDigest(result);
          if(warning)ref.catalogWarning=warning;
        }
        if(ok&&msg.reasoning){
          const entries=require('./reasoning.cjs').verified(tools.reasoning?.(msg.adapter),result.catalog||[result.model],result.type);
          if(Buffer.byteLength(JSON.stringify(entries))<=1024*1024)ref.reasoning=entries;
          ref.reasoningDigest=W.catalogDigest(result);
        }
        client.pulse();client.send('adapter-result',{...ref,ok});
      };
      if(!can()||probing||busy().length||crew.count()||cap.policy!==msg.policy||cap.expires<=Date.now()||!adapter)reply();
      else{
        probing=new AbortController();
        tools.probe(msg.adapter,probing.signal)
          .then(out=>reply(out.adapters.find(x=>x.id===msg.adapter),tools.catalogWarning?.(msg.adapter)),
            ()=>reply(undefined,tools.catalogWarning?.(msg.adapter)))
          .finally(()=>{probing=null;finish();}).catch(()=>{});
      }
      return true;
    }
    if(!['offer','start','watch','abort','query'].includes(msg.type))return !!terminalDriver?.message(msg);
    if(ending)return true;
    if(msg.type==='offer'){
      object(msg,['type','task','stamp','session','epoch']);
      offer(msg.task,msg.stamp);return true;
    }
    object(msg,bounds);
    const id=uuid(msg.id),lease=uuid(msg.lease),stamp=W.checksum(msg.stamp);
    const r=find(id);
    if(!r){
      client.send('job-missing',{id,lease,stamp});return true;
    }
    ensure(r.lease===lease&&r.stamp===stamp);
    if(msg.type==='abort'){stop(id);notify(id);return true;}
    if(!terminal.has(r.state)&&msg.type!=='query')watches.set(id,Date.now());
    if(msg.type==='start'&&r.state==='preparing'){
      const task=JSON.parse(r.request);
      if(!can()||P.seal(task)!==stamp||task.expires<=Date.now())change(id,'refused','EXPIRED');
      else run(task).catch(()=>{if(db.isOpen)change(id,'uncertain','PERSIST_FAILED',find(id)?.pid||null);});
    }else notify(id);
    return true;
  }
  function monitor(){
    const now=Date.now();
    if(cfg.limits?.maxLoad<100)meters();
    const ok=can();
    for(const row of busy()){
      if(row.state==='uncertain'){
        // A process number read from disk is never signalled. No PID means the spawn acknowledgement may have been lost.
        if(row.pid&&!alive(row.pid))change(row.id,'failed','RESTART_EXITED');
      }else if(!ok||now>=row.expires)stop(row.id,'EXPIRED');
      else if(now-(watches.get(row.id)||row.changed)>30000)stop(row.id,'LEASE_EXPIRED');
    }
    if(!ok)terminalDriver?.close();
    if(!ok||now>=cfg.expires){crew.cancel();roles.close();}
  }
  const timer=setInterval(monitor,500).unref();
  function close(){
    if(ending)return closed;
    ending=true;clearInterval(timer);client=null;probing?.abort();terminalDriver?.close();monitorPower.close();crew.cancel();roles.close();
    for(const x of busy())stop(x.id,'SHUTDOWN');
    finish();return closed;
  }
  const online=s=>{client=s;terminalDriver?.online(s);};
  const offline=()=>{client=null;probing?.abort();terminalDriver?.offline();crew.cancel();roles.close();};
  const capabilities=()=>({...tools.capabilities(),terminal:terminalDriver&&terminalDriver.state()!=='disabled'?'available':'disabled'});
  return {capabilities,snapshot,online,offline,close,closed,message,inspect:find,stop,monitor};
}
module.exports={createWorker,storage,terminal};
