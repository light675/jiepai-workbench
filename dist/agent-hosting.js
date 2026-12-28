'use strict';
// Browser part of the single-writer protocol. Everything that changes authority runs under
// the personal Web Lock. The small synchronous marker also protects the disabled-service UI.
const AgentHosting=(()=>{
  const P=ProjectAccess,api=AgentClient.request,stable=P.stable;
  const marker='jiepai-hosts-v1',pulse='jiepai-host-revision',cache=new Map();
  const hub=AgentClient.hub===true&&AgentClient.enabled;
  // A synchronous desktop read can only report a previously validated snapshot.
  // The controller still verifies host, revision, device, task and user on every request.
  const verified=new Map();
  let checkedLedger=false,sessionExpired=false;
  // A push can race a lost activation receipt. Only a fresh explicit read or
  // a reload may reconcile this handover, never a background notification.
  const unconfirmed=new Set();
  const equal=(a,b)=>stable(a)===stable(b);
  const clone=x=>JSON.parse(JSON.stringify(x));
  const stop=message=>{throw Object.assign(Error(message),{hosting:true});};
  const stale=()=>stop('托管来源或修订待核对。请保留草稿，到「数据管理」核对与退回。');
  const find=(w,id)=>w?.projects.find(p=>p.id===id);
  const ref=h=>({hostId:h.id,expectedRevision:h.revision,digest:h.digest});
  const scope=id=>AgentWorkflow.scope(id);
  const read=(s,id)=>api('/hosting?'+new URLSearchParams({...s,...(id?{hostId:id}:{})}));
  const send=(s,op,body)=>api('/hosting/'+op,{...s,...body});
  async function sha(v){
    const raw=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v));
    return Array.from(new Uint8Array(raw),b=>b.toString(16).padStart(2,'0')).join('');
  }
  const checksum=v=>sha(stable(clone(v)));
  const has=()=>{try{return localStorage.getItem(marker)!==null;}catch{return false;}};
  function list(){
    let items;
    try{items=JSON.parse(localStorage.getItem(marker)||'[]');}catch{stale();}
    if(!Array.isArray(items)||items.some(x=>!x?.scope?.projectId||!x.op))stale();
    return items;
  }
  const here=id=>list().find(x=>x.scope.projectId===id);
  function markVerified(h){
    if(hub)verified.set(h.project.id,{host:h,at:Date.now(),owner:P.identity()?.owner});
  }
  function locationState(){
    const unsure={kind:'pending',error:'项目数据位置待核对，请重新读取项目托管状态。'};
    try{
      if(!hub)return {kind:'pending',error:'请先登录自托管主控。'};
      if(storageWarning||protectedExample||pendingSync||localStorage.getItem(STORAGE_KEY)!==storedValue)return unsure;
      if(!storedValue)return {kind:'example',error:'当前为未保存的示例，请先新建或保存项目。'};
      const id=state.selected,item=here(id),h=cache.get(id),v=verified.get(id);
      if(!item)return h||!checkedLedger?unsure:{kind:'personal',error:'当前项目还在这台电脑，请先确认启用项目托管。'};
      if(unconfirmed.has(item.op)||!P.coordinated()||!item.id||!h||h.id!==item.id||h.rawDigest!==item.rawDigest||
        !equal(item.scope,scope(id))||!equal(h.project,currentProject())||v?.host!==h||
        v.owner!==P.identity()?.owner||navigator.onLine===false||Date.now()-v.at>30000)return unsure;
      if(h.status==='prepared')return {kind:'prepared',error:'已预备托管，等待确认启用。'};
      if(h.status==='draining')return {kind:'draining',error:'服务器主本已冻结，等待核对退回。'};
      if(h.status!=='active'||!Number.isSafeInteger(h.revision)||h.revision<1)return unsure;
      return {kind:'active',host:h};
    }catch{return unsure;}
  }
  function getTestContext(){
    if(typeof AgentSpace!=='undefined'&&AgentSpace.isReplay())return {error:'正在回放示例，请返回实际项目后再测试。'};
    const result=locationState();
    if(!result.host)return {error:result.error};
    try{
      const {instance,generation,projectId}=scope(),h=result.host;
      return {instance,generation,projectId,...ref(h),name:h.project.name,
        tasks:h.project.tasks.map(({id,title})=>({id,title}))};
    }catch{return {error:'当前项目无法核对，请刷新后重试。'};}
  }
  function overview(){
    if(!AgentClient.hub)return '';
    const {kind,host}=locationState();
    const [label,note]={
      active:['甲骨文','第 '+host?.revision+' 版 · 本设备离线后仍可工作。'],
      personal:['本机副本','仅保存在当前入口，可迁移到甲骨文。'],
      example:['未保存的示例','新建时可选择服务器或仅本机。'],
      prepared:['托管待确认','已预备服务器主本，尚未启用。'],
      draining:['服务器 · 退回中','主本已冻结，请完成退回核对。'],
      pending:['数据位置待核对','请检查登录、网络和项目托管状态。']
    }[kind];
    const control=kind==='example'?button('新建项目','new-project','plus'):
      !host&&hub&&!protectedExample&&!storageWarning?button(kind==='personal'?'迁移到甲骨文':'核对数据位置','hub-hosting','chevron-right','','aria-haspopup="dialog"'):'';
    return '<section class="hs-location" data-hub-location="'+kind+'" aria-label="项目数据位置">'+
      '<div class="hs-place">'+icon('database')+'<strong>'+label+'</strong>'+helpButton('hub-project')+'<span>'+note+'</span></div>'+
      '<div class="hs-links">'+(host?button('Windows 测试记录','windows-history','','ghost','aria-haspopup="dialog"')+helpButton('windows-history'):'')+control+'</div></section>';
  }
  function repaintLocation(){
    if(!hub)return;
    const bar=document.querySelector('#content [data-hub-location]');
    if(!bar)return;
    const html=overview();
    const temp=document.createElement('template');
    temp.innerHTML=html;
    const next=temp.content.firstElementChild;
    if(next.dataset.hubLocation===bar.dataset.hubLocation&&next.textContent===bar.textContent)return;
    hydrate(next);bar.replaceWith(next);
  }
  const dateText=at=>Number.isSafeInteger(at)&&at>0&&Number.isFinite(new Date(at).getTime())?
    new Date(at).toLocaleString('zh-CN',{hour12:false}):'时间待核对';
  function historyList(data,ctx){
    if(!Array.isArray(data?.history))return '<p>当前主控版本不支持 Windows 测试记录。</p>';
    const tasks=new Map(ctx.tasks.map(t=>[t.id,t.title])),seen=new Set(),rows=[];
    // The controller orders audit events newest first. Only display a small allow-list
    // of derived fields, never raw audit data, credentials or upstream error text.
    for(const row of data.history){
      if(!['windows-result','windows-request','windows-failed'].includes(row?.kind)||
        typeof row.requestId!=='string'||!row.requestId||seen.has(row.requestId))continue;
      seen.add(row.requestId);
      const result=row.kind==='windows-result',ok=result&&row.passed===true;
      const label=row.kind==='windows-request'?'已请求 · 等待回执':ok?'样例通过':
        result&&row.passed===false?'样例未通过':'回执未能验证';
      const details=[dateText(row.at)];
      if(Number.isSafeInteger(row.revision)&&row.revision>0)details.push('r'+row.revision);
      if(result&&Number.isSafeInteger(row.checks)&&row.checks>=0)details.push(row.checks+' 项检查');
      if(result&&Number.isSafeInteger(row.elapsed)&&row.elapsed>=0)details.push(row.elapsed+' 毫秒');
      rows.push('<li><div><strong>'+esc(tasks.get(row.taskId)||'原任务已移除')+'</strong><small>'+
        esc(details.join(' · '))+'</small></div><b class="'+(ok?'hs-ok':'')+'">'+label+'</b></li>');
    }
    const enabled=data.enabled===true&&Number.isSafeInteger(data.expires)&&data.expires>Date.now();
    return '<p>'+(enabled?'测试许可有效至 '+dateText(data.expires):'当前未启用测试或许可已过期')+'</p>'+
      (rows.length?'<ol class="hs-history">'+rows.join('')+'</ol>':'<p>当前项目暂无 Windows 测试记录。</p>');
  }
  async function history(){
    if(!hub)return;
    const ctx=getTestContext();
    if(ctx.error)return toast(ctx.error);
    modal('Windows 测试记录','<div class="dialog-body"><p><strong>隔离样例</strong> · 仅供核对测试环境，不代表业务验收，不会修改任务。</p>'+
      '<div class="hs-results" role="status">正在读取当前项目的记录…</div></div>'+
      '<div class="dialog-actions">'+button('刷新','windows-history')+button('关闭','close','','primary')+'</div>');
    const box=dialog.querySelector('.hs-results');
    try{
      const data=await api('/nodes/windows-test?'+new URLSearchParams(scope()));
      if(!box.isConnected||!dialog.open)return;
      if(!equal(ctx,getTestContext())){box.textContent='项目或托管修订已变化，请关闭后重新核对。';return;}
      box.innerHTML=historyList(data,ctx);
      if(data.enabled&&ctx.tasks.length&&typeof ProjectStudio!=='undefined'){
        const row=document.createElement('div');
        row.className='ps-version';
        row.innerHTML='<label>关联任务 <select name="smokeTask"></select></label><button class="button" type="button">申请隔离测试</button>';
        const select=row.querySelector('select'),button=row.querySelector('button');
        for(const t of ctx.tasks)select.add(new Option(t.title,t.id));
        button.onclick=async()=>{
          button.disabled=true;
          try{
            if(!equal(ctx,getTestContext()))throw Error('项目已更新，请先刷新。');
            const s=scope();
            await ProjectStudio.attach(currentProject(),s);
            await api('/studio/request-test',{...s,taskId:select.value});
            dialog.close();toast('测试已排队。请在左下角工作区菜单打开 Windows 测试。');
          }catch(e){button.disabled=false;toast(e.message);}
        };
        box.prepend(row);
      }
    }catch(error){
      if(error.status===401||error.status===403){verified.clear();status();}
      if(box.isConnected&&dialog.open)box.textContent=[404,405,501].includes(error.status)?
        '当前主控版本不支持 Windows 测试记录，请更新主控后重试。':
        '无法读取测试记录，请核对登录权限和主控连接。';
    }
  }
  if(typeof window!=='undefined')window.JiepaiDesktop=Object.freeze({getTestContext});
  function openLedger(key='active',value,backup){
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('jiepai-hosting-ledger',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('records');
      req.onerror=req.onblocked=()=>reject(Error('无法打开托管核对记录。'));
      req.onsuccess=()=>{
        const db=req.result;
        try{
          const tx=db.transaction('records',value===undefined?'readonly':'readwrite',{durability:'strict'});
          const records=tx.objectStore('records');
          if(backup)records.add(backup,'original:'+backup.op);
          const op=value===undefined?records.get(key):records.put(value,key);
          tx.oncomplete=()=>resolve(op.result);
          tx.onabort=()=>reject(tx.error||Error('无法持久保存原件。'));
        }catch(e){reject(e);}
        finally{db.close();}
      };
    });
  }
  function mirror(items){
    if(items.length)localStorage.setItem(marker,JSON.stringify(items));
    else localStorage.removeItem(marker);
  }
  async function update(item,remove=false,backup){
    const items=(await openLedger()||[]).filter(x=>x.op!==item.op);
    if(!remove)items.push(item);
    await openLedger('active',items,backup);
    try{mirror(items);}catch(error){checkedLedger=false;throw error;}
  }
  // Never allow an older tab to re-enable the personal source, even if its storage event has not arrived.
  async function check(raw=storedValue,repair=false){
    const values=await openLedger()||[];
    if(!equal(values,list())){
      if(!repair)stale();
      mirror(values);
    }
    checkedLedger=true;
    if(!values.length)return values;
    if(!raw||localStorage.getItem(STORAGE_KEY)!==raw||storageWarning||protectedExample)stale();
    const w=validateWorkspace(JSON.parse(raw));
    for(const item of values){
      const id=item.scope.projectId;
      if(!equal(scope(id),item.scope))stale();
      const original=find(w,id);
      if(!original||![item.base,item.returned].includes(await checksum(original)))stale();
    }
    return values;
  }
  async function preventRestore(){
    if(has()||(P.coordinated()&&(await openLedger())?.length))stop('请先逐个退回托管项目，再替换工作区或重新登记。');
  }
  function project(w,committed=false,syncedRaw=''){
    if(typeof localStartWorkspace==='function')w=localStartWorkspace(w,committed,syncedRaw);
    if(!w||!has())return w;
    try{
      const items=list();
      return {...w,projects:w.projects.map(p=>{
        const item=items.find(x=>x.scope.projectId===p.id),h=cache.get(p.id);
        return item&&h&&h.id===item.id&&equal(scope(p.id),item.scope)?structuredClone(h.project):p;
      })};
    }catch{return w;}
  }
  function personal(w,expected,restore=false){
    if(!has())return w;
    if(restore||!expected)stale();
    const before=validateWorkspace(JSON.parse(expected));
    const next=validateWorkspace(w);
    for(const item of list()){
      const id=item.scope.projectId;
      const index=next.projects.findIndex(p=>p.id===id);
      if(index<0)stop('托管项目不可直接删除，请先退回个人版。');
      if(!equal(next.projects[index],find(state,id)))stale();
      const original=find(before,id);
      if(!original)stale();
      next.projects[index]=original;
    }
    return next;
  }
  async function validate(h,id){
    if(h.project?.id!==id||await checksum(h.project)!==h.digest||h.summary?.digest!==h.digest)stale();
    validateWorkspace({version:3,selected:id,projects:[h.project]});
  }
  function announce(id){
    try{localStorage.setItem(pulse,JSON.stringify({id,event:crypto.randomUUID()}));}catch{}
  }
  async function accept(h,item,alert=true){
    const id=item.scope.projectId;
    await validate(h,id);
    if(h.id!==item.id||!equal(item.scope,scope(id))||here(id)?.id!==item.id)stale();
    const old=cache.get(id);
    if(old?.id===h.id&&old.revision>h.revision)stale();
    unconfirmed.delete(item.op);
    cache.set(id,h);
    markVerified(h);
    if(hub&&h.status==='active')wake();
    state=project(validateWorkspace(JSON.parse(storedValue)));
    if(alert)announce(id);
    status();
  }
  async function operation(id,op,extra){
    const item=here(id),h=cache.get(id);
    if(!item||!h||h.id!==item.id||h.status!=='active'||!equal(h.project,find(state,id)))stale();
    try{
      const data=await send(item.scope,op,{...ref(h),...extra});
      await accept(data.host||data,item);
      return data;
    }catch(error){
      if(hub){verified.delete(id);repaintLocation();}
      if(!error.status)$('#save-status').textContent='托管离线 · 待核对';
      if(error.code==='HOST_REVISION')$('#save-status').textContent='主本已更新 · 待核对';
      error.hosting=true;throw error;
    }
  }
  // Called inside the same Web Lock as personal writes. A single UI action cannot write both stores.
  async function persist(next,expected,restore){
    if(restore)await preventRestore();
    const items=await check(expected);
    if(!items.length)return null;
    const candidate=validateWorkspace(next);
    const altered=items.filter(x=>!equal(find(candidate,x.scope.projectId),find(state,x.scope.projectId)));
    if(!altered.length)return null;
    if(altered.length>1)stop('请分别保存各托管项目。');
    const id=altered[0].scope.projectId,p=find(candidate,id);
    if(!p)stop('托管项目不可直接删除，请先核对导出并退回。');
    if(id!==state.selected||!equal({...candidate,projects:candidate.projects.map(v=>v.id===id?find(state,id):v)},state))
      stop('一次操作只能更新当前托管项目。请先分别保存其他更改。');
    await P.checkRevision(expected);
    try{await operation(id,'save',{project:p,reason:'个人界面编辑',requestId:crypto.randomUUID()});}
    catch(e){
      if(e.code!=='LOST_LINK'||!confirm('将一并移除排期关联，后续任务需要复核。涉及 '+(e.details?.lost||[]).join('、')+'。确认移除？'))throw e;
      await operation(id,'save',{project:p,reason:'已核对并移除相关排期关联',drop:true,requestId:crypto.randomUUID()});
    }
    return true;
  }
  function status(){
    if(hub){
      repaintLocation();
      const {kind,host}=locationState();
      if(host)$('#save-status').textContent='已保存到甲骨文 · r'+host.revision;
      else if(!storageWarning)$('#save-status').textContent=kind==='example'?'本地示例 · 未保存':
        kind==='personal'?'已保存到本机':'托管待核对 · 只读';
      return;
    }
    if(!has())return;
    try{
      const id=state.selected,item=here(id),h=cache.get(id);
      if(!item)return;
      $('#save-status').textContent=h?.id===item.id&&h?.status==='active'&&AgentClient.enabled?
        '托管主本 · r'+h.revision:'托管待核对 · 只读';
    }catch{$('#save-status').textContent='托管来源异常 · 只读';}
  }
  // Keep only verified project objects in the current document. The ledger
  // remains the authority for local originals; opening a cache never uploads it.
  let refreshing=false,dirty=false,again=false,watch=null,agentLive=false;
  let applied='',announced='',heard=0,retryAt=0,retries=0,paused=false;
  const validTag=tag=>typeof tag==='string'&&/^[0-9a-f]{64}$/.test(tag);
  function watching(){
    return !sessionExpired&&!paused&&navigator.onLine!==false&&!!heard&&Date.now()-heard<27000&&
      (agentLive||watch?.ws?.readyState===1);
  }
  function endWatch(){
    const x=watch;watch=null;
    if(x){clearTimeout(x.timer);x.ws?.close();}
  }
  function wake(){
    if(paused||sessionExpired||navigator.onLine===false||!hub||!has()||agentLive||watch||Date.now()<retryAt)return;
    const x=watch={};
    const fail=()=>{
      if(x!==watch)return;
      endWatch();heard=0;
      retryAt=Date.now()+Math.min(30000,1200*Math.pow(2,Math.min(retries++,5)));
    };
    x.timer=setTimeout(fail,18000);
    api('/stream-ticket',{workspace:true}).then(({ticket,hosted})=>{
      if(watch!==x)return;
      if(hosted!==1||!ticket)return fail();
      const ws=x.ws=new WebSocket('wss://'+location.host+'/api/agent/stream');
      ws.onopen=()=>{if(x===watch)ws.send(JSON.stringify({ticket,after:0}));};
      ws.onclose=ws.onerror=fail;
      ws.onmessage=e=>{
        if(x!==watch)return;
        let packet;
        try{packet=JSON.parse(e.data);}catch{return fail();}
        if(packet.type!=='hosting-revisions'||!validTag(packet.tag))return fail();
        clearTimeout(x.timer);x.timer=setTimeout(fail,29000);retries=0;
        observe(packet.tag);
      };
    }).catch(fail);
  }
  function observe(tag){
    if(!validTag(tag)||sessionExpired||paused)return;
    heard=Date.now();announced=tag;
    if(!has())return;
    if(tag===applied){
      // Same authenticated revision set. This is only a liveness signal;
      // it never grants access to an unverified entry or a new owner.
      for(const v of verified.values())v.at=heard;
      return;
    }
    if(refreshing)return;
    if(document.hidden||dialog.open||drag){dirty=true;return;}
    void refresh();
  }
  async function fetchChanges(items){
    const pending=items.filter(x=>x.id&&AgentClient.enabled);
    const loaded=new Map();
    let version='';
    for(let n=0;n<pending.length;){
      const group=pending.slice(n,n+48);
      const descriptors=group.map(x=>{
        const h=cache.get(x.scope.projectId);
        const known=h?.id===x.id?{revision:h.revision,status:h.status,digest:h.digest,rawDigest:h.rawDigest}:undefined;
        return {...x.scope,hostId:x.id,...(known?{known}:{})};
      });
      let out;
      try{
        out=await api('/host-snapshot',{items:descriptors});
      }catch(e){
        // Old personal services do not know this read-only endpoint.
        if(![404,405,501].includes(e.status))throw e;
        out={items:await Promise.all(group.map(x=>read(x.scope,x.id)))};
      }
      if(!Array.isArray(out.items)||!out.items.length||out.items.length>group.length)stale();
      if(version&&version!==out.tag){again=true;return null;}
      version=out.tag||'';
      for(const [i,h] of out.items.entries()){
        const item=group[i],id=item.scope.projectId,prev=cache.get(id);
        if(h?.id!==item.id)stale();
        if(h.same){
          const k=descriptors[i].known;
          if(!k||prev?.id!==item.id||prev.revision!==k.revision||prev.digest!==k.digest||prev.status!==k.status){
            again=true;return null;
          }
          loaded.set(id,prev);
        }else{
          if(!['active','draining','prepared'].includes(h.status)||h.rawDigest!==item.rawDigest)stale();
          await validate(h,id);
          loaded.set(id,h);
        }
      }
      n+=out.items.length;
    }
    return {loaded,version};
  }
  async function refresh(force=false){
    if(sessionExpired||paused||!has()&&!cache.size&&!force)return;
    if(refreshing){again=true;return;}
    if(dialog.open||drag||pendingSync){dirty=true;return;}
    refreshing=true;dirty=false;
    const startTag=announced;
    try{
      // Snapshot locally under the writer lock; never hold it across the network.
      const plan=await P.exclusive(async()=>{
        if(storageWarning||!storedValue||storedValue!==localStorage.getItem(STORAGE_KEY))return;
        const items=await check(storedValue,true);
        const initial=new Map(items.map(x=>[x.scope.projectId,cache.get(x.scope.projectId)]));
        return {items,initial,source:P.identity(),raw:storedValue};
      });
      if(!plan)return;
      wake();
      const result=await fetchChanges(plan.items);
      if(!result||sessionExpired||paused)return;
      await P.exclusive(async()=>{
        if(sessionExpired||paused||dialog.open||drag||pendingSync||storageWarning){dirty=true;return;}
        if(plan.raw!==storedValue||storedValue!==localStorage.getItem(STORAGE_KEY)||
          !equal(plan.source,P.identity())||!equal(plan.items,list())){
          dirty=true;again=storedValue===localStorage.getItem(STORAGE_KEY);return;
        }
        // A concurrent save may already have installed a newer authoritative
        // revision even when the browser's personal original did not change.
        for(const [id,h] of result.loaded){
          const old=cache.get(id);
          if(plan.initial.get(id)!==old){again=true;return;}
          if(old?.id===h.id&&(h.revision<old.revision||
             h.revision===old.revision&&(h.digest!==old.digest||h.rawDigest!==old.rawDigest)))stale();
        }
        let changed=false;
        for(const [id] of cache)if(!plan.items.some(x=>x.scope.projectId===id)){cache.delete(id);verified.delete(id);changed=true;}
        for(const [id,h] of result.loaded){
          const old=cache.get(id);
          if(!old||old.id!==h.id||old.revision!==h.revision||old.status!==h.status){cache.set(id,h);changed=true;}
          markVerified(cache.get(id));
        }
        applied=result.version;
        if(announced!==startTag&&announced!==applied)again=true;
        if(changed){
          const selected=state.selected;
          state=project(validateWorkspace(JSON.parse(storedValue)));
          // A secretary revision should update the active workspace in
          // place. A full render would replace both its streams and editor.
          if(typeof AgentSpace!=='undefined'&&view==='agent'&&selected===state.selected)AgentSpace.updated(currentProject());
          else render();
        }
        status();
      });
    }catch(error){
      if(hub){verified.clear();applied='';repaintLocation();}
      $('#save-status').textContent='托管离线 · 待核对';
      if(force)toast(error.message);
    }finally{
      refreshing=false;
      if(again){again=false;setTimeout(()=>refresh(),60);}
    }
  }
  function start(){
    if(hub){
      window.addEventListener('offline',()=>{endWatch();heard=0;verified.clear();status();});
      window.addEventListener('online',()=>{retryAt=0;wake();refresh(true);});
      window.addEventListener('jiepai-session-expired',()=>{sessionExpired=true;endWatch();verified.clear();status();});
      window.addEventListener('jiepai-agent-live',e=>{
        agentLive=e.detail===true;
        if(agentLive)endWatch();
        else{retryAt=0;wake();}
      });
      window.addEventListener('jiepai-hosting-tag',e=>{if(agentLive)observe(e.detail);});
      window.addEventListener('pagehide',()=>{paused=true;endWatch();});
      window.addEventListener('pageshow',e=>{if(e.persisted){paused=false;wake();refresh();}});
      document.addEventListener('visibilitychange',()=>{
        if(!document.hidden){wake();if(dirty||!watching())refresh();}
      });
    }
    window.addEventListener('storage',e=>{
      if(hub&&[marker,pulse,P.sourceKey,null].includes(e.key)){verified.clear();status();}
      if(e.key!==marker&&e.key!==pulse)return;
      if(dialog.open&&dialog.querySelector('form')){
        dirty=true;showSyncWarning();pendingSync=true;
      }else refresh(true);
    });
    dialog.addEventListener('close',()=>{if(dirty&&!dialog.open)refresh(true);});
    window.addEventListener('focus',()=>{if(!watching()||dirty)refresh();});
    // Repair a lost connection, or retain compatibility with older services.
    setInterval(()=>{
      if(document.hidden||dialog.open||paused||sessionExpired)return;
      if(!has()){endWatch();return;}
      wake();
      if(!watching()||dirty||applied!==announced)refresh();
    },12000);
    try{if(has()||P.needsLock()&&P.coordinated()){wake();refresh(true);}}catch{}
  }

  async function capture(s){
    if(!P.coordinated()||!storedValue||protectedExample||storageWarning||s.projectId!==state.selected||!equal(s,scope(s.projectId)))stale();
    await P.checkRevision(storedValue);
    const raw=JSON.parse(storedValue),p=find(raw,s.projectId);
    const original=find(validateWorkspace(raw),s.projectId);
    if(!p||!original)stale();
    return {project:original,version:raw.version,rawDigest:await sha(JSON.stringify(p))};
  }
  async function inspect(s,expected){
    const body=await P.exclusive(async()=>{
      await check();
      const data=await capture(s);
      if(expected!==undefined&&(storedValue!==expected||pendingSync||!canCreateOnServer()))stale();
      if(here(s.projectId)||!equal(data.project,currentProject()))stale();
      return data;
    });
    const result=await send(s,'inspect',body);
    if(result.summary.digest!==await checksum(body.project)||result.rawDigest!==body.rawDigest)stale();
    return result;
  }
  function canCreateOnServer(){
    return hub&&!sessionExpired&&navigator.onLine!==false&&P.coordinated();
  }
  // Called only for an explicit server destination on a newly saved project.
  // Never enqueue an upload on reconnect or infer success from the local copy.
  async function hostNewProject(id,expected){
    if(!canCreateOnServer()||pendingSync||state.selected!==id||expected!==storedValue)stale();
    const s=await AgentWorkflow.ensure(id);
    const preview=await inspect(s,expected);
    if(!canCreateOnServer()||pendingSync||preview.blockers.length)stale();
    const prepared=await prepare(s,preview);
    await validate(prepared,id);
    if(!canCreateOnServer()||pendingSync)stale();
    // prepare() durably records the original and request id before sending.
    // On a lost reply the ordinary hosting panel reconciles that same request.
    await switchTo(s,{...prepared,proof:preview.proof},'activate');
    if(state.selected!==id||locationState().host?.id!==prepared.id)stale();
    return s;
  }
  async function prepare(s,a){
    return P.exclusive(async()=>{
      await check();
      const b=await capture(s);
      if(here(s.projectId)||a.rawDigest!==b.rawDigest||a.summary.digest!==await checksum(b.project)||a.blockers.length)stale();
      const item={scope:s,op:crypto.randomUUID(),base:a.summary.digest,rawDigest:b.rawDigest,proof:a.proof};
      const backup={op:item.op,source:location.origin,raw:storedValue,at:Date.now(),scope:s,preview:a};
      await update(item,false,backup);
      const checkBackup=await openLedger('original:'+item.op);
      if(checkBackup.raw!==storedValue||!equal(a,checkBackup.preview))stale();
      let h;
      try{h=await send(s,'prepare',{...b,requestId:item.op,proof:a.proof,confirmed:true});}
      catch(error){
        if(error.code==='HOST_CHECK')await update(item,true);
        throw error;
      }
      if(h.digest!==item.base||h.rawDigest!==item.rawDigest||h.status!=='prepared')stale();
      await update({...item,id:h.id});
      return h;
    });
  }
  async function current(s){
    return P.exclusive(async()=>{
      await check(storedValue,true);
      const id=s.projectId,item=here(id),h=await read(s,item?.id);
      if(!item){
        if(h.status!=='personal')stop('运行服务已有主本，但浏览器没有切换记录。请回到原浏览器配置核对。');
        return h;
      }
      const backup=await openLedger('original:'+item.op);
      if(!backup||backup.preview.proof!==item.proof||!equal(item.scope,s))stale();
      if(!item.id&&h.status==='personal'){
        // Retry the exact, confirmed request, never infer that a lost response means failure.
        if(hub&&!confirm('上次托管预备的回执未确认。是否重新发送本项目以核对该次预备？'))stale();
        const b=await capture(s);
        if(b.rawDigest!==item.rawDigest)stale();
        let prepared;
        try{prepared=await send(s,'prepare',{...b,requestId:item.op,proof:item.proof,confirmed:true});}
        catch(error){
          if(error.code==='HOST_CHECK')await update(item,true);
          throw error;
        }
        if(prepared.status!=='prepared'||prepared.digest!==item.base)stale();
        item.id=prepared.id;await update(item);
        return {...prepared,proof:item.proof};
      }
      if(h.rawDigest!==item.rawDigest)stale();
      if(!item.id&&h.status==='prepared'&&h.proof===item.proof){item.id=h.id;await update(item);}
      if(h.id!==item.id)stale();
      if(['returned','aborted'].includes(h.status)){
        const digest=await checksum(find(validateWorkspace(JSON.parse(storedValue)),id));
        if(digest!==(h.status==='returned'?h.digest:item.base))stale();
        await update(item,true);cache.delete(id);verified.delete(id);
        state=project(validateWorkspace(JSON.parse(storedValue)));
        return {status:'personal'};
      }
      await accept(h,item,false);
      return h;
    });
  }
  async function switchTo(s,h,op){
    return P.exclusive(async()=>{
      await check();
      const item=here(s.projectId),b=await capture(s);
      if(item?.id!==h.id||await checksum(b.project)!==item.base||h.proof!==item.proof)stale();
      if(op==='activate')unconfirmed.add(item.op);
      const v=await send(s,op,{...ref(h),confirmed:true,proof:h.proof,rawDigest:item.rawDigest});
      if(op==='activate'){
        if(v.status!=='active'||v.digest!==item.base||v.rawDigest!==item.rawDigest)stale();
        await accept(v,item);
      }else{
        if(v.status!=='aborted')stale();
        await update(item,true);cache.delete(s.projectId);verified.delete(s.projectId);
        state=project(validateWorkspace(JSON.parse(storedValue)));
      }
    });
  }
  async function backupFile(s){
    const item=here(s.projectId);
    if(!item||!equal(item.scope,s))stale();
    const copy=await openLedger('original:'+item.op),raw=JSON.parse(copy.raw);
    const p=find(raw,s.projectId);
    if(!p||await sha(JSON.stringify(p))!==item.rawDigest)stale();
    const data={version:raw.version,selected:p.id,projects:[p]};
    if(raw.role!==undefined)data.role=raw.role;
    validateWorkspace(data);
    downloadLocalFile(JSON.stringify(data,null,2),'节拍-切换前原件-'+today()+'.json','application/json');
  }
  async function back(s,h,out,file){
    if(!file?.size||file.size>9*1024*1024)stop('请选择刚刚导出的单项目 JSON 文件。');
    let data;
    try{data=JSON.parse(await file.text());validateWorkspace(data);}catch{stop('所选文件校验失败。');}
    if(!equal(data,out.data)||await checksum(data)!==out.digest||!equal(data.projects[0],h.project))stop('文件未通过核对，请重新导出当前修订。');
    return P.exclusive(async()=>{
      await check();
      const item=here(s.projectId),expected=storedValue;
      if(!item||h.id!==item.id||!equal(s,item.scope)||s.projectId!==state.selected)stale();
      const before=validateWorkspace(JSON.parse(expected)),prior=find(before,s.projectId);
      await P.checkRevision(expected);
      let frozen=h;
      if(h.status==='active'){
        if(await checksum(prior)!==item.base)stale();
        frozen=await send(s,'release',{...ref(h),confirmed:true,exportDigest:out.digest,proof:out.proof});
      }
      if(frozen.status!=='draining'||frozen.digest!==h.digest||frozen.exportDigest!==out.digest)stale();
      await accept(frozen,item);
      item.returned=h.digest;
      await update(item);
      if(!equal(prior,h.project)){
        const next={...before,projects:before.projects.map(p=>p.id===s.projectId?h.project:p)};
        await P.guarded(next,expected,()=>{
          const saved=P.commit(next,expected,{promote:true});
          storedValue=saved.raw;state=project(saved.workspace);return true;
        },{required:true,promote:true});
      }
      const raw=localStorage.getItem(STORAGE_KEY);
      if(raw!==storedValue||!equal(find(validateWorkspace(JSON.parse(raw)),s.projectId),h.project))stale();
      const done=await send(s,'finish',{...ref(frozen),confirmed:true,exportDigest:out.digest});
      if(done.status!=='returned'||done.digest!==h.digest)stale();
      await update(item,true);
      cache.delete(s.projectId);verified.delete(s.projectId);announce(s.projectId);
      state=project(validateWorkspace(JSON.parse(storedValue)));
    });
  }
  async function exportNow(only){
    if(protectedExample||storageWarning)stale();
    return P.exclusive(async()=>{
      const items=await check(),w=validateWorkspace(JSON.parse(storedValue));
      const id=state.selected;
      for(const item of items){
        const pid=item.scope.projectId;
        if(only&&pid!==id)continue;
        const h=await read(item.scope,item.id);
        if(!item.id||h.id!==item.id||!['active','draining'].includes(h.status))stale();
        await validate(h,pid);
        w.projects[w.projects.findIndex(p=>p.id===pid)]=h.project;
      }
      const p=find(w,id);
      const snapshot=only?{version:3,role:p.role,selected:id,projects:[p]}:w;
      downloadLocalFile(P.exportJSON(snapshot),(only?'节拍单项目-':'节拍项目备份-')+today()+'.json','application/json');
    });
  }

  function panelInfo(h){
    const c=h.summary.counts;
    return '<div class="hs-summary"><div><strong>'+esc(h.summary.name)+'</strong><small>'+esc(ROLES[h.summary.role]?.name||h.summary.role)+' · '+
      esc(h.summary.dates.map(x=>x||'未排期').join(' 至 '))+'</small></div><div class="hs-stats">'+
      [['任务',c.tasks],['已完成',h.summary.completion.tasks],['进度点',c.notes],['需求',c.requirements],['缺陷',c.defects]].map(([name,n])=>
        '<span><b>'+esc(n)+'</b>'+name+'</span>').join('')+'</div></div>';
  }
  function settings(){
    if(!has())return '';
    let selected=false;
    try{selected=!!here(state.selected);}catch{ /* The original marker remains recoverable. */ }
    return '<section class="recovery-notice"><h3>项目数据位置</h3><p>备份会重新读取服务端项目。请另行备份工程与运行库，保留授权、运行历史和附加依赖。替换整个工作区前，需选中使用服务端主本的项目，逐个核对与退回。</p>'+
      (selected?button('核对与退回当前项目','data-location','database'):'')+'</section>';
  }
  async function renderPanel(c,name){
    const {scope:s,get,show,btn,raw,note,title,check:box,when,empty,route,close}=c;
    const h=await current(s);
    const refresh=()=>route('hosting');
    const done=msg=>{close();render();toast(msg);};
    const locationNote=note(location.origin+' · 工作区 '+s.instance.slice(0,8)+' · 代次 '+s.generation.slice(0,8)+'。请使用原浏览器配置与固定端口。');
    if(name==='hostLog'){
      const {items}=await get('/hosting/history');
      return show('主本修订',title('最近 200 次记录',btn('back','返回'))+(items.length?items.map(r=>
        '<div class="co-row"><div><b>r'+r.revision+'</b> '+esc(r.reason)+note(when(r.at)+' · '+r.actor+' · '+r.digest.slice(0,16))+'</div></div>').join(''):empty('还没有托管修订。')),{back:refresh});
    }
    if(h.status==='personal'){
      if(name==='hostInspect'){
        const a=await inspect(s);
        return show('核对迁移',panelInfo(a)+locationNote+title('只读检查 · 个人格式 v'+a.version)+
          note('已逐项核对规范化项目的内容摘要。原始工作区只保存在此浏览器，服务端只接收当前项目。')+
          (a.blockers.length?note(a.blockers.map(x=>x.type+' × '+x.n).join('，'),'hs-warn'):note('未发现阻塞切换的作业。'))+
          raw('ID、日期、完成数与关系映射',a.summary)+raw('附加前置与排期修订',{extra:a.extra,revision:a.graphRevision})+
          (a.blockers.length?btn('back','返回'):box('checked','已确认项目范围，同意保存切换前备份并预备主本','yes')),
          {back:refresh},a.blockers.length?'':'备份并预备',async fd=>{
            if(!fd.get('checked'))stop('请先核对项目和迁移范围。');
            await prepare(s,a);return refresh();
          });
      }
      return show('项目托管',title('个人项目',btn('log','历次修订'))+locationNote+
        note('业务记录保存在浏览器。关闭窗口后，已委派的运行仍可交付，待你回来确认。')+
        title('切换为服务端主本')+note('仅当前项目切换。先检查记录和未完成作业，在本机保留只读原件，再单独确认启用。其他项目保留原有保存方式。')+
        note(hub?'点击「检查当前项目」会把当前项目内容发送到服务器核对。请先移除密码、密钥等私密资料。':
          '需要本机服务持续在线。请先检查项目中没有密码、密钥或不宜交给运行服务的资料。')+
        btn('inspect','检查当前项目','','ag-primary'),{inspect:()=>route('hostInspect'),log:()=>route('hostLog')});
    }
    const summary=panelInfo(h)+locationNote+raw('主本与内容摘要',{id:h.id,revision:h.revision,digest:h.digest,original:h.rawDigest});
    if(h.status==='prepared'){
      return show('等待切换',summary+note('切换前原件已在本机留存。确认前两端均暂缓编辑。切换后，个人界面和 Agent 视图均通过项目服务保存。')+
        '<div class="co-line">'+btn('original','下载切换前单项目')+btn('abort','撤销预备')+'</div>'+
        box('checked','已核对范围和备份，同意将此项目交给运行服务保存','yes'),
        {original:()=>backupFile(s),abort:async()=>{await switchTo(s,h,'abort');done('已撤销预备，继续保存在浏览器。');}},
        '启用托管',async fd=>{
          if(!fd.get('checked'))stop('请先核对写入端。');
          await switchTo(s,h,'activate');done('已启用托管，后续修改写入服务端。');
        });
    }
    if(name==='hostExport'||h.status==='draining'){
      const file=await get('/hosting/export');
      if(file.detail.revision!==h.revision||file.detail.id!==h.id||file.digest!==await checksum(file.data))stale();
      return show('导出并退回',title('业务数据 · r'+h.revision)+panelInfo(h)+
        note(h.status==='draining'?'主本已冻结。可重新核对导出的文件并完成退回。':'退回后，关闭窗口将不能继续更新任务。只有重新选取并核对本次导出，才会冻结主本并退回个人版。')+
        note('个人 JSON 不含'+file.detail.excluded.join('、')+'。如需保留，请另存运行库与工程目录。','hs-warn')+
        raw('附加前置和降级范围',file.detail)+
        '<div class="co-line">'+btn('export','下载最新单项目','','ag-primary')+btn('map','下载关系说明')+'</div>'+
        '<label>重新选择刚下载的单项目 JSON<input type="file" name="backup" accept=".json,application/json" required></label>'+
        box('checked','已保留托管期间的新增内容，并了解退回后的能力变化','yes'),
        {export:()=>downloadLocalFile(JSON.stringify(file.data,null,2),'节拍-托管-r'+h.revision+'.json','application/json'),
         map:()=>downloadLocalFile(JSON.stringify(file.detail,null,2),'节拍-降级说明-r'+h.revision+'.json','application/json')},
        '核对并退回',async fd=>{
          if(!fd.get('checked'))stop('请先确认已保留所需内容。');
          await back(s,h,file,fd.get('backup'));done('已核对并恢复到个人项目。');
        });
    }
    return show('数据位置与退回',title('服务端主本 · r'+h.revision,btn('log','修订记录'))+summary+
      note('主控在线时可继续已授权的工作。主控离线期间，个人界面保留只读副本。切换前备份不包含新产生的内容。')+
      '<div class="co-line">'+btn('original','下载切换前单项目')+btn('return','导出并退回')+btn('use','使用最新修订','','ag-primary')+'</div>',
      {original:()=>backupFile(s),log:()=>route('hostLog'),return:()=>route('hostExport'),use:()=>done('已读取主本 r'+h.revision)});
  }
  return Object.freeze({start,status,project,personal,check,has,here,persist,operation,preventRestore,exportNow,settings,render:renderPanel,refresh,overview,history,
    canCreateOnServer,hostNewProject,watching});
})();
