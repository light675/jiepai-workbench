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
function createStream(store){
  const {WebSocketServer}=require('ws');
  const server=new WebSocketServer({noServer:true,maxPayload:512,perMessageDeflate:false});
  const grants=new Map(),subscriptions=new Map();
  let closed=false;
  function issue(req){
    const {scope,names}=require('./records.cjs');
    object(req.body,names);
    const key=scope(req.actor,req.body);
    if(grants.size>=256)reject(429,'STREAM_LIMIT','实时连接过多，请稍后再试。');
    const ticket=randomBytes(32).toString('hex'),expires=Date.now()+12000;
    grants.set(ticket,{key,expires,origin:req.actor.source,session:req.session,owner:!req.actor.member});
    return {ticket,expires};
  }
  function flush(ws,s){
    if(ws.readyState!==1||ws.bufferedAmount>32768)return;
    const items=read(store.db,s.key,s.after);
    if(items.length||s.first){
      ws.send(JSON.stringify({type:'events',items,after:items.at(-1)?.seq??s.after}));
      s.after=items.at(-1)?.seq??s.after;s.first=false;
    }
  }
  // Only the owner of the matching live project may receive a transient preview.
  // Slow connections recover from /crew. Never store partial model output in activity.
  function preview(key,job,text){
    if(closed||job.scope!==key||typeof text!=='string'||text.length>4000)return;
    const frame=JSON.stringify({type:'crew-preview',id:job.id,channel:job.channel,member:job.member,preview:text});
    for(const [ws,s] of subscriptions){
      if(!s.owner||s.key!==key||ws.readyState!==1||ws.bufferedAmount>32768)continue;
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
          ensure(!binary&&!subscriptions.has(ws));
          const msg=JSON.parse(data);object(msg,['ticket','after']);
          const grant=grants.get(msg.ticket);
          ensure(grant&&grant.origin===req.headers.origin&&grant.expires>Date.now()&&grant.session===session);
          grants.delete(msg.ticket);
          const sub={key:grant.key,owner:grant.owner,after:integer(msg.after,0),first:true,pong:Date.now()};
          clearTimeout(timeout);subscriptions.set(ws,sub);flush(ws,sub);
        }catch{ws.close(1008,'Invalid ticket');}
      });
    });
  }
  let pingAt=0;
  const timer=setInterval(()=>{
    const now=Date.now();
    for(const [id,g] of grants)if(g.expires<=now)grants.delete(id);
    for(const [ws,s] of subscriptions){
      try{
        if(now-s.pong>45000){ws.terminate();continue;}
        if(now>pingAt)ws.ping();
        flush(ws,s);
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
  return {issue,upgrade,close,preview};
}
module.exports={push,read,createStream};
