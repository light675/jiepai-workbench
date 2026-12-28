'use strict';
const ProjectStudio=(()=>{
  const api=AgentClient.request,P=ProjectAccess,locks=new Map(),pending=new Set(),conflicts=new Set();
  const idFor=s=>'jiepai-studio-v1:'+JSON.stringify([s.instance,s.generation,s.projectId]);
  const linked=s=>s&&localStorage.getItem(idFor(s));
  const remember=(s,digest)=>localStorage.setItem(idFor(s),digest);
  const hash=async p=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(P.stable(p)))),x=>x.toString(16).padStart(2,'0')).join('');
  // Another tab can already have advanced both the project and its linked
  // digest while this renderer still holds the old project in memory.
  const active=s=>!storageWarning&&!pendingSync&&storedValue&&s.projectId===state.selected&&
    storedValue===localStorage.getItem(STORAGE_KEY)&&P.identity()?.generation===s.generation;
  const query=s=>new URLSearchParams(s);
  const get=(s,path,extra={})=>api('/studio/'+path+'?'+query({...s,...extra}));
  const post=(s,path,extra={})=>api('/studio/'+path,{...s,...extra});
  const hasService=()=>AgentClient.enabled&&P.coordinated();
  async function identity(){
    if(!P.identity())await P.exclusive(()=>P.identity(true));
  }
  async function openTeam(){
    try{await identity();await GlobalTeam.open();}catch(e){toast(e.message);}
  }
  // Keep the preview capability in the current form only. It must never become
  // part of a personal project, a cross-workspace draft, or GitHub metadata.
  const pickers=new WeakMap();
  const importPath='/project-import/';
  const sourceName=kind=>({local:'本机目录',server:'服务器目录',github:'GitHub 仓库'})[kind];
  function sourceField(attachOnly=false){
    if(!hasService())return '';
    const modes=[['directory',sourceName(AgentClient.hub?'server':'local')],['git','Git 仓库']];
    if(!attachOnly)modes.unshift(['new','全新项目']);
    return '<section class="ps-source field full" data-source-picker><input type="hidden" data-source-mode value="'+modes[0][0]+'">'+
      '<div class="ps-modes" role="group" aria-label="工程来源">'+modes.map(([id,label],i)=>
        '<button type="button" data-source-kind="'+id+'" aria-pressed="'+(!i)+'">'+label+'</button>').join('')+'</div>'+
      '<div data-source-input hidden></div><div data-source-list hidden></div><div data-source-result hidden></div>'+
      '<div data-source-status role="status" aria-live="polite" hidden></div></section>';
  }
  function summary(report,expanded=false){
    const {git,stack=[]}=report;
    const meta=[(report.truncated?'至少 ':'')+report.files+' 个文件',...stack.slice(0,5)];
    if(git)meta.push(git.branch||'Git',git.head?.slice(0,10),Number.isInteger(git.dirty)?'未提交 '+git.dirty+' 项':'');
    return '<div class="ps-snapshot"><strong>'+esc(report.name)+'</strong><small>'+esc(meta.filter(Boolean).join(' · '))+'</small>'+
      '<details'+(expanded?' open':'')+'><summary>工程摘要</summary><div class="ps-copy">'+esc(report.summary)+'</div></details></div>';
  }
  const pickBtn=(action,label,index='')=>'<button type="button" class="button ghost" data-pick="'+action+'" data-row="'+index+'">'+esc(label)+'</button>';
  function setupPicker(form,attachOnly=false){
    const root=form.querySelector('[data-source-picker]');
    if(!root||pickers.has(form))return;
    const find=s=>root.querySelector(s),mode=find('[data-source-mode]'),area=find('[data-source-input]');
    const list=find('[data-source-list]'),result=find('[data-source-result]'),status=find('[data-source-status]');
    const save=form.querySelector('[data-co=bindSource]');
    const team=form.elements.studioTeam,github=form.elements.studioPrivate,place=form.elements.saveLocation;
    const name=form.elements.namedItem('name'),template=form.elements.template;
    const planner=form.querySelector('[data-action=planner]'),role=form.elements.role;
    let request=null,preview=null,folder=null,original=null,autofill='',defaultId='';
    const importing=()=>mode.value!=='new';
    const same=()=>!place||((place.value==='server')===AgentClient.hub);
    const live=()=>form.isConnected&&dialog.open&&!form.hasAttribute('data-creating')&&!pendingSync;
    function message(text,error=false){
      status.hidden=!text;status.classList.toggle('ps-alert',error);status.textContent=text;
    }
    function clear(){
      request?.abort();request=null;preview=null;message('');
      root.removeAttribute('aria-busy');
      result.replaceChildren();result.hidden=true;
      if(save)save.disabled=true;
      if(name&&autofill&&name.value===autofill)name.value='';
      autofill='';
    }
    function updateTeam(id){
      defaultId=id||defaultId;
      if(team&&importing()&&!team.value){
        const option=Array.from(team.options).find(o=>o.value===defaultId&&o.value)||Array.from(team.options).find(o=>o.value);
        if(option)team.value=option.value;
        locationChanged(form);
      }
    }
    function change(kind){
      clear();folder=null;list.hidden=true;list.replaceChildren();
      const was=importing();mode.value=kind;
      for(const btn of root.querySelectorAll('[data-source-kind]'))btn.setAttribute('aria-pressed',String(btn.dataset.sourceKind===kind));
      if(!attachOnly&&was!==importing()){
        if(importing()){
          original={team:team.value,github:github.checked,disabled:place.disabled,template:template.value};
          team.options[0].disabled=true;github.checked=false;place.disabled=true;
          template.value='empty';template.disabled=true;
          planner.hidden=true;updateTeam();
        }else{
          team.options[0].disabled=false;team.value=original.team;github.checked=original.github;
          place.disabled=place.hasAttribute('data-paired')?navigator.onLine===false&&place.value==='local':original.disabled;
          template.disabled=false;template.value=original.template;planner.hidden=false;
        }
        template.closest('label').hidden=importing();
        role.closest('label').classList.toggle('full',importing());
        locationChanged(form);
      }
      const dir=AgentClient.hub?'浏览服务器目录':'选择本机目录';
      area.hidden=!importing();
      area.innerHTML=kind==='new'?'':kind==='git'?
        '<div class="ps-pick-row"><input type="text" aria-label="GitHub 仓库地址" data-git-url maxlength="300" placeholder="https://github.com/owner/repo" autocomplete="off" spellcheck="false">'+
        pickBtn('url','读取仓库')+'</div><div class="ps-pick-row">'+pickBtn('directory',dir)+'<small>'+(AgentClient.hub?'服务器可读取公开仓库。私有仓库请选择已克隆的工程目录。':'也可选择已有 Git 工作区。远程仓库使用独立副本。')+'</small></div>':
        '<div class="ps-pick-row">'+pickBtn('directory',dir)+'<small>只读盘点，保留原文件和未提交的修改。</small></div>';
      if(kind!=='new'&&AgentClient.hub&&kind==='directory')void browse('');
    }
    async function run(path,params,busy){
      if(!live()||!importing()||!same())return;
      clear();
      const task=request=new AbortController();
      root.setAttribute('aria-busy','true');message(busy);
      try{
        await identity();
        if(!live()||task!==request)return;
        const out=await api(importPath+path,params,{signal:AbortSignal.any([task.signal,AbortSignal.timeout(180000)])});
        if(live()&&task===request&&same()){message('');return out;}
      }catch(e){
        if(live()&&task===request)message(e.message||'无法读取工程，请重试。',true);
      }finally{
        if(task===request){request=null;root.removeAttribute('aria-busy');}
      }
    }
    async function browse(cursor,more=false){
      const out=await run('browse',{cursor},'正在读取服务器目录…');
      if(!out)return;
      const top=more?list.querySelector('.ps-dir-list').scrollTop:0;
      if(more)out.dirs=[...folder.dirs,...out.dirs];
      folder=out;list.hidden=false;
      list.innerHTML='<div class="ps-pick-row">'+(out.parent!=null?pickBtn('up','上一级'):'')+
        '<strong>'+esc(out.name||'服务器工作区')+'</strong>'+(out.selectable?pickBtn('use','使用此目录'):'')+'</div>'+
        '<div class="ps-dir-list">'+(out.dirs.map((d,i)=>pickBtn('folder',d.name,i)).join('')||'<small>没有可浏览的子目录</small>')+
        (out.more?pickBtn('more','更多目录'):'')+'</div>';
      list.querySelector('.ps-dir-list').scrollTop=top;
    }
    async function read(data){
      const out=await run('preview',data,data.kind==='github'?'正在获取独立副本并读取摘要…':'正在读取工程，请稍候…');
      if(!out)return;
      if(!out.ticket||!out.report)return message('没有可用的工程摘要，请重新选择。',true);
      preview=out;list.hidden=true;result.hidden=false;result.innerHTML=summary(out.report);
      if(name&&!name.value.trim()){autofill=String(out.report.name||'').trim().slice(0,80);name.value=autofill;}
      if(save)save.disabled=false;
      if(form.querySelector('.form-error'))form.querySelector('.form-error').hidden=true;
    }
    function readURL(){
      const input=find('[data-git-url]'),url=input.value.trim();
      if(!/^https:\/\/github\.com\/[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}\/?$/i.test(url)||url.includes('..')){
        clear();message('请填写 https://github.com/所有者/仓库名，勿包含凭据或参数。',true);return;
      }
      void read({kind:'github',url:url.replace(/\/$/,'')});
    }
    root.addEventListener('click',e=>{
      const b=e.target.closest('button');if(!b||!live())return;
      const {sourceKind,pick,row}=b.dataset;
      if(sourceKind){if(sourceKind!==mode.value&&(sourceKind==='new'||same()))change(sourceKind);return;}
      if(request||!same())return;
      const gitOnly=mode.value==='git';
      switch(pick){
        case 'directory':{
          const input=find('[data-git-url]');if(input)input.value='';
          return AgentClient.hub?browse(''):read({kind:'local',gitOnly});
        }
        case 'url':return readURL();
        case 'up':return browse(folder.parent);
        case 'folder':return browse(folder.dirs[Number(row)].cursor);
        case 'more':return browse(folder.more,true);
        case 'use':return read({kind:'server',cursor:folder.cursor,gitOnly});
      }
    });
    root.addEventListener('input',e=>{
      if(e.target.matches('[data-git-url]')){clear();list.hidden=true;}
    });
    root.addEventListener('keydown',e=>{
      if(!e.isComposing&&e.key==='Enter'&&e.target.matches('[data-git-url]')){
        e.preventDefault();if(!request)readURL();
      }
    });
    const ticket=()=>{
      if(!importing())return '';
      if(!same())throw Error('请在工程所在的工作区重新选择目录。');
      if(!preview?.ticket)throw Error(request?'正在读取工程，请等预览完成。':'请先选择工程并核对摘要。');
      if(team&&!team.value)throw Error('请为已有工程选择协作团队。');
      return preview.ticket;
    };
    pickers.set(form,{ticket,updateTeam});
    if(attachOnly)change('directory');
  }
  function teamField(){
    if(!hasService())return '';
    return '<div class="ps-picker field full" data-team-picker><label><span>协作团队</span>'+
      '<select name="studioTeam"><option value="">个人项目</option></select></label>'+
      '<label class="ps-private" hidden><input name="studioPrivate" type="checkbox" checked>用桌面端 GitHub 账号创建私有仓库，保存项目计划和交付版本</label>'+
      '<small class="ps-tip" hidden>接入已有工程时，请先切换到工程所在工作区再新建。</small>'+
      '<small class="ps-initialize" hidden>创建后仅初始化角色和职责说明，等待你与总设计师讨论。</small></div>';
  }
  function selection(form,transfer=false){
    const ticket=pickers.get(form)?.ticket();
    if(transfer)return null;
    const field=form.elements.studioTeam;
    return field&&field.value?{team:field.value==='default'?'':field.value,github:!!form.elements.studioPrivate?.checked,ticket}:null;
  }
  function locationChanged(form){
    const panel=form?.querySelector('[data-team-picker]');if(!panel)return;
    const select=form.elements.studioTeam,target=form.elements.saveLocation;
    const other=target&&((target.value==='server')!==AgentClient.hub);
    if(other)select.value='';
    select.disabled=!!other;
    for(const b of form.querySelectorAll('[data-source-kind]:not([data-source-kind=new])'))b.disabled=!!other;
    panel.querySelector('.ps-tip').hidden=!other;
    panel.querySelector('.ps-private').hidden=!select.value;
    panel.querySelector('.ps-initialize').hidden=!select.value;
  }
  async function populate(form){
    if(!form?.elements?.studioTeam)return;
    setupPicker(form);
    locationChanged(form);
    try{
      if(!P.identity()){
        form.elements.studioTeam.add(new Option('标准团队 · 7 人','default'));return;
      }
      const {teams,defaultTeam}=await api('/global-team/list');
      if(!form.isConnected)return;
      const select=form.elements.studioTeam;
      for(const t of teams)select.add(new Option(t.name+' · '+t.roles.length+' 人'+(t.id===defaultTeam?' · 默认':''),t.id));
      pickers.get(form)?.updateTeam(defaultTeam);
      locationChanged(form);
    }catch{
      if(form.isConnected)form.elements.studioTeam.add(new Option('团队目录暂不可用',''));
    }
  }
  async function activate(scope,p,selected){
    await GlobalTeam.apply(scope,selected.team);
    const digest=await hash(p);
    const out=await post(scope,'open',{project:p,digest});
    remember(scope,out.digest);
    if(selected.ticket){
      try{await api(importPath+'bind',{...scope,ticket:selected.ticket});}
      catch(error){throw Object.assign(Error(error.message),{importPending:true});}
    }
    if(selected.github)await post(scope,'github',{enabled:true});
  }
  function notice(s,error){
    if(error?.code==='DIVERGED')conflicts.add(idFor(s));
    if(active(s))document.getElementById('save-status').textContent=conflicts.has(idFor(s))?'进度冲突 · 请核对工程交付':'已存本机 · 秘书待同步';
  }
  async function apply(s,p,previous,digest){
    if(!active(s)||dialog.open||drag||storageWarning||AgentHosting.here(s.projectId))return false;
    return P.exclusive(async()=>{
      if(!active(s)||dialog.open||drag||previous!==await hash(currentProject())||linked(s)!==previous)return false;
      if(!p||p.id!==s.projectId||await hash(p)!==digest)throw Error('秘书记录与项目不匹配。');
      const expected=storedValue,unchanged=P.stable(currentProject()),next=structuredClone(state);
      // The native entry may preview a general project without changing
      // the user's persisted selection. A background sync is not a choice.
      next.selected=JSON.parse(expected).selected;
      next.projects[next.projects.findIndex(v=>v.id===s.projectId)]=p;
      validateWorkspace(next);
      const ok=await P.guarded(next,expected,()=>{
        if(!active(s)||dialog.open||drag||localStorage.getItem(STORAGE_KEY)!==expected||P.stable(currentProject())!==unchanged)return false;
        const update=P.commit(next,expected,{background:true});storedValue=update.raw;state=update.workspace;
        remember(s,digest);
        return true;
      });
      if(ok&&active(s)){
        if(view==='agent')AgentSpace.updated?.(currentProject());
        else render();
        document.getElementById('save-status').textContent='项目秘书已更新';
      }
      return ok;
    });
  }
  async function exchange(s,initial=false){
    if(!active(s)||protectedExample)return;
    const p=currentProject(),isHost=!!AgentHosting.here(s.projectId);
    // A personal copy saved under an older server origin is never silently promoted.
    if(AgentClient.hub&&!isHost)return;
    const base=linked(s);
    if(!base&&!initial)return;
    const digest=await hash(p);
    if(!active(s)||currentProject()!==p)return;
    const out=initial||(!isHost&&base!==digest)?
      await post(s,'open',{project:p,digest,base}):await get(s,'state',{digest});
    if(!active(s)||out.absent||currentProject()!==p)return;
    if(out.digest===digest){
      remember(s,digest);conflicts.delete(idFor(s));return;
    }
    if(isHost){await AgentHosting.refresh();return;}
    if(base!==digest)throw Object.assign(Error('本机和秘书都有新记录。请打开工程交付核对。'),{code:'DIVERGED'});
    if(out.project&&await apply(s,out.project,digest,out.digest))conflicts.delete(idFor(s));
  }
  async function run(s,initial){
    if(!s||!active(s))return;
    const id=idFor(s);
    if(locks.has(id)){
      pending.add(id);await locks.get(id).catch(()=>{});
      if(initial&&active(s)&&!linked(s))return run(s,true);
      return;
    }
    const op=exchange(s,initial);locks.set(id,op);
    try{await op;}catch(e){notice(s,e);if(initial)throw e;}
    finally{locks.delete(id);if(pending.delete(id))setTimeout(()=>run(s,false),100);}
  }
  async function attach(p,s){
    if(p?.id===s.projectId&&hasService())await run(s,true);
  }
  function saved(){
    if(!hasService()||storageWarning||!storedValue)return;
    try{
      const s=AgentWorkflow.scope();
      if(linked(s)&&!(AgentHosting.here(s.projectId)&&AgentHosting.watching?.()))setTimeout(()=>run(s,false),0);
    }catch{ /* Existing recovery controls retain ownership of damaged sources. */ }
  }
  function init(){
    const entry=document.querySelector('#global-team-entry');
    if(entry)entry.hidden=!hasService();
    if(!hasService())return;
    saved();
    window.addEventListener('focus',saved);
    window.addEventListener('online',saved);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)saved();});
    setInterval(()=>{if(!document.hidden&&!dialog.open&&!drag&&!pendingSync)saved();},4500);
  }
  // UTF-8 ZIP, uncompressed. Never evaluate or execute files in a delivery.
  function zip(items){
    const enc=new TextEncoder(),parts=[],index=[];let at=0,cs=0;
    function u16(n){return new Uint8Array([n&255,n>>>8&255]);}
    function u32(n){return new Uint8Array([n&255,n>>>8&255,n>>>16&255,n>>>24&255]);}
    function crc(b){let c=-1;for(const v of b){c^=v;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (~c)>>>0;}
    for(const item of items){
      const name=enc.encode(item.name),data=enc.encode(item.text);
      const shared=[u16(20),u16(2048),u16(0),u16(0),u16(33),u32(crc(data)),u32(data.length),u32(data.length),u16(name.length),u16(0)];
      parts.push(u32(0x04034b50),...shared,name,data);
      index.push(u32(0x02014b50),u16(20),...shared,u16(0),u16(0),u16(0),u32(0),u32(at),name);
      at+=30+name.length+data.length;cs+=46+name.length;
    }
    return new Blob([...parts,...index,u32(0x06054b50),u16(0),u16(0),u16(items.length),u16(items.length),u32(cs),u32(at),u16(0)],{type:'application/zip'});
  }
  function download(blob,name){
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;
    a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  async function readFiles(list,library){
    const values=[];let size=0;
    for(const f of list){
      size+=f.size;
      if(size>(library?500000:1048576)||values.length>=(library?18:80))throw Error('超出一次可添加的文件数量或大小。');
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
      if(text.includes('\0'))throw Error('仅支持 UTF-8 纯文本资料。');
      values.push({name:f.webkitRelativePath||f.name,text});
    }
    return values;
  }
  async function sourcePanel(c){
    const {scope,show,route,title,btn,note,when}=c;
    const back=()=>route('releases'),here=()=>route('releases','source');
    const state=await api(importPath+'state?'+query(scope));
    if(!state.absent){
      return show('工程来源',title(sourceName(state.kind)||'已关联工程',btn('delivery','返回交付')+btn('syncSource','刷新摘要'))+
        note('上次盘点 '+when(state.at)+' · 刷新后需重新确认分析，保留原文件，不会自动开工。')+summary(state.report,true),
        {delivery:back,syncSource:async(_,form,button)=>{
          button.disabled=true;button.textContent='正在刷新…';
          try{
            await api(importPath+'refresh',scope,{signal:AbortSignal.timeout(180000)});
            if(c.valid()&&form.isConnected&&dialog.open)await here();
          }finally{
            button.disabled=false;button.textContent='刷新摘要';
          }
        }});
    }
    const form=show('工程来源',title('接入已有工程',btn('delivery','返回交付'))+
      note('关联到当前项目，保留已有任务。请先核对摘要，再与总设计师讨论。')+sourceField(true)+
      '<div class="co-line">'+btn('bindSource','确认关联','','ag-primary')+'</div>',{
      delivery:back,
      bindSource:async(_,current)=>{
        const ticket=pickers.get(current)?.ticket();
        if(!ticket||!c.valid())return;
        await api(importPath+'bind',{...scope,ticket});
        if(c.valid()&&current.isConnected&&dialog.open)await here();
      }
    });
    if(form)setupPicker(form,true);
    return form;
  }
  function planHistory(c,items,expanded){
    if(!Array.isArray(items)||!items.length)return '';
    return '<details class="ps-settings ps-history"'+(expanded?' open':'')+'><summary>历史方案 · '+items.length+'</summary>'+
      c.note('以下是每次换方案前的记录，已归档任务不参与当前进度统计。')+
      items.map(a=>'<div class="ps-version"><div><strong>切换为「'+esc(a.title)+'」前</strong><small>项目 r'+esc(a.revision)+
        ' · '+esc(new Date(a.at).toLocaleDateString('zh-CN'))+' · 归档 '+esc(a.archived)+' 项 · 沿用 '+esc(a.retained)+' 项 · 新增 '+esc(a.added)+
        ' 项</small></div>'+c.btn('showPlan','查看',a.id)+'</div>').join('')+'</details>';
  }
  // History is read-only. In particular, never resolve an older task's log
  // against the current project, even when its id was carried forward.
  async function planSnapshot(c,id){
    const {scope,title,show,btn,route,note,empty}=c;
    const a=await get(scope,'plan-archive',{id});
    const archived=new Set(a.archivedIds),phases=new Map();
    for(const t of a.project.tasks){
      const phase=t.phase||'未分阶段';
      if(!phases.has(phase))phases.set(phase,[]);
      phases.get(phase).push(t);
    }
    const task=t=>'<details class="ps-old-task"><summary>'+esc(recordNumber('tasks',t)+' · '+t.title)+
      '<small>'+(archived.has(t.id)?'已归档':'已沿用')+' · '+(t.status==='done'?'已完成':'未完成')+' · '+t.progressLog.length+' 条进度</small></summary>'+
      (t.description?'<p class="ps-copy">'+esc(t.description)+'</p>':'')+
      (t.progressLog.length?'<ul class="progress-history">'+t.progressLog.slice().reverse().map(e=>'<li><time datetime="'+esc(e.recordedAt)+'">'+
        esc(new Date(e.recordedAt).toLocaleString('zh-CN'))+'</time><p>'+esc(e.note)+'</p></li>').join('')+'</ul>':note('没有进度记录。'))+'</details>';
    return show('历史方案',title('项目 r'+a.revision+' · 切换为「'+a.title+'」前',btn('backPlans','返回历史方案'))+
      note(new Date(a.at).toLocaleString('zh-CN')+' · 此处显示归档时的任务状态和进度。')+
      (a.reason?'<p class="ps-copy">'+esc(a.reason)+'</p>':'')+
      ([...phases].map(([key,list])=>'<section class="ps-group"><h4>'+esc(key)+' · '+list.length+' 项</h4>'+
        list.map(task).join('')+'</section>').join('')||empty('这版方案没有任务。')),
      {backPlans:()=>route('releases',{history:true})});
  }
  async function panel(c,name,keyValue){
    const {m,scope,show,route,title,btn,note,when,check,field,empty,close,raw}=c;
    if(!linked(scope))await attach(m.project,scope);
    if(!linked(scope))return show('项目记录',note('请先在项目所属的工作区打开项目。'));
    if(name==='releases'&&keyValue==='source')return sourcePanel(c);
    if(name==='progressNotice'){
      const out=await get(scope,'reports');
      return show('进度通知',title('项目秘书 · DSH QQ Bot')+
        note('接口已预留，暂未连接 QQ。开启后生成进度摘要和异常记录，消息保留在当前工作区。')+
        check('enabled','生成进度与异常通知','on',out.enabled)+
        field('period','汇报间隔',[[5,'5 分钟'],[15,'15 分钟'],[30,'30 分钟'],[60,'1 小时'],[180,'3 小时'],[720,'12 小时'],[1440,'每天']].map(([k,v])=>[String(k),v]),String(out.period))+
        title('最近记录')+(out.items.length?out.items.slice(-12).reverse().map(a=>'<article class="ps-report"><small>'+esc(when(a.time))+' · '+(a.kind==='failure'?'异常':'进度')+' · '+a.done+'/'+a.total+'</small><p>'+esc(a.text)+'</p></article>').join(''):empty('还没有通知。')),
        {},'保存',async fd=>{await post(scope,'notify',{enabled:fd.has('enabled'),period:Number(fd.get('period'))});close();toast('已保存通知设置');});
    }
    if(name==='libraryMount'){
      const out=await get(scope,'library');
      return show('挂载资料',title('从本机选择文档',btn('goLibrary','返回知识库'))+
        note('将选中的 UTF-8 文本保存为当前工作区的知识草稿。不会开放整个磁盘，不会自动发给模型。原件变化后可重新添加。')+
        '<label>选择资料<input type="file" name="documents" required multiple accept=".md,.txt,.csv,.json,.rst,.js,.ts,.py"></label>'+
        title('已挂载')+(out.items.length?out.items.map(x=>'<div class="co-row">'+esc(x.name)+'<small>'+esc(when(x.at))+'</small></div>').join(''):empty('可选择设计说明、接口文档或研究资料。')),
        {goLibrary:()=>route('knowledge')},'添加到知识库',async(fd,form)=>{
          const items=await readFiles(form.elements.documents.files,true);
          await post(scope,'library',{items});await route('knowledge');
        });
    }
    if(name==='repository'){
      return show('保存交付版本',note('保存当下的 PROJECT.md、交付说明和所选文本文件。已启用 GitHub 时自动同步到本项目私有仓库。')+
        '<label>所属阶段<input name="phase" required maxlength="80" list="ps-phases"></label><datalist id="ps-phases">'+
        [...new Set(m.project.tasks.map(t=>t.phase).filter(Boolean))].map(s=>'<option value="'+esc(s)+'"></option>').join('')+
        '</datalist><label>版本名称<input name="versionTitle" maxlength="120" required></label>'+
        '<label>说明<textarea name="details" maxlength="4000" rows="4"></textarea></label>'+
        '<label>附加成果 · UTF-8 文本<input type="file" multiple name="documents"></label>',
        {},'保存版本',async(fd,form)=>{
          const files=await readFiles(form.elements.documents.files,false);
          await post(scope,'save-version',{phase:fd.get('phase'),title:fd.get('versionTitle'),text:fd.get('details'),files});await route('releases');
        });
    }
    if(keyValue?.planId)return planSnapshot(c,keyValue.planId);
    const history=keyValue?.history===true;
    if(history)keyValue='';
    const data=await get(scope,'versions'),phases=new Map();
    for(const v of data.versions){if(!phases.has(v.phase))phases.set(v.phase,[]);phases.get(v.phase).push(v);}
    const detail=keyValue?await get(scope,'version',{id:keyValue}):null;
    const legacy=detail?[]:(await api('/hosting/history-actions?'+query(scope))).items;
    const conflict=conflicts.has(idFor(scope));
    const actions={
      showPlan:id=>route('releases',{planId:id}),
      projectSource:()=>route('releases','source'),
      save:()=>route('repository'),showVersion:id=>route('releases',id),backList:()=>route('releases'),
      resolveOld:id=>{if(legacy.some(item=>item.panel===id))return route(id);},
      stable:()=>route('versions'),legacy:()=>route('engineering'),
      markdown:()=>download(new Blob([data.md],{type:'text/markdown;charset=utf-8'}),'PROJECT.md'),
      archive:()=>download(zip([{name:'PROJECT.md',text:detail.project},{name:'DELIVERY.md',text:detail.text||detail.title},
        ...detail.files.map(v=>({name:'artifacts/'+v.name,text:v.text}))]),'jiepai-'+detail.digest.slice(0,10)+'.zip'),
      github:async()=>{
        const enabled=!data.github||!!data.syncError;
        if(enabled&&!data.github&&!confirm('使用本机 GitHub 账号为此项目创建私有仓库，并上传历史和后续版本的 PROJECT.md、交付说明及附加文件？'))return;
        await post(scope,'github',{enabled});await route('releases');
      },
      pauseGit:async()=>{await post(scope,'github',{enabled:false});await route('releases');},
      reconcile:async()=>{
        if(!conflict||!active(scope)||!confirm('保留当前通用项目内容？秘书的原记录会保存在冲突备份中。'))return;
        const p=currentProject(),digest=await hash(p);
        await post(scope,'reconcile',{project:p,base:data.digest,digest});remember(scope,digest);conflicts.delete(idFor(scope));await route('releases');
      }
    };
    if(detail)return show('版本详情',title(detail.title,btn('backList','返回版本')+btn('archive','下载 ZIP','','ag-primary'))+
      note(detail.phase+' · '+when(detail.at))+'<p class="ps-copy">'+esc(detail.text)+'</p>'+
      raw('PROJECT.md',detail.project)+detail.files.map(x=>raw(x.name,x.text)).join(''),actions);
    const card=v=>'<div class="ps-version"><div><strong>'+esc(v.title)+'</strong><small>v'+v.seq+' · '+esc(when(v.at))+' · '+
      (v.published?'GitHub '+esc(v.published.slice(0,8)):data.github?'待同步':'工作区版本')+'</small></div>'+btn('showVersion','查看',v.id)+'</div>';
    const form=show('工程交付',(conflict?title('两边的进度均有改动',btn('reconcile','保留通用项目并备份另一份'))+raw('核对秘书记录',data.md,true):'')+
      (legacy.length?title('历史待处理')+legacy.map(a=>btn('resolveOld',a.type+' · '+a.n,a.panel)).join(''):'')+
      title('阶段与版本',btn('projectSource','工程来源')+btn('save','保存版本','','ag-primary'))+
      ([...phases].map(([key,list])=>'<section class="ps-group"><h4>'+esc(key)+'</h4>'+list.map(card).join('')+'</section>').join('')||empty('当前暂无交付版本。保存后可按阶段查看和下载。'))+
      '<details class="ps-settings"><summary>GitHub · '+(data.github?'私有版本库':'未启用')+'</summary>'+
      note(data.repo||'每个项目对应一个私有仓库。仅同步交付版本，桌面端在线并登录 GitHub 后上传。')+
      (data.syncError?note(data.syncError):'')+btn('github',data.syncError?'重新同步':data.github?'暂停同步':'启用私有仓库')+
      (data.syncError&&data.github?btn('pauseGit','暂停同步'):'')+'</details>'+
      title('项目记录',btn('markdown','下载 PROJECT.md'))+raw('当前计划与进度',data.md)+
      planHistory(c,data.planArchives,history)+
      '<details class="ps-settings"><summary>历史交付</summary>'+btn('stable','稳定版本')+btn('legacy','历史工程记录')+'</details>',actions);
    if(history)form?.querySelector('.ps-history>summary')?.focus();
    return form;
  }
  return Object.freeze({attach,saved,init,openTeam,populate,teamField,sourceField,selection,locationChanged,panel,activate,zip});
})();
