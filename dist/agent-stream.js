'use strict';
const AgentStream=(()=>{
  function consume(state,packet){
    if(packet?.type!=='events'||!Array.isArray(packet.items))return [];
    const fresh=[];
    for(const item of packet.items){
      if(!Number.isSafeInteger(item.seq)||item.seq<=state.after||typeof item.id!=='string')continue;
      state.after=item.seq;
      if(state.ids.has(item.id))continue;
      state.ids.add(item.id);fresh.push(item);
      if(state.ids.size>1024)state.ids.delete(state.ids.values().next().value);
    }
    return fresh;
  }
  function follow(m,notify){
    if(!m.scope||m.sample)return;
    const signature=JSON.stringify(m.scope);
    if(signature===m.stream?.key)return;
    m.stream?.stop();
    const cursor='jiepai-live:'+signature;
    const s={after:0,ids:new Set()};
    try{s.after=Number(sessionStorage.getItem(cursor))||0;}catch{}
    let attempt=0,socket,closed=false,timer,refresh;
    function update(items=[]){
      if(closed)return;
      clearTimeout(refresh);
      refresh=setTimeout(()=>{if(!closed)notify(items);},80);
    }
    function retry(){
      if(closed)return;
      if(m.live){m.live=false;update();}
      clearTimeout(timer);
      timer=setTimeout(connect,Math.min(12000,450*2**Math.min(5,attempt++)));
    }
    async function connect(){
      if(closed)return;
      try{
        const {ticket}=await AgentClient.request('/stream-ticket',m.scope);
        if(closed)return;
        const ws=socket=new WebSocket((AgentClient.hub?'wss://':'ws://')+location.host+'/api/agent/stream');
        ws.onopen=()=>{if(!closed)ws.send(JSON.stringify({ticket,after:s.after}));};
        ws.onmessage=e=>{
          if(closed||ws!==socket)return;
          let fresh;
          try{
            const packet=JSON.parse(e.data);
            if(packet?.type==='crew-preview'){
              if(JSON.stringify(m.scope)===signature&&typeof packet.preview==='string'&&packet.preview.length<=4000)
                window.Crew?.preview?.(m,packet);
              return;
            }
            fresh=consume(s,packet);
          }catch{ws.close();return;}
          try{sessionStorage.setItem(cursor,String(s.after));}catch{}
          const change=!m.live;m.live=true;attempt=0;
          if(change||fresh.length)update(fresh);
        };
        ws.onclose=retry;ws.onerror=()=>ws.close();
      }catch{retry();}
    }
    function stop(){closed=true;clearTimeout(timer);clearTimeout(refresh);if(socket)socket.close();}
    m.stream={key:signature,stop};connect();
  }
  return Object.freeze({follow,consume});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=AgentStream;
