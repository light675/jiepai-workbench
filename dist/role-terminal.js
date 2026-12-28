'use strict';
// The worker owns the PTY. This view subscribes to one private conversation
// at a time. Neither terminal history nor pending keystrokes enter storage.
window.RoleTerminal=(()=>{
  const roles=new WeakMap();
  let current=null;
  const bound=(n,a,b,defaultValue)=>Number.isInteger(n)?Math.max(a,Math.min(b,n)):defaultValue;
  const cols=n=>bound(n,30,320,100),rows=n=>bound(n,8,120,28);
  const scope=m=>JSON.stringify([m.scope?.instance,m.scope?.generation,m.scope?.projectId,m.channel]);
  const online=s=>s?.state==='starting'||s?.state==='live';
  function info(m){
    const tty=m.crew?.terminal;
    if(m.sample||m.fromHosting||m.health?.capabilities?.simulate)return;
    const person=m.roster.find(r=>r.id===m.channel);
    if(!person)return;
    const session=tty?.available&&m.scope&&!m.expired&&tty.sessions?.[person.id];
    const s=session?.id&&session.member===person.id?session:null;
    let map=roles.get(m);
    if(!map){map=new Map();roles.set(m,map);}
    const key=scope(m);
    let view=map.get(key);
    if(!view||view.id!==s?.id){
      const note=!view?.id||!s?'':s.work&&!view.work?'已从讨论切换到工程目录，原消息仍可查看。':
        s.model!==view.model?'已切换模型并新建终端，原消息仍可查看。':'';
      view={id:s?.id,work:s?.work,model:s?.model,note,history:!!view?.history};
      map.set(key,view);
    }
    return {tty,s,person,view,key};
  }
  function block(m){
    if(m.expired||m.issue)return '工作区连接已断开，请重新连接。';
    if(m.loadingTeam||!m.health)return '正在读取团队和终端状态…';
    if(!m.health.ready)return '工作区服务尚未就绪，请检查上方状态提示。';
    if(!m.scope)return '保存项目后可以使用角色终端。';
    if(m.cooperation?.global==='stopped')return '全局派发已停止，请先恢复工作区。';
    if(!m.crew?.terminal?.available)return '工作端暂未提供交互终端，请检查服务和连接。';
    if(m.control!=='open'||m.crew.mode!=='open')return '项目已暂停或停止，请先恢复项目。';
    if((m.crew.members?.[m.channel]||'open')!=='open')return '成员已暂停或停止，请先恢复成员。';
    const readiness=m.crew.readiness?.[m.channel];
    if(readiness?.ready===false)return readiness.message||'请先配置角色模型和工作端。';
    return '';
  }
  // The worker owns the entire work round, including the interval between
  // queuing the director and publishing the first roll-call snapshot.
  function launch(m,check){
    const jobs=m.crew?.jobs?.filter(j=>['running','queued','waiting','stopping','paused'].includes(j.state))||[];
    const assigned=jobs.some(j=>j.member===m.channel);
    const work=!!check||jobs.some(j=>!j.historical&&j.interactive&&j.direct);
    // A closed PTY from before a pause is not a failure of the new round.
    const ended=['failed','closed'].includes(check?.state);
    const waiting=work&&!ended;
    const blocked=block(m)||(!waiting&&assigned?'成员仍有任务在队列中，结束后可重新连接。':'');
    return {blocked,waiting:waiting&&!blocked,work};
  }
  // A quote or task handoff is only a draft. Never inject its text into a CLI.
  function revealDraft(m){
    const data=info(m);
    if(data?.view){data.view.history=true;m.toBottom=true;}
  }
  function view(m){
    const data=info(m);
    if(!data)return;
    const {s,view:v,person}=data;
    const check=StudioUI.briefing(m,person.id);
    const active=online(s),visible=!v.history,id=' data-id="'+esc(active?s.id:person.id)+'"',attr=' type="button" class="ag-btn ag-quiet"'+id;
    const tabs='<div class="role-switch" role="group" aria-label="私聊视图">'+
      '<button'+attr+' data-ag="tty-show" aria-pressed="'+visible+'">终端</button>'+
      '<button'+attr+' data-ag="tty-history" aria-pressed="'+!visible+'" title="查看历史消息、草稿和附件">消息记录'+
      (visible&&m.retry?.[person.id]?'<small>待核对</small>':
        visible&&(m.drafts?.[person.id]?.trim()||m.linked?.[person.id])?'<small>草稿</small>':'')+'</button></div>';
    const connection=' data-connection="'+(m.live?'live':'poll')+'"';
    const controls=window.Crew?.controls?.(m,person.id)||'';
    if(!active){
      const {blocked,waiting,work}=launch(m,check);
      const error=v.error||check?.reason||s?.reason,phase=check?.state||s?.state;
      const state=v.pending?'连接中':blocked?'暂不可用':waiting?'后台准备中':v.error||phase==='failed'?'连接失败':phase==='closed'?'终端已结束':'尚未连接';
      const note=v.pending?'正在连接 '+person.name+' 的终端…':blocked||(waiting?
        (check?.reason?check.reason+' ':'')+'工程终端就绪后会自动显示。':
        error||'打开后可直接与角色讨论。切换会话时，终端会继续运行。');
      const open=waiting?'':'<button type="button" class="ag-btn ag-primary role-open" data-ag="tty-open" data-id="'+esc(person.id)+
        '" title="'+(work?'重新连接此角色的工程终端':'只连接此角色的 CLI，不会自动开工')+'"'+(blocked||v.pending?' disabled':'')+'>'+(v.pending?'连接中…':error||work?'重新连接':'打开终端')+'</button>';
      const panel='<div class="role-bar">'+tabs+'<div class="role-state"'+connection+'><span data-role-status role="status" data-tone="'+
        (v.pending||waiting?'wait':blocked||error?'error':'idle')+'">'+state+'</span>'+(check?.badge||'')+'</div>'+controls+'</div>'+
        (visible?'<section class="role-status-empty"><strong>'+esc(person.name)+' 的交互终端</strong><p>'+esc(note)+'</p>'+open+'</section>':'');
      return {visible,panel};
    }
    const name=s.work?'工程目录':'讨论目录',hint=StudioUI.terminalHint(m,person.id);
    const panel='<div class="role-bar" data-role-session="'+esc(s.id)+'">'+
      tabs+'<div class="role-state"'+connection+'><span class="role-place" title="'+esc(s.model||name)+'">'+name+'</span>'+
      '<span data-role-status role="status">连接中</span>'+(check?.badge||'')+'</div>'+
      controls+
      '<button'+attr+' data-ag="tty-reconnect" hidden>重连</button>'+
      '<button'+attr+' data-ag="tty-close" aria-haspopup="dialog">结束终端</button></div>'+
      (hint?'<div role="status" class="role-attention">'+esc(hint)+'</div>':
        v.note?'<div role="status" class="role-exit">'+esc(v.note)+'</div>':'')+
      '<section class="role-screen" aria-label="'+esc(person.name)+' 的交互终端"'+(visible?'':' hidden')+'>'+
      '<div data-role-shell="'+esc(s.id)+'"></div></section>';
    return {visible,panel};
  }
  function handle(m,action,id,{valid,draw,perform}){
    const data=info(m);
    if(!data||!valid())return;
    const {s,person,view:v,key}=data;
    const open=action==='tty-open';
    if(action==='tty-show'||action==='tty-history'){
      if(id!==(online(s)?s.id:person.id))return;
      v.history=action==='tty-history';
      v.note='';
      if(v.history)m.toBottom=true;
      draw();
      if(!v.history&&current?.id===id)current.term.focus();
      return;
    }
    if(open){
      const {blocked,waiting}=launch(m,StudioUI.briefing(m,person.id));
      if(id!==person.id||online(s)||v.pending||blocked||waiting)return;
    }else if(!online(s)||id!==s.id)return;
    if(action==='tty-reconnect'){
      if(current?.id===id)current.connect();
      return;
    }
    const change=()=>{
      if(!valid()||key!==scope(m)||info(m)?.s?.id!==s?.id)return;
      return perform(async()=>{
        const apply=Crew.receiver(m,draw);
        if(open){v.history=false;v.pending=true;v.error='';draw();}
        let next;
        try{
          next=await AgentClient.request('/crew/terminal',{...m.scope,member:person.id,...open?
            {op:'open',cols:100,rows:28}:{op:'close',id}});
        }catch(error){
          if(open)v.error=error.message||'未能打开终端，请重试。';
          throw error;
        }finally{v.pending=false;}
        if(!valid()||key!==scope(m))return;
        apply(next);draw();
        if(open&&current?.id===info(m)?.s?.id)current?.term.focus();
      });
    };
    if(open)return change();
    if(action!=='tty-close'||document.querySelector('.role-confirm'))return;
    const el=document.createElement('dialog');
    el.className='intake-dialog role-confirm';el.setAttribute('aria-labelledby','role-close-title');
    el.innerHTML='<h2 id="role-close-title">结束 '+esc(person.name)+' 的终端？</h2>'+
      '<p>当前 CLI 会退出，正在执行的工作可能中断。切换到其他会话可以让它继续运行。</p>'+
      '<footer><button type="button" autofocus class="button" data-keep>保留终端</button>'+
      '<button type="button" class="button" data-end>结束终端</button></footer>';
    document.body.appendChild(el);
    el.addEventListener('close',()=>el.remove(),{once:true});
    el.querySelector('[data-keep]').onclick=()=>el.close();
    el.querySelector('[data-end]').onclick=()=>{el.close();void change();};
    el.showModal();
  }
  // Private selection can launch a discussion before work. During a work
  // round it only attaches. Retrying a failed or closed PTY is explicit.
  function select(m){
    const data=info(m);
    if(!data)return false;
    data.view.history=false;
    if(online(data.s)||data.view.pending)return false;
    const {blocked,waiting,work}=launch(m,StudioUI.briefing(m,data.person.id));
    return !work&&!blocked&&!waiting;
  }
  function theme(){
    const css=getComputedStyle(document.documentElement);
    const color=k=>css.getPropertyValue(k).trim();
    return {background:color('--panel'),foreground:color('--text'),cursor:color('--accent'),
      selectionBackground:color('--control'),cursorAccent:color('--panel')};
  }
  function detach(){
    const t=current;
    current=null;
    if(!t)return;
    t.view.history=false;
    t.observer.disconnect();t.colors.disconnect();
    cancelAnimationFrame(t.frame);clearTimeout(t.retry);clearTimeout(t.timeout);
    t.socket?.close();t.term.dispose();t.host.remove();
  }
  function mount(m,box,focused=false){
    const shell=box.querySelector('[data-role-shell]');
    const data=shell&&info(m);
    if(!data||!online(data.s)||data.s.id!==shell.dataset.roleShell)return detach();
    const {s,key,person}=data;
    if(current&&(current.m!==m||current.key!==key||current.id!==s.id))detach();
    const status=box.querySelector('[data-role-status]');
    if(typeof window.Terminal!=='function'){
      status.textContent='终端组件未加载，请重新打开节拍';
      return;
    }
    const fresh=!current;
    if(fresh){
      const term=new window.Terminal({cols:cols(s.cols),rows:rows(s.rows),theme:theme(),cursorBlink:true,
        fontFamily:'Consolas, "Cascadia Mono", monospace',fontSize:14,lineHeight:1.15,
        allowProposedApi:false,scrollback:5000,scrollOnUserInput:false,scrollOnEraseInDisplay:false,
        disableStdin:true,logLevel:'off',
        linkHandler:{activate:()=>{},allowNonHttpProtocols:false}});
      const host=document.createElement('div');
      host.className='role-xterm';
      shell.appendChild(host);
      term.open(host);
      term.textarea.setAttribute('aria-label',person.name+' 的终端输入');
      // Never let the CLI control the desktop clipboard or launch links.
      for(const id of [8,52])term.parser.registerOscHandler(id,()=>true);
      // The worker answers cursor queries even when detached. Historical VT
      // output must not send a second response into the running program.
      term.parser.registerCsiHandler({final:'n'},()=>true);
      term.parser.registerCsiHandler({prefix:'?',final:'n'},()=>true);
      for(const name of ['paste','copy','cut','drop'])host.addEventListener(name,event=>{
        event.preventDefault();event.stopImmediatePropagation();
      },true);
      current={m,key,id:s.id,view:data.view,host,term,seq:0,epoch:0,attempt:0,attached:false,
        message:'正在连接',tone:'wait',state:s.state};
      bind(current);
    }
    const t=current;
    if(t.host.parentNode!==shell)shell.appendChild(t.host);
    if(s.state==='live')t.state='live';
    t.hint=StudioUI.terminalHint(m,person.id);
    t.status=status;
    t.paint();
    if(fresh)t.connect();
    t.fit();
    if(focused&&!data.view.history&&!fresh)t.term.focus();
  }
  function bind(t){
    const {m,term,host}=t;
    // xterm can parse old data asynchronously, after the WebSocket has
    // already delivered live data. Suppress only historical device queries.
    let parsed=0,through=0;
    const replay=()=>parsed<through;
    for(const code of [{final:'c'},{prefix:'>',final:'c'},{intermediates:'$',final:'p'},
      {prefix:'?',intermediates:'$',final:'p'}])term.parser.registerCsiHandler(code,replay);
    term.parser.registerDcsHandler({intermediates:'$',final:'q'},replay);
    for(const id of [4,10,11,12])term.parser.registerOscHandler(id,data=>replay()&&data.includes('?'));
    const valid=()=>current===t&&t.key===scope(m)&&info(m)?.s?.id===t.id&&!m.expired&&host.isConnected;
    const connected=()=>valid()&&t.state==='live'&&t.attached&&t.socket?.readyState===WebSocket.OPEN;
    t.paint=()=>{
      term.options.disableStdin=!connected();
      const live=t.attached&&t.tone==='live',prompt=live&&t.hint;
      const text=prompt?'待你核对':live?(t.state==='starting'?'正在启动':'已连接'):t.message;
      t.status.textContent=text;t.status.title=prompt||text;t.status.dataset.tone=prompt?'wait':t.tone;
      t.status.closest('.role-bar').querySelector('[data-ag=tty-reconnect]').hidden=t.tone!=='error';
    };
    function show(msg,tone){
      t.message=msg;t.tone=tone;t.paint();
    }
    // xterm follows new lines until the user scrolls up. Keep that intent
    // during reconnects, without storing a transcript or replaying input.
    const latest=document.createElement('button');
    latest.type='button';latest.className='ag-btn role-latest';latest.hidden=true;
    latest.textContent='↓ 回到最新';latest.setAttribute('aria-label','回到最新终端输出');
    host.appendChild(latest);
    const atBottom=()=>term.buffer.active.viewportY>=term.buffer.active.baseY;
    const track=()=>{latest.hidden=atBottom();};
    term.onScroll(track);term.onWriteParsed(track);term.onResize(track);
    latest.onclick=()=>{
      if(valid()){term.scrollToBottom();term.focus();}
    };
    t.fit=()=>{
      cancelAnimationFrame(t.frame);
      t.frame=requestAnimationFrame(()=>{
        if(!connected()||!host.clientWidth||!host.clientHeight)return;
        const screen=term.element.querySelector('.xterm-screen');
        if(!screen?.offsetWidth||!screen.offsetHeight)return;
        const width=cols(Math.floor((host.clientWidth-16)*term.cols/screen.offsetWidth));
        const height=rows(Math.floor(host.clientHeight*term.rows/screen.offsetHeight));
        if(term.cols===width&&term.rows===height)return;
        term.resize(width,height);
        t.socket.send(JSON.stringify({type:'resize',cols:width,rows:height}));
      });
    };
    t.observer=new ResizeObserver(t.fit);t.observer.observe(host);
    t.colors=new MutationObserver(()=>{if(valid())term.options.theme=theme();});
    t.colors.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme','data-accent']});
    // Only typed input from the selected terminal goes over the wire. In
    // particular, never queue keystrokes to replay on a different connection.
    term.onData(text=>{
      if(!connected()||document.activeElement!==term.textarea||host.closest('[hidden],[inert]'))return;
      if(replay()&&(text==='\x1b[I'||text==='\x1b[O'))return;
      const bytes=new TextEncoder().encode(text);
      if(t.socket.bufferedAmount>65536){
        show('网络拥堵，本次输入未发送','error');return;
      }
      for(let i=0;i<bytes.length;i+=4096){
        const data=btoa(String.fromCharCode(...bytes.subarray(i,i+4096)));
        t.socket.send(JSON.stringify({type:'input',data}));
      }
    });
    t.connect=async()=>{
      if(!valid())return;
      const epoch=++t.epoch;
      const live=()=>valid()&&t.epoch===epoch;
      clearTimeout(t.retry);clearTimeout(t.timeout);
      t.attached=false;term.options.disableStdin=true;
      t.socket?.close();t.socket=null;
      show(t.attempt?'重连中':'正在连接','wait');
      function retry(stop=false,message='连接中断，正在重连'){
        if(!live())return;
        ++t.epoch;clearTimeout(t.timeout);
        t.attached=false;term.options.disableStdin=true;t.socket?.close();t.socket=null;
        show(message,'error');
        if(!stop)t.retry=setTimeout(t.connect,Math.min(10000,550*2**Math.min(5,t.attempt++)));
      }
      try{
        const {ticket}=await AgentClient.request('/stream-ticket',{...m.scope,terminal:t.id});
        if(!live())return;
        const ws=t.socket=new WebSocket((AgentClient.hub?'wss://':'ws://')+location.host+'/api/agent/stream');
        t.timeout=setTimeout(()=>retry(),12000);
        ws.onopen=()=>{if(live())ws.send(JSON.stringify({ticket,after:t.seq}));else ws.close();};
        ws.onmessage=e=>{
          if(!live())return;
          try{
            const packet=JSON.parse(e.data);
            if(packet.type==='attached'&&(!t.attached||packet.reset)&&packet.id===t.id){
              clearTimeout(t.timeout);t.attempt=0;
              const follow=!t.seq||atBottom();
              if(packet.reset){term.reset();t.seq=parsed=0;}
              through=Number.isSafeInteger(packet.through)?packet.through:0;
              term.resize(cols(packet.cols),rows(packet.rows));
              if(follow)term.scrollToBottom();
              t.attached=true;
              show('已连接','live');t.fit();
            }else if(packet.type==='status'){
              t.state=packet.state;
              if(['closed','failed'].includes(packet.state))retry(true,packet.reason||'终端已结束');
              else {t.paint();t.fit();}
            }else if(t.attached&&packet.type==='output'&&Number.isSafeInteger(packet.seq)){
              if(packet.seq<=t.seq)return;
              if(t.seq&&packet.seq!==t.seq+1)return retry();
              const seq=packet.seq;
              term.write(Uint8Array.from(atob(packet.data),ch=>ch.charCodeAt(0)),()=>{parsed=seq;});
              t.seq=packet.seq;
            }else retry(true,'终端会话已变化，请刷新');
          }catch{retry(true,'终端记录不完整，请重连');}
        };
        ws.onclose=()=>retry();
        ws.onerror=()=>ws.close();
      }catch(error){
        const stop=[401,403,404,409].includes(error.status);
        retry(stop,stop?error.message:undefined);
      }
    };
  }
  window.addEventListener('pagehide',detach);
  return Object.freeze({view,handle,mount,detach,revealDraft,select});
})();
