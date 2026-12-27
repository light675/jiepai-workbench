'use strict';
const ProjectStudio=(()=>{
  const api=AgentClient.request,P=ProjectAccess,locks=new Map(),pending=new Set(),conflicts=new Set();
  const idFor=s=>'jiepai-studio-v1:'+JSON.stringify([s.instance,s.generation,s.projectId]);
  const linked=s=>s&&localStorage.getItem(idFor(s));
  const remember=(s,digest)=>localStorage.setItem(idFor(s),digest);
  const hash=async p=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(P.stable(p)))),x=>x.toString(16).padStart(2,'0')).join('');
  const active=s=>!storageWarning&&!pendingSync&&storedValue&&s.projectId===state.selected&&P.identity()?.generation===s.generation;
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
  function teamField(){
    if(!hasService())return '';
    return '<div class="ps-picker field full" data-team-picker><label><span>协作团队</span>'+
      '<select name="studioTeam"><option value="">个人项目</option></select></label>'+
      '<label class="ps-private" hidden><input name="studioPrivate" type="checkbox" checked>用桌面端 GitHub 账号创建私有仓库，保存项目计划和交付版本</label>'+
      '<small class="ps-tip" hidden>请在目标工作区选择团队，已有项目也可在「团队与资源」中接入。</small></div>';
  }
  function selection(form){
    const field=form.elements.studioTeam;
    return field&&field.value?{team:field.value==='default'?'':field.value,github:!!form.elements.studioPrivate?.checked}:null;
  }
  function locationChanged(form){
    const panel=form?.querySelector('[data-team-picker]');if(!panel)return;
    const select=form.elements.studioTeam,target=form.elements.saveLocation;
    const other=target&&((target.value==='server')!==AgentClient.hub);
    if(other)select.value='';
    select.disabled=!!other;
    panel.querySelector('.ps-tip').hidden=!other;
    panel.querySelector('.ps-private').hidden=!select.value;
  }
  async function populate(form){
    if(!form?.elements?.studioTeam)return;
    locationChanged(form);
    try{
      if(!P.identity()){
        form.elements.studioTeam.add(new Option('标准团队 · 7 人','default'));return;
      }
      const {teams,defaultTeam}=await api('/global-team/list');
      if(!form.isConnected)return;
      const select=form.elements.studioTeam;
      for(const t of teams)select.add(new Option(t.name+' · '+t.roles.length+' 人'+(t.id===defaultTeam?' · 默认':''),t.id));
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
      next.projects[next.projects.findIndex(v=>v.id===s.projectId)]=p;
      validateWorkspace(next);
      const ok=await P.guarded(next,expected,()=>{
        if(!active(s)||dialog.open||drag||localStorage.getItem(STORAGE_KEY)!==expected||P.stable(currentProject())!==unchanged)return false;
        const update=P.commit(next,expected);storedValue=update.raw;state=update.workspace;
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
      if(linked(s))setTimeout(()=>run(s,false),0);
    }catch{ /* Existing recovery controls retain ownership of damaged sources. */ }
  }
  function init(){
    const entry=document.querySelector('#global-team-entry');
    if(entry)entry.hidden=!hasService();
    if(!hasService())return;
    saved();
    window.addEventListener('focus',saved);
    window.addEventListener('online',saved);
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
  async function panel(c,name,keyValue){
    const {m,scope,show,route,title,btn,note,when,check,field,empty,close,raw}=c;
    if(!linked(scope))await attach(m.project,scope);
    if(!linked(scope))return show('项目记录',note('请先在项目所属的工作区打开项目。'));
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
    const data=await get(scope,'versions'),phases=new Map();
    for(const v of data.versions){if(!phases.has(v.phase))phases.set(v.phase,[]);phases.get(v.phase).push(v);}
    const detail=keyValue?await get(scope,'version',{id:keyValue}):null;
    const legacy=detail?[]:(await api('/hosting/history-actions?'+query(scope))).items;
    const conflict=conflicts.has(idFor(scope));
    const actions={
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
    return show('工程交付',(conflict?title('两边的进度均有改动',btn('reconcile','保留通用项目并备份另一份'))+raw('核对秘书记录',data.md,true):'')+
      (legacy.length?title('历史待处理')+legacy.map(a=>btn('resolveOld',a.type+' · '+a.n,a.panel)).join(''):'')+
      title('阶段与版本',btn('save','保存版本','','ag-primary'))+
      ([...phases].map(([key,list])=>'<section class="ps-group"><h4>'+esc(key)+'</h4>'+list.map(card).join('')+'</section>').join('')||empty('当前暂无交付版本。保存后可按阶段查看和下载。'))+
      '<details class="ps-settings"><summary>GitHub · '+(data.github?'私有版本库':'未启用')+'</summary>'+
      note(data.repo||'每个项目对应一个私有仓库。仅同步交付版本，桌面端在线并登录 GitHub 后上传。')+
      (data.syncError?note(data.syncError):'')+btn('github',data.syncError?'重新同步':data.github?'暂停同步':'启用私有仓库')+
      (data.syncError&&data.github?btn('pauseGit','暂停同步'):'')+'</details>'+
      title('项目记录',btn('markdown','下载 PROJECT.md'))+raw('当前计划与进度',data.md)+
      '<details class="ps-settings"><summary>历史交付</summary>'+btn('stable','稳定版本')+btn('legacy','历史工程记录')+'</details>',actions);
  }
  return Object.freeze({attach,saved,init,openTeam,populate,teamField,selection,locationChanged,panel,activate,zip});
})();
