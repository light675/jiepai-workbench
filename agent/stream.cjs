'use strict';
const {randomBytes,randomUUID}=require('node:crypto');
const {object,integer,ensure,reject}=require('./contracts.cts');
// The persistent outbox carries invalidations only. Bodies, file names, private opinions
// and credentials are read separately through their normal scoped endpoints.
function push(db,key,kind,entity='',detail={},at=Date.now()){
  return db.prepare('INSERT INTO activity(id,scope,kind,entity,at,detail) VALUES(?,?,?,?,?,?)')
    .run(randomUUID(),key,kind,entity,at,JSON.stringify(detail)).lastInsertRowid;
}
function read(db,key,after,limit=100){
  return db.prepare('SELECT seq,id,kind,entity,at FROM activity WHERE scope=? AND seq>? ORDER BY seq LIMIT ?').all(key,after,limit);
}
function hostingTag(db,actor){return require('./snapshot.cjs').hostingTag(db,actor);}
function createStream(store,{health,active}={}){
  const {WebSocketServer}=require('ws');
  const server=new WebSocketServer({noServer:true,maxPayload:8192,perMessageDeflate:false});
  const grants=new Map(),subscriptions=new Map();
  let closed=false;
  function snapshot(req){
    const R=require('./records.cjs'),fields=Object.fromEntries(req.url.searchParams);
    object(fields,[...R.names,'channel','limit']);
    const {channel='',limit='30',...identity}=fields;
    const grant={fields:identity,key:R.scope(req.actor,identity),actor:req.actor};
    return require('./snapshot.cjs').open(store,health,grant,{channel,limit:Number(limit)}).poll(hostingTag(store.db,req.actor),true);
  }
  function issue(req){
    const {scope,names}=require('./records.cjs');
    const workspace=req.body.workspace===true;
    const terminal=req.body.terminal;
    object(req.body,workspace?['workspace']:[...names,'terminal']);
    const owner=!req.actor.member;
    if(workspace)ensure(owner&&store.version>=8);
    const key=workspace?null:scope(req.actor,req.body);
    if(terminal!==undefined){
      ensure(owner&&!workspace&&typeof terminal==='string'&&store.crew?.terminals);
      store.crew.terminals.access(key,terminal);
    }
    if(grants.size>=256)reject(429,'STREAM_LIMIT','实时连接过多，请稍后再试。');
    const ticket=randomBytes(32).toString('hex'),expires=Date.now()+12000;
    const supported=!!(owner&&!workspace&&health&&store.crew);
    grants.set(ticket,{key,expires,origin:req.actor.source,session:req.session,owner,workspace,supported,terminal,
      actor:{owner:req.actor.owner,source:req.actor.source},fields:{...req.body}});
    return {ticket,expires,...workspace?{hosted:1}:supported?{snapshot:1}:{}};
  }
  function valid(s){return !active||active(s.session);}
  function send(ws,payload){
    const frame=JSON.stringify(payload);
    if(Buffer.byteLength(frame)>12*1024*1024||ws.bufferedAmount>2*1024*1024)throw Error('LIMIT');
    ws.send(frame);
  }
  function fail(ws,s,id){
    s.view=null;
    send(ws,{type:'snapshot-error',id,code:'SNAPSHOT_UNAVAILABLE'});
  }
  function command(ws,s,msg){
    if(s.tty){ensure(valid(s));return s.tty.command(msg);}
    ensure(s.supported&&!s.workspace&&s.owner&&valid(s));
    const now=Date.now(),id=integer(msg.id,1);
    if(now-s.window>2000){s.window=now;s.count=0;}
    ensure(++s.count<=32);
    if(msg.type==='snapshot'){
      object(msg,['type','id','channel','limit']);
      s.view=null;
      try{
        const view=require('./snapshot.cjs').open(store,health,s,msg);
        s.hosting=hostingTag(store.db,s.actor);
        send(ws,view.poll(s.hosting,true));
        s.beatAt=now+18000;
        s.view=view;
      }catch{fail(ws,s,id);}
      return;
    }
    object(msg,['type','id']);
    ensure(msg.type==='refresh'||msg.type==='cancel');
    if(s.view?.id!==id)return;
    if(msg.type==='cancel'){s.view=null;return;}
    try{
      s.hosting=hostingTag(store.db,s.actor);
      send(ws,{...s.view.poll(s.hosting,true),refreshed:true});
    }
    catch{fail(ws,s,id);}
  }
  function flush(ws,s,tags=new Map()){
    if(!valid(s)){ws.terminate();return;}
    if(s.tty)return s.tty.flush();
    if(ws.readyState!==1||ws.bufferedAmount>32768)return;
    const now=Date.now();
    if((s.workspace||s.view)&&now>=s.tagAt){
      const key=JSON.stringify([s.actor.owner,s.actor.source]);
      if(!tags.has(key))tags.set(key,hostingTag(store.db,s.actor));
      s.hosting=tags.get(key);s.tagAt=now+400;
    }
    if((s.workspace&&s.sent!==s.hosting)||((s.workspace||s.view)&&now>=s.beatAt)){
      send(ws,{type:'hosting-revisions',tag:s.hosting});s.sent=s.hosting;s.beatAt=now+18000;
    }
    if(s.workspace)return;
    const items=read(store.db,s.key,s.after);
    if(items.length||s.first){
      ws.send(JSON.stringify({type:'events',items,after:items.at(-1)?.seq??s.after}));
      s.after=items.at(-1)?.seq??s.after;s.first=false;
    }
    if(s.view){
      try{
        const delta=s.view.poll(s.hosting);
        if(delta)send(ws,delta);
      }catch{fail(ws,s,s.view.id);}
    }
  }
  // Only the owner of the matching live project may receive a transient preview.
  // Slow connections recover from /crew. Never store partial model output in activity.
  function preview(key,job,text){
    if(closed||job.scope!==key||typeof text!=='string'||text.length>4000)return;
    const frame=JSON.stringify({type:'crew-preview',id:job.id,channel:job.channel,member:job.member,preview:text});
    for(const [ws,s] of subscriptions){
      if(!s.owner||s.workspace||s.tty||s.key!==key||ws.readyState!==1||ws.bufferedAmount>32768||!valid(s))continue;
      try{ws.send(frame);}catch{ws.terminate();}
    }
  }
  function upgrade(req,socket,head,secureOrigin,session){
    const host=secureOrigin?new URL(secureOrigin).host:'127.0.0.1:'+req.socket.localPort;
    if(closed||req.method!=='GET'||req.url!=='/api/agent/stream'||req.headers.host!==host||
        req.headers.origin!==(secureOrigin||'http://'+host)||!['same-origin',undefined].includes(req.headers['sec-fetch-site'])||
        server.clients.size>=64){socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;}
    server.handleUpgrade(req,socket,head,ws=>{
      const timeout=setTimeout(()=>ws.terminate(),5000).unref();
      ws.on('error',()=>ws.terminate());
      ws.on('close',()=>{clearTimeout(timeout);subscriptions.delete(ws);});
      ws.on('pong',()=>{const s=subscriptions.get(ws);if(s)s.pong=Date.now();});
      ws.on('message',(data,binary)=>{
        try{
          ensure(!binary);
          const msg=JSON.parse(data),current=subscriptions.get(ws);
          ensure(current?.tty||data.length<=1024);
          if(current)return command(ws,current,msg);
          object(msg,['ticket','after']);
          const grant=grants.get(msg.ticket);
          ensure(grant&&grant.origin===req.headers.origin&&grant.expires>Date.now()&&grant.session===session);
          grants.delete(msg.ticket);
          const sub={...grant,after:integer(msg.after,0),first:true,pong:Date.now(),window:Date.now(),count:0,tagAt:0};
          if(grant.terminal){
            ensure(valid(sub));
            sub.tty=store.crew.terminals.attach(ws,grant.key,grant.terminal,sub.after);
          }
          clearTimeout(timeout);subscriptions.set(ws,sub);flush(ws,sub);
        }catch{ws.close(1008,'Invalid ticket');}
      });
    });
  }
  let pingAt=0;
  const timer=setInterval(()=>{
    const now=Date.now(),tags=new Map();
    for(const [id,g] of grants)if(g.expires<=now)grants.delete(id);
    for(const [ws,s] of subscriptions){
      try{
        if(now-s.pong>45000){ws.terminate();continue;}
        if(now>pingAt)ws.ping();
        flush(ws,s,tags);
      }catch{ws.terminate();}
    }
    if(now>pingAt)pingAt=now+15000;
  },140).unref();
  function close(){
    if(closed)return;
    closed=true;clearInterval(timer);
    for(const ws of server.clients)ws.terminate();
    subscriptions.clear();grants.clear();server.close();
  }
  return {issue,upgrade,close,preview,snapshot};
}
module.exports={push,read,createStream,hostingTag};
