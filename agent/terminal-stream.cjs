'use strict';
const {WebSocketServer}=require('ws');
const {ensure,object,uuid}=require('./contracts.cts');
const S=require('./ssh-access.cjs');
function websocket(state){
  const wss=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:32768});
  function upgrade(req,socket,head,session){
    if(state.isClosed()||!state.config||!state.hub.active(session)||req.url!=='/hub/console/v1'||req.method!=='GET'||
      req.headers.origin!==state.hub.origin||!req.socket.encrypted||wss.clients.size>=8){
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
    }
    wss.handleUpgrade(req,socket,head,ws=>{
      let started=false,child,job,finished=false,connected=false;
      const timer=setTimeout(()=>ws.terminate(),10000).unref();
      const close=reason=>{
        clearTimeout(timer);S.stop(child);
        if(ws.readyState===1)ws.close(reason===0?1000:1008);
        if(!finished&&job){
          finished=true;
          state.finish(job,connected?'closed':'failed',{cause:reason===0?'exit':'disconnect'});
        }
      };
      ws.on('error',()=>ws.terminate());ws.once('close',()=>close(1));
      let size=0,period=Date.now();
      ws.on('message',(payload,binary)=>{
        try{
          if(!started){
            ensure(!binary&&payload.length<=500);
            const msg=JSON.parse(payload);object(msg,['id','secret']);
            uuid(msg.id);state.permit(session,msg.secret);
            const {profile,row}=state.current(msg.id);
            S.listening(profile.listen);
            const guard=()=>{
              ensure(state.hub.active(session)&&ws.readyState===1);
              state.current(row.id);
            };
            started=true;clearTimeout(timer);
            job=state.operation(row,'user','shell');
            child=S.open(profile.user,'terminal');
            state.attach(job,child,{session,tunnel:row.id,guard,ws});
            child.stdout.on('data',part=>{
              try{
                guard();ensure(ws.bufferedAmount<1024*1024);
                if(!connected){ws.send(JSON.stringify({connected:true,expires:row.expires}));connected=true;}
                ws.send(part,{binary:true});
              }catch{close(1);}
            });
            child.once('close',code=>close(code===0?0:1));
            return;
          }
          if(Date.now()-period>1000){size=0;period=Date.now();}
          ensure(binary&&connected&&(size+=payload.length)<=98304&&child.stdin.writable&&child.stdin.writableLength<65536);
          ensure(state.hub.active(session));state.current(jobTunnel(job,state));
          child.stdin.write(payload);
        }catch{close(1);}
      });
    });
  }
  function close(){for(const ws of wss.clients)ws.terminate();wss.close();}
  return {upgrade,close};
}
function jobTunnel(id,s){
  const row=s.store.db.prepare("SELECT tunnel FROM terminal_operations WHERE id=? AND state='started'").get(id);
  ensure(row);return row.tunnel;
}
module.exports={websocket};
