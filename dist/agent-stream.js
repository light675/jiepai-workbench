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
  // Each request id owns one channel and one baseline. After reconnect the
  // server sends a new baseline, so an old append can never cross subscriptions.
  function merge(previous,frame){
    const {parts,channel,reset}=frame;
    if(!parts||!channel||!reset&&(!previous||previous.channel!==channel))throw Error('会话更新缺少对应的快照。');
    if(!reset&&!Object.keys(parts).length)return previous;
    const next={...(reset?{}:previous.parts),...parts},messages=parts.messages;
    if(messages?.append){
      const before=previous?.parts.messages.items;
      if(reset||!before||!Array.isArray(messages.append)||!Number.isSafeInteger(messages.drop)||
        messages.drop<0||messages.drop>before.length)throw Error('会话更新已过期。');
      const items=before.slice(messages.drop).concat(messages.append);
      if(items.length>500)throw Error('会话更新超过本页容量。');
      next.messages={items,after:messages.after,more:messages.more};
    }
    if(!next.health||!next.roster||!next.runs||!Array.isArray(next.messages?.items))throw Error('未收到完整会话。');
    return {channel,parts:next};
  }
  function follow(m,notify,onFrame){
    if(!m.scope||m.sample)return;
    const signature=JSON.stringify(m.scope);
    if(signature===m.stream?.key)return m.stream;
    m.stream?.stop();
    m.live=false;
    const cursor='jiepai-live:'+signature;
    const s={after:0,ids:new Set()};
    try{s.after=Number(sessionStorage.getItem(cursor))||0;}catch{}
    let attempt=0,socket,closed=false,timer,refresh,watchdog;
    let supported=null,connected=false,subscription=0,params,baseline=null,pending,announced=false;
    const changes=[];
    function announce(active){
      if(announced===active)return;
      announced=active;
      window.dispatchEvent(new CustomEvent('jiepai-agent-live',{detail:active}));
    }
    function update(items=[]){
      if(closed)return;
      changes.push(...items);
      if(refresh)return;
      refresh=setTimeout(()=>{refresh=null;if(!closed)notify(changes.splice(0));},80);
    }
    function finish(value){
      clearTimeout(watchdog);
      if(pending)pending(value);
      pending=null;
    }
    function subscribe(){
      if(!connected||!params||!supported)return;
      baseline=null;
      socket.send(JSON.stringify({type:'snapshot',id:++subscription,...params}));
    }
    function read(query){
      const changed=!params||params.channel!==query.channel||params.limit!==query.limit;
      params=query;
      if(closed||supported===false||!connected&&attempt)return Promise.resolve(null);
      return new Promise(resolve=>{
        finish(null);
        pending=resolve;
        watchdog=setTimeout(()=>{
          finish(null);
          if(socket?.readyState===1)socket.close();
        },5000);
        if(!connected)return;
        if(changed||!baseline)subscribe();
        else socket.send(JSON.stringify({type:'refresh',id:subscription}));
      });
    }
    function retry(){
      if(closed)return;
      announce(false);
      connected=false;baseline=null;finish(null);
      if(m.live){m.live=false;update();}
      clearTimeout(timer);
      timer=setTimeout(connect,Math.min(12000,450*2**Math.min(5,attempt++)));
    }
    async function connect(){
      if(closed)return;
      try{
        const {ticket,snapshot}=await AgentClient.request('/stream-ticket',m.scope);
        if(closed)return;
        supported=snapshot===1;
        if(!supported)finish(null);
        const ws=socket=new WebSocket((AgentClient.hub?'wss://':'ws://')+location.host+'/api/agent/stream');
        ws.onopen=()=>{
          if(closed||ws!==socket)return;
          ws.send(JSON.stringify({ticket,after:s.after}));connected=true;subscribe();
        };
        ws.onmessage=e=>{
          if(closed||ws!==socket)return;
          let fresh;
          try{
            const packet=JSON.parse(e.data);
            if(packet?.type==='hosting-revisions'){
              if(announced&&typeof packet.tag==='string'&&JSON.stringify(m.scope)===signature)
                window.dispatchEvent(new CustomEvent('jiepai-hosting-tag',{detail:packet.tag}));
              return;
            }
            if(packet?.type==='snapshot'||packet?.type==='snapshot-error'){
              if(packet.id!==subscription||!params||JSON.stringify(m.scope)!==signature)return;
              if(packet.type==='snapshot-error'){
                finish(null);ws.close();return;
              }
              const before=baseline;
              baseline=merge(before,packet);
              params.channel=baseline.channel;
              const change=!m.live;m.live=true;attempt=0;
              announce(true);
              if(typeof packet.hostingTag==='string')window.dispatchEvent(new CustomEvent('jiepai-hosting-tag',{detail:packet.hostingTag}));
              if(pending&&(packet.reset||packet.refreshed))finish(baseline);
              else if(!pending&&(change||before!==baseline))onFrame?.(baseline);
              return;
            }
            if(packet?.type==='crew-preview'){
              if(JSON.stringify(m.scope)===signature&&typeof packet.preview==='string'&&packet.preview.length<=4000)
                window.Crew?.preview?.(m,packet);
              return;
            }
            fresh=consume(s,packet);
          }catch{ws.close();return;}
          try{sessionStorage.setItem(cursor,String(s.after));}catch{}
          const change=!m.live&&(!supported||!params);
          if(!supported||!params){m.live=true;attempt=0;}
          if(change||fresh.length)update(fresh);
        };
        ws.onclose=()=>{if(ws===socket)retry();};ws.onerror=()=>ws.close();
      }catch{retry();}
    }
    function stop(){
      announce(false);
      m.live=false;
      closed=true;clearTimeout(timer);clearTimeout(refresh);finish(null);
      if(socket)socket.close();
    }
    m.stream={key:signature,stop,read,get supported(){return supported;},get current(){return baseline;}};
    connect();return m.stream;
  }
  return Object.freeze({follow,consume,merge});
})();
if(typeof module!=='undefined'&&module.exports)module.exports=AgentStream;
