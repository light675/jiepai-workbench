'use strict';
const AgentTeam=(()=>{
  const R=AgentRoster,api=AgentClient.request;
  const tabs={members:'团队成员',budget:'预算与并发',accounts:'资源账号',nodes:'执行节点',models:'模型资源',tools:'工具与技能',versions:'模板与版本'};
  const lookups={nodes:'节点',accounts:'账号',members:'成员',models:'模型',tools:'工具'};
  const fmt=x=>new Date(x).toLocaleString('zh-CN',{hour12:false});
  const line=(label,html)=>'<label>'+esc(label)+html+'</label>';
  const card=(label,html)=>'<div class="at-unit"><h3>'+esc(label)+'</h3>'+html+'</div>';
  const hint=text=>'<p class="at-tip">'+esc(text)+'</p>';
  const btn=(op,text,id='',style='')=>'<button type="button" class="ag-btn '+style+'" data-team="'+op+'" data-key="'+esc(id)+'">'+esc(text)+'</button>';
  const options=(list,which)=>list.map(([k,v])=>option(k,v,which)).join('');
  const pick=(x,k,label,list,extra='')=>line(label,'<select data-field="'+k+'" '+extra+'>'+options(list,x[k])+'</select>');
  const field=(x,k,label,n=80,required=true)=>line(label,'<input data-field="'+k+'" maxlength="'+n+'" value="'+esc(x[k])+'" '+(required?'required':'')+'>');
  const area=(x,k,label,n=1000)=>line(label,'<textarea rows="2" data-field="'+k+'" maxlength="'+n+'">'+esc(x[k])+'</textarea>');
  const num=(x,k,label,min=1,max=1000000000)=>line(label,'<input type="number" min="'+min+'" max="'+max+'" data-field="'+k+'" value="'+esc(x[k])+'">');
  const row=(...items)=>'<div class="at-row">'+items.join('')+'</div>';
  const checkbox=(key,on,label,value='')=>'<label class="at-tick"><input type="checkbox" data-field="'+key+'" value="'+esc(value)+'" '+(on?'checked':'')+'>'+esc(label)+'</label>';
  const multi=(x,k,label,list,empty='暂无可选项')=>card(label,'<div class="at-wrap">'+(list.map(([id,text])=>checkbox(k,x[k].includes(id),text,id)).join('')||hint(empty))+'</div>');
  const budget=x=>row(num(x,'parallel','并发数',1,10000),num(x,'minutes','限时（分）',1,10080))+
    row(num(x,'tokens','Token 上限'),num(x,'cents','费用上限（美分）',0));
  const rights=(list)=>list.map(v=>R.rights[v]).join('、')||'未授权';
  const roleList=Object.entries(R.roles).map(([id,[v]])=>[id,v]);
  const available=Object.entries(R.rights).filter(([id])=>id!=='coordinate');
  const norm=s=>s.trim().normalize('NFKC').toLowerCase();
  const sameAccount=(a,b)=>norm(a.provider)===norm(b.provider)&&norm(a.alias)===norm(b.alias);
  const roleAdapter=a=>(a.type||a.channel)==='opencode'&&a.model==='@role'&&a.terms==='role';
  const modelId=id=>typeof id==='string'&&id.length<=512&&id.trim()===id&&!id.includes('..')&&
    /^[A-Za-z0-9][A-Za-z0-9_.+-]*\/[\p{L}\p{N}_.+:@~ -]+(?:\/[\p{L}\p{N}_.+:@~ -]+)*(?:#[A-Za-z0-9_.+:@-]+)?$/u.test(id)&&
    id.split(/[/#]/).every(x=>x.trim()===x&&x!=='.');
  const free=id=>/^opencode\/(?:[a-z0-9._-]+-free|big-pickle)$/i.test(id.split('#')[0]);
  const billingOptions=[['','未核对'],['included','确认当前账号已包含此模型，无额外费用'],['metered','已核实供应商强制限制单次费用']];
  const validCap=n=>Number.isInteger(n)&&n>=1&&n<=1000000000;
  function billingForm(model,limit){
    if(model?.channel!=='opencode'||!modelId(model.name))return '';
    if(free(model.name))return hint('OpenCode 免费模型，无需填写计费声明。');
    const b=model.billing;
    return row(line('账号计费','<select data-billing="kind">'+options(billingOptions,b?.kind||'')+'</select>'),
      b?.kind==='metered'?line('供应商单次硬上限（美分）','<input data-billing="upperCents" type="number" step="1" min="1" max="1000000000" required value="'+esc(b.upperCents??'')+'">'):'')+
      hint((b?.kind==='metered'?'请填写供应商强制执行的单次上限，不能填估算值。还受团队和成员费用上限约束，当前上限 '+limit+' 美分。':
        b?.kind==='included'?'请先核实该账号的套餐与额度。':'未核对也可保存，实际派工仍需核对费用。')+' 计费声明由使用此资源的成员共享。');
  }
  // Read only the advertised model directory. Editing the team never probes a device.
  function roleSources(paired,local,config){
    const result=[];
    function add(node,adapter,quota,catalog,device){
      if(!quota?.provider||!quota.alias)return;
      let source=result.find(s=>s.nodeId===node?.id&&sameAccount(s,quota));
      if(!source){
        const name=node?.name||'本机';
        source={nodeId:node?.id,name,remote:!!device,provider:quota.provider,alias:quota.alias,catalog:new Set(),
          label:name+(node?' · '+node.id.slice(0,8):'')+' · '+quota.provider+' / '+quota.alias+(device&&!device.live?' · 离线':''),
          allowed:!device};
        result.push(source);
      }
      if(device?.access?.active&&device.access.policy?.adapters?.includes(adapter.id))source.allowed=true;
      if(Array.isArray(catalog))for(const id of catalog)if(modelId(id))source.catalog.add(id);
    }
    for(const device of paired)for(const a of device.capabilities?.adapters||[]){
      if(roleAdapter(a))add(device,a,a.quota,a.catalog,device);
    }
    const nodes=config.nodes.filter(n=>n.type==='local');
    for(const a of local)if(roleAdapter(a))for(const node of nodes.length?nodes:[null]){
      add(node,a,{provider:a.provider,alias:a.account},a.check?.catalog);
    }
    return result;
  }
  function apply(m,data){
    const custom=!!data.enabled;
    const roster=custom?data.members:AgentDemo.roster;
    const lead=custom?data.lead:'alpha';
    const prior=m.savedChannel||m.channel;
    const channel=roster.some(r=>r.id===prior)||prior==='team'||m.topics?.some(t=>t.id===prior)?prior:lead;
    if(m.channel!==channel)m.messages=[];
    if(!roster.some(r=>r.id===m.member))m.member=lead;
    Object.assign(m,{roster,custom,lead,channel,teamRevision:data.revision,savedChannel:null});
  }
  function facts(r,roster,tools=[]){
    const f=r.effective,b=f.limits;
    const fact=(k,v)=>'<dt>'+esc(k)+'</dt><dd>'+esc(v)+'</dd>';
    return '<dl class="at-facts">'+fact('汇报',roster.find(x=>x.id===r.parent)?.name||'用户')+
      fact('代理人',roster.find(x=>x.id===r.proxy)?.name||'无')+
      fact('成员上限',b.parallel+' 并发，'+b.minutes+' 分钟，'+b.tokens+' Token，'+b.cents+' 美分')+
      fact('职责权限',rights(f.grants))+
      (f.models.map((x,i)=>fact(i?'候选 '+i:'首选',x.name+' · '+x.reason+' · 并发 '+x.parallel)).join('')||fact('模型','未分配，可以手动模拟'))+
      (f.nodes.map(n=>fact(n.name,!n.enabled?'已停用':rights(n.grants)+' · '+(n.tools.length?
        (tools.length?n.tools.map(k=>tools.find(t=>t.id===k)?.name).join('、'):n.tools.length+' 项工具'):'无工具'))).join('')||fact('节点','未授权'))+'</dl>';
  }
  function tree(m,render){
    const children=new Map();
    for(const item of m.roster){
      const k=item.parent;
      if(!children.has(k))children.set(k,[]);
      children.get(k).push(item);
    }
    const sections=[];
    let level=[m.lead];
    while(level.length){
      const next=[];
      for(const id of level){
        const reports=children.get(id)||[];
        if(!reports.length)continue;
        sections.push('<section class="at-reports"><h3>'+esc(m.roster.find(r=>r.id===id).name)+' 的直属成员</h3>'+
          '<div>'+reports.map(render).join('')+'</div></section>');
        next.push(...reports.map(r=>r.id));
      }
      level=next;
    }
    return sections.join('')||hint('目前只有总设计师，可在团队与资源中添加成员。');
  }
  function drag(current,perform){
    let source;
    const target=e=>e.target.closest('.ag-node[data-member]');
    document.addEventListener('dragstart',e=>{
      const el=target(e),m=current();
      if(!el||!m?.custom||el.dataset.member===m.lead)return;
      source={id:el.dataset.member,m,revision:m.teamRevision};
      e.dataTransfer.setData('text/plain',source.id);e.dataTransfer.effectAllowed='move';
    });
    const clear=()=>document.querySelectorAll('.ag-node.at-over').forEach(n=>n.classList.remove('at-over'));
    document.addEventListener('dragover',e=>{
      const el=target(e);
      if(!source||!el||el.dataset.member===source.id)return;
      e.preventDefault();clear();el.classList.add('at-over');
    });
    document.addEventListener('dragend',()=>{clear();source=null;});
    document.addEventListener('drop',e=>{
      const m=current(),el=target(e);
      if(!el||!source||m!==source.m)return;
      e.preventDefault();clear();
      const {id,revision}=source,parent=el.dataset.member;
      if(id===parent)return;
      perform(m,async()=>{
        const scope=await AgentWorkflow.ensure(m.project.id);
        if(scope.generation!==m.scope?.generation)throw Error('工作区已换代，请重新核对。');
        const data=await api('/teams?'+new URLSearchParams(scope));
        if(data.revision!==revision||!data.enabled)throw Error('成员已变化，请重新核对。');
        const member=data.config.members.find(x=>x.id===id);
        member.parent=parent;
        const saved=await api('/teams',{...scope,config:data.config,action:'save',expectedRevision:revision});
        apply(m,saved);m.notice=member.name+' 已调整汇报关系，记录于团队版本 '+saved.revision+'。';
      });
    });
  }
  function fresh(tab,c){
    const id=crypto.randomUUID(),local=c.nodes[0]?.id||'';
    switch(tab){
      case 'members':return R.member('custom',c.members.find(r=>r.kind==='director').id);
      case 'accounts':return {id,provider:'',alias:''};
      case 'nodes':return R.node('新节点');
      case 'models':return {id,channel:'codex',name:'',account:c.accounts[0]?.id||'',node:local,endpoint:'',enabled:true,parallel:1};
      case 'tools':return {id,type:'skill',name:'',source:'',version:'',scope:'',roles:[],nodes:local?[local]:[],needs:['read'],enabled:false};
    }
  }
  function remove(c,tab,id){
    if(tab==='members'){
      const m=c.members.find(x=>x.id===id);
      if(m.kind==='director')throw Error('请先由候选成员接管。');
      for(const r of c.members){
        if(r.parent===id)r.parent=m.parent;
        if(r.proxy===id)r.proxy='';
      }
    }
    if(tab==='accounts'&&c.models.some(x=>x.account===id))throw Error('请先调整引用该账号的模型。');
    if(tab==='nodes'&&(c.models.some(x=>x.node===id)||c.tools.some(x=>x.nodes.includes(id))))throw Error('请先调整引用该节点的模型或工具。');
    const key=tab==='tools'?'toolIds':tab;
    if(['tools','nodes','models'].includes(tab))for(const m of c.members)m[key]=m[key].filter(x=>x!==id);
    c[tab]=c[tab].filter(x=>x.id!==id);
  }
  async function open(m,id,perform){
    const scope=await AgentWorkflow.ensure(m.project.id),query='?'+new URLSearchParams(scope);
    const data=await api('/teams'+query);
    const paired=AgentClient.hub?(await api('/nodes'+query)).items.filter(n=>n.status==='paired'):[];
    const execution=m.health?.configured?.real?await api('/execution'+query).catch(()=>null):null;
    const local=execution?.authorized?execution.resources||[]:[];
    m.scope=scope;
    const {revision}=data;
    let config=data.config||R.preset('lite'),tab='members',selected=config.members.find(r=>r.id===id)?.id||config.members[0].id;
    let dirty=false,notice='',pending=null;
    let sources=[],draft=null;
    const access=()=>tab==='budget'?config:config[tab]?.find(x=>x.id===selected);
    function choose(next,key){
      tab=next;selected=key||config[tab]?.[0]?.id;
      pending=null;notice='';draft=null;render();
    }
    const label=x=>{
      if(x.channel&&x.name){
        const node=config.nodes.find(n=>n.id===x.node),account=config.accounts.find(a=>a.id===x.account);
        return [x.name,node?.name,account?.provider,account?.alias].filter(Boolean).join(' · ');
      }
      return x.name||(x.alias?x.provider+' · '+x.alias:'未命名');
    };
    const choices=(k,exclude='')=>config[k].filter(x=>x.id!==exclude).map(x=>[x.id,label(x)+(k==='members'?' · '+x.role:'')]);
    const accountFor=s=>config.accounts.find(a=>sameAccount(a,s));
    const matches=(model,s)=>model?.channel==='opencode'&&model.node===s.nodeId&&!model.endpoint&&model.account===accountFor(s)?.id;
    function roleResource(s,name){
      const list=config.models.filter(y=>y.name===name&&matches(y,s));
      return list.find(y=>y.enabled)||list[0];
    }
    function setRoleDraft(index,name){
      const s=sources[index];
      if(name===undefined){
        const preferred=access().models.map(id=>config.models.find(y=>y.id===id)).find(y=>y?.enabled&&matches(y,s));
        name=preferred?.name||'';
      }
      const model=roleResource(s,name);
      draft={index,channel:'opencode',name,billing:model?.billing&&{...model.billing}};
    }
    function rolePicker(x){
      sources=roleSources(paired,local,config);
      if(!sources.length)return '';
      if(!draft){
        const assigned=x.models.map(id=>config.models.find(y=>y.id===id));
        const index=assigned.filter(y=>y?.enabled).map(y=>sources.findIndex(s=>matches(y,s))).find(i=>i>=0);
        setRoleDraft(index??0);
      }
      return '<section class="at-picker" aria-labelledby="at-picker-title"><h3 id="at-picker-title">OpenCode · 角色选模</h3>'+
        line('执行节点与账号','<select id="at-role-source">'+options(sources.map((s,i)=>[i,s.label]),draft.index)+'</select>')+
        row(line('搜索或手填完整模型 ID','<input type="search" id="at-role-name" placeholder="provider/model" autocomplete="off" spellcheck="false" aria-describedby="at-role-state" value="'+esc(draft.name)+'">'),
          line('节点模型目录','<select id="at-role-catalog" aria-describedby="at-role-state"></select>'))+
        '<p class="at-tip" id="at-role-state" aria-live="polite"></p><div class="at-billing"></div>'+
        hint('外部模型可能按所选账号收费。保存配置不会调用模型、扣费或开通项目授权。')+
        '<div id="at-role-grants"></div><div class="at-wrap">'+btn('role-model','设为首选')+'<small>保留其他候选，保存团队后生效</small></div></section>';
    }
    function rolePlan(){
      const x=access(),s=sources[draft.index],node=config.nodes.find(n=>n.id===s.nodeId);
      const model=roleResource(s,draft.name),account=accountFor(s),need=['read',R.maximum(x.kind).includes('network')?'network':'inference'];
      const memberNeeds=need.filter(k=>!x.grants.includes(k)),nodeNeeds=need.filter(k=>!node?.grants.includes(k));
      const link=!x.nodes.includes(s.nodeId),confirm=[];
      if(link)confirm.push((!node?'登记并':'')+'关联节点「'+s.name+'」');
      if(memberNeeds.length)confirm.push('成员补充'+rights(memberNeeds));
      if(nodeNeeds.length)confirm.push((node?'共享节点':'节点')+'补充'+rights(nodeNeeds));
      const extra=link&&node?.grants.filter(k=>!need.includes(k)&&x.grants.includes(k));
      let block='';
      if(!need.every(k=>R.maximum(x.kind).includes(k)))block='当前职责不允许联网，不能使用此入口。';
      else if(node&&!node.enabled)block='节点已停用，请先在「执行节点」中核对。';
      else if(node&&node.type!==(s.remote?'remote':'local'))block='节点类型不符，请先在「执行节点」中核对。';
      else if(extra?.length)block='关联此节点还会开放'+rights(extra)+'，请先在下方「允许的节点」中手动确认。';
      else if(model&&!model.enabled)block='此资源已停用，请先在「模型资源」中核对。';
      return {x,s,node,model,account,memberNeeds,nodeNeeds,link,confirm,block};
    }
    function updateRoleButton(){
      const button=form.querySelector('[data-team="role-model"]');
      if(!button)return;
      const {block,confirm}=rolePlan();
      button.disabled=!!block||!modelId(draft.name)||(confirm.length>0&&!form.querySelector('#at-role-consent')?.checked)||
        (draft.billing?.kind==='metered'&&!validCap(draft.billing.upperCents));
    }
    function updateBilling(){
      const box=form.querySelector('.at-billing');
      if(box)box.innerHTML=billingForm(tab==='members'?draft:access(),tab==='members'?Math.min(config.cents,access().cents):config.cents);
    }
    function refreshRole(){
      const catalog=form.querySelector('#at-role-catalog');
      if(!catalog)return;
      const {s,confirm,block}=rolePlan(),name=draft.name,listed=s.catalog.has(name);
      const filtered=[...s.catalog].filter(id=>listed||id.toLowerCase().includes(name.toLowerCase()));
      catalog.innerHTML=option('',filtered.length?'选择模型 · '+filtered.length+' 项':'无匹配，可手填',name)+
        filtered.map(id=>option(id,id,name)).join('');
      catalog.disabled=!filtered.length;
      const status=!name?'选择目录中的模型或填写完整 ID。':!modelId(name)?'请填写 provider/model，最多 512 字符，可带 #变体。':
        listed?'目录已列出，实际调用能力仍需核验。':s.catalog.has(name.split('#')[0])?'基础模型在目录中，所选变体未核验。':'目录未列出，模型未核验。';
      form.querySelector('#at-role-state').textContent=status+(s.allowed?'':' 此设备的适配器尚未获得项目授权，派工前需另行授权。');
      form.querySelector('#at-role-grants').innerHTML=block?'<p class="at-danger">'+esc(block)+'</p>':
        confirm.length?'<label class="at-tick"><input type="checkbox" id="at-role-consent">确认'+esc(confirm.join('，'))+'</label>':'';
      updateBilling();updateRoleButton();
    }
    function applyRole(){
      if(tab!=='members'||!draft)return;
      updateRoleButton();
      if(form.querySelector('[data-team="role-model"]')?.disabled!==false)return;
      const {x,s,node,account,model,memberNeeds,nodeNeeds,link}=rolePlan();
      const n=node||{...R.node(s.name),id:s.nodeId||crypto.randomUUID(),type:s.remote?'remote':'local',grants:[]};
      const a=account||{id:crypto.randomUUID(),provider:s.provider,alias:s.alias};
      const y=model||{...fresh('models',config),channel:'opencode',node:n.id,account:a.id,name:draft.name};
      if(!node)config.nodes.push(n);
      if(!account)config.accounts.push(a);
      if(!model)config.models.push(y);
      if(draft.billing&&!free(draft.name))y.billing={...draft.billing};else delete y.billing;
      n.grants.push(...nodeNeeds);x.grants.push(...memberNeeds);
      if(link)x.nodes.push(n.id);
      x.models=[y.id,...x.models.filter(id=>id!==y.id)];
      dirty=true;pending=null;draft=null;notice='已将 '+y.name+' 设为首选，保存团队后生效。';
      render();form.querySelector('#at-role-name')?.focus();
    }
    function memberForm(x){
      const lead=x.kind==='director',all=choices('members',x.id);
      const models=choices('models'),candidates=x.models.map(id=>models.find(([k])=>id===k)).filter(Boolean);
      const preset=roleList.filter(([k])=>k!=='director');
      return row(field(x,'name','昵称',50),lead?line('职责','<input value="总设计师" disabled>'):pick(x,'kind','职责',preset))+
        (x.kind==='custom'?field(x,'role','自定义职责名称',50):'')+
        rolePicker(x)+
        row(field(x,'avatar','头像 · 两字以内或表情',12,false),pick(x,'color','头像颜色',Object.entries(R.colors)))+
        '<div class="at-wrap">'+['◈','Σ','☀','✦','◎','⌘','◇','⚑'].map(sym=>btn('avatar',sym,sym)).join('')+'</div>'+
        area(x,'description','职责与交付边界')+area(x,'persona','人物设定 · 仅本项目可见，不增加权限',2000)+
        row(lead?'':pick(x,'parent','汇报给',all),pick(x,'proxy','代理人',[['','无'],...all]))+
        (lead?'':'<div class="at-wrap">'+checkbox('temporary',x.temporary,'临时成员')+checkbox('candidate',x.candidate,'接管候选')+
          (x.candidate&&!x.temporary&&data.enabled&&data.members.some(r=>r.id===x.id&&r.candidate)?btn('transfer','接管总设计师',x.id):'')+'</div>')+
        multi(x,'grants','职责授权',R.maximum(x.kind).map(k=>[k,R.rights[k]]))+
        multi(x,'nodes','允许的节点',choices('nodes'),'请先登记执行节点')+
        multi(x,'models','候选模型',models,'暂无模型。先在「资源账号」登记别名，再添加模型。')+
        (candidates.length?line('首选模型','<select data-field="preferred">'+options(candidates,x.models[0])+'</select>'):'')+
        multi(x,'toolIds','允许使用的工具',choices('tools'),'未选择工具时不挂载额外能力')+
        card('成员预算',budget(x))+
        '<div class="at-wrap">'+btn('preview','预览有效权限',x.id)+
        (data.enabled&&candidates.length?btn('probe','模拟检查首选模型',x.id):'')+'</div>'+
        '<div id="at-effective"></div>';
    }
    function content(x){
      switch(tab){
        case 'versions':return hint('导入或套用只会替换当前草稿。保存后生成新版本。导出仅保留职责、组织结构、预算和授权上限，不导出私人资料或资源。')+
          '<div class="at-wrap">'+(revision?btn('export','导出已存模板'):'')+btn('import','导入模板')+
          '<input type="file" id="at-import" accept=".json,application/json" hidden></div>'+
          (revision?card('版本记录',data.versions.map(v=>'<div class="at-version"><span>第 '+v.revision+' 版 · '+
            ({save:'配置',disable:'停用',enable:'启用',restore:'还原',transfer:'接管'})[v.action]+'<small>'+esc(fmt(v.at))+'</small></span>'+
            (v.revision===revision?'<small>当前版本</small>':btn('restore','还原并启用',String(v.revision)))+'</div>').join('')):'');
        case 'budget':return field(x,'name','团队名称')+budget(x)+
          hint('按团队与成员上限取较小值。费用为 0 时禁止付费调用。模拟不产生模型费用。真实用量尚未采样。');
        case 'members':return memberForm(x);
        case 'nodes':return row(field(x,'name','节点名称'),pick(x,'type','类型',[['local','本机'],['remote','远程']]))+
          multi(x,'grants','节点权限上限',available)+num(x,'parallel','节点最大并发',1,10000)+checkbox('enabled',x.enabled,'允许分配')+
          hint(paired.some(n=>n.id===x.id)?'已按设备编号关联 · '+x.id:'这里只登记节点限制。远端需要单独配对，登记名称不会连接设备。');
        case 'accounts':{
          const q=data.quotas.find(q=>q.account===x.id);
          const group=q&&!dirty?'组 '+q.id.slice(0,10)+' · '+q.source:'保存后按账号归组';
          return row(field(x,'provider','供应方',60),field(x,'alias','统一账号别名',60))+
            hint('同一供应方和账号请始终使用同一别名。跨节点、跨项目共用额度。此处不接受密钥、登录名或密码。')+
            card('共享额度',hint(group)+hint('已用 '+(q?.used??'未知')+' · 剩余 '+(q?.remaining??'未知')+' · 重置 '+(q?.resetAt?fmt(q.resetAt):'未知')));
        }
        case 'models':return row(pick(x,'channel','接入方式',Object.entries(R.channels)),field(x,'name','实际模型标识',x.channel==='opencode'?512:160))+
          row(pick(x,'account','资源账号',[['','请选择账号'],...choices('accounts')]),pick(x,'node','执行节点',[['','请选择节点'],...choices('nodes')]))+
          (x.channel==='opencode'?hint('填写完整 ID（provider/model，可带 #变体）。通用 OpenCode 会依次匹配成员在此节点与账号下的首个启用模型。设置首选不会自动派工，实际调用可能按账号收费。')+
            '<div class="at-billing"></div>':'')+
          field(x,'endpoint','服务地址 · 可选，仅地址，无凭据',500,false)+num(x,'parallel','资源并发',1,10000)+
          checkbox('enabled',x.enabled,'允许列入候选')+
          hint('登记后仅显示已配置。真实连接须经单独核验。切换成员首选模型不会清除会话。');
        case 'tools':return row(pick(x,'type','类型',Object.entries(R.tools)),field(x,'name','名称'))+
          row(field(x,'version','版本',50),field(x,'source','来源',280))+field(x,'scope','作用范围',240)+
          multi(x,'roles','适用职责',roleList)+multi(x,'nodes','支持节点',choices('nodes'))+multi(x,'needs','必要权限',available.filter(([id])=>id!=='inference'))+
          checkbox('enabled',x.enabled,'启用配置')+hint('配置不自动加载任何程序。停用后保留分配记录。');
      }
    }
    modal('团队与资源','<form id="ag-team" class="ag-form" novalidate></form>');
    const form=dialog.querySelector('#ag-team');
    const focus=()=>form.querySelector('[data-field]')?.focus();
    function render(){
      form.dataset.edited=String(dirty);
      const x=access(),items=config[tab],list=Array.isArray(items)?items:null;
      const actionLabel=!revision?'创建并启用':data.enabled?'保存团队':'保存并启用';
      const title=lookups[tab]||tabs[tab];
      const templates=Object.entries(R.templates).map(([k,[n,...members]])=>[k,n+' · '+members.length+' 人']);
      form.innerHTML='<div class="at-toolbar"><div><strong>'+esc(config.name)+'</strong><small>'+
        (!revision?'尚未创建':(data.enabled?'已启用':'已停用')+' · 第 '+revision+' 版')+'</small></div>'+
        '<div class="at-presets"><select aria-label="选择团队模板" id="at-template">'+options(templates,'lite')+'</select>'+btn('preset','使用模板')+'</div></div>'+
        '<nav class="at-navigation" aria-label="团队设置">'+Object.entries(tabs).map(([k,v])=>btn('tab',v,k,k===tab?'at-active':'')).join('')+'</nav>'+
        '<div class="at-area'+(list?'':' at-no-list')+'">'+
        (list?'<div class="at-menu">'+(list.map(item=>'<button type="button" data-team="select" data-key="'+item.id+'" aria-pressed="'+(item.id===selected)+'">'+
          (tab==='members'?AgentViews.avatar(item):'')+'<span>'+esc(label(item))+'<small>'+esc(item.role||R.channels[item.channel]||R.tools[item.type]||'')+'</small></span></button>').join(''))+
          btn('add','＋ 添加'+title)+(tab==='nodes'?paired.filter(n=>!list.some(x=>x.id===n.id)).map(n=>
            btn('paired','＋ 关联 '+n.name+' · '+n.id.slice(0,8),n.id)).join(''):'')+'</div>':'')+
        '<section class="at-editor">'+(!x&&list?hint('还没有'+title+'。添加后可在成员资料中分配。')+btn('add','添加'+title):
          content(x)+(list&&x.kind!=='director'?'<div class="at-bottom">'+btn('remove',x.temporary?'释放临时成员':'移除'+title,x.id,'at-danger')+'</div>':''))+
        '</section></div><div class="at-feedback"><p class="form-error" role="alert" hidden></p><p role="status">'+esc(notice)+'</p>'+
        (pending?'<div class="at-confirm">'+esc(pending.label)+btn('yes','确认')+btn('no','取消')+'</div>':'')+'</div>'+
        '<div class="dialog-actions">'+(revision?btn(data.enabled?'disable':'enable',data.enabled?'停用并回到手工分配':'启用原配置'):'')+
        cancelButton()+'<button class="ag-btn ag-primary" type="submit">'+actionLabel+'</button></div>';
      form.querySelector('.at-active')?.scrollIntoView({block:'nearest',inline:'nearest'});
      form.querySelector('.at-menu [aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
      if(tab==='members')refreshRole();
      if(tab==='models')updateBilling();
    }
    const ask=(label,work)=>{pending={label,work};render();};
    function reset(configNext){
      config=configNext;dirty=true;
      choose('members',config.members[0].id);
      form.querySelector('[role=status]').textContent='已载入草稿，检查无误后保存。';
    }
    async function freshScope(){
      const actual=await AgentWorkflow.ensure(m.project.id);
      if(actual.instance!==scope.instance||actual.generation!==scope.generation||!form.isConnected||pendingSync)throw Error('来源已经改变，请重新打开团队配置。');
    }
    async function save(action,extra={}){
      await freshScope();
      const saved=await api('/teams',{...scope,action,expectedRevision:revision,...extra});
      apply(m,saved);m.notice='已保存第 '+saved.revision+' 版。'+(saved.enabled?'团队配置已启用。':'已回到手工分配，历史版本仍可还原。');
      dialog.close();
    }

    async function action(op,key){
      const x=access();
      switch(op){
        case 'tab':return choose(key);
        case 'select':return choose(tab,key);
        case 'role-model':return applyRole();
        case 'paired':{
          const n=paired.find(x=>x.id===key);
          if(!n||tab!=='nodes'||config.nodes.some(x=>x.id===key))return;
          config.nodes.push({...R.node(n.name),id:n.id,type:'remote'});
          dirty=true;choose('nodes',n.id);return;
        }
        case 'add':{
          const item=fresh(tab,config);config[tab].push(item);dirty=true;
          choose(tab,item.id);focus();return;
        }
        case 'remove':return ask('保存后移除。下级改向原上级汇报，已有记录会保留。',()=>{
          remove(config,tab,key);dirty=true;choose(tab);
        });
        case 'yes':{
          const fn=pending?.work;pending=null;
          render();return fn?.();
        }
        case 'no':pending=null;return render();
        case 'avatar':x.avatar=key;dirty=true;return render();
        case 'preset':{
          const kind=form.querySelector('#at-template').value;
          const update=()=>reset(R.preset(kind));
          if(revision||dirty)return ask('使用「'+R.templates[kind][0]+'」覆盖当前草稿并重新生成成员身份？',update);
          return update();
        }
        case 'transfer':case 'enable':case 'disable':case 'restore':{
          const label={transfer:'确认由所选候选成员接管并交换职责？',enable:'重新启用上次保存的团队？',disable:'停用团队，回到手动模拟分配？',restore:'将第 '+key+' 版作为新配置启用？'};
          return ask(label[op]+(dirty?' 未保存的改动会舍弃。':''),()=>save(op,op==='transfer'?{member:key}:op==='restore'?{version:Number(key)}:{}));
        }
        case 'import':return form.querySelector('#at-import').click();
        case 'export':{
          await freshScope();
          const data=await api('/teams/export'+query+'&revision='+revision);
          const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
          const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='节拍-团队模板-v'+revision+'.json';a.click();
          setTimeout(()=>URL.revokeObjectURL(a.href),6000);
          form.querySelector('[role=status]').textContent='已导出第 '+revision+' 版的脱敏模板。';return;
        }
        case 'probe':{
          if(dirty)throw Error('请先保存团队，再检查实际保存的配置。');
          const result=await api('/teams/probe',{...scope,input:{member:x.id,model:x.models[0],toolIds:x.toolIds,real:false}});
          form.querySelector('[role=status]').textContent=result.message;return;
        }
        case 'preview':{
          const result=await api('/teams/preview',{...scope,config});
          const el=form.querySelector('#at-effective');
          el.innerHTML=facts(result.members.find(y=>y.id===key),result.members,config.tools);
          el.scrollIntoView({block:'nearest'});return;
        }
      }
    }
    form.onclick=e=>{
      const el=e.target.closest('[data-team]');
      if(!el||m.busy)return;
      e.preventDefault();
      form.querySelector('.form-error').hidden=true;
      perform(()=>action(el.dataset.team,el.dataset.key));
    };
    form.onchange=e=>{
      if(e.target.id!=='at-import')return;
      const file=e.target.files[0];if(!file)return;
      e.target.value='';
      perform(async()=>{
        if(file.size>450000)throw Error('模板文件过大。');
        let template;
        try{template=JSON.parse(await file.text());}catch{throw Error('无法解析模板，请检查 JSON 格式。');}
        const data=await api('/teams/import',{...scope,template});
        if(dirty||revision)return ask('将模板作为新草稿，替换当前配置？',()=>reset(data.config));
        reset(data.config);
      });
    };
    form.onkeydown=e=>{
      if(e.key==='Enter'&&e.target.closest('.at-picker')&&e.target.tagName==='INPUT'&&!e.isComposing)e.preventDefault();
    };
    form.oninput=e=>{
      const el=e.target,k=el.dataset.field,x=access();
      if(!x)return;
      const picker=el.closest('.at-picker'),billing=el.dataset.billing;
      if(!picker&&!billing&&!k)return;
      pending=null;form.querySelector('.at-confirm')?.remove();
      if(picker&&!billing){
        if(el.id==='at-role-consent')return updateRoleButton();
        if(el.id==='at-role-source')setRoleDraft(Number(el.value));
        else setRoleDraft(draft.index,el.value);
        if(el.id!=='at-role-name')form.querySelector('#at-role-name').value=draft.name;
        return refreshRole();
      }
      if(billing){
        const target=picker?draft:x;
        if(billing==='kind'){
          if(el.value)target.billing={kind:el.value};else delete target.billing;
          updateBilling();
          form.querySelector('[data-billing="kind"]')?.focus({preventScroll:true});
        }else target.billing.upperCents=el.value===''?null:Number(el.value);
        if(picker)return updateRoleButton();
      }
      dirty=true;pending=null;form.dataset.edited='true';
      form.querySelector('#at-effective')?.replaceChildren();
      form.querySelector('.form-error').hidden=true;
      form.querySelector('[role=status]').textContent='有未保存的改动';
      if(billing)return;
      if(tab==='models'&&['name','channel','account','node','endpoint'].includes(k)&&x[k]!==el.value)delete x.billing;
      if((tab==='accounts'&&['provider','alias'].includes(k)||tab==='nodes'&&k==='type')&&x[k]!==el.value){
        for(const model of config.models)if(model[tab==='accounts'?'account':'node']===x.id)delete model.billing;
      }
      if(k==='preferred')x.models=[el.value,...x.models.filter(v=>v!==el.value)];
      else if(k==='kind'){
        const y=R.member(el.value);
        Object.assign(x,{kind:y.kind,role:y.role,description:y.description,grants:x.grants.filter(r=>R.maximum(y.kind).includes(r)),toolIds:[]});
        if(x.name==='成员')x.name=y.name;
      }else if(Array.isArray(x[k]))x[k]=el.checked?[...x[k],el.value]:x[k].filter(id=>id!==el.value);
      else x[k]=el.type==='checkbox'?el.checked:el.type==='number'?el.value===''?null:Number(el.value):el.value;
      if(k==='temporary'&&x.temporary)x.candidate=false;
      if(k==='candidate'&&x.candidate)x.temporary=false;
      if(tab==='models')updateBilling();
      if(tab==='members'&&['grants','nodes','cents'].includes(k))refreshRole();
      if(['models','kind','candidate','temporary','preferred','channel'].includes(k)){
        const top=form.querySelector('.at-editor').scrollTop;
        if(['models','kind','preferred'].includes(k))draft=null;
        render();form.querySelector('.at-editor').scrollTop=top;
        form.querySelector('[data-field="'+k+'"]'+(k==='models'?'[value="'+el.value+'"]':''))?.focus({preventScroll:true});
      }
    };
    form.onsubmit=e=>{
      e.preventDefault();
      if(pending)return;
      perform(()=>save('save',{config}));
    };
    if(id==='new'&&data.enabled)await action('add');
    else render();
  }
  return Object.freeze({open,apply,tree,drag,facts});
})();
