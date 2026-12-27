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
  const codexAdapter=a=>a.channel==='codex'&&a.model==='@role'&&a.terms==='subscription';
  const modelId=id=>typeof id==='string'&&id.length<=512&&id.trim()===id&&!id.includes('..')&&
    /^[A-Za-z0-9][A-Za-z0-9_.+-]*\/[\p{L}\p{N}_.+:@~ -]+(?:\/[\p{L}\p{N}_.+:@~ -]+)*(?:#[A-Za-z0-9_.+:@-]+)?$/u.test(id)&&
    id.split(/[/#]/).every(x=>x.trim()===x&&x!=='.');
  const validId=(s,id)=>s.channel==='codex'?typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/.test(id)&&!id.includes('..'):modelId(id);
  const free=id=>/^opencode\/(?:[a-z0-9._-]+-free|big-pickle)$/i.test(id.split('#')[0]);
  const price=model=>model.billing?.kind==='metered'?'按量 · 上限 '+(model.billing.upperCents??'待填')+' 美分':
    model.billing?.kind==='included'?'账号已含':free(model.name)?'免费':'费用未核对';
  const billingOptions=[['','未核对'],['included','确认当前账号已包含此模型，无额外费用'],['metered','已核实供应商强制限制单次费用']];
  const validCap=n=>Number.isInteger(n)&&n>=1&&n<=1000000000;
  function billingForm(model,limit){
    if(model?.channel!=='opencode'||!modelId(model.name))return '';
    if(free(model.name)&&!model.billing)return hint('OpenCode 免费模型，无需填写计费声明。');
    const b=model.billing;
    return row(line('账号计费','<select data-billing="kind">'+options(billingOptions,b?.kind||'')+'</select>'),
      b?.kind==='metered'?line('供应商单次硬上限（美分）','<input data-billing="upperCents" type="number" step="1" min="1" max="1000000000" required value="'+esc(b.upperCents??'')+'">'):'')+
      hint((b?.kind==='metered'?'请填写供应商强制执行的单次上限，不能填估算值。还受团队和成员费用上限约束，当前上限 '+limit+' 美分。':
        b?.kind==='included'?'请先核实该账号的套餐与额度。':'未核对也可保存，实际派工仍需核对费用。')+' 计费声明由使用此资源的成员共享。');
  }
  // Read only the advertised model directory. Editing the team never probes a device.
  function roleSources(paired,local,config,authorized){
    const result=[];
    function add(node,adapter,quota,catalog,device){
      if(!quota?.provider||!quota.alias)return;
      const channel=device?'opencode':adapter.channel;
      let source=result.find(s=>s.channel===channel&&s.nodeId===node?.id&&sameAccount(s,quota));
      if(!source){
        const name=node?.name||'本机';
        source={channel,nodeId:node?.id,name,remote:!!device,provider:quota.provider,alias:quota.alias,catalog:new Set(),
          label:(device?'远程 ':'')+name+' · '+quota.alias+'（'+quota.provider+'）'+(node?' · '+node.id.slice(0,8):'')+(device&&!device.live?' · 离线':''),
          localOnly:!device&&channel==='opencode'&&adapter.localOnly===true,installed:false,allowed:!device&&authorized===true};
        result.push(source);
      }
      if(!device&&adapter.localOnly!==true)source.localOnly=false;
      if(!device&&!Array.isArray(adapter.check?.catalog)&&Array.isArray(adapter.catalog))source.installed=true;
      if(device?.access?.active&&device.access.policy?.adapters?.includes(adapter.id))source.allowed=true;
      if(Array.isArray(catalog))for(const id of catalog)if(validId(source,id))source.catalog.add(id);
    }
    for(const device of paired)for(const a of device.capabilities?.adapters||[]){
      if(roleAdapter(a))add(device,a,a.quota,a.catalog,device);
    }
    const nodes=config.nodes.filter(n=>n.type==='local');
    for(const a of local)if(roleAdapter(a)||codexAdapter(a))for(const node of nodes.length?nodes:[null]){
      add(node,a,{provider:a.provider,alias:a.account},a.check?.catalog??a.catalog);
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
    const local=execution?.authorized||execution?.spaces===true?execution.resources||[]:[];
    const workspaceHelp='请在任务的「本机 CLI」先启用本项目工作区。';
    const sourceHelp=s=>s.allowed?'':s.remote?' 此设备的适配器尚未获得项目授权，派工前需另行授权。':' '+workspaceHelp;
    m.scope=scope;
    const {revision}=data;
    let config=data.config||R.preset('lite'),tab='members',selected=config.members.find(r=>r.id===id)?.id||config.members[0].id;
    let dirty=false,notice='',pending=null;
    let sources=[],draft=null,directory=null;
    const access=()=>tab==='budget'?config:config[tab]?.find(x=>x.id===selected);
    function choose(next,key){
      tab=next;selected=key||config[tab]?.[0]?.id;
      pending=null;notice='';draft=null;directory=null;render();
    }
    const label=x=>{
      if(x.channel&&x.name){
        const node=config.nodes.find(n=>n.id===x.node),account=config.accounts.find(a=>a.id===x.account);
        return [x.name,node?.type==='remote'?node.name+' '+node.id.slice(0,8):node?.name,account?.provider,account?.alias].filter(Boolean).join(' · ');
      }
      return x.name||(x.alias?x.provider+' · '+x.alias:'未命名');
    };
    const choices=(k,exclude='')=>config[k].filter(x=>x.id!==exclude).map(x=>[x.id,label(x)+(k==='members'?' · '+x.role:'')]);
    const accountFor=s=>config.accounts.find(a=>sameAccount(a,s));
    const matches=(model,s)=>model?.channel===s.channel&&model.node===s.nodeId&&!model.endpoint&&model.account===accountFor(s)?.id;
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
      draft={index,channel:s.channel,name,billing:model?.billing&&{...model.billing}};
    }
    function rolePicker(x){
      if(!sources.length)return '';
      if(!draft){
        const assigned=x.models.map(id=>config.models.find(y=>y.id===id));
        const index=assigned.filter(y=>y?.enabled).map(y=>sources.findIndex(s=>matches(y,s))).find(i=>i>=0);
        setRoleDraft(index??0);
      }
      return '<section class="at-picker" aria-labelledby="at-picker-title"><div class="at-version"><h3 id="at-picker-title">角色选模</h3>'+
        btn('catalog','浏览目录并多选')+'</div>'+
        line('模型通道、工作端与账号','<select id="at-role-source">'+options(sourceOptions(),draft.index)+'</select>')+
        row(line('搜索或手填完整模型 ID','<input type="search" id="at-role-name" placeholder="provider/model" autocomplete="off" spellcheck="false" aria-describedby="at-role-state" value="'+esc(draft.name)+'">'),
          line('节点模型目录','<select id="at-role-catalog" aria-describedby="at-role-state"></select>'))+
        '<p class="at-tip" id="at-role-state" aria-live="polite"></p><div class="at-billing"></div>'+
        '<p class="at-tip" id="at-role-cost"></p>'+
        '<div id="at-role-grants"></div><div class="at-wrap">'+btn('role-model','设为首选')+'<small>保留其他候选，保存团队后生效</small></div></section>';
    }
    function rolePlan(s=sources[draft.index],model=roleResource(s,draft.name)){
      const x=access(),node=config.nodes.find(n=>n.id===s.nodeId),account=accountFor(s);
      const need=s.localOnly?['read']:['read',s.channel==='codex'||R.maximum(x.kind).includes('network')?'network':'inference'];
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
      const {s,block,confirm}=rolePlan();
      button.disabled=!!block||!validId(s,draft.name)||(confirm.length>0&&!form.querySelector('#at-role-consent')?.checked)||
        (draft.billing?.kind==='metered'&&!validCap(draft.billing.upperCents));
    }
    function updateBilling(){
      const box=form.querySelector('.at-billing');
      if(!box)return;
      const model=tab==='members'?draft:access();
      const source=tab==='members'?sources[draft.index]:sources.find(s=>matches(model,s));
      box.innerHTML=source?.localOnly&&model.billing?.kind!=='metered'?
        hint('本机 Ollama 仅使用工作端的回环服务，无需额外计费确认。'):
        billingForm(model,tab==='members'?Math.min(config.cents,access().cents):config.cents);
    }
    function refreshRole(){
      const catalog=form.querySelector('#at-role-catalog');
      if(!catalog)return;
      const {s,confirm,block}=rolePlan(),name=draft.name,listed=s.catalog.has(name);
      const filtered=[...s.catalog].filter(id=>listed||id.toLowerCase().includes(name.toLowerCase()));
      catalog.innerHTML=option('',filtered.length?'选择模型 · '+filtered.length+' 项':'无匹配，可手填',name)+
        filtered.map(id=>option(id,id,name)).join('');
      catalog.disabled=!filtered.length;
      const codex=s.channel==='codex';
      form.querySelector('#at-role-name').placeholder=codex?'例如 gpt-6.1-sol':'provider/model';
      const status=!name?(s.catalog.size?'选择目录中的模型或填写完整 ID。':emptyDirectory(s)):
        !validId(s,name)?(codex?'请填写不带供应方前缀的 Codex 模型 ID。':'请填写 provider/model，最多 512 字符，可带 #变体。'):
        listed?(s.installed?'本机目录已列出，尚未探测。':'目录已列出，实际调用能力仍需核验。'):s.catalog.has(name.split('#')[0])?'基础模型在目录中，所选变体未核验。':'目录未列出，模型未核验。';
      form.querySelector('#at-role-state').textContent=status+sourceHelp(s);
      form.querySelector('#at-role-cost').textContent=(codex?codexHelp:s.localOnly?'':'外部模型可能按所选账号收费。')+'保存配置不会调用模型、扣费或开通项目授权。';
      form.querySelector('#at-role-grants').innerHTML=block?'<p class="at-danger">'+esc(block)+'</p>':
        confirm.length?'<label class="at-tick"><input type="checkbox" id="at-role-consent">确认'+esc(confirm.join('，'))+'</label>':'';
      updateBilling();updateRoleButton();
    }
    function registerSource({s,node,account,x,memberNeeds,nodeNeeds,link}){
      const n=node||{...R.node(s.name),id:s.nodeId||crypto.randomUUID(),type:s.remote?'remote':'local',grants:[]};
      const a=account||{id:crypto.randomUUID(),provider:s.provider,alias:s.alias};
      if(!node)config.nodes.push(n);
      if(!account)config.accounts.push(a);
      if(x){
        n.grants.push(...nodeNeeds);x.grants.push(...memberNeeds);
        if(link)x.nodes.push(n.id);
      }
      return {channel:s.channel,node:n.id,account:a.id};
    }
    function registerModel(source,name){
      const model={...fresh('models',config),...source,name};
      config.models.push(model);return model;
    }
    function applyRole(){
      if(tab!=='members'||!draft)return;
      updateRoleButton();
      if(form.querySelector('[data-team="role-model"]')?.disabled!==false)return;
      const plan=rolePlan(),{x,model}=plan,source=registerSource(plan);
      const y=model||registerModel(source,draft.name);
      if(draft.billing)y.billing={...draft.billing};
      else if(plan.s.localOnly&&plan.s.catalog.has(draft.name))y.billing={kind:'included'};
      else delete y.billing;
      x.models=[y.id,...x.models.filter(id=>id!==y.id)];
      dirty=true;pending=null;draft=null;notice='已将 '+y.name+' 设为首选，保存团队后生效。';
      render();form.querySelector('#at-role-name')?.focus();
    }
    const codexHelp='Codex 使用本机账号的订阅额度。仅取该工作端与账号下排在最前的已启用 Codex 模型，不自动切换。';
    const emptyDirectory=s=>s.channel==='codex'?'尚无 Codex 目录。请在「本机 CLI」授权后核对程序和账号模型，重新探测后再打开团队设置。':
      '工作端还没有可用目录。可手填完整 ID，派工前请在工作端探测 OpenCode。';
    const sourceOptions=()=>sources.map((s,i)=>[i,R.channels[s.channel]+' · '+(s.localOnly?'本机 Ollama · ':'')+s.label+' · '+s.catalog.size+' 个模型'+(s.installed?' · 待探测':'')]);
    const directorySize=24;
    function directoryIntro(){
      if(!sources.length)return hint('暂无已接入的模型目录。'+(execution?.spaces&&!execution.authorized?workspaceHelp:'请先在本机授权并探测，或配对支持角色选模的工作端。')+'也可以手动登记模型。');
      return '<section class="at-picker"><h3>工作端模型目录</h3>'+
        hint('同一工作端和账号只需接入一次。可一次登记多个模型，再为各个成员分别选择和排序。')+
        line('模型通道、工作端与账号','<select id="at-model-source">'+options(sourceOptions(),Math.max(0,sources.findIndex(s=>matches(access(),s))))+'</select>')+
        '<div class="at-wrap">'+btn('catalog','浏览目录并多选')+'</div></section>';
    }
    function openDirectory(index){
      const s=sources[index],member=tab==='members'?access():null;
      if(!s||(!member&&tab!=='models'))return;
      const resources=new Map(),assigned=new Set(member?.models);
      for(const model of config.models){
        if(matches(model,s)&&!resources.get(model.name)?.enabled)resources.set(model.name,model);
      }
      const entries=Array.from(s.catalog,(name,i)=>{
        const model=resources.get(name);
        const state=!model?'':!model.enabled?'已停用':!member?'已登记':assigned.has(model.id)?'已在候选':'';
        return {name,i,model,state};
      });
      directory={index,entries,picked:new Set(),query:'',page:0,only:false};
      pending=null;notice='';render();
      form.querySelector('#at-catalog-search')?.focus({preventScroll:true});
    }
    function directoryPlan(){
      const s=sources[directory.index];
      if(tab==='members')return rolePlan(s,null);
      const node=config.nodes.find(n=>n.id===s.nodeId);
      const block=node&&(!node.enabled||node.type!==(s.remote?'remote':'local'))?'请先在「执行节点」中核对节点状态和类型。':'';
      return {s,node,account:accountFor(s),block,confirm:[]};
    }
    function directoryView(){
      const {s,x}=directoryPlan();
      return '<section class="at-picker at-directory" aria-labelledby="at-directory-title">'+
        '<h3 id="at-directory-title">'+esc(R.channels[s.channel])+' · '+(x?esc(x.name)+' 的候选模型':'共享模型资源')+'</h3>'+
        line('模型通道、工作端与账号','<select id="at-catalog-source">'+options(sourceOptions(),directory.index)+'</select>')+
        hint((x?'按勾选顺序追加，其他成员的配置保持不变。':'登记后全团队可复用，不会自动分配给成员或开启节点权限。')+
          (sources.length>1?'添加或清空后可切换工作端。':'')+sourceHelp(s))+
        '<div class="at-search">'+line('搜索目录','<input id="at-catalog-search" type="search" autocomplete="off" spellcheck="false" placeholder="搜索供应方或模型 ID" value="'+esc(directory.query)+'">')+
        '<label class="at-tick"><input type="checkbox" id="at-catalog-only" '+(directory.only?'checked':'')+'>仅看已选</label></div>'+
        '<div id="at-catalog-list" role="group" aria-label="可多选的模型"></div>'+
        '<div class="at-wrap"><span id="at-catalog-info" aria-live="polite"></span>'+btn('catalog-prev','上一页')+btn('catalog-next','下一页')+'</div>'+
        hint(s.channel==='codex'?codexHelp:s.localOnly?'本机 Ollama 仅使用回环服务，无需额外计费确认。已安装目录供配置参考，实际调用前仍需核验。':
          '目录只说明工作端列出了这些模型。新增的非免费模型需要逐项核对费用，登记不会发起调用。')+'</section>';
    }
    function directoryFooter(){
      const {x,block,confirm}=directoryPlan();
      return '<div class="at-directory at-catalog-footer">'+
        (block?'<p class="at-danger">'+esc(block)+'</p>':confirm.length?'<label class="at-tick"><input type="checkbox" id="at-catalog-consent">确认'+esc(confirm.join('，'))+'</label>':'')+
        '<label class="at-tick" id="at-catalog-paid" hidden><input type="checkbox">已核对所选按量计费模型的单次费用上限，允许加入候选</label>'+
        '<div class="at-wrap"><span id="at-catalog-count" aria-live="polite"></span>'+btn('catalog-clear','清空已选')+
        btn('catalog-close','返回')+btn('catalog-add',x?'加入候选':'登记到模型资源','','ag-primary')+'</div></div>';
    }
    function directoryButtons(){
      const {picked,entries}=directory,{x,block,confirm}=directoryPlan();
      const paid=x&&Array.from(picked).some(i=>entries[i].model?.billing?.kind==='metered');
      const warning=form.querySelector('#at-catalog-paid');
      warning.hidden=!paid;
      form.querySelector('#at-catalog-count').textContent='已选 '+picked.size+' 项';
      form.querySelector('#at-catalog-source').disabled=!!picked.size;
      form.querySelector('[data-team=catalog-clear]').disabled=!picked.size;
      const submit=form.querySelector('[data-team=catalog-add]');
      submit.disabled=!picked.size||!!block||!!(confirm.length&&!form.querySelector('#at-catalog-consent')?.checked)||
        !!(paid&&!warning.querySelector('input').checked);
      return !submit.disabled;
    }
    function directoryRows(){
      const {query,entries,picked,only}=directory,s=sources[directory.index];
      const words=query.trim().toLowerCase().split(/\s+/);
      const rows=(only?Array.from(picked,i=>entries[i]):entries).filter(r=>words.every(w=>r.name.toLowerCase().includes(w)));
      const pages=Math.max(1,Math.ceil(rows.length/directorySize));
      directory.page=Math.min(pages-1,Math.max(0,directory.page));
      const start=directory.page*directorySize,list=form.querySelector('#at-catalog-list');
      list.innerHTML=rows.slice(start,start+directorySize).map(({name,i,model,state})=>
        '<label class="at-tick"><input type="checkbox" data-catalog-index="'+i+'" '+(picked.has(i)?'checked ':'')+(state?'disabled':'')+'>'+
        '<span>'+esc(name)+'</span><small>'+esc([state||(model?'已登记':''),s.channel==='codex'?'账号订阅':s.localOnly&&!model?.billing?'本机 Ollama':price(model||{name})].filter(Boolean).join(' · '))+'</small></label>').join('')||
        hint(!entries.length?emptyDirectory(s):only&&!picked.size?'还没有选中模型。':'没有匹配的模型，请修改搜索条件。');
      list.scrollTop=0;
      form.querySelector('#at-catalog-info').textContent=rows.length+' 项'+(pages>1?' · 第 '+(directory.page+1)+' / '+pages+' 页':'');
      for(const [key,disable] of [['prev',!start],['next',directory.page+1>=pages]]){
        const button=form.querySelector('[data-team=catalog-'+key+']');button.hidden=pages===1;button.disabled=disable;
      }
      directoryButtons();
    }
    function addDirectory(){
      if(!directory||!directoryButtons())return;
      const plan=directoryPlan(),rows=Array.from(directory.picked,i=>directory.entries[i]);
      if(rows.some(row=>!row||row.state||!plan.s.catalog.has(row.name)))throw Error('模型选择已变化，请重新打开目录。');
      const source=registerSource(plan);
      const ids=rows.map(({name,model})=>{
        const item=model||registerModel(source,name);
        if(plan.s.localOnly&&!item.billing)item.billing={kind:'included'};
        return item.id;
      });
      if(plan.x)plan.x.models.push(...ids);
      dirty=true;
      choose(tab,plan.x?.id||ids[0]);
      form.querySelector('[role=status]').textContent='已'+(plan.x?'加入候选':'登记')+' '+ids.length+' 个模型，保存团队后生效。';
      form.querySelector(plan.x?'#at-priority':'[data-field=name]')?.focus();
    }
    function priority(x,candidates){
      const byId=new Map(config.models.map(model=>[model.id,model]));
      const move=(id,i,up)=>'<button type="button" class="ag-btn" data-team="rank-'+(up?'up':'down')+'" data-key="'+esc(id)+
        '" aria-label="'+(up?'上移':'下移')+'第 '+(i+1)+' 个候选" '+((up?i===0:i===candidates.length-1)?'disabled':'')+'>'+(up?'↑':'↓')+'</button>';
      const order=candidates.map(([id,text],i)=>{
        const model=byId.get(id),source=sources.find(s=>matches(model,s));
        const detail=!model.enabled?'已停用':!source&&model.channel!=='opencode'?R.channels[model.channel]:
          [model.channel==='codex'?'Codex CLI · 账号订阅':source?.localOnly?'本机 Ollama':price(model),
           source?.catalog.has(model.name)?source.installed?'待探测':'目录已列出':'未核验'].join(' · ');
        return '<li><strong>'+(i+1)+'</strong><span>'+esc(text)+'<small>'+esc(detail)+'</small></span>'+
          move(id,i,true)+move(id,i,false)+'</li>';
      }).join('');
      return '<section id="at-priority" class="at-unit" tabindex="-1"><h3>候选优先级</h3>'+
        (order?'<ol class="at-order">'+order+'</ol>'+line('首选模型','<select data-field="preferred">'+options(candidates,x.models[0])+'</select>'):
          hint('还没有候选模型。可从目录多选，或在下方分配已登记的模型。'))+
        (x.fallback||sources.some(s=>s.channel==='opencode')||candidates.some(([id])=>byId.get(id).channel==='opencode')?
          checkbox('fallback',x.fallback===true,'OpenCode 在线模型额度不足时允许自动切换')+
          hint('默认关闭。仅在明确额度不足时，按优先级选择同工作端、同通道中使用独立额度的免费或账号已含模型。共享额度、按量计费和未核验项会跳过，不会重跑已提交的任务。Codex 和本机 Ollama 不自动切换。'):'')+'</section>';
    }
    function memberForm(x){
      const lead=x.kind==='director',all=choices('members',x.id);
      const models=choices('models'),byId=new Map(models),candidates=x.models.filter(id=>byId.has(id)).map(id=>[id,byId.get(id)]);
      const preset=roleList.filter(([k])=>k!=='director');
      return row(field(x,'name','昵称',50),lead?line('职责','<input value="总设计师" disabled>'):pick(x,'kind','职责',preset))+
        (x.kind==='custom'?field(x,'role','自定义职责名称',50):'')+
        rolePicker(x)+priority(x,candidates)+
        row(field(x,'avatar','头像 · 两字以内或表情',12,false),pick(x,'color','头像颜色',Object.entries(R.colors)))+
        '<div class="at-wrap">'+['◈','Σ','☀','✦','◎','⌘','◇','⚑'].map(sym=>btn('avatar',sym,sym)).join('')+'</div>'+
        area(x,'description','职责与交付边界')+area(x,'persona','人物设定 · 仅本项目可见，不增加权限',2000)+
        row(lead?'':pick(x,'parent','汇报给',all),pick(x,'proxy','代理人',[['','无'],...all]))+
        (lead?'':'<div class="at-wrap">'+checkbox('temporary',x.temporary,'临时成员')+checkbox('candidate',x.candidate,'接管候选')+
          (x.candidate&&!x.temporary&&data.enabled&&data.members.some(r=>r.id===x.id&&r.candidate)?btn('transfer','接管总设计师',x.id):'')+'</div>')+
        multi(x,'grants','职责授权',R.maximum(x.kind).map(k=>[k,R.rights[k]]))+
        multi(x,'nodes','允许的节点',choices('nodes'),'请先登记执行节点')+
        multi(x,'models','从共享资源增减候选模型',models,'暂无可选项，可先到「模型资源」登记模型。')+
        multi(x,'toolIds','允许使用的工具与技能',choices('tools'),'未选择工具时不挂载额外能力')+
        card('成员预算',budget(x))+
        '<div class="at-wrap">'+btn('preview','预览有效权限',x.id)+
        (data.enabled&&candidates.length?btn('probe','模拟检查首选模型',x.id):'')+'</div>'+
        '<div id="at-effective"></div>';
    }
    function defaultsPanel(){
      const d=data.defaults;
      if(!d)return '';
      const name=AgentClient.hub?'当前服务器':'这台电脑';
      const control=(action,text,enabled)=>'<button type="button" class="ag-btn" data-team="default-'+action+'" '+(enabled?'':'disabled')+'>'+text+'</button>';
      return card('新项目默认团队 · '+name,
        hint(d.enabled?'当前默认「'+d.name+'」 · 第 '+d.revision+' 版':'尚未设置默认团队。')+
        hint('仅在同一主控复用角色、账号别名、工具配置和模型选择。不会复制会话、人物设定、密钥或项目授权，派工前仍需核对权限。')+
        '<div class="at-wrap">'+control('set','设为新项目默认',!!revision&&data.enabled&&!dirty)+
        control('apply','应用全局默认',d.enabled&&!dirty)+control('clear','取消默认',d.enabled)+'</div>'+
        (dirty?hint('请先保存或放弃当前草稿，再设置或应用默认团队。'):!revision||!data.enabled?hint('先保存并启用团队，即可设为新项目默认。'):''));
    }
    function defaultAction(action){
      const d=data.defaults;
      if(!d||tab!=='versions'||(action==='set'?!revision||!data.enabled:!d.enabled)||(dirty&&action!=='clear'))return;
      const prompts={
        set:'将已保存的团队「'+config.name+'」设为此主控的新项目默认'+(d.enabled?'，替换原默认团队':'')+'？已有项目不变。',
        clear:'取消此主控的新项目默认？已建立的项目和团队不受影响。',
        apply:'将「'+d.name+'」应用到本项目并创建新的团队版本？'+(revision?'将替换当前团队配置，优先保留同职责的已有成员身份。':'')+'项目权限仍需单独授权。'
      };
      return ask(prompts[action],async()=>{
        await freshScope();
        const saved=await api('/teams/defaults',{...scope,action,expectedRevision:revision,expectedDefault:d.revision});
        if(action==='apply'){
          apply(m,saved);m.notice='已应用默认团队，当前为第 '+saved.revision+' 版。请核对成员和项目授权。';dialog.close();return;
        }
        data.defaults=saved.defaults;
        notice=action==='set'?'已设为新项目默认，已有项目不变。':'已取消默认，已有项目不变。';render();
      });
    }
    function content(x){
      switch(tab){
        case 'versions':return defaultsPanel()+hint('导入或套用只会替换当前草稿。保存后生成新版本。导出仅保留职责、组织结构、预算和授权上限，不导出私人资料或资源。')+
          '<div class="at-wrap">'+(revision?btn('export','导出已存模板'):'')+btn('import','导入模板')+
          '<input type="file" id="at-import" accept=".json,application/json" hidden></div>'+
          (revision?card('版本记录',data.versions.map(v=>'<div class="at-version"><span>第 '+v.revision+' 版 · '+
            (({save:'配置',disable:'停用',enable:'启用',restore:'还原',transfer:'接管',apply:'应用默认',default:'默认团队'})[v.action]||'配置')+'<small>'+esc(fmt(v.at))+'</small></span>'+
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
          (x.channel==='opencode'?hint('填写完整 ID（provider/model，可带 #变体）。同一 OpenCode 通道可登记多个模型，每个角色独立排列候选顺序。保存不会派工，实际调用可能按账号收费。')+
            '<div class="at-billing"></div>':x.channel==='codex'&&sources.some(s=>s.channel==='codex')?hint(codexHelp):'')+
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
      if(!directory&&(tab==='members'||tab==='models'))sources=roleSources(paired,local,config,execution?.authorized);
      const intro=tab==='models'?directoryIntro():tab==='tools'?hint('MCP、技能与专用程序为成员提供额外工具能力。OpenCode 等模型通道请在「模型资源」中接入，同一通道可以供多个角色选用不同模型。')+
        '<div class="at-wrap">'+btn('model-tab','前往模型资源')+'</div>':'';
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
        '<section class="at-editor">'+(directory?directoryView():intro+(!x&&list?hint('还没有'+title+'。添加后可在成员资料中分配。')+btn('add','添加'+title):
          content(x)+(list&&x.kind!=='director'?'<div class="at-bottom">'+btn('remove',x.temporary?'释放临时成员':'移除'+title,x.id,'at-danger')+'</div>':'')))+
        '</section></div><div class="at-feedback"><p class="form-error" role="alert" hidden></p><p role="status">'+esc(notice)+'</p>'+
        (pending?'<div class="at-confirm">'+esc(pending.label)+btn('yes','确认')+btn('no','取消')+'</div>':'')+'</div>'+
        (directory?directoryFooter():'<div class="dialog-actions">'+(revision?btn(data.enabled?'disable':'enable',data.enabled?'停用并回到手工分配':'启用原配置'):'')+
        cancelButton()+'<button class="ag-btn ag-primary" type="submit">'+actionLabel+'</button></div>');
      form.querySelector('.at-active')?.scrollIntoView({block:'nearest',inline:'nearest'});
      form.querySelector('.at-menu [aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
      if(directory)directoryRows();
      else if(tab==='members')refreshRole();
      else if(tab==='models')updateBilling();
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
        case 'model-tab':return choose('models');
        case 'select':return choose(tab,key);
        case 'role-model':return applyRole();
        case 'catalog':return openDirectory(tab==='members'?draft.index:Number(form.querySelector('#at-model-source').value));
        case 'catalog-close':
          directory=null;render();form.querySelector('[data-team=catalog]')?.focus();return;
        case 'catalog-add':return addDirectory();
        case 'catalog-clear':
          directory.picked.clear();directory.only=false;
          form.querySelector('#at-catalog-only').checked=false;
          form.querySelector('#at-catalog-paid input').checked=false;
          return directoryRows();
        case 'catalog-prev':case 'catalog-next':
          directory.page+=op==='catalog-prev'?-1:1;return directoryRows();
        case 'default-set':case 'default-clear':case 'default-apply':return defaultAction(op.slice(8));
        case 'rank-up':case 'rank-down':{
          const i=x.models.indexOf(key),j=i+(op==='rank-up'?-1:1);
          if(i<0||j<0||j>=x.models.length)return;
          [x.models[i],x.models[j]]=[x.models[j],x.models[i]];
          dirty=true;draft=null;pending=null;notice='已调整候选顺序，保存团队后生效。';
          const top=form.querySelector('.at-editor').scrollTop;
          render();form.querySelector('.at-editor').scrollTop=top;
          const row=form.querySelectorAll('.at-order li')[j];
          (row.querySelector('[data-team="'+op+'"]:enabled')||row.querySelector('button:enabled'))?.focus();
          return;
        }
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
      if(directory&&el.closest('.at-directory')){
        if(el.id==='at-catalog-source')return openDirectory(Number(el.value));
        if(el.id==='at-catalog-search'||el.id==='at-catalog-only'){
          if(el.id==='at-catalog-search')directory.query=el.value;
          else directory.only=el.checked;
          directory.page=0;return directoryRows();
        }
        if(el.hasAttribute('data-catalog-index')){
          const index=Number(el.dataset.catalogIndex),entry=directory.entries[index];
          if(!entry||entry.state)return;
          if(el.checked)directory.picked.add(index);else directory.picked.delete(index);
          form.querySelector('#at-catalog-paid input').checked=false;
          if(directory.only)return directoryRows();
        }
        return directoryButtons();
      }
      if(!x)return;
      const picker=tab==='members'&&el.closest('.at-picker'),billing=el.dataset.billing;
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
      if(tab==='models'){
        if(!x.billing&&sources.some(s=>s.localOnly&&s.catalog.has(x.name)&&matches(x,s)))x.billing={kind:'included'};
        updateBilling();
      }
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
      if(pending||directory)return;
      const invalid=config.models.find(model=>model.billing?.kind==='metered'&&!validCap(model.billing.upperCents));
      if(invalid){
        choose('models',invalid.id);
        const error=form.querySelector('.form-error');error.hidden=false;error.textContent='请填写供应商强制执行的单次上限（正整数美分），或改为未核对。';
        form.querySelector('[data-billing=upperCents]')?.focus();return;
      }
      perform(()=>save('save',{config}));
    };
    if(id==='new'&&data.enabled)await action('add');
    else render();
  }
  return Object.freeze({open,apply,tree,drag,facts});
})();
