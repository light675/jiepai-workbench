'use strict';
// The hub talks only to the already paired, selected worker. The device
// chooses its executable and resolves its own directory. The desktop only
// subscribes to the hub. A desktop reconnect never creates a new process.
const {randomUUID}=require('node:crypto');
const {ensure,integer,uuid,object}=require('./contracts.cts');
const frame=['session','epoch','type','id','op'];
const chunk=16384;
function isDisplay(s,m,length){
  return s.crewTerminal&&m.type==='role-reply'&&s.roleStreams?.has(m.id)&&
    ((m.op==='data'&&length<=22528)||(m.op==='gap'&&length<=512));
}
const size=m=>[integer(m.cols,30,320),integer(m.rows,8,120)];
function bytes(data,max=4096){
  ensure(typeof data==='string'&&data.length<=Math.ceil(max/3)*4);
  const b=Buffer.from(data,'base64');
  ensure(b.length<=max&&b.length&&b.toString('base64')===data);return b;
}
function worker({cfg,tools,can,connection}){
  const live=new Map(),display=new Set();
  let timer;
  const stop=r=>{
    r.abort.abort();
    for(const p of r.pending.values())p.end();
    r.pending.clear();
  };
  const close=()=>{
    clearTimeout(timer);timer=null;
    for(const r of live.values())stop(r);
    live.clear();display.clear();
  };
  const send=(r,op,fields={})=>connection()===r.peer&&r.peer.send('role-reply',{id:r.id,op,...fields});
  // A false send means nothing entered the socket. Only retry unsent frames
  // on this exact connection. Never recreate a PTY or replay accepted mail.
  function controls(r){
    if(r.start){
      if(!send(r,'started'))return false;
      r.start=false;
    }
    for(const [ref,p] of r.pending)if(!p.sent){
      if(!send(r,'mail',{ref,packet:p.packet}))return false;
      p.sent=true;delete p.packet;
    }
    if(r.exit!==undefined&&!display.has(r)){
      if(!send(r,'exit',{code:r.exit}))return false;
      live.delete(r.id);
    }
    return true;
  }
  function schedule(){
    if(!timer)timer=setTimeout(drain,12);
  }
  function drain(){
    timer=null;
    // Check the current policy once per batch before forwarding queued bytes.
    // It can involve reading and hashing the device config on disk.
    const allowed=Date.now()<cfg.expires&&can();
    for(const r of live.values()){
      if(connection()!==r.peer){stop(r);display.delete(r);live.delete(r.id);continue;}
      if(!allowed){stop(r);display.delete(r);r.queue.length=0;r.start=false;}
      if(!controls(r))return schedule();
    }
    // Round robin with a bounded burst. Yield to heartbeats, input and
    // mailbox events even when a command continuously writes to its PTY.
    for(let i=0;i<8&&display.size;i++){
      const r=display.values().next().value;
      if(r.missed){
        if(!send(r,'gap'))return schedule();
        r.missed=false;
      }
      const b=r.queue[0];
      if(!send(r,'data',{data:b.buf.toString('base64',0,b.used)}))return schedule();
      r.queue.shift();display.delete(r);
      if(r.queue.length)display.add(r);
      else if(!controls(r))return schedule();
    }
    if(display.size)schedule();
  }
  function output(r,b){
    if(!b.length)return;
    for(let i=0;i<b.length;){
      let tail=r.queue.at(-1);
      if(!tail||tail.used===chunk){
        // Only the pending display window is bounded. Keep draining the PTY
        // and signal a visible gap if a slow connection falls too far behind.
        if(r.queue.length>=256){r.queue.shift();r.missed=true;}
        tail={buf:Buffer.allocUnsafe(chunk),used:0};
        r.queue.push(tail);
      }
      const n=b.copy(tail.buf,tail.used,i,i+chunk-tail.used);
      tail.used+=n;i+=n;
    }
    display.add(r);schedule();
  }
  async function launch(r,m){
    const {id,peer,abort,pending}=r;
    const current=()=>live.get(id)===r&&!abort.signal.aborted&&connection()===peer&&can()&&Date.now()<cfg.expires;
    const request=packet=>new Promise((resolve,reject)=>{
      ensure(current());
      const ref=randomUUID(),timer=setTimeout(()=>end(),14000).unref();
      function end(value){clearTimeout(timer);pending.delete(ref);value?resolve(value):reject(Error('MAIL'));}
      pending.set(ref,{end,packet});
      if(!controls(r))schedule();
    });
    let code=1;
    try{
      object(m,[...frame,'packet','initial','cols','rows']);size(m);
      const p=m.packet,info=tools.capabilities();
      object(p,['policy','adapter','model','terms','cents','effort','expires','work']);
      ensure(current()&&p.policy===info.policy&&p.expires===cfg.expires&&typeof m.initial==='boolean');
      const a=info.adapters.find(x=>x.id===p.adapter);
      ensure(a?.quota&&['connected','configured','tested','unavailable'].includes(a.status));
      if(p.work)require('./direct-work.cjs').validateWork(p.work);
      const onData=b=>{if(!abort.signal.aborted&&connection()===peer)output(r,b);};
      r.child=await tools.chat(p,abort.signal,cfg.expires-Date.now(),{current,onProbe:()=>peer.pulse?.(),
        terminal:{cols:m.cols,rows:m.rows,onData,request,initial:m.initial}});
      if(!current())r.child.close();
      else{r.start=true;if(!controls(r))schedule();}
      code=await r.child.done;
    }catch{r.child?.close();}
    finally{
      stop(r);
      if(live.get(id)===r){
        r.exit=Number.isSafeInteger(code)?code:1;
        if(!controls(r))schedule();
      }
    }
  }
  function message(m){
    if(m.type!=='role-terminal')return false;
    const id=uuid(m.id),peer=connection(),r=live.get(id);
    if(m.op==='open'){
      if(!r&&peer){
        const entry={id,peer,queue:[],pending:new Map(),abort:new AbortController()};
        live.set(id,entry);void launch(entry,m).catch(()=>{});
      }
      return true;
    }
    if(!r||r.peer!==peer)return true;
    if(m.op==='close'||!can()||Date.now()>=cfg.expires)stop(r);
    else if(m.op==='result')r.pending.get(uuid(m.ref))?.end(m.value);
    else if(m.op==='input')r.child?.write(bytes(m.data));
    else if(m.op==='resize')r.child?.resize(...size(m));
    else if(m.op==='wake')r.child?.wake(m.first===true);
    return true;
  }
  return {message,close};
}
function hub(network){
  const active=new Map();
  function open(remote,{work,cols,rows,onData,initial,request,onGap}){
    network.assertCurrent(remote.s);
    ensure(remote.s.crewTerminal&&(!work||remote.s.crewWork),'工作端尚未更新交互终端。');
    const packet={...remote.packet,expires:remote.s.info.expires,...work?{work}:{}};
    const id=randomUUID(),s=remote.s;
    const send=(op,data={})=>network.send(s,'role-terminal',{id,op,...data});
    let finish,resolve,reject;
    const done=new Promise(r=>{finish=r;});
    const ready=new Promise((yes,no)=>{resolve=yes;reject=no;});
    const child={done,close:()=>send('close'),write:b=>send('input',{data:b.toString('base64')}),
      resize:(cols,rows)=>send('resize',{cols,rows}),wake:first=>send('wake',{first})};
    function end(code){
      if(!active.delete(id))return;
      s.roleStreams.delete(id);
      reject(Error('无法连接角色终端，请核对工作端及模型。'));finish(code);
    }
    (s.roleStreams??=new Set()).add(id);
    active.set(id,{s,end,receive:m=>{
      if(m.op==='started')resolve(child);
      else if(m.op==='data'){object(m,[...frame,'data']);onData(bytes(m.data,chunk));}
      else if(m.op==='gap'){object(m,frame);onGap();}
      else if(m.op==='exit')end(m.code);
      else if(m.op==='mail'){
        const ref=uuid(m.ref);
        Promise.resolve().then(()=>request(m.packet)).then(
          value=>send('result',{value,ref}),()=>send('result',{value:null,ref})).catch(()=>{});
      }
    }});
    if(!send('open',{packet,cols,rows,initial}))end(1);
    return {child,ready};
  }
  function message(s,m){
    if(m.type!=='role-reply')return false;
    const r=active.get(m.id);if(r&&r.s===s)r.receive(m);
    return true;
  }
  function lost(s){for(const r of active.values())if(r.s===s)r.end(-1);}
  return {open,message,lost};
}
module.exports={size,bytes,isDisplay,worker,hub};
