'use strict';
(()=>{
  const id=location.hash.slice(1);
  history.replaceState(null,'','/hub/console');
  const form=document.querySelector('form'),box=document.getElementById('terminal'),status=document.getElementById('state');
  const hang=document.getElementById('hang'),button=form.querySelector('button'),access=form.elements.access;
  if(!/^[a-f0-9-]{36}$/.test(id)||location.protocol!=='https:'||!globalThis.Terminal){
    button.disabled=true;status.textContent='请从设备管理页重新进入';return;
  }
  let socket,terminal,timer;
  const close=()=>{socket?.close();};
  hang.onclick=close;
  document.addEventListener('visibilitychange',()=>{if(document.hidden)access.value='';});
  window.addEventListener('pagehide',close);
  form.addEventListener('submit',e=>{
    e.preventDefault();
    if(button.disabled)return;
    let secret=access.value;
    access.value='';button.disabled=true;hang.disabled=false;
    status.textContent='正在核对终端权限与主机指纹';
    socket=new WebSocket('wss://'+location.host+'/hub/console/v1');socket.binaryType='arraybuffer';
    socket.onopen=()=>{socket.send(JSON.stringify({id,secret}));secret='';};
    socket.onmessage=event=>{
      if(typeof event.data==='string'){
        if(terminal)return close();
        const reply=JSON.parse(event.data);
        if(!reply.connected)return close();
        form.hidden=true;box.hidden=false;
        terminal=new Terminal({cols:80,rows:24,cursorBlink:true,scrollback:800,allowProposedApi:false,allowTransparency:false,
          fontFamily:'Consolas, monospace',fontSize:15,theme:{background:'#121416'},linkHandler:{activate:()=>{},allowNonHttpProtocols:false}});
        terminal.open(box);terminal.focus();
        terminal.onData(s=>{
          const bytes=new TextEncoder().encode(s);
          if(bytes.length>4096||socket.bufferedAmount>32768){status.textContent='输入过长，本次未发送';return;}
          if(socket.readyState===1)socket.send(bytes);
        });
        const show=()=>{
          const left=Math.max(0,Math.ceil((reply.expires-Date.now())/1000));
          status.textContent='已连接 · 剩余 '+Math.floor(left/60)+' 分 '+left%60+' 秒';
          if(!left)close();
        };
        show();timer=setInterval(show,1000);return;
      }
      if(terminal)terminal.write(new Uint8Array(event.data));
    };
    socket.onclose=()=>{
      secret='';clearInterval(timer);hang.disabled=true;
      status.textContent=terminal?'会话已断开，请从设备页重新进入':'认证或连接未完成，请核对权限和有效期';
      if(terminal){terminal.dispose();box.replaceChildren();box.hidden=true;}
      else{button.disabled=false;access.focus();}
    };
  });
})();
