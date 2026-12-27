'use strict';
const {randomUUID,timingSafeEqual}=require('node:crypto');
const {ensure,integer,uuid,reject,object}=require('./contracts.cts');
const {names}=require('./records.cjs'),{owner}=require('./actors.cjs');
const N=require('./nodes.cjs'),W=require('./node-wire.cjs'),S=require('./ssh-access.cjs');
const gate=require('./ssh-client.cjs');
const deny=()=>reject(403,'TERMINAL_DENIED','请核对独立终端身份、设备和有效期。普通派工权限无法开启终端。');
function createState(store,hub){
  const {db,network}=store,actor=network.admin;
  let config=null,closed=false;
  if(hub.terminalConfig){
    try{
      config=S.consoleConfig(hub.terminalConfig);
      if(config.accessHash===hub.accessHash)config=null;
    }catch{config=null;}
  }
  const tunnel=id=>db.prepare('SELECT * FROM terminal_tunnels WHERE id=?').get(uuid(id));
  const active=id=>db.prepare('SELECT * FROM terminal_tunnels WHERE device=? AND ended IS NULL').get(uuid(id));
  const all=()=>db.prepare('SELECT * FROM terminal_tunnels WHERE ended IS NULL').all();
  const pending=new Map(),bound=new Map(),confirmed=new Map(),children=new Map(),pings=new Map();
  let failures=0,locked=0;
  const identify=(id)=>config?.entries.find(e=>e.id===id);
  const audit=(row,kind,extra={},by='user')=>N.audit(db,actor,row.scope,row.device,'terminal-'+kind,{id:row.id,...extra},by);
  function permit(session,secret){
    const now=Date.now();
    if(!config||!session||!hub.active(session)||closed)deny();
    if(locked>now)reject(429,'SLOW','终端认证失败次数过多，请一分钟后再试。');
    if(typeof secret!=='string'||!/^[0-9a-f]{64}$/.test(secret)||
       !timingSafeEqual(Buffer.from(config.accessHash),Buffer.from(W.digest(secret)))){
      if(++failures>=5){locked=now+60000;failures=0;}
      store.write(()=>N.audit(db,actor,null,null,'terminal-denied',{},'session'));
      deny();
    }
    failures=0;
  }
  function settings(node,now=Date.now()){
    const profile=identify(node.id);
    if(!profile||profile.fingerprint!==node.fingerprint||node.status!=='paired'||profile.expires<=now||closed)deny();
    if(S.read(hub.terminalConfig).revision!==config.revision)deny();
    return profile;
  }
  function current(id,live=true,key=null){
    const row=tunnel(id);
    if(!row||row.ended||row.expires<=Date.now()||key&&row.scope!==key||row.policy!==config?.revision)deny();
    const node=N.valid(db,actor,row.device,row.identity),profile=settings(node),s=network.clients.get(row.device);
    if(live&&(!s?.metrics||s.epoch!==row.epoch||s.at<Date.now()-network.lifetime||row.state!=='online'))deny();
    return {row,node,profile,s};
  }
  function authorize(id,key,session,secret){
    const c=current(id,true,key);
    if(secret)permit(session,secret);
    else if(!hub.active(session)||(confirmed.get(session+'/'+id)||0)<=Date.now())deny();
    if(secret)confirmed.set(session+'/'+id,Math.min(Date.now()+300000,c.row.expires));
    return c;
  }
  function operation(row,who,purpose,file=null,task=null){
    const id=randomUUID(),now=Date.now();
    store.write(()=>{
      db.prepare(`INSERT INTO terminal_operations(id,scope,device,tunnel,actor,task,purpose,file,started,state)
        VALUES(?,?,?,?,?,?,?,?,?,'started')`).run(id,row.scope,row.device,row.id,who,task,purpose,file,now);
      audit(row,'started',{operation:id,purpose,file,task},who);
    });
    return id;
  }
  function attach(id,cp,opts){
    children.set(id,{id,cp,...opts});
    cp.once('close',()=>children.delete(id));
  }
  function finish(id,state,detail){
    if(!db.isOpen||closed)return;
    store.write(()=>{
      const row=db.prepare('SELECT * FROM terminal_operations WHERE id=?').get(id);
      if(row?.state!=='started')return;
      db.prepare('UPDATE terminal_operations SET finished=?,state=?,detail=? WHERE id=?')
        .run(Date.now(),state,JSON.stringify(detail),id);
      audit(tunnel(row.tunnel),'finished',{operation:id,state,...detail},row.actor);
    });
  }
  function kill(filter){
    for(const c of children.values())if(filter(c)){
      S.stop(c.cp);c.ws?.terminate();
    }
  }
  function clear(id){
    if(pending.has(id))S.stop(pending.get(id));
    pending.delete(id);bound.delete(id);pings.delete(id);
    kill(c=>c.tunnel===id);
    for(const k of confirmed.keys())if(k.endsWith('/'+id))confirmed.delete(k);
  }
  function end(row,reason){
    if(!row||row.ended||closed)return;
    const now=Date.now();
    store.write(()=>{
      if(!db.prepare("UPDATE terminal_tunnels SET state='closed',ended=?,reason=? WHERE id=? AND ended IS NULL").run(now,reason,row.id).changes)return;
      db.prepare("UPDATE terminal_grants SET state='revoked',reason=? WHERE tunnel=? AND state IN ('waiting','approved','active')").run(reason,row.id);
      audit(row,'closed',{reason},'hub');
    });
    network.send(network.clients.get(row.device),'tunnel-close',{id:row.id});clear(row.id);
  }
  function enable(row,restore){
    const s=network.clients.get(row.device),profile=identify(row.device);
    ensure(s&&profile&&s.info.terminal==='available'&&s.metrics&&s.at>Date.now()-network.lifetime);
    ensure(S.listeners(profile.listen).length===0,'回环端口已有程序，请核对旧隧道是否退出。');
    ensure(network.send(s,'tunnel-enable',{id:row.id,listen:profile.listen,expires:row.expires,restore,reconnect:!!row.reconnect}));
    pings.set(row.id,Date.now());
  }
  function open(req,key){
    owner(req.actor);
    const {body:b,session}=req;
    object(b,[...names,'node','revision','fingerprint','confirmed','secret','seconds','reconnect']);
    permit(session,b.secret);
    const d=N.valid(db,actor,b.node,b.revision),cfg=settings(d),s=network.clients.get(d.id);
    if(b.confirmed!==true||b.fingerprint!==d.fingerprint||s?.info.terminal!=='available'||!s.metrics)deny();
    ensure(typeof b.reconnect==='boolean'&&!active(d.id),'该设备已有隧道或正在关闭。');
    const now=Date.now(),expires=now+integer(b.seconds,10,3600)*1000,id=randomUUID();
    ensure(expires<=cfg.expires,'超出终端本地授权。');
    store.write(()=>{
      db.prepare(`INSERT INTO terminal_tunnels(id,scope,device,identity,policy,epoch,issued,expires,actor_session,reconnect,state,reason)
        VALUES(?,?,?,?,?,?,?,?,?,?,'opening','')`).run(id,key,d.id,d.revision,config.revision,s.epoch,now,expires,session,+b.reconnect);
      audit(tunnel(id),'enabled',{expires,reconnect:b.reconnect});
    });
    const row=tunnel(id);
    try{enable(row,false);}catch(e){end(row,'OPEN_REFUSED');throw e;}
    confirmed.set(session+'/'+id,Math.min(now+300000,expires));
    return {id,expires};
  }
  function message(s,m){
    if(m.type!=='tunnel')return false;
    object(m,['type','epoch','session','id','state','reason','pid']);
    const row=tunnel(m.id);
    if(!row||row.device!==s.id||row.epoch!==s.epoch)deny();
    if(row.ended)return true;
    ensure(['opening','online','offline','disabled','failed','stopping'].includes(m.state));
    if(m.pid!==null)integer(m.pid,1,2147483647);
    if(['disabled','failed','offline','stopping'].includes(m.state)){
      end(row,m.state==='failed'?'SSH_REFUSED':'LOCAL_STOP');return true;
    }
    if(m.state==='opening'){
      if((row.state==='online'||row.attempts)&&!row.reconnect){end(row,'RECONNECT_DISABLED');return true;}
      if(row.state==='online')clear(row.id);
      store.write(()=>{
        if(row.state==='online')db.prepare("UPDATE terminal_grants SET state='revoked',reason='DISCONNECTED' WHERE tunnel=? AND state IN ('waiting','approved','active')").run(row.id);
        db.prepare("UPDATE terminal_tunnels SET state='opening',pid=?,attempts=attempts+1,online=? WHERE id=?").run(m.pid,Date.now(),m.id);
        audit(row,'opening',{pid:m.pid},'device');
      });
    }
    return true;
  }
  async function probe(row){
    if(pending.has(row.id)||closed)return;
    const guard=()=>{
      const c=current(row.id,false);
      if(c.s?.epoch!==row.epoch||c.row.state!=='opening')deny();
    };
    try{
      const profile=identify(row.device),until=Math.min(row.expires,profile.expires,Date.now()+10000);
      const welcome=await gate.request(profile,'files',{action:'hello'},until,guard,cp=>pending.set(row.id,cp));
      guard();S.listening(profile.listen);ensure(welcome.expires>=row.expires);
      store.write(()=>{
        db.prepare("UPDATE terminal_tunnels SET state='online',online=? WHERE id=?").run(Date.now(),row.id);
        audit(row,'online',{epoch:row.epoch},'hub');
      });
      bound.set(row.id,welcome);
      network.send(network.clients.get(row.device),'tunnel-verified',{id:row.id});
    }catch{
      if(!closed&&tunnel(row.id)?.state==='opening'&&tunnel(row.id).epoch===row.epoch)end(row,'GATE_REFUSED');
    }finally{pending.delete(row.id);}
  }
  function lost(id,reason){
    if(closed)return;
    const row=active(id);
    if(!row)return;
    if(!row.reconnect||['revoke','rotate','protocol-error','replaced'].includes(reason)){end(row,'DISCONNECTED');return;}
    store.write(()=>{
      db.prepare("UPDATE terminal_tunnels SET state='offline',pid=NULL WHERE id=?").run(row.id);
      db.prepare("UPDATE terminal_grants SET state='revoked',reason='DISCONNECTED' WHERE tunnel=? AND state IN ('waiting','approved','active')").run(row.id);
      audit(row,'disconnected',{},'hub');
    });
    clear(row.id);
  }
  function reconcile(s){
    if(closed)return;
    const row=active(s.id);
    if(!row)return;
    if(row.state==='offline'&&row.reconnect&&row.epoch!==s.epoch){
      try{
        current(row.id,false);
        ensure(row.expires>Date.now()+1000&&row.attempts<6);
        store.write(()=>{
          db.prepare("UPDATE terminal_tunnels SET state='opening',epoch=?,online=? WHERE id=?").run(s.epoch,Date.now(),row.id);
          audit(row,'reconnect',{epoch:s.epoch},'hub');
        });
        enable(tunnel(row.id),true);
      }catch{end(row,'RECONNECT_REFUSED');}
    }
  }
  function monitor(){
    if(closed||!db.isOpen)return;
    const now=Date.now();
    for(const row of all()){
      if(row.expires<=now){end(row,'EXPIRED');continue;}
      try{
        const {profile,s}=current(row.id,false);
        if(row.state==='offline')continue;
        if(!s||s.epoch!==row.epoch){lost(row.device,'offline');continue;}
        if((pings.get(row.id)||0)+3500<now){
          if(row.state==='online')S.listening(profile.listen);
          network.send(s,'tunnel-alive',{id:row.id});pings.set(row.id,now);
        }
        if(row.state==='opening'){
          ensure(now-(row.online||row.issued)<17500&&row.attempts<=6);
          if(row.pid&&!pending.has(row.id)&&S.listeners(profile.listen).length)probe(row);
        }
      }catch{end(row,'CONFIG_OR_BINDING');}
    }
    for(const [key,limit] of confirmed)if(limit<=now)confirmed.delete(key);
    for(const c of children.values()){
      try{c.guard();}catch{S.stop(c.cp);c.ws?.terminate();}
    }
  }
  function drop(session){
    if(closed)return;
    for(const key of confirmed.keys())if(key.startsWith(session+'/'))confirmed.delete(key);
    kill(c=>c.session===session);
    for(const row of all())if(row.actor_session===session)end(row,'SESSION_ENDED');
  }
  function close(){
    if(closed)return;
    clearInterval(timer);
    for(const row of all())end(row,'SHUTDOWN');
    kill(()=>true);confirmed.clear();closed=true;
  }
  store.write(()=>{
    const now=Date.now();
    db.prepare("UPDATE terminal_operations SET finished=?,state='unknown' WHERE state='started'").run(now);
    db.prepare("UPDATE terminal_grants SET state='revoked',reason='RESTART' WHERE state IN ('waiting','approved','active')").run();
    for(const row of all()){
      if(config&&row.policy===config.revision&&row.reconnect&&row.expires>now)
        db.prepare("UPDATE terminal_tunnels SET state='offline',pid=NULL WHERE id=?").run(row.id);
      else db.prepare("UPDATE terminal_tunnels SET state='closed',ended=?,reason='RESTART' WHERE id=?").run(now,row.id);
      audit(row,'restart',{},'hub');
    }
  });
  const timer=setInterval(monitor,400).unref();
  return {config,store,actor,hub,active,tunnel,settings,identify,current,open,end,authorize,permit,operation,finish,attach,kill,audit,
    message,lost,reconcile,changed:id=>end(active(id),'IDENTITY'),drop,close,monitor,ready:id=>bound.get(id),isClosed:()=>closed};
}
module.exports={createState,deny};
