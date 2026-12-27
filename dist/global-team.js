'use strict';
// Tool discovery belongs to this workspace. Only the team's identity is chosen
// at project creation. Directory access is optional and scoped to one project.
window.GlobalTeam=(()=>{
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const checked=b=>b?' checked':'',disabled=b=>b?' disabled':'';
  const option=(id,label,on)=>'<option value="'+esc(id)+'"'+(on?' selected':'')+'>'+esc(label)+'</option>';
  const btn=(cmd,label,id='',cls='',off=false)=>'<button type="button" data-gt="'+cmd+'" data-id="'+esc(id)+'" class="'+cls+'"'+disabled(off)+'>'+esc(label)+'</button>';
  const scopeOf=s=>s?.projectId&&s?.instance&&s?.generation?{instance:s.instance,generation:s.generation,projectId:s.projectId}:null;
  const url=s=>'/global-team'+(s?'?'+new URLSearchParams(s):'');
  function api(path,body){
    if(!AgentClient.enabled)throw Error('请先启动节拍服务。');
    ProjectAccess.identity(true);
    return AgentClient.request(path,body,{signal:AbortSignal.timeout(path==='/global-team/scan'?180000:16000)});
  }
  const list=()=>api('/global-team/list');
  const initialize=s=>{
    const scope=scopeOf(s);
    if(!scope)throw Error('请先保存项目。');
    return api('/global-team/initialize',scope);
  };
  const notify=scope=>window.dispatchEvent(new CustomEvent('jiepai-team-changed',{detail:{scope}}));
  async function apply(s,id,data){
    const scope=scopeOf(s);
    if(!scope)throw Error('请先保存项目。');
    const lib=data||await api(url(scope));
    const result=await api('/global-team/apply',{...scope,team:id||lib.defaultTeam,expectedRevision:lib.revision,expectedTeam:lib.project.revision});
    notify(scope);
    return result;
  }
  const cost=(s,name)=>s?.channel==='opencode'&&!s.localOnly&&!/^opencode\/(?:[a-z0-9._-]+-free|big-pickle)$/i.test(String(name).split('#')[0]);
  const account=s=>[s.account,s.provider].filter(Boolean).join(' / ');
  const title=s=>s?[s.label,s.nodeName,account(s)].filter(Boolean).join(' · '):'工具已移除';
  // Legacy nodes advertised one adapter per fixed model. Group only for display.
  // A choice still carries its original source id and its original billing rules.
  function groupTools(scans){
    const groups=new Map();
    for(const s of scans){
      const key=JSON.stringify([s.nodeId||s.id,s.channel,s.provider,s.account,!!s.localOnly]);
      if(!groups.has(key))groups.set(key,{...s,rows:[],models:new Map(),liveModels:new Set(),publicCatalog:false});
      const g=groups.get(key);
      g.rows.push(s);
      if(!s.selected)continue;
      g.publicCatalog||=!!s.publicCatalog;
      const available=new Set(s.publicCatalog?s.available:s.catalog);
      for(const name of s.catalog){
        const live=available.has(name),previous=g.models.get(name);
        if(!previous||live&&!g.liveModels.has(name)||live===g.liveModels.has(name)&&s.ready&&!previous.ready)g.models.set(name,s);
        if(live)g.liveModels.add(name);
      }
    }
    return [...groups.values()];
  }
  function open(m,memberId,section){
    const scope=scopeOf(m?.scope);
    const existing=document.querySelector('dialog.gt-window');
    if(existing){existing.focus();return;}
    const ui=document.createElement('dialog');
    ui.className='gt-window';
    ui.setAttribute('aria-label','团队与资源');
    document.body.append(ui);
    const find=s=>ui.querySelector(s);
    const notice=(text,error=false)=>{
      const n=find('.gt-note');
      if(n){n.textContent=text;n.classList.toggle('gt-error',error);}
    };
    let lib,tools,tab='tools',kind='director',teamId='',toolId='',dirty=false,working=false,changed=false,selected=new Set();
    const role=()=>lib.roles.find(r=>r.kind===kind);
    const team=()=>lib.teams.find(t=>t.id===teamId);
    const channel=id=>lib.scans.find(x=>x.id===id);
    const group=id=>tools.find(g=>g.rows.some(x=>x.id===id));
    const catalogues=()=>tools.filter(s=>s.models.size);
    const pick=name=>group(toolId)?.models.get(name);
    const eligible=g=>g.rows.filter(s=>s.selected||s.ready);
    let initialSelection,upstream;
    const selectionChanged=()=>lib.scans.some(s=>selected.has(s.id)!==initialSelection.has(s.id))||
      upstream!==lib.scans.some(s=>s.canPublic&&s.publicCatalog);
    const loadData=data=>{
      lib={...data,project:data.project||lib?.project};
      tools=groupTools(lib.scans);
      if(!team())teamId=lib.teams.find(t=>t.id===lib.project?.team)?.id||lib.defaultTeam;
      selected=new Set(lib.scans.filter(s=>s.selected).map(s=>s.id));
      if(!selected.size&&!lib.revision)for(const s of lib.scans)if(s.ready&&!s.publicCatalog)selected.add(s.id);
      initialSelection=new Set(selected);
      upstream=lib.scans.some(s=>s.canPublic&&s.publicCatalog);
      dirty=false;
    };
    const changedData=()=>{
      dirty=true;
      const save=find('[data-gt=save]');
      if(save)save.disabled=false;
    };
    function close(){
      if(working||(dirty||lib&&selectionChanged())&&!confirm('关闭后会放弃未保存的团队设置，继续吗？'))return;
      ui.close();ui.remove();
      if(changed)notify(scope);
    }
    function renderTools(){
      const rows=tools.map(s=>{
        const count=s.models.size,valid=eligible(s),at=Math.max(...s.rows.map(x=>x.at||0));
        const reason=s.rows.find(x=>x.reason)?.reason;
        return '<div class="gt-source"><label class="gt-check"><input type="checkbox" data-source="'+esc(s.id)+'"'+checked(valid.some(x=>selected.has(x.id)))+disabled(!valid.length)+'>'+
          '<span><strong>'+esc(s.label)+'</strong><small>'+esc([s.nodeName,account(s),s.version].filter(Boolean).join(' · '))+'</small></span></label>'+
          '<span class="gt-meta">'+esc(reason||(at?new Date(at).toLocaleString():'待确认'))+
            (s.publicCatalog||s.rows.some(x=>x.publicCatalog)?'<small>可选 · models.dev 公开目录'+(count?' · CLI 已列出 '+s.liveModels.size+'，其余待接入':'')+'</small>':'')+'</span>'+
          (count?btn('catalog',count+' 个模型',s.id):'<span class="gt-meta">暂无目录</span>')+'</div>';
      }).join('');
      return '<section class="gt-body"><div class="gt-headline"><h3>工作区工具</h3>'+btn('reload','重新检测')+'</div>'+
        '<p>选择工作端上的工具，一次确认后直接获取模型目录。此操作不发送项目内容，也不发起推理。</p>'+
        (rows||'<p class="gt-empty">还没有可用的工具。请检查当前工作端的 CLI 安装和登录状态，然后重新检测。</p>')+
        (lib.scans.some(x=>x.channel==='agy'&&x.ready)?'<p>agy 使用所选工作端的 Antigravity 账号，历史会话由 Antigravity 管理。</p>':'')+
        (lib.scans.some(s=>s.canPublic)?'<label class="gt-check"><input type="checkbox" data-upstream'+checked(upstream)+
          '>同时获取 models.dev 公开目录（由主控读取，仅用于已选择的 OpenCode 工作端）</label>':'')+
        '<div class="gt-actions">'+btn('scan',lib.scans.some(s=>s.selected)?'确认并刷新目录':'确认并获取模型','','gt-solid',!lib.scans.length)+
          btn('tab','为角色选模型','roles')+'</div>'+
        '<div class="gt-sub"><label class="gt-check"><input type="checkbox" data-chat'+checked(lib.chat)+'><b>允许角色使用所选模型对话</b></label>'+
        '<p>本工作区已应用团队的项目会将对话和上下文发送给所选服务，可能消耗额度或产生已确认的费用。此项不授权访问项目目录。</p></div></section>';
    }
    function guidance(r){
      const ref=r.models[0],s=channel(ref?.tool);
      if(!ref)return '未选模型';
      if(!s?.selected||!s.catalog.includes(ref.name))return '模型需重新配置';
      if(!s.ready)return '工作端不可用';
      if(s.publicCatalog&&!s.available?.includes(ref.name))return '待接入账号';
      return '';
    }
    function warning(){
      const missing=lib.roles.filter(r=>team().roles.includes(r.kind)&&guidance(r));
      const message=[!lib.chat?'未授权角色对话':'',missing.length?missing.length+' 个角色尚未就绪':'',
        lib.project&&(!lib.project.enabled||!lib.project.team||lib.project.team!==teamId)?'所选团队尚未应用到本项目':''].filter(Boolean);
      return message.length?'<div class="gt-warning"><span>'+esc(message.join(' · '))+'</span>'+
        (!lib.chat?btn('tab','设置对话授权','tools','gt-link'):missing.length&&tab==='teams'?btn('role','检查角色',missing[0].kind,'gt-link'):'')+'</div>':'';
    }
    function renderRoles(){
      const r=role(),sources=catalogues(),actions=Object.entries(lib.actions[kind]||{});
      const permissions=actions.length?'<fieldset class="gt-permissions"><legend>角色工具</legend>'+
        actions.map(([k,v])=>'<label class="gt-check"><input type="checkbox" data-permission="'+esc(k)+'"'+checked(r.permissions.includes(k))+'>'+esc(v)+'</label>').join('')+
        '<p>保存后立即用于已关联的项目。关闭后，角色无法调用对应工具。</p></fieldset>':'';
      if(!sources.some(s=>s.id===toolId))toolId=sources.find(s=>s===group(r.models[0]?.tool))?.id||sources[0]?.id||'';
      const choices=r.models.map((ref,i)=>{
        const s=channel(ref.tool);
        const connected=!s?.publicCatalog||s.available.includes(ref.name);
        return '<div class="gt-choice"><span class="gt-order">'+(i+1)+'</span><span><b>'+esc(ref.name)+'</b><small>'+
          esc(title(s)+(connected?'':' · 待接入账号')+(ref.billing==='accepted'?' · 已允许计费':ref.billing==='included'?' · 已含订阅':'')+(s?.reason?' · '+s.reason:''))+
          '</small></span><div class="gt-ops">'+btn('up','上移',i,'',!i)+btn('down','下移',i,'',i===r.models.length-1)+btn('remove','移除',i)+'</div></div>';
      }).join('');
      const picker=sources.length?
        '<label>AI 工具与账号<select data-picker>'+sources.map(s=>option(s.id,title(s)+' · '+s.models.size+' 个模型',s.id===toolId)).join('')+'</select></label>'+
        '<div data-public hidden><label class="gt-check"><input type="checkbox" data-available checked>仅显示工作端 CLI 已列出的模型</label>'+
        '<p>取消勾选可查看 models.dev 公开的文本模型。待接入的模型可以先分给角色，需在工作端连接对应账号并刷新目录后才能使用。</p></div>'+
        '<div class="gt-formrow"><label>搜索目录<input type="search" data-search placeholder="按名称筛选" autocomplete="off"></label>'+
        '<label>上游模型<select data-match></select></label>'+btn('add-model','添加','','gt-solid')+'</div>'+
        '<div class="gt-charge" hidden><label class="gt-check"><input type="checkbox" data-paid>允许此模型按上游价格计费</label></div>':
        '<div class="gt-actions">'+btn('tab','先获取 AI 工具目录','tools')+'</div>';
      return '<div class="gt-split"><aside>'+lib.roles.map(x=>btn('role',lib.labels[x.kind]+' · '+x.models.length,x.kind,x===r?'gt-active':'')).join('')+'</aside>'+
        '<section class="gt-body"><div class="gt-headline"><h3>'+esc(lib.labels[kind])+'</h3>'+btn('tab','AI 工具','tools')+'</div>'+
        warning()+'<label>成员昵称<input data-nick value="'+esc(r.name)+'" maxlength="40"></label>'+picker+
        (choices?'<h4>模型优先级</h4>'+choices+
          '<div class="gt-actions">'+btn('share','将首选模型用于所有未配置的角色')+'</div>':'<p>尚未配置模型，角色暂时无法应答。</p>')+permissions+
        '<div class="gt-sub"><div class="gt-headline"><h4>ROLE.md</h4><div class="gt-ops"><input type="file" accept=".md,text/markdown" data-file hidden>'+
        btn('import','导入')+btn('download','导出')+btn('default-md','恢复默认')+'</div></div>'+
        '<textarea aria-label="角色任务和权限" maxlength="2000" rows="11" data-md spellcheck="false">'+esc(r.md)+'</textarea>'+
        '<p>每个角色独立保存一份 ROLE.md，同一角色的职责由各个团队共享。保存后下次对话生效，各实例独立保留自己的记录。</p></div></section></div>';
    }
    function setCharge(){
      const name=find('[data-match]')?.value,s=pick(name),pay=find('.gt-charge');
      if(!pay)return;
      pay.hidden=!name||!cost(s,name);
      find('[data-paid]').checked=false;
      const b=find('[data-gt=add-model]');
      b.disabled=!name;
    }
    function fillModels(){
      const field=find('[data-match]');
      if(!field)return;
      const search=find('[data-search]').value.trim().toLowerCase(),s=group(toolId);
      const picked=new Set(role().models.filter(ref=>group(ref.tool)===s).map(ref=>ref.name));
      const active=s.liveModels;
      find('[data-public]').hidden=!s.publicCatalog;
      const choices=s.publicCatalog&&find('[data-available]').checked?[...active]:[...s.models.keys()];
      const models=choices.filter(name=>name.toLowerCase().includes(search)&&!picked.has(name));
      field.innerHTML=models.slice(0,300).map(name=>option(name,(s.publicCatalog&&!active.has(name)?'待接入 · ':'')+name)).join('')||option('','无匹配的可选模型');
      if(models.length>300)field.innerHTML+='<option disabled>输入关键词筛选剩余模型</option>';
      setCharge();
    }
    function renderTeams(){
      const t=team(),ws=lib.project?.workspace;
      return '<div class="gt-split"><aside>'+lib.teams.map(x=>btn('team',x.name+(x.id===lib.defaultTeam?' · 默认':''),x.id,x===t?'gt-active':'')).join('')+
        btn('new-team','＋ 新团队','','',lib.teams.length>=64)+'</aside>'+
        '<section class="gt-body"><div class="gt-headline"><h3>团队成员 · '+t.roles.length+' 人</h3>'+btn('delete','删除团队','','',lib.teams.length<2)+'</div>'+
        warning()+'<label>团队名称<input data-title value="'+esc(t.name)+'" maxlength="80"></label>'+
        '<label class="gt-check"><input type="radio" name="gt-default" data-default'+checked(lib.defaultTeam===t.id)+'>作为新项目默认团队</label>'+
        '<p>点击角色配置工具与模型。成员和模型变更需在对应项目中应用团队后生效。增派成员继承所属角色设置，独立保留记录。</p>'+
        lib.roles.map(r=>{
          const n=t.roles.filter(k=>k===r.kind).length;
          const choice=r.models[0],single=!lib.copies.includes(r.kind);
          return '<div class="gt-line">'+btn('role',lib.labels[r.kind],r.kind,'gt-link')+
            '<span'+(n&&guidance(r)?' class="gt-incomplete"':'')+'>'+esc(choice?.name||'未选模型')+'<small>'+esc(choice?title(channel(choice.tool))+(guidance(r)?' · '+guidance(r):''):r.name)+'</small></span>'+
            '<div class="gt-ops">'+btn('less','−',r.kind,'',r.kind==='director'||!n)+'<b>'+n+'</b>'+btn('more','＋',r.kind,'',single&&n||t.roles.length===48)+'</div></div>';
        }).join('')+
        (lib.project?'<div class="gt-sub"><b>当前项目</b><p>'+esc(lib.project.name||'尚未应用团队')+'。应用后按角色更新模型与成员，保留相同成员的历史记录。</p>'+
          (ws?'<details><summary>项目工作目录 · '+(ws.authorized?'已启用':'未启用')+'</summary><p>'+esc(ws.location)+'<br>允许本项目在工作端许可范围内读取文件并执行任务。仅聊天时可保持关闭。</p>'+
            btn('workspace',ws.authorized?'撤销目录访问':'启用项目目录','','',!ws.authorized&&!ws.challenge)+'</details>':'')+'</div>':'')+
        '</section></div>';
    }
    function render(message=''){
      const tabs=[['roles','角色'],['teams','团队'],['tools','AI 工具']];
      ui.innerHTML='<div class="gt-layout"><header><h2>团队与资源</h2><nav>'+tabs.map(([id,label])=>btn('tab',label,id,tab===id?'gt-active':'')).join('')+'</nav>'+
        btn('close','关闭')+'</header><div class="gt-main">'+(tab==='tools'?renderTools():tab==='roles'?renderRoles():renderTeams())+
        '</div><footer><div role="status" class="gt-note"></div>'+btn('save','保存全局设置','','',!dirty)+
        (scope?btn('apply',tab==='teams'?'将所选团队应用到本项目':'选择项目团队','','gt-solid'):'')+'</footer></div>';
      if(tab==='roles')fillModels();
      if(tab==='tools')for(const box of ui.querySelectorAll('[data-source]')){
        const rows=eligible(group(box.dataset.source)),count=rows.filter(x=>selected.has(x.id)).length;
        box.indeterminate=count>0&&count<rows.length;
      }
      notice(message);
    }
    async function save(){
      if(!dirty)return;
      const {roles,teams,defaultTeam,chat}=lib;
      const data=await api('/global-team',{expectedRevision:lib.revision,config:{roles,teams,defaultTeam,chat}});
      loadData(data);
      changed=true;
    }
    async function dispatch(cmd,id){
      const r=role(),t=team(),n=Number(id);
      const scroll=find('.gt-body')?.scrollTop||0;
      let preserve=false,info='';
      switch(cmd){
        case 'tab': tab=id;break;
        case 'reload':{
          if((dirty||selectionChanged())&&!confirm('重新检测会放弃尚未保存的修改，继续吗？'))return;
          loadData(await api(url(scope)));break;
        }
        case 'catalog':toolId=id;tab='roles';break;
        case 'scan':{
          if(dirty&&!confirm('获取目录前需先保存全局设置，继续吗？'))return;
          const ids=[...selected],includeUpstream=!!find('[data-upstream]')?.checked;
          if(lib.scans.some(s=>s.selected&&!ids.includes(s.id))&&!confirm('取消选择会从全局角色中移除对应工具的模型，继续吗？'))return;
          await save();
          notice('正在获取上游模型目录…');
          const total=lib.roles.reduce((a,x)=>a+x.models.length,0);
          loadData(await api('/global-team/scan',{expectedRevision:lib.revision,confirmed:true,selected:ids,includeUpstream}));
          changed=true;
          const removed=total-lib.roles.reduce((a,x)=>a+x.models.length,0);
          info='已读取 '+catalogues().reduce((a,s)=>a+s.models.size,0)+' 个模型。'+(removed?'已清除 '+removed+' 条失效配置，请重新选模。':'');
          break;
        }
        case 'role':kind=id;toolId='';tab='roles';break;
        case 'team':teamId=id;break;
        case 'add-model':{
          const name=find('[data-match]').value,s=pick(name);
          if(!name||!s?.catalog.includes(name))return;
          if(cost(s,name)&&!find('[data-paid]').checked)throw Error('请确认计费方式后再添加此模型。');
          if(r.models.length>=48)throw Error('每个角色最多添加 48 个模型。');
          const ref={tool:s.id,name};
          if(cost(s,name))ref.billing='accepted';
          r.models.push(ref);
          changedData();preserve=true;break;
        }
        case 'up':case 'down':case 'remove':{
          const [item]=r.models.splice(n,1);
          if(cmd!=='remove')r.models.splice(n+(cmd==='up'?-1:1),0,item);
          changedData();preserve=true;break;
        }
        case 'share':{
          const target=lib.roles.filter(x=>!x.models.length);
          if(!target.length){notice('所有角色都已选择模型。');return;}
          if(r.models[0].billing==='accepted'&&!confirm('其余 '+target.length+' 个角色使用此模型时也可能产生费用，继续吗？'))return;
          for(const dest of target)dest.models.push({...r.models[0]});
          changedData();preserve=true;info='已为 '+target.length+' 个角色选模。';break;
        }
        case 'new-team':{
          const x={id:crypto.randomUUID(),name:'新团队',roles:[...lib.kinds]};
          for(let i=2;lib.teams.some(y=>y.name===x.name);i++)x.name='新团队 '+i;
          lib.teams.push(x);teamId=x.id;changedData();break;
        }
        case 'delete':{
          if(lib.teams.length<=1||!confirm('删除「'+t.name+'」？已应用该团队的项目会保留现有成员。'))return;
          lib.teams.splice(lib.teams.indexOf(t),1);teamId=lib.teams[0].id;
          if(t.id===lib.defaultTeam)lib.defaultTeam=teamId;
          changedData();break;
        }
        case 'more':t.roles.push(id);changedData();preserve=true;break;
        case 'less':t.roles.splice(t.roles.lastIndexOf(id),1);changedData();preserve=true;break;
        case 'default-md':{
          if(!confirm('将 '+lib.labels[kind]+' 的 ROLE.md 恢复为默认内容？'))return;
          r.md=lib.defaults[kind];changedData();preserve=true;break;
        }
        case 'download':{
          const blob=URL.createObjectURL(new Blob([r.md],{type:'text/markdown;charset=utf-8'}));
          const a=document.createElement('a');a.download=r.kind+'-ROLE.md';a.href=blob;a.click();
          setTimeout(()=>URL.revokeObjectURL(blob),30000);return;
        }
        case 'workspace':{
          const ws=lib.project.workspace;
          if(ws.authorized)await api('/execution/revoke',scope);
          else await api('/execution/activate',{...scope,confirmed:true,space:ws.challenge});
          lib.project=(await api(url(scope))).project;
          changed=true;info=ws.authorized?'已撤销目录访问。':'已启用本项目工作目录。';preserve=true;break;
        }
        case 'save':
          if(selectionChanged())throw Error('请先在「AI 工具」中确认工具并获取目录，再保存设置。');
          await save();info='已保存。请在对应项目应用团队以更新模型和成员。';preserve=true;break;
        case 'apply':{
          if(tab!=='teams'){tab='teams';break;}
          if(selectionChanged()){tab='tools';info='请先确认工具并获取模型，再应用团队。';break;}
          await save();
          await apply(scope,teamId,lib);
          ui.close();ui.remove();return;
        }
        default:return;
      }
      render(info);
      if(preserve)find('.gt-body').scrollTop=scroll;
    }
    async function run(fn){
      if(working)return;
      working=true;ui.setAttribute('aria-busy','true');
      ui.querySelector('.gt-layout')?.setAttribute('inert','');
      try{await fn();}
      catch(e){notice(e.message||'操作未完成，请重试。',true);}
      finally{working=false;ui.removeAttribute('aria-busy');ui.querySelector('.gt-layout')?.removeAttribute('inert');}
    }
    ui.addEventListener('cancel',e=>{e.preventDefault();close();});
    ui.addEventListener('keydown',e=>e.stopPropagation());
    ui.addEventListener('click',e=>{
      e.stopPropagation();
      const b=e.target.closest('[data-gt]');
      if(!b||b.disabled||working)return;
      const {gt,id}=b.dataset;
      if(gt==='close')return close();
      if(gt==='import')return find('[data-file]').click();
      run(()=>dispatch(gt,id));
    });
    ui.addEventListener('input',e=>{
      e.stopPropagation();
      const x=e.target;
      if(x.matches('[data-search]'))return fillModels();
      if(x.matches('[data-nick]'))role().name=x.value;
      else if(x.matches('[data-md]'))role().md=x.value;
      else if(x.matches('[data-title]'))team().name=x.value;
      else return;
      changedData();
    });
    ui.addEventListener('change',e=>{
      e.stopPropagation();
      const x=e.target;
      if(x.matches('[data-picker]')){toolId=x.value;find('[data-search]').value='';fillModels();}
      if(x.matches('[data-match]'))setCharge();
      if(x.matches('[data-available]'))fillModels();
      if(x.matches('[data-source],[data-upstream]')){
        if(x.matches('[data-upstream]'))upstream=x.checked;
        else for(const row of eligible(group(x.dataset.source))){
          if(x.checked)selected.add(row.id);else selected.delete(row.id);
        }
        notice(selectionChanged()?'请点击确认按钮更新工具和目录。':'');
      }
      if(x.matches('[data-chat]')){lib.chat=x.checked;changedData();}
      if(x.matches('[data-permission]')){
        const perm=x.dataset.permission,r=role(),current=new Set(r.permissions);
        if(x.checked)current.add(perm);else current.delete(perm);
        r.permissions=[...current];changedData();
      }
      if(x.matches('[data-default]')){lib.defaultTeam=teamId;changedData();render();}
      if(x.matches('[data-file]')&&x.files[0])run(async()=>{
        const file=x.files[0];x.value='';
        if(!/\.md$/i.test(file.name)||file.size>8192)throw Error('请导入 2000 字以内的 Markdown 文件。');
        const md=(await file.text()).trim();
        if(!md||md.length>2000)throw Error('角色文档需为 1–2000 字。');
        role().md=md;find('[data-md]').value=md;changedData();notice('已载入文档，保存前请核对内容。');
      });
    });
    ui.innerHTML='<div class="gt-loading"><span class="gt-note" role="status">正在读取团队与资源…</span>'+btn('close','关闭')+'</div>';
    ui.showModal();
    return run(async()=>{
      loadData(await api(url(scope)));
      kind=lib.project?.roster.find(x=>x.id===memberId)?.kind||'director';
      if(!role())kind='director';
      tab=section||(memberId?'roles':catalogues().length?'teams':'tools');
      render();
      if(section==='tools'){
        const chat=find('[data-chat]');
        if(!lib.chat)chat?.scrollIntoView({block:'center'});
      }
    });
  }
  return Object.freeze({open,list,initialize,apply});
})();
