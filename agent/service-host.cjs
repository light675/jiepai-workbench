'use strict';
const session=process.env.JIEPAI_SERVICE_SESSION;
if(!process.send||!session||!/^[a-f0-9-]{36}$/.test(session))throw Error('仅供本机看门狗启动。');
const server=require('../edge-server.cjs');
let timer,closing=false;
const send=msg=>{if(process.connected)process.send({...msg,session},()=>{});};
function shutdown(failure=false){
  if(closing)return;
  closing=true;clearInterval(timer);
  const finish=()=>{if(process.connected)process.disconnect();if(failure)process.exitCode=2;};
  if(server.listening){server.close(finish);server.closeIdleConnections();}
  else finish();
}
function report(){
  if(closing)return;
  const status=server.runtime.health();
  if(!status.ready){send({op:'fatal'});shutdown(true);return;}
  send({op:'health',ready:status.ready,evidence:server.runtime.monitor()});
}
server.once('error',()=>{send({op:'fatal'});shutdown(true);});
server.listen(Number(process.env.JIEPAI_PORT),'127.0.0.1',()=>{
  if(closing)return server.close();
  report();
  if(!closing)timer=setInterval(report,2000);
});
process.on('message',event=>{if(event?.op==='stop')shutdown();});
process.on('disconnect',()=>shutdown(true));
process.once('SIGINT',()=>shutdown());
process.once('SIGTERM',()=>shutdown());
