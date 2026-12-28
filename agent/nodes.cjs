'use strict';
const {randomBytes,randomUUID,timingSafeEqual}=require('node:crypto');
const {WebSocketServer}=require('ws');
const {stable}=require('../dist/project-access.js');
const {object,ensure,choice,string,integer,uuid,reject}=require('./contracts.cts');
const {project,owner}=require('./actors.cjs');
const {names}=require('./records.cjs');
const {journal}=require('./journal.cjs');
const W=require('./node-wire.cjs');
const {isDisplay}=require('./role-wire.cjs');
const {hash}=require('./database.cjs');
const lifetime=18000;
const scoped=(db,a,id)=>db.prepare('SELECT * FROM devices WHERE id=? AND owner=? AND source=?').get(uuid(id),a.owner,a.source);
function valid(db,actor,id,revision){
  const r=scoped(db,actor,id);
  if(!r||r.status==='revoked'||revision!==r.revision)reject(409,'NODE_GONE','设备身份或权限已更新，请重新核对。');
  return r;
}
function audit(db,actor,key,device,kind,entry={},by='user',at=Date.now()){
  db.prepare('INSERT INTO node_audit(id,owner,source,scope,device,kind,actor,ts,entry) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(randomUUID(),actor.owner,actor.source,key,device,kind,by,at,stable(entry));
  if(key)journal(db,key,'node.'+kind,device||'',by,entry,at);
}
const latestAccess=(db,key,id)=>db.prepare('SELECT * FROM node_access WHERE scope=? AND device=? ORDER BY revision DESC LIMIT 1').get(key,id);
function access(db,key,node,now=Date.now()){
  const r=latestAccess(db,key,node.id);
  if(!r)return {active:false,revision:0};
  if(hash(r.policy)!==r.digest)reject(409,'INVALID_ACCESS','设备授权校验失败。');
  const policy=JSON.parse(r.policy),caps=JSON.parse(node.capabilities);
  const active=!r.revoked&&r.epoch===node.revision&&node.status==='paired'&&r.expires>now&&caps.expires>now&&policy.basis===caps.policy;
  return {active,revision:r.revision,policy,issued:r.issued,expires:r.expires,revoked:r.revoked};
}
function manage(req,key){
  const {actor,body:f,store}=req,{db}=store;
  const revoke=f.action==='unlink';
  object(f,[...names,'node','revision','action','expected','confirmed',...(revoke?[]:['roots','adapters','expires','capabilities'])]);
  ensure(f.confirmed===true);
  return store.write(()=>{
    const n=valid(db,actor,f.node,f.revision),now=Date.now();
    ensure(n.status==='paired');
    const current=access(db,key,n,now);
    if(current.revision!==f.expected)reject(409,'NODE_ACCESS','授权已更新。');
    if(revoke){
      ensure(current.revision&&!current.revoked);
      db.prepare('UPDATE node_access SET revoked=? WHERE scope=? AND device=? AND revision=?').run(now,key,n.id,current.revision);
      audit(db,actor,key,n.id,'unlinked',{revision:current.revision});
    }else{
      if(n.digest!==f.capabilities||hash(n.capabilities)!==n.digest)reject(409,'NODE_CHANGED','节点的能力或文件已变化。');
      const caps=JSON.parse(n.capabilities),deadline=integer(f.expires,now+1000,Math.min(caps.expires,now+30*86400000));
      const roots=W.list(f.roots,id=>choice(id,caps.roots.map(x=>x.id)));
      const adapters=W.list(f.adapters,id=>choice(id,caps.adapters.map(x=>x.id)));
      ensure(roots.length&&adapters.length&&adapters.every(id=>caps.roots.some(r=>roots.includes(r.id)&&r.actions.includes(id))),
        '每个授权工具都需要匹配的工程范围。');
      const payload=stable({roots,adapters,basis:caps.policy});
      db.prepare('INSERT INTO node_access VALUES(?,?,?,?,?,?,?,?,NULL)').run(key,n.id,current.revision+1,n.revision,payload,hash(payload),now,deadline);
      audit(db,actor,key,n.id,'linked',{revision:current.revision+1,roots,adapters,deadline});
    }
    return access(db,key,n,now);
  });
}
function invitation(req,key){
  const {body:b,actor:a,store}=req,{db}=store;
  object(b,[...names,'minutes','confirmed']);ensure(b.confirmed===true);
  return store.write(()=>{
    const now=Date.now(),expires=now+integer(b.minutes,1,10)*60000;
    const id=randomUUID(),code=id+'.'+randomBytes(12).toString('hex');
    const waiting=db.prepare("SELECT count(*) n FROM node_invitations WHERE owner=? AND state='waiting' AND expires>?").get(a.owner,now);
    if(waiting.n>=8)reject(429,'PAIR_LIMIT','尚有未使用的配对码，请先撤回。');
    db.prepare("INSERT INTO node_invitations(id,owner,source,scope,code_hash,created_at,expires,state) VALUES(?,?,?,?,?,?,?,'waiting')")
      .run(id,a.owner,a.source,key,hash(code),now,expires);
    audit(db,a,key,null,'issued',{id,expires});
    return {id,code,expires};
  });
}
function pending(store,actor,b,code,at){
  const {db}=store;
  const id=code.split('.')[0];
  if(!/^[0-9a-f-]{36}$/.test(id))return false;
  const invite=db.prepare("SELECT * FROM node_invitations WHERE id=? AND owner=? AND source=? AND state='waiting' AND expires>?").get(id,actor.owner,actor.source,at);
  if(!invite)return false;
  const same=timingSafeEqual(Buffer.from(invite.code_hash),Buffer.from(hash(code)));
  if(!same){
    const locked=invite.attempts+1>=5;
    db.prepare('UPDATE node_invitations SET attempts=attempts+1,state=? WHERE id=?').run(locked?'locked':'waiting',id);
    audit(db,actor,invite.scope,null,locked?'code-locked':'code-failed',{id},'device',at);
    return false;
  }
  const info=W.capabilities(b.info),data=stable(info),fp=W.fingerprint(b.publicKey);
  if(db.prepare('SELECT 1 FROM devices WHERE id=?').get(b.node)||db.prepare('SELECT 1 FROM device_keys WHERE fingerprint=?').get(fp))return false;
  db.prepare("UPDATE node_invitations SET used=?,state='used' WHERE id=?").run(at,id);
  db.prepare(`INSERT INTO devices(id,owner,source,invited,name,os,public_key,fingerprint,status,revision,created_at,capabilities,digest)
    VALUES(?,?,?,?,?,?,?,?,'pending',1,?,?,?)`).run(b.node,actor.owner,actor.source,id,info.name,info.os,b.publicKey,fp,at,data,hash(data));
  db.prepare('INSERT INTO device_keys VALUES(?,?,1,?,NULL)').run(fp,b.node,at);
  audit(db,actor,invite.scope,b.node,'pair-request',{fingerprint:fp,name:info.name,os:info.os,expires:invite.expires},'device',at);
  return true;
}
function decision(req,key){
  const {body:f,actor,store}=req,db=store.db;
  object(f,[...names,'node','revision','fingerprint','action','next','confirmed']);
  const action=choice(f.action,['approve','revoke','rotate','reject-key']);
  ensure(f.confirmed===true);
  return store.write(()=>{
    const r=valid(db,actor,f.node,f.revision),now=Date.now();
    ensure(r.fingerprint===f.fingerprint,'请对照设备本机显示的公钥指纹。');
    if(action==='approve'){
      const invite=db.prepare('SELECT * FROM node_invitations WHERE id=?').get(r.invited);
      if(r.status!=='pending'||invite.scope!==key||invite.expires<=now||invite.state!=='used')reject(409,'INVITE','配对申请已失效，请在原项目核对。');
      db.prepare("UPDATE devices SET status='paired',revision=revision+1,approved=? WHERE id=?").run(now,r.id);
      db.prepare('UPDATE device_keys SET revision=revision+1 WHERE device=? AND retired IS NULL').run(r.id);
    }else if(action==='revoke'){
      db.prepare("UPDATE devices SET status='revoked',revoked=?,offline=?,revision=revision+1,epoch=epoch+1,session=NULL,rotation=NULL WHERE id=?").run(now,now,r.id);
      db.prepare('UPDATE device_keys SET retired=? WHERE device=? AND retired IS NULL').run(now,r.id);
      db.prepare('UPDATE node_access SET revoked=? WHERE device=? AND revoked IS NULL').run(now,r.id);
    }else{
      ensure(r.status==='paired'&&r.rotation&&f.next===W.fingerprint(r.rotation));
      if(action==='rotate'){
        if(r.rotation_at<now-600000||db.prepare('SELECT 1 FROM device_keys WHERE fingerprint=?').get(f.next))reject(409,'ROTATION','轮换申请超时或已使用。');
        db.prepare('UPDATE device_keys SET retired=? WHERE device=? AND retired IS NULL').run(now,r.id);
        db.prepare('INSERT INTO device_keys VALUES(?,?,?,?,NULL)').run(f.next,r.id,r.revision+1,now);
        db.prepare('UPDATE devices SET public_key=rotation,fingerprint=?,revision=revision+1,epoch=epoch+1,session=NULL,offline=? WHERE id=?').run(f.next,now,r.id);
      }
      db.prepare('UPDATE devices SET rotation=NULL,rotation_at=NULL WHERE id=?').run(r.id);
    }
    audit(db,actor,key,r.id,action,{old:r.fingerprint,next:f.next||null,revision:r.revision});
    return {id:r.id,status:scoped(db,actor,r.id).status};
  });
}

function createNetwork(store,settings){
  const {db}=store,{origin,ownerId}=settings,admin={owner:hash(ownerId),source:origin};
  const clients=new Map();
  const wss=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:4*1024*1024});
  let closed=false;
  const refuse=()=>reject(403,'DEVICE','设备不可用。');
  function assertCurrent(s){
    const n=scoped(db,admin,s.id);
    if(closed||clients.get(s.id)!==s||n?.status!=='paired'||n.session!==s.session||n.epoch!==s.epoch||n.revision!==s.revision)refuse();
    return n;
  }
  function send(s,type,body={}){
    if(!s||s.ws.readyState!==1||s.ws.bufferedAmount>5*1024*1024)return false;
    s.ws.send(JSON.stringify({...body,type,session:s.session,epoch:s.epoch}));
    return true;
  }
  function disconnect(s,reason='offline'){
    if(!s)return;
    store.remoteProbes?.close(s);
    store.crew?.lost(s);
    clearTimeout(s.timer);
    if(clients.get(s.id)===s){
      clients.delete(s.id);
      if(!closed&&db.isOpen){
        store.write(()=>{
          const now=Date.now();
          db.prepare('UPDATE devices SET session=NULL,offline=? WHERE id=? AND session=?').run(now,s.id,s.session);
          audit(db,admin,null,s.id,reason,{epoch:s.epoch},'hub',now);
        });
        store.remoteJobs?.lost(s.id,s.epoch,reason);
        store.terminals?.lost(s.id,reason);
      }
    }
    if(s.ws.readyState===1){send(s,'disconnect',{reason});s.ws.close(1000);}
    else s.ws.terminate();
  }
  function auth(hello,body,ws){
    const b=W.readAuth(body,hello),at=Date.now();
    if(body.code){
      const ok=store.write(()=>pending(store,admin,b,body.code,at));
      if(!ok)refuse();
      return {pending:true,id:b.node};
    }
    const info=W.capabilities(b.info),caps=stable(info);
    const entry=store.write(()=>{
      const row=scoped(db,admin,b.node);
      if(!row||row.public_key!==b.publicKey||row.status==='revoked'||row.os!==info.os)refuse();
      if(row.status==='pending'){
        const inv=db.prepare('SELECT expires FROM node_invitations WHERE id=?').get(row.invited);
        if(!inv||inv.expires<=at)refuse();
        return {pending:true,id:b.node};
      }
      if(b.rotation){
        const next=W.fingerprint(b.rotation);
        if(db.prepare('SELECT 1 FROM device_keys WHERE fingerprint=?').get(next))refuse();
        if(row.rotation&&row.rotation!==b.rotation&&row.rotation_at>at-600000)refuse();
        if(row.rotation!==b.rotation||row.rotation_at<at-600000){
          db.prepare('UPDATE devices SET rotation=?,rotation_at=? WHERE id=?').run(b.rotation,at,b.node);
          audit(db,admin,null,b.node,'rotate-request',{next},'device',at);
        }
      }
      const epoch=row.epoch+1;
      db.prepare('UPDATE devices SET epoch=?,session=?,connected=?,pulse=?,offline=NULL,name=?,capabilities=?,digest=?,snapshot=NULL WHERE id=?')
        .run(epoch,hello.session,at,at,info.name,caps,hash(caps),b.node);
      audit(db,admin,null,b.node,'connected',{epoch,revision:row.revision,version:info.version,changed:hash(caps)!==row.digest},'device',at);
      return {id:row.id,revision:row.revision,session:hello.session,epoch,at,ws,info};
    });
    if(entry.pending)return entry;
    const old=clients.get(entry.id);
    clients.set(entry.id,entry);
    if(old){
      disconnect(old,'replaced');
      store.remoteJobs?.lost(old.id,old.epoch,'replaced');
      store.terminals?.lost(old.id,'replaced');
    }
    return entry;
  }
  function heartbeat(s,message){
    object(message,['type','session','epoch','snapshot','caps']);
    const metrics=W.snapshot(message.snapshot),now=Date.now();
    const changed=message.caps&&W.capabilities(message.caps);
    const value=changed&&stable(changed);
    store.write(()=>{
      const n=assertCurrent(s);
      if(changed&&hash(value)!==n.digest){
        ensure(changed.os===n.os);
        db.prepare('UPDATE devices SET name=?,capabilities=?,digest=? WHERE id=?').run(changed.name,value,hash(value),n.id);
        audit(db,admin,null,n.id,'capabilities',{from:n.digest,to:hash(value),policy:changed.policy},'device',now);
      }
      db.prepare('UPDATE devices SET pulse=?,snapshot=? WHERE id=? AND session=?').run(now,stable(metrics),n.id,s.session);
    });
    s.at=now;s.metrics=metrics;
    if(changed)s.info=changed;
    send(s,'heartbeat',{at:now,version:s.revision});
    store.remoteJobs?.reconcile(s);
    store.terminals?.reconcile(s);
  }
  function connection(ws,req){
    const hello=W.challenge(origin);
    let s=null,seq=0,start=Date.now();
    const stop=()=>{clearTimeout(timer);if(s)disconnect(s,'offline');};
    const timer=setTimeout(()=>ws.terminate(),10000).unref();
    ws.on('error',()=>ws.terminate());ws.once('close',stop);
    ws.on('message',(payload,binary)=>{
      try{
        if(Date.now()-start>5000){seq=0;start=Date.now();}
        if(closed||binary||(!s&&payload.length>100000))refuse();
        const msg=JSON.parse(payload);
        if(!s){
          if(++seq>240)refuse();
          const outcome=auth(hello,msg,ws);
          clearTimeout(timer);
          if(outcome.pending){ws.send(JSON.stringify({type:'pending',id:outcome.id}));ws.close(1000);return;}
          s=outcome;
          // Optional protocol extension, only used after device authentication.
          s.crewStream=req.headers['x-jiepai-crew-stream']==='1';
          s.crewTerminal=req.headers['x-jiepai-role-terminal']==='1';
          s.crewWork=req.headers['x-jiepai-crew-work']==='1';
          s.crewEffort=req.headers['x-jiepai-crew-effort']==='1';
          s.crewWatch=s.crewWork&&req.headers['x-jiepai-crew-watch']==='1';
          s.catalogResult=req.headers['x-jiepai-catalog-result']==='1';
          send(s,'connected',{id:s.id,revision:s.revision,interval:3500,lifetime});return;
        }
        if(msg.session!==s.session||msg.epoch!==s.epoch)refuse();
        assertCurrent(s);
        // Only bounded display frames of an authenticated, open terminal
        // bypass the control-message counter. A busy TUI must not evict the
        // whole worker, including its other roles and heartbeat.
        if(!isDisplay(s,msg,payload.length)&&++seq>240)refuse();
        if(msg.type==='heartbeat')heartbeat(s,msg);
        else if(msg.type==='adapter-result')store.remoteProbes.message(s,msg);
        else if((msg.type==='crew-result'||msg.type==='role-reply')&&store.crew?.message(s,msg))return;
        else if(store.remoteJobs?.message(s,msg))return;
        else if(store.terminals?.message(s,msg))return;
        else refuse();
      }catch{
        if(s)disconnect(s,'protocol-error');
        else if(ws.readyState===1){ws.send(JSON.stringify({type:'denied'}));ws.close(1008,'Denied');}
      }
    });
    ws.send(JSON.stringify(hello));
  }
  function upgrade(req,socket,head){
    if(closed||req.url!=='/node/v1'||req.method!=='GET'||req.headers.origin||req.headers.cookie||
        req.headers.host!==new URL(origin).host||!req.socket.encrypted||wss.clients.size>=64){
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
    }
    wss.handleUpgrade(req,socket,head,ws=>connection(ws,req));
  }
  function listing(key){
    const now=Date.now();
    const rows=db.prepare('SELECT * FROM devices WHERE owner=? AND source=? ORDER BY created_at DESC LIMIT 200').all(admin.owner,origin);
    const items=rows.map(r=>{
      const c=clients.get(r.id),capabilities=JSON.parse(r.capabilities);
      if(hash(r.capabilities)!==r.digest)reject(409,'DEVICE_DIGEST','设备登记校验失败。');
      const roleAdapter=capabilities.adapters.filter(a=>a.terms==='role');
      const roleQuotas=Object.fromEntries(roleAdapter.map(a=>[a.id,require('./resource-policy.cjs').quotaId(admin,a.quota)]));
      const invitation=db.prepare('SELECT scope,expires FROM node_invitations WHERE id=?').get(r.invited);
      return {id:r.id,name:r.name,os:r.os,fingerprint:r.fingerprint,revision:r.revision,status:r.status,epoch:r.epoch,created:r.created_at,
        canApprove:r.status==='pending'&&invitation.scope===key&&invitation.expires>now,until:invitation.expires,
        rotation:r.rotation?{fingerprint:W.fingerprint(r.rotation),at:r.rotation_at}:null,
        connected:r.connected,pulse:r.pulse,offline:r.offline,live:!!(c&&c.metrics&&c.at>now-lifetime&&c.session===r.session),
        capabilities,...roleAdapter.length?{roleQuotas}:{},digest:r.digest,metrics:r.snapshot?JSON.parse(r.snapshot):null,access:access(db,key,r,now)};
    });
    const invites=db.prepare("SELECT id,created_at,expires,attempts FROM node_invitations WHERE scope=? AND state='waiting' AND expires>? ORDER BY rowid DESC").all(key,now);
    const events=db.prepare('SELECT seq,device,kind,actor,ts,entry FROM node_audit WHERE owner=? AND source=? AND (scope IS NULL OR scope=?) ORDER BY seq DESC LIMIT 100')
      .all(admin.owner,origin,key).map(e=>({...e,entry:JSON.parse(e.entry)}));
    return {enabled:true,items,invites,events,origin,now,dispatch:settings.dispatch===true};
  }
  function route(req,path){
    const {actor,body:b,method}=req,{key}=project(req);owner(actor);
    if(actor.owner!==admin.owner||actor.source!==origin)refuse();
    if(method==='GET'&&path==='/nodes')return listing(key);
    if(path==='/nodes/windows-test')return require('./windows-checks.cjs').route(req,key,settings,{clients,assertCurrent,audit,lifetime});
    if(method==='POST'&&path==='/nodes/probe'){
      if(settings.dispatch!==true)reject(409,'DISPATCH_OFF','主控已停发作业和探测。');
      return store.remoteProbes.probe(req,key);
    }
    if(/^\/nodes\/jobs(?:\/|$)/.test(path))return store.remoteJobs.route(req,key,path);
    if(method==='POST'&&path==='/nodes/invite')return invitation(req,key);
    if(method==='POST'&&path==='/nodes/cancel'){
      object(b,[...names,'id','confirmed']);ensure(b.confirmed===true);
      return store.write(()=>{
        ensure(db.prepare("UPDATE node_invitations SET state='revoked' WHERE scope=? AND id=? AND state='waiting'").run(key,uuid(b.id)).changes);
        audit(db,admin,key,null,'code-cancelled',{id:b.id});return {cancelled:true};
      });
    }
    if(method==='POST'&&path==='/nodes/decision'){
      if(['link','unlink'].includes(b.action)){
        const result=manage(req,key);
        store.remoteJobs?.changed(b.node,key);
        return result;
      }
      const result=decision(req,key);
      if(['rotate','revoke'].includes(b.action)){
        disconnect(clients.get(b.node),b.action);
        store.remoteJobs?.changed(b.node);
        store.terminals?.changed(b.node);
      }
      return result;
    }
    reject(404,'NODES','设备操作不存在。');
  }
  store.write(()=>{
    const at=Date.now();
    const rows=db.prepare('SELECT id,epoch FROM devices WHERE owner=? AND source=? AND session IS NOT NULL').all(admin.owner,origin);
    for(const r of rows){
      db.prepare('UPDATE devices SET session=NULL,offline=? WHERE id=?').run(at,r.id);
      audit(db,admin,null,r.id,'hub-restart',{epoch:r.epoch},'hub',at);
    }
  });
  const timer=setInterval(()=>{
    for(const s of clients.values())if(s.at<Date.now()-lifetime)disconnect(s,'lease-expired');
  },1000).unref();
  function close(){
    closed=true;clearInterval(timer);
    for(const s of clients.values())store.remoteProbes?.close(s);
    for(const ws of wss.clients)ws.terminate();
    clients.clear();wss.close();
  }
  return {admin,route,upgrade,close,send,clients,assertCurrent,lifetime};
}
module.exports={createNetwork,scoped,valid,access,audit,lifetime};
