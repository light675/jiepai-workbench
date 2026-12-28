'use strict';
const AgentSpace=(()=>{
  const views=AgentViews,flow=AgentWorkflow,api=AgentClient.request;
  const layouts=views.layouts.map(x=>x[0]);
  const returnKey='jiepai-agent-return';
  let current=null,prior=null,pendingTask=null,pendingHosting='',timer;
  const read=(key,fallback={})=>{try {return JSON.parse(sessionStorage.getItem(key))||fallback;}catch{return fallback;}};
  const store=(key,obj)=>{try{sessionStorage.setItem(key,JSON.stringify(obj));}catch{/* Draft remains in this window. */}};
  const scopeKey=()=>JSON.stringify([state.selected,ProjectAccess.identity()?.generation||'']);
  // Keep recent text in this authenticated document only. Never persist a
  // copy of a conversation or reuse it for a different owner or generation.
  const recent=new Map();
  function cacheKey(m){
    if(m.sample||!m.scope||m.fromHosting||storageWarning||pendingSync||protectedExample||!storedValue)return '';
    const s=ProjectAccess.identity();
    if(!s||s.instance!==m.scope.instance||s.generation!==m.scope.generation||m.scope.projectId!==state.selected)return '';
    return JSON.stringify([s.owner,s.instance,s.generation,m.scope.projectId]);
  }
  function rememberRoom(m,roster){
    const key=cacheKey(m);
    if(!key)return;
    let data=recent.get(key);
    if(data?.roster.revision!==roster.revision)data=null;
    const rooms=data?.rooms||new Map();
    rooms.delete(m.channel);rooms.set(m.channel,m.messages);
    if(rooms.size>8)rooms.delete(rooms.keys().next().value);
    recent.delete(key);recent.set(key,{roster,topics:m.topics,rooms,at:Date.now()});
    if(recent.size>5)recent.delete(recent.keys().next().value);
  }
  function restoreRoom(m,reopen=false){
    if(m.sample)return;
    m.messages=[];
    const data=recent.get(cacheKey(m));
    if(!data||Date.now()-data.at>180000)return;
    if(reopen){
      m.topics=data.topics;AgentTeam.apply(m,data.roster);
    }
    if(data.roster.revision===m.teamRevision)m.messages=data.rooms.get(m.channel)||[];
  }
  function invalidate(){
    window.RoleTerminal?.detach();
    recent.clear();
    const m=current;
    if(!m||m.sample)return;
    clearTimeout(timer);m.serial++;m.rerun=false;
    m.stream?.stop();m.stream=null;m.messages=[];m.frame=null;m.crew=null;
    m.expired=true;m.issue='工作区绑定或登录已变化，请重新加载。';
    paint(m);
  }
  window.addEventListener('jiepai-session-expired',invalidate);
  window.addEventListener('storage',e=>{
    if(e.key===null||e.key===ProjectAccess.sourceKey&&e.oldValue!==null)invalidate();
  });
  window.addEventListener('pagehide',()=>recent.clear());
  function storageKey(sample){return sample?'jiepai-agent-replay':'jiepai-agent-desk:'+scopeKey();}
  function remember(m=current){
    if(!m)return;
    const {layout,channel,drafts,selected,phase,runId,member,notes,impact,previewDrafts,localMessages}=m;
    const draft=JSON.stringify({layout,channel:m.savedChannel||channel,drafts,selected,phase,runId,member,notes,impact,previewDrafts,localMessages,linked:m.linked,retry:m.retry,receipts:m.receipts,
      panel:m.forcePanel||m.panel!=='list'?m.panel:'list'});
    if(m.persistedKey===m.key&&m.persistedDraft===draft)return;
    try{
      sessionStorage.setItem(m.key,draft);
      sessionStorage.setItem('jiepai-agent-sample',String(m.sample));
      m.persistedKey=m.key;m.persistedDraft=draft;
    }catch{/* Continue with in-memory drafts when storage is unavailable. */}
  }
  function capture(next){
    if(!AgentClient.enabled || next!=='agent' || view==='agent')return;
    prior={project:state.selected,view,filters,top:window.scrollY};
    store(returnKey,{...prior,filters:Object.fromEntries(Object.entries(filters).filter(([,v])=>typeof v!=='object'))});
  }
  function detach(){
    if(current&&!current.sample&&!current.expired&&!current.fromHosting&&!AgentClient.hub&&typeof ProjectStudio!=='undefined')ProjectStudio.saved();
    window.RoleTerminal?.detach();
    logWatch?.disconnect();logWatch=null;
    clearTimeout(timer);StudioUI.unmount();current?.stream?.stop();remember();current=null;
    document.body.classList.remove('agent-open');
  }
  function enter(taskId){
    pendingTask=taskId;
    store('jiepai-agent-sample',false);
    route('agent');
  }
  function openHosting(){
    if(!(AgentClient.hub||AgentHosting.here(state.selected))||!AgentClient.enabled||view==='agent'||dialog.open)return;
    if(protectedExample||storageWarning||!storedValue)return toast('请先保存或恢复当前项目，再核对数据位置。');
    const id=state.selected;
    // Use the existing cooperation screen, including its source checks and both confirmations.
    pendingHosting=id;
    enter();
    queueMicrotask(()=>{
      if(current&&!current.sample&&current.project.id===id&&view==='agent'&&!dialog.open){
        const m=current;
        // Subscreens reuse the same open dialog. Wait for the first panel
        // before observing its close, so a preceding settings dialog cannot
        // trigger the studio attachment while a migration is being reviewed.
        const resume=()=>{
          if(dialog.open&&current===m)return;
          dialog.removeEventListener('close',resume);
          if(current!==m||view!=='agent')return;
          m.fromHosting=false;m.loadingTeam=true;
          pull(m);
        };
        Promise.resolve(handle(m,'coop','hosting')).then(()=>{
          if(current!==m)return;
          if(dialog.open)dialog.addEventListener('close',resume);
          else resume();
        });
      }
    });
  }
  function back(){
    const target=prior||read(returnKey);
    const valid=target.project===state.selected && Object.hasOwn(VIEWS,target.view) && target.view!=='agent';
    const name=valid?target.view:'overview';
    route(name,valid?target.filters||{}:{});
    if(valid)requestAnimationFrame(()=>window.scrollTo(0,Number(target.top)||0));
  }
  function make(sample){
    let key,scope=null,notice='';
    try {
      key=storageKey(sample);
      scope=sample?null:flow.scope();
    } catch(error){notice=error.message;key='jiepai-invalid-source';}
    const saved=read(key);
    const project=sample?AgentDemo.project:currentProject(),roster=AgentDemo.roster;
    const layout=layouts.includes(saved.layout)?saved.layout:'chat';
    const projectTasks=project.tasks;
    const channel=[...roster.map(r=>r.id),'team'].includes(saved.channel)?saved.channel:'alpha';
    const selected=projectTasks.some(t=>t.id===saved.selected)?saved.selected:'';
    const phase=sample?AgentDemo.phase:projectTasks.some(t=>t.phase===saved.phase)?saved.phase:'';
    const latest=new Map(sample?AgentDemo.demoRuns.map(r=>[r.taskId,r]):[]);
    const panel=['list','member','history','closed','detail'].includes(saved.panel)?saved.panel:sample&&layout==='chat'?'list':'closed';
    return {key,scope,sample,project,roster,layout,channel,phase,selected,latest,notice,runId:saved.runId||'',
      lead:'alpha',custom:false,savedChannel:sample?null:saved.channel,
      member:saved.member||'alpha',people:window.innerWidth>=1060,forcePanel:panel==='detail'||panel==='member',
      busy:false,loadingTeam:!sample&&!!storedValue&&!storageWarning&&!protectedExample,issue:'',health:null,records:[],active:[],events:[],control:'open',detail:null,panel,messages:[],
      drafts:saved.drafts||{},notes:saved.notes||{},previewDrafts:saved.previewDrafts||{},localMessages:saved.localMessages||[],
      topics:[],linked:saved.linked||{},retry:saved.retry||{},receipts:Array.isArray(saved.receipts)?saved.receipts:[],
      impact:!!saved.impact,historyLimit:30,eventLimit:30,serial:0,composition:false};
  }
  function model(m,project){
    m.project=m.sample?AgentDemo.project:project||currentProject();
    m.tasks=new Map(m.project.tasks.map(t=>[t.id,t]));
    m.parents=new Set(m.project.tasks.map(t=>t.parent).filter(Boolean));
    m.rows=m.project.tasks.filter(t=>!m.phase||t.phase===m.phase);
    if(m.sample) {
      m.messages=m.localMessages.filter(x=>x.channel===m.channel || (x.impact&&m.channel==='alpha'));
      m.detail=m.latest.get(m.selected)||null;
    }
    return m;
  }
  // Keep the focused editor or terminal in the document across routine
  // snapshots. Replacing a terminal mid-composition loses the IME session.
  function refreshAroundInput(box,html,input,m){
    if(box.querySelector('.ag-log')?.dataset.room!==m.channel)return false;
    const compose=input?.matches('#ag-compose textarea');
    if(!compose)input=box.querySelector('[data-role-shell]');
    if(!input)return false;
    const next=document.createElement('template');
    next.innerHTML=html;
    const copy=next.content.querySelector(compose?'#ag-compose textarea':'[data-role-shell]');
    if(!copy||input.value!==copy.value||input.disabled!==copy.disabled||input.dataset.roleShell!==copy.dataset.roleShell)return false;
    const path=[];
    for(let a=input,b=copy;a!==box;a=a.parentNode,b=b.parentNode){
      if(!b||a.tagName!==b.tagName||a.className!==b.className||a.hidden!==b.hidden)return false;
      path.push([a,b]);
    }
    for(const [a,b] of path){
      while(a.previousSibling)a.previousSibling.remove();
      while(a.nextSibling)a.nextSibling.remove();
      while(b.previousSibling)a.parentNode.prepend(b.previousSibling);
      while(b.nextSibling)a.parentNode.append(b.nextSibling);
    }
    return true;
  }
  // A missing bookmark means follow the latest messages. Capture the actual
  // reading position at paint time, not when a network request started.
  let logWatch=null;
  // A breakpoint can redraw before ResizeObserver runs. Retain the last
  // followed offset, but honor a manual scroll even before its scroll event.
  const followedTop=new WeakMap();
  const atEnd=log=>log.scrollHeight-log.clientHeight-log.scrollTop<=2;
  // A queued scroll event from our last write can arrive after the viewport
  // shrinks. Resolve it before the first paint, without overriding a reader
  // who moved away from that offset in the meantime.
  function followResize(log){
    if(log?.clientHeight&&followedTop.get(log)===log.scrollTop&&!atEnd(log)){
      log.scrollTop=log.scrollHeight;
      followedTop.set(log,log.scrollTop);
    }
  }
  window.addEventListener('resize',()=>followResize(document.querySelector('#ag-root .ag-log:not([hidden])')));
  function bookmark(m,log){
    if(m.toBottom||!log||log.hidden||log.dataset.room!==m.channel||!log.clientHeight||
      atEnd(log)||followedTop.get(log)===log.scrollTop)return null;
    const y=log.getBoundingClientRect().top;
    for(const row of log.children){
      const rect=row.getBoundingClientRect();
      if(rect.bottom>y)return {id:row.dataset.message,offset:rect.top-y,top:log.scrollTop};
    }
    return {top:log.scrollTop};
  }
  function positionLog(m,log,mark){
    logWatch?.disconnect();logWatch=null;
    if(!log||log.hidden)return;
    const button=log.parentNode.querySelector('[data-ag="latest"]');
    let following=!mark;
    if(mark){
      const row=mark.id&&log.querySelector('[data-message="'+CSS.escape(mark.id)+'"]');
      // A sliding snapshot may have dropped rows above the reader.
      if(row)log.scrollTop+=row.getBoundingClientRect().top-log.getBoundingClientRect().top-mark.offset;
      else log.scrollTop=mark.id?0:mark.top;
    }
    const update=()=>{
      if(!log.clientHeight)return;
      following=atEnd(log);
      if(following)followedTop.set(log,log.scrollTop);
      else followedTop.delete(log);
      if(button)button.hidden=following;
    };
    const fit=()=>{
      if(!log.isConnected||!log.clientHeight||log.hidden)return;
      if(following)log.scrollTop=log.scrollHeight;
      update();
    };
    log.onscroll=()=>{followResize(log);update();};
    // Refit after opening a hidden pane, resize, font loading or streaming.
    // Never move the user back down after scrolling up to read history.
    logWatch=new ResizeObserver(fit);
    logWatch.observe(log);
    if(log.lastElementChild)logWatch.observe(log.lastElementChild);
    fit();m.toBottom=false;
  }
  function paint(m=current,force=false,project){
    if(!m || current!==m || view!=='agent')return;
    if(m.composition && !force)return;
    const box=document.getElementById('ag-root');
    if(!box)return;
    const html=views.render(model(m,project));
    remember(m);
    if(!force&&!m.appended&&html===m.previousHTML){
      if(m.toBottom)positionLog(m,box.querySelector('.ag-log'),null);
      return;
    }
    m.appended=false;
    m.previousHTML=html;
    const oldFocus=box.contains(document.activeElement)?document.activeElement:null;
    const terminalFocused=!!oldFocus?.closest('[data-role-shell]');
    const selection=oldFocus?.matches('textarea')?[oldFocus.selectionStart,oldFocus.selectionEnd,oldFocus.selectionDirection]:null;
    const effort=oldFocus?.matches('select[data-ag-change]')&&oldFocus.closest('[data-crew-effort]');
    const selector=terminalFocused?'':effort?'[data-crew-effort="'+CSS.escape(effort.dataset.crewEffort)+'"] [data-ag-change="'+CSS.escape(oldFocus.dataset.agChange)+'"]':
      oldFocus?.matches('textarea')?(oldFocus.name?'textarea[name="'+CSS.escape(oldFocus.name)+'"]':'[data-ag-note]'):
      oldFocus?.dataset.ag?'[data-ag="'+CSS.escape(oldFocus.dataset.ag)+'"]'+(oldFocus.dataset.id?'[data-id="'+CSS.escape(oldFocus.dataset.id)+'"]':''):'';
    const positions=new Map([...box.querySelectorAll('.ag-scroll:not(.ag-log)')].map(n=>[n.className,[n.scrollLeft,n.scrollTop]]));
    const mark=bookmark(m,box.querySelector('.ag-log'));
    const opened=[...box.querySelectorAll('details[open]')].map(d=>d.querySelector('summary')?.textContent);
    if(force||!refreshAroundInput(box,html,oldFocus,m))box.innerHTML=html;
    hydrate(box);StudioUI.mount(box);
    const drawer=window.innerWidth<1060 && (m.people&&m.layout==='chat'||m.forcePanel&&m.panel!=='closed');
    for(const el of box.querySelectorAll('.ag-chat,.ag-org'))el.inert=!!drawer;
    window.RoleTerminal?.mount(m,box,terminalFocused&&!drawer);
    for(const d of box.querySelectorAll('details'))if(opened.includes(d.querySelector('summary')?.textContent))d.open=true;
    window.Crew?.sync(m);
    for(const region of box.querySelectorAll('.ag-scroll')){
      const pos=positions.get(region.className);if(pos)region.scrollTo(...pos);
    }
    positionLog(m,box.querySelector('.ag-log'),mark);
    if(selector){
      const el=box.querySelector(selector);
      el?.focus({preventScroll:true});
      if(selection&&el?.setSelectionRange)el.setSelectionRange(...selection);
      if(drawer && !el?.matches(':focus'))box.querySelector('.ag-people button,.ag-side button')?.focus({preventScroll:true});
    }
  }
  function schedule(m){
    if(current!==m||m.sample)return;
    clearTimeout(timer);
    if(document.hidden||m.expired||m.live&&m.stream?.current&&!m.issue)return;
    // Only a disconnected or older server needs recovery reads. WS snapshots
    // are pushed on change, including changes made by other browser tabs.
    const active=m.active.length||m.crew?.jobs?.some(x=>['running','queued','stopping'].includes(x.state));
    timer=setTimeout(()=>pull(m),m.issue||!m.scope?9000:active?3000:12000);
  }
  function updateRoom(m,frame){
    const {roster,topics,crew,orders,runs:list,archives,messages,health}=frame.parts;
    const previous=m.frame?.parts;
    if(health)m.health=health;
    if(crew&&crew!==previous?.crew&&window.Crew&&!m.fromHosting)window.Crew.receiver(m,()=>paint(m))(crew);
    if(topics!==previous?.topics)m.topics=topics.items;
    if(orders!==previous?.orders){
      m.cooperation=orders;
      if(!m.fromHosting&&orders.orders.some(o=>o.state==='waiting'&&o.reason.includes('前置快照')))
        AgentQueue.refreshPrerequisites(m.scope,orders,m.project).catch(()=>{});
    }
    if(roster!==previous?.roster||topics!==previous?.topics||m.channel!==frame.channel){
      m.savedChannel=frame.channel;
      AgentTeam.apply(m,roster);
    }
    if(m.channel!==frame.channel)throw Error('项目会话已变更，请重新连接。');
    if(archives&&archives!==previous?.archives)m.pastPeers=archives.items.filter(x=>x.name&&x.count>0);
    if(list!==previous?.runs){
      const paged=m.panel==='history'&&m.historyLimit>=200;
      const seen=new Set(list.records.map(x=>x.id));
      m.control=list.control;
      m.records=paged?[...list.records,...m.records.filter(x=>!seen.has(x.id))]:list.records;
      if(!paged||!m.runAfter){m.moreRuns=list.more;m.runAfter=list.after;}
      m.active=list.active;
      m.latest=new Map(list.latest.map(r=>[r.taskId,r]));
    }
    m.messages=messages.items;
    if(roster!==previous?.roster||messages!==previous?.messages||topics!==previous?.topics)rememberRoom(m,roster);
    m.frame=frame;m.issue='';m.expired=false;m.loadingTeam=false;
  }
  // Keep existing message nodes and scroll anchors when only the message
  // window advances. More complex changes use the ordinary full renderer.
  function appendMessages(m,before,frame){
    if(m.layout!=='chat'||m.composition||before?.channel!==frame.channel||!m.previousHTML)return false;
    if(Object.keys(frame.parts).some(k=>k!=='messages'&&frame.parts[k]!==before.parts[k]))return false;
    const prev=before.parts.messages.items;
    if(!prev.length||!m.messages.length)return false;
    const drop=prev.indexOf(m.messages[0]);
    if(drop<0||prev[prev.length-1]!==m.messages[prev.length-drop-1])return false;
    const log=document.querySelector('#ag-root .ag-log');
    if(log?.dataset.room!==m.channel)return false;
    const nodes=log.querySelectorAll('[data-message]');
    if(nodes.length!==prev.length||nodes[0]?.dataset.message!==prev[0].id||nodes[nodes.length-1].dataset.message!==prev.at(-1).id)return false;
    const added=m.messages.slice(prev.length-drop);
    if(!added.length)return false;
    const next=document.createElement('template');
    next.innerHTML=views.feed(m,added);
    hydrate(next.content);
    const mark=bookmark(m,log);
    for(let i=0;i<drop;i++)nodes[i].remove();
    nodes[nodes.length-1].after(next.content);
    positionLog(m,log,mark);
    m.appended=true;
    return true;
  }
  // Pre-snapshot servers and the separate hosting-inspection screen keep
  // their existing read permissions. Never request crew during inspection.
  async function legacy(m,valid){
    const query=new URLSearchParams(m.scope);
    const [roster,topics,orders,crew,runs]=await Promise.all([
      api('/teams/roster?'+query),api('/topics?'+query),api('/orders?'+query),
      window.Crew&&!m.fromHosting?api('/crew?'+query):null,api('/runs?'+query+'&limit='+m.historyLimit)
    ]);
    if(!valid())return;
    const target={channel:m.channel,savedChannel:m.savedChannel,topics:topics.items};
    AgentTeam.apply(target,roster);
    const channel=target.channel;
    const archiveKey=m.scope.generation+':'+roster.revision;
    const [messages,archives]=await Promise.all([
      api('/messages?'+query+'&channel='+encodeURIComponent(channel)+'&limit=100'),
      !m.fromHosting&&m.archiveKey!==archiveKey?api('/messages?'+query+'&archive=direct').catch(()=>null):null
    ]);
    if(archives&&valid())m.archiveKey=archiveKey;
    // Older servers page forwards. Keep the latest window, not the first 500.
    while(valid()&&messages.more){
      const next=await api('/messages?'+query+'&channel='+encodeURIComponent(channel)+'&limit=100&after='+messages.after);
      if(!next.items.length||next.after<=messages.after)break;
      messages.items.push(...next.items);messages.after=next.after;messages.more=next.more;
      if(messages.items.length>500)messages.items.splice(0,messages.items.length-500);
    }
    return {channel,parts:{roster,topics,orders,crew,runs,messages,archives}};
  }
  async function details(m,valid){
    if(m.panel!=='detail')return;
    const id=m.runId||m.latest.get(m.selected)?.id;
    if(!id){m.detail=null;m.events=[];return;}
    const cursor=m.detail?.id===id?m.events.at(-1)?.seq||0:0;
    const [detail,events]=await Promise.all([api('/runs/'+id),api('/events?runId='+id+'&limit='+m.eventLimit+'&after='+cursor)]);
    if(!valid()||m.panel!=='detail'||id!==(m.runId||m.latest.get(m.selected)?.id))return;
    if(detail.projectId!==m.project.id||detail.instance!==m.scope.instance)throw Error('记录与当前项目不符。');
    m.detail=detail;m.events=cursor?[...m.events,...events.items]:events.items;m.moreEvents=events.more;
  }
  function subscribe(m){
    const stream=AgentStream.follow(m,items=>{
      if(m!==current||stream!==m.stream)return;
      if(!AgentClient.hub&&!m.fromHosting&&!m.expired&&typeof ProjectStudio!=='undefined'&&items.some(x=>x.kind==='studio'))ProjectStudio.saved();
      if(items.length&&dialog.open){
        const button=dialog.querySelector('#ag-coop [data-co="reload"]');
        if(button){button.dataset.changed='true';button.textContent='有更新 · 刷新';}
      }
      if(!m.live){paint(m);schedule(m);return;}
      if(!stream.current&&!m.loading&&!document.hidden)pull(m);
    },frame=>{
      if(current!==m||stream!==m.stream||view!=='agent'||m.fromHosting)return;
      if(m.loading||m.busy||document.hidden){m.pendingFrame=true;return;}
      if(frame===m.frame)return;
      try{
        const before=m.frame,changed=before?.parts.runs!==frame.parts.runs;
        updateRoom(m,frame);
        if(!appendMessages(m,before,frame))paint(m);
        schedule(m);
        if(changed&&m.panel==='detail'){
          const serial=m.serial,valid=()=>current===m&&m.serial===serial;
          void details(m,valid).then(()=>{if(valid())paint(m);}).catch(e=>{if(valid())showError(m,e);});
        }
      }catch(e){showError(m,e);stream.stop();m.stream=null;schedule(m);}
    });
    return stream;
  }
  async function pull(m=current){
    if(!m||m!==current||view!=='agent'||m.sample||m.expired)return;
    if(m.busy||m.loading){m.rerun=true;return;}
    clearTimeout(timer);
    const serial=++m.serial;
    m.loading=true;m.rerun=false;m.pendingFrame=false;
    const valid=()=>current===m&&serial===m.serial&&view==='agent';
    try{
      // Preserve the health gate before the first project-scoped initialization.
      if(!m.health?.ready||m.issue||m.stream?.supported===false){
        const h=await api('/health');
        if(!valid())return;
        m.health=h;m.issue='';m.expired=false;
        if(!h.ready)return;
      }
      let scope=flow.scope(m.project.id);
      if(!scope&&storedValue&&!storageWarning&&!protectedExample&&!pendingSync&&ProjectAccess.coordinated()){
        scope=await flow.ensure(m.project.id);
        if(!valid())return;
      }
      if(!scope){m.scope=null;return;}
      m.scope=scope;
      // Complete the authorized transport handshake in parallel with project
      // attachment, but wait until initialization finishes before subscribing.
      const stream=subscribe(m);
      if(storedValue&&!pendingSync&&!storageWarning&&!protectedExample&&!m.fromHosting&&m.attached!==scope.generation&&typeof ProjectStudio!=='undefined'){
        m.attached=scope.generation;
        if(window.GlobalTeam?.initialize&&(!AgentClient.hub||AgentHosting.here(scope.projectId))){
          try{await window.GlobalTeam.initialize(scope);}
          catch(e){m.notice='默认团队未启用。请在「团队与资源」核对。'+e.message;}
          if(!valid()){m.attached=null;return;}
        }
        try{await ProjectStudio.attach(m.project,scope);}
        catch(e){m.notice='项目秘书尚未接入。'+e.message;}
        if(!valid())return;
      }
      m.key=storageKey(false);
      const query={channel:m.savedChannel||m.channel,limit:m.historyLimit};
      let frame;
      if(!m.fromHosting&&(!AgentClient.hub||AgentHosting.here(scope.projectId))){
        frame=await stream.read(query);
        if(!valid())return;
        if(!frame&&stream.supported!==false){
          try{
            const packet=await api('/snapshot?'+new URLSearchParams({...scope,...query}));
            frame=AgentStream.merge(null,packet);
          }catch(e){
            if(e.status!==404)throw e;
          }
        }
      }
      if(!frame)frame=await legacy(m,valid);
      if(!valid()||!frame)return;
      updateRoom(m,stream.current||frame);
      await details(m,valid);
    }catch(error){
      if(valid()){
        m.issue=error.message;m.expired=error.code==='RELOAD';
        if([401,403].includes(error.status)){m.messages=[];recent.clear();}
      }
    }finally{
      m.loading=false;
      if(valid()){
        m.loadingTeam=false;
        if(m.pendingFrame&&!m.busy&&m.stream?.current&&m.stream.current!==m.frame)updateRoom(m,m.stream.current);
        paint(m);
      }
      schedule(m);
      if(m.rerun&&current===m&&!m.busy){m.rerun=false;clearTimeout(timer);timer=setTimeout(()=>pull(m),0);}
    }
  }
  document.addEventListener('visibilitychange',()=>{
    const m=current;if(!m||m.sample)return;
    if(document.hidden){clearTimeout(timer);return;}
    if(!m.live||!m.stream?.current||m.pendingFrame)pull(m);
  });
  function resetDetail(m,id,runId=''){
    m.selected=id;m.runId=runId;m.events=[];m.moreEvents=false;m.detail=null;m.logsOpen=false;
    m.panel='detail';m.forcePanel=true;
    if(window.innerWidth<1060)m.people=false;
    m.serial++;
  }
  function start(sample){
    clearTimeout(timer);
    window.RoleTerminal?.detach();
    current?.stream?.stop();
    const m=current=make(sample);
    m.fromHosting=!!pendingHosting&&pendingHosting===m.project.id;
    pendingHosting='';
    restoreRoom(m,true);
    m.toBottom=true;
    if(pendingTask){
      resetDetail(m,pendingTask);m.phase=m.project.tasks.find(t=>t.id===pendingTask)?.phase||'';
    }
    paint(m,true);
    const id=pendingTask;pendingTask=null;
    if(!m.sample)pull(m).then(()=>{if(id&&m===current&&!dialog.open)return delegateTask(m,id);}).catch(err=>showError(m,err));
  }
  async function delegateTask(m,id){
    const flags=m.health?.capabilities;
    if(!window.Crew||!m.custom||!m.scope||m.issue||flags?.simulate||!(flags?.real||AgentClient.hub)||
      AgentClient.hub&&!AgentHosting.here(m.project.id))return showPreview(m,id);
    // Only a studio team receives a draft. The old dispatcher still handles
    // standalone CLI authorizations and rehearsal runs.
    const team=await api('/teams?'+new URLSearchParams(m.scope));
    if(current!==m||dialog.open||m.selected!==id||view!=='agent'||state.selected!==m.project.id)return;
    if(!team.enabled||!team.versions.at(-1)?.action?.startsWith('studio.'))return showPreview(m,id);
    if(team.revision!==m.teamRevision||team.lead!==m.lead)throw Error('团队已变化，请重新选择任务。');
    const preview=flow.preview(id),task=preview.context.task;
    if(m.channel!==m.lead){m.channel=m.lead;restoreRoom(m);}
    Object.assign(m,{channel:m.lead,savedChannel:null,layout:'chat',people:window.innerWidth>=1060,
      panel:'closed',forcePanel:false,toBottom:true,impact:false});
    if(m.drafts[m.lead]?.trim()||m.linked[m.lead]||m.retry[m.lead]){
      m.notice='已引用任务并保留原草稿，请核对后发送。';
    }else{
      const discuss=preview.blocks.length||m.control!=='open'||m.cooperation?.global==='stopped';
      m.drafts[m.lead]=(discuss?'先讨论：请核对任务':'开始执行：请处理任务')+'「'+task.title+'」。';
      if(discuss)m.notice=preview.blocks.join('。')||'当前已停派，可先讨论这项任务。';
    }
    if(window.RoleTerminal?.view(m)){
      m.notice='已引用任务，原草稿保留在消息记录中。请在终端讨论，确认方案后点击「开始执行」。';
    }
    window.RoleTerminal?.revealDraft(m);
    paint(m,true);document.querySelector('#ag-compose textarea')?.focus();pull(m);
  }
  function landing(){
    document.body.classList.add('agent-open');
    queueMicrotask(()=>{
      if(view!=='agent')return;
      if(current){remember();if(current.project.id!==state.selected && !current.sample)prior=null;}
      start(!pendingTask && !!read('jiepai-agent-sample',false));
    });
    return '<div id="ag-root"></div>';
  }
  function showError(m,error){
    if(!m||m!==current)return;
    if(dialog.open && dialog.querySelector('.ag-form')){
      const el=dialog.querySelector('.form-error');el.hidden=false;el.textContent=error.message;el.scrollIntoView({block:'nearest'});
    }else {m.notice=error.message;paint(m);}
  }
  function scenarios(selected){
    return [['success','正常完成'],['failure','执行失败'],['delay','延迟 30 秒'],['expired','产物过期']].map(([id,name])=>option(id,name,selected)).join('');
  }
  function members(m,selected){
    return m.roster.map(r=>option(r.id,r.name+' · '+r.role,selected)).join('');
  }
  function previewScope(preview,simulation=true){
    const c=preview.context,pre=c.predecessor,refs=[...c.requirements,...c.defects];
    return '<div class="ag-facts"><p><b>目标任务</b>'+esc(c.task.title)+'</p>'+
      '<p><b>直接前置</b>'+esc(pre?pre.title+' · '+(pre.status==='done'?'已确认':'未确认'):'无')+'</p>'+
      '<p><b>关联事项</b>'+esc(refs.map(r=>r.title).join('、')||'无')+'</p>'+
      (simulation?'<p><b>执行范围</b>本机模拟器 · 不访问工程文件，不调用模型，不产生模型费用</p>'+
      '<p><b>验收方式</b>手动确认 · 仅在采纳时写入本机任务</p>':
      '<p><b>当前操作</b>只在本页查看，尚未派发或读取工程文件</p>')+'</div>'+
      '<details class="ag-evidence"><summary>'+(simulation?'检查提交给本机服务的全部任务上下文':'查看任务上下文')+'</summary><pre>'+esc(JSON.stringify(c,null,2))+'</pre></details>';
  }
  function showOptions(m,id,preview,warning){
    const real=m.health?.capabilities?.real&&!m.issue,hub=m.health?.hub;
    const next=real?'本机执行已启用。先核对项目许可、成员和可读写的文件，再预览发送内容。':
      hub?'在「团队与资源」核对执行节点和角色，再从会话说明本次目标。':
      '使用真实模型前，请按「开始使用.md」准备本机执行许可，启动时通过 --execution 加载。';
    const enabled=real&&!!storedValue&&!storageWarning;
    modal('委派预览','<div id="ag-dispatch" class="ag-form"><div class="dialog-body">'+warning+
      previewScope(preview,false)+'<section class="ag-setup"><h3>实际执行</h3><p>'+esc(next)+'</p></section>'+
      '<section class="ag-setup"><h3>先试试演练</h3><p>可以直接打开 ZTransfer 样例回放。要练习派工、退回和验收，请双击 Windows 包中的 Start-Jiepai-Demo.cmd，在独立工作台使用示例副本。</p></section>'+
      '</div><div class="dialog-actions"><button type="button" class="ag-btn" data-action="close">关闭</button>'+
      '<button type="button" class="ag-btn'+(enabled?'':' ag-primary')+'" id="ag-replay">样例回放</button>'+
      (enabled?'<button type="button" class="ag-btn ag-primary" id="ag-use-local">核对本机许可</button>':'')+'</div></div>');
    const open=action=>{
      if(m!==current||!dialog.open||pendingSync||state.selected!==m.project.id)return;
      dialog.close();handle(m,action,id);
    };
    dialog.querySelector('#ag-replay').onclick=()=>open('sample');
    const local=dialog.querySelector('#ag-use-local');
    if(local)local.onclick=()=>open('local');
  }
  function formShell(heading,id,content,submit,disabled=false){
    modal(heading,'<form class="ag-form" id="'+id+'"><div class="dialog-body">'+content+
      '<p class="form-error" role="alert" hidden></p></div><div class="dialog-actions">'+cancelButton()+
      '<button type="submit" class="ag-btn ag-primary" '+(disabled?'disabled':'')+'>'+esc(submit)+'</button></div></form>');
    return dialog.querySelector('.ag-form');
  }
  function showPreview(m,id){
    if(m.sample)throw Error('样例只可回放，不能进行真实派发。');
    const p=flow.preview(id),task=p.context.task;
    const defaults={goal:task.description||task.title,acceptance:'核对「'+task.title+'」的交付结果',scenario:'success',
      member:m.custom?m.roster.find(k=>k.kind==='engineer')?.id||m.lead:'gamma'};
    const draft=m.previewDrafts['task:'+id]||defaults;
    const reasons=p.blocks.slice();
    if(!storedValue)reasons.push('未保存的示例无法派发，请先点击工作空间顶部「保存当前示例」。');
    if(storageWarning)reasons.push(storageWarning);
    if(m.issue||m.health?.reason)reasons.push(m.issue||m.health.reason);
    if(m.cooperation?.global==='stopped')reasons.push('请先在「控制与席位」核对全局停止');
    else if(m.control!=='open')reasons.push('请先恢复项目派发。');
    const warning=reasons.length?'<div class="ag-warning" role="alert">'+reasons.map(r=>'<div>'+esc(r)+'</div>').join('')+'</div>':'';
    if(!m.health?.capabilities?.simulate||m.issue)return showOptions(m,id,p,warning);
    const form=formShell('委派预览 · 模拟','ag-dispatch',
      (m.health?.configured?.real?'<button type="button" class="ag-btn" id="ag-use-local">转到本机 CLI · 单独核对授权</button>':'')+
      warning+previewScope(p)+
      '<label>本次目标<textarea name="goal" required maxlength="4000" rows="2">'+esc(draft.goal)+'</textarea></label>'+
      '<label>验收条件 · 每行一条<textarea name="acceptance" required maxlength="16000" rows="3">'+esc(draft.acceptance)+'</textarea></label>'+
      '<div class="ag-pair"><label>模拟成员<select name="member">'+members(m,draft.member)+'</select></label>'+
      '<label>模拟结果<select name="scenario">'+scenarios(draft.scenario)+'</select></label></div>',
      '确认模拟委派',reasons.length>0);
    let requestId=crypto.randomUUID();
    const live=form.querySelector('#ag-use-local');
    if(live)live.onclick=()=>handle(m,'local',id);
    form.oninput=()=>{requestId=crypto.randomUUID();m.previewDrafts['task:'+id]=Object.fromEntries(new FormData(form));remember(m);};
    form.onsubmit=e=>{
      e.preventDefault();
      if(reasons.length || pendingSync)return;
      perform(m,async()=>{
        const values=Object.fromEntries(new FormData(form));
        values.acceptance=values.acceptance.split('\n').map(x=>x.trim()).filter(Boolean);
        const result=await flow.dispatch(p,values,requestId);
        delete m.previewDrafts['task:'+id];
        dialog.close();selectRun(m,result);
      });
    };
  }
  function selectRun(m,r){
    resetDetail(m,r.taskId,r.id);
    m.detail=r;
    if(r.generation===m.scope?.generation || !m.scope)m.latest.set(r.taskId,r);
  }
  function detailRow(m){
    const r=m.detail;
    if (m.sample || !r?.input || r.taskId!==m.selected)throw Error('运行详情尚未载入，请稍后重试。');
    return r;
  }
  async function perform(m,work){
    if(m.busy || m!==current)return;
    m.busy=true;m.serial++;m.notice='';
    const submit=dialog.querySelector('.ag-form [type=submit]');
    if(submit)submit.disabled=true;
    try {await work();}
    catch(error){showError(m,error);}
    finally{
      m.busy=false;
      if(submit?.isConnected && !pendingSync && !submit.hasAttribute('data-locked'))submit.disabled=false;
      if(current===m){
        paint(m);
        if(!m.sample)pull(m);
      }
    }
  }
  function retry(m,r){
    const form=formShell('重新委派 · 模拟','ag-retry','<p>保留原运行、日志和验收意见。新运行沿用原目标和验收条件。</p>'+
      '<label>改派成员<select name="member">'+members(m,r.member)+'</select></label>'+
      '<label>模拟结果<select name="scenario">'+scenarios('success')+'</select></label>','新建重试运行');
    let requestId=crypto.randomUUID();
    form.oninput=()=>requestId=crypto.randomUUID();
    form.onsubmit=e=>{
      e.preventDefault();
      if(pendingSync)return;
      perform(m,async()=>{
        const data=Object.fromEntries(new FormData(form));
        const result=await api('/runs/'+r.id+'/actions',{action:'retry',requestId,...data});
        dialog.close();selectRun(m,result);
      });
    };
  }
  function openWork(m,fromDraft=false,resumeId){
    const valid=()=>current===m&&view==='agent'&&!pendingSync&&!m.expired&&!dialog.open&&state.selected===m.project.id;
    if(!valid())throw Error('当前项目正在变化，请刷新后重新核对工程授权。');
    if(resumeId!==undefined)return window.Crew?.resumeWork(m,resumeId,valid,fn=>perform(m,fn));
    return window.Crew?.openWork(m,valid,fn=>perform(m,fn),fromDraft);
  }
  async function send(m,form) {
    const channel=m.channel,text=form.elements.text.value.trim();
    if(!text)return;
    const work=window.Crew?.workMessage?.(m,text);
    if(work&&!work.enabled)return openWork(m,true);
    const payload={id:crypto.randomUUID(),channel,text,impact:form.elements.impact.checked,taskId:m.selected||''};
    if(work)payload.workChallenge=work.challenge;
    if(m.sample){m.localMessages.push({...payload,at:Date.now()});}
    else {
      const target=await flow.ensure(m.project.id);
      m.scope=target;
      return AgentDiscussion.send(m,payload);
    }
    if(m.drafts[channel]?.trim()===text)delete m.drafts[channel];
    m.impact=false;m.toBottom=true;
  }
  function handle(m,action,id){
    m.notice='';
    switch(action){
      case 'tty-open':case 'tty-close':case 'tty-show':case 'tty-history':case 'tty-reconnect':
        return window.RoleTerminal?.handle(m,action,id,{
          valid:()=>current===m&&view==='agent'&&!pendingSync&&!m.expired&&!dialog.open&&state.selected===m.project.id,
          draw:()=>paint(m),perform:fn=>perform(m,fn)
        });
      case 'start-work':return openWork(m);
      case 'resume-work':return openWork(m,false,id||'');
      case 'dismiss':return paint(m);
      case 'latest':return positionLog(m,document.querySelector('#ag-root .ag-log'),null);
      case 'back':return back();
      case 'theme':return actions.appearance();
      case 'sample':
        remember(m);
        return start(!m.sample);
      case 'reset-replay':
        if(!m.sample)return;
        modal('重置演示样例','<div class="dialog-body"><p>清除当前标签页里 ZTransfer 的演练消息和草稿，恢复初始回放。个人工作区不会变化。</p></div>'+
          '<div class="dialog-actions">'+cancelButton()+'<button type="button" class="button primary" id="reset-replay-now">确认重置</button></div>');
        dialog.querySelector('#reset-replay-now').onclick=()=>{
          if(current!==m || !m.sample)return;
          store(m.key,{});dialog.close();start(true);
        };
        return;
      case 'refresh':if(m.expired)return location.reload();return pull(m);
      case 'save-sample':
        return perform(m,async()=>{
          if(storedValue!==null || storageWarning || m.sample || !await persist(state))throw Error('未能保存示例，请返回项目检查。');
          m.notice='当前示例已保存到这个浏览器，可以整理任务和记录会话。';
        });
      case 'layout':
        if(!layouts.includes(id))return;
        if(id==='chat'&&m.layout!=='chat')m.toBottom=true;
        m.layout=id;m.people=window.innerWidth>=1060;
        if(m.panel==='member' && id!=='org')m.panel=m.selected?'detail':'closed';
        if(id!=='chat' && m.panel==='list')m.panel='closed';
        if(m.panel==='closed')m.forcePanel=false;
        break;
      case 'reset-read':m.resetRead=true;paint(m);return;
      case 'configure-teams':case 'configure-tools':case 'configure-roles':case 'team':
        if(!m.sample)return perform(m,async()=>{
          if(!m.scope&&storedValue&&!storageWarning&&!protectedExample&&!pendingSync)m.scope=await flow.ensure(m.project.id);
          if(current!==m)return;
          if(window.GlobalTeam)return window.GlobalTeam.open(m,id,action==='team'?null:action.slice('configure-'.length));
          return AgentTeam.open(m,id,work=>perform(m,work));
        });
        return;
      case 'coop':case 'ask':case 'attachment':case 'change':case 'nodeJob':case 'breakdownAsk':case 'breakdownNew':
        if(m.sample)return;
        return openPanel(action==='coop'?id:action,action==='coop'?'':id);
      case 'quote':
        if(m.sample)return;
        window.RoleTerminal?.revealDraft(m);
        m.linked[m.channel]={...m.linked[m.channel],ref:id};paint(m,true);
        document.querySelector('#ag-compose textarea')?.focus();return;
      case 'clear-links':delete m.linked[m.channel];return paint(m,true);
      case 'resend':return perform(m,()=>AgentDiscussion.send(m,{channel:m.channel},true));
      case 'draft-msg':{
        const x=m.messages.find(i=>i.id===id);
        if(x&&!m.sample)showRecord('tasks',null,{title:x.text.split('\n')[0].slice(0,120),description:x.text+'\n来自会话 '+id});
        return;
      }
      case 'local':case 'local-retry':
        if(!m.sample)return perform(m,()=>AgentLocal.open(m,id,action==='local-retry'?detailRow(m):null,
          {perform:work=>perform(m,work),select:r=>selectRun(m,r),team:()=>handle(m,'team'),shell:formShell}));
        return;
      case 'local-check':
        return AgentLocal.reconcile(detailRow(m),formShell,work=>perform(m,work),r=>selectRun(m,r));
      case 'talk':
        m.savedChannel=null;
        m.channel=id;m.layout='chat';m.people=window.innerWidth>=1060;m.toBottom=true;
        restoreRoom(m);m.serial++;
        if(m.panel==='member'){m.panel='closed';m.forcePanel=false;}
        if(window.innerWidth<1060)m.forcePanel=false;
        if(window.RoleTerminal?.select(m)){
          paint(m);
          return handle(m,'tty-open',id);
        }
        break;
      case 'member':
        m.member=id;m.panel='member';m.forcePanel=true;break;
      case 'members':
        m.people=!m.people;
        if(m.people && window.innerWidth<1060)m.forcePanel=false;
        break;
      case 'unpin':
        m.selected='';m.runId='';m.detail=null;m.panel=m.panel==='closed'?'closed':'list';m.forcePanel=false;break;
      case 'tasks':
        m.panel='list';m.forcePanel=true;if(window.innerWidth<1060)m.people=false;break;
      case 'history':
        m.panel='history';m.forcePanel=true;if(window.innerWidth<1060)m.people=false;break;
      case 'more-runs':
        return perform(m,async()=>{
          if(!m.scope)return;
          const more=await api('/runs?'+new URLSearchParams(m.scope)+'&limit=50&after='+m.runAfter);
          m.records.push(...more.records);m.moreRuns=more.more;m.runAfter=more.after;
          m.historyLimit=Math.min(m.records.length,200);
        });
      case 'hide-detail':
        m.forcePanel=false;m.panel='closed';break;
      case 'task':resetDetail(m,id);break;
      case 'preview':return showPreview(m,id);
      case 'edit':if(!m.sample)showRecord('tasks',id);return;
      case 'run':return perform(m,async()=>{
        const result=await api('/runs/'+id);
        if(result.projectId!==m.project.id||result.instance!==m.scope?.instance)throw Error('无法打开其他工作区的记录。');
        selectRun(m,result);
      });
      case 'more-events':m.logsOpen=true;return pull(m);
      case 'stop':
        if(!m.scope || m.sample)return;
        m.serial++;
        api('/controls',{...m.scope,mode:'stopped'}).then(result=>{
          if(current!==m)return;
          m.control=result.mode;
          m.notice='';
          paint(m);pull(m);
        }).catch(error=>showError(m,error));
        return;
      case 'pause':
        if(!m.scope || m.sample)return;
        return perform(m,async()=>{
          const mode=m.control==='open'?'paused':'open';
          const result=await api('/controls',{...m.scope,mode});
          m.control=result.mode;
          m.notice=mode==='open'?'已恢复项目派发。':'';
        });
      case 'retry':return retry(m,detailRow(m));
      case 'pause-run':case 'cancel':case 'resume':case 'reconcile':
        return perform(m,async()=>{
          const r=detailRow(m);
          m.detail=await api('/runs/'+r.id+'/actions',{action:action==='pause-run'?'pause':action});
        });
      case 'reject':case 'progress':case 'complete':case 'apply':
        return perform(m,async()=>{
          const r=detailRow(m),text=(m.notes[r.id]||'').trim();
          if(action==='reject'&&!text)throw Error('请在验收说明里填写退回原因。');
          const result=action==='apply'?await flow.apply(r.id):
            await flow.decide(r,action,action==='reject'?{reason:text}:{note:text});
          delete m.notes[r.id];m.detail=result;
          const a=result.application;
          m.notice=action==='reject'?'已退回，原交付与理由均已保留。':a?.status==='applied'?
            a.settledNote||(a.action==='complete'?'已追加一个进度点并标记完成。':'已追加一个进度点，任务状态保持原样。'):a?.reason||'已登记验收，请核对回执。';
        });
      default:return;
    }
    paint(m);
    if(!m.sample&&['talk','task','reset-read'].includes(action))pull(m);
  }
  window.addEventListener('jiepai-team-changed',e=>{
    const m=current,scope=e.detail?.scope;
    if(!m||m.sample||scope&&scope.projectId!==m.project.id)return;
    if(m.busy||m.loading)m.rerun=true;
    else pull(m);
  });
  document.addEventListener('click',e=>{
    const el=e.target.closest('[data-ag]');
    if(!el || !current || !el.closest('#ag-root'))return;
    e.preventDefault();
    if(current.busy && !['stop','back','latest'].includes(el.dataset.ag))return;
    try {handle(current,el.dataset.ag,el.dataset.id);}
    catch(err){showError(current,err);}
  });
  AgentTeam.drag(()=>current,perform);
  document.addEventListener('input',e=>{
    const m=current;
    if(!m||!e.target.closest('#ag-root'))return;
    if(e.target.matches('#ag-compose [name=text]')){
      m.drafts[m.channel]=e.target.value;
      e.target.form.querySelector('[type=submit]').disabled=!e.target.value.trim()||!!window.Crew?.savingEffort?.(m);
    }else if(e.target.matches('[data-ag-note]') && m.detail)m.notes[m.detail.id]=e.target.value;
    else return;
    remember(m);
  });
  document.addEventListener('change',e=>{
    const m=current;if(!m)return;
    if(e.target.matches('select[data-ag-change="effort"],select[data-ag-change="effort-member"]')&&e.target.closest('#ag-root')){
      if(pendingSync||m.expired||view!=='agent')return paint(m,true);
      const root=e.target.closest('[data-crew-effort]');
      const restore=root&&document.activeElement===e.target;
      return window.Crew?.changeEffort(m,e.target,async work=>{
        await perform(m,work);
        if(restore&&current===m&&view==='agent'&&document.activeElement===document.body)
          document.querySelector('#ag-root [data-crew-effort="'+CSS.escape(root.dataset.crewEffort)+'"][data-member="'+
            CSS.escape(root.dataset.member)+'"] [data-ag-change="effort"]')?.focus({preventScroll:true});
      },()=>paint(m));
    }
    if(e.target.dataset.agChange==='phase'){
      m.phase=e.target.value;paint(m);
    }
    if(e.target.matches('#ag-compose [name=impact]')){m.impact=e.target.checked;remember(m);}
  });
  document.addEventListener('submit',e=>{
    if(e.target.id!=='ag-compose' || !current)return;
    e.preventDefault();const m=current;
    perform(m,()=>send(m,e.target));
  });
  document.addEventListener('keydown',e=>{
    if(!current || e.defaultPrevented || e.isComposing || dialog.open || document.querySelector('.crew-work-dialog[open]') || document.getElementById('section-help').open)return;
    if(e.target.closest('[data-role-shell]'))return;
    const peer=e.target.closest('.ag-peers [data-ag="talk"]');
    if(peer&&['ArrowUp','ArrowDown','Home','End'].includes(e.key)&&!e.ctrlKey&&!e.altKey&&!e.metaKey){
      const items=[...peer.closest('.ag-peers').querySelectorAll('[data-ag="talk"]')];
      const offset=e.key==='ArrowDown'?1:-1;
      const next=e.key==='Home'?0:e.key==='End'?items.length-1:(items.indexOf(peer)+offset+items.length)%items.length;
      e.preventDefault();items[next].focus();return;
    }
    if(e.key==='Escape'){
      if(current.forcePanel)handle(current,'hide-detail');
      else if(window.innerWidth<1060 && current.people){handle(current,'members');document.querySelector('.ag-chat [data-ag=members]')?.focus();}
    }
    if(e.key==='Enter' && (e.ctrlKey||e.metaKey) && e.target.closest('#ag-compose')&&!e.target.closest('[data-crew-effort]')){
      e.preventDefault();e.target.form.requestSubmit();
    }
  });
  document.addEventListener('compositionstart',e=>{if(current && e.target.closest('#ag-root'))current.composition=true;});
  document.addEventListener('compositionend',()=>{
    const m=current;
    if(!m?.composition)return;
    m.composition=false;
    requestAnimationFrame(()=>paint(m));
  });
  matchMedia('(min-width:1060px)').addEventListener('change',e=>{
    if(!current)return;
    current.people=e.matches && current.layout==='chat';
    if(!e.matches)current.forcePanel=false;
    paint(current,true);
  });
  function link(task){
    if(!AgentClient.enabled)return '';
    return button('交给 Agent','delegate','agent','ghost ag-delegate','data-id="'+esc(task.id)+'" aria-label="交给 Agent · '+esc(task.title)+'"');
  }
  // Deep links (e.g. open a retained historical receipt from a task) use
  // the same project, source and authorization checks as interactive clicks.
  function openPanel(screen,key=''){
    const m=current;
    if(!m||m.sample||view!=='agent'||!screen||m.busy)return;
    return perform(m,()=>AgentCollab.open(m,screen,key,{
      valid:()=>current===m&&view==='agent',paint:()=>paint(m,true),go:(a,k)=>handle(m,a,k),perform:fn=>perform(m,fn)
    }));
  }
  function updated(project){
    const m=current;
    if(!project||!m||m.sample||m.project.id!==project.id||view!=='agent')return;
    m.project=project;
    if(m.selected&&!project.tasks.some(t=>t.id===m.selected)){
      m.selected='';m.runId='';m.detail=null;
      if(m.panel==='detail')m.panel='list';
    }
    if(m.phase&&!project.tasks.some(t=>t.phase===m.phase))m.phase='';
    paint(m,false,project);
  }
  return Object.freeze({landing,enter,capture,detach,link,openHosting,openPanel,updated,isReplay:()=>!!current?.sample});
})();
