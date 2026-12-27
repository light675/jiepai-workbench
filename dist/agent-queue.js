'use strict';
const AgentQueue=(()=>{
  const api=AgentClient.request;
  const label={proposed:'等待审批',queued:'排队',claimable:'可领取',waiting:'等前置',running:'执行中',held:'暂停派发',paused:'已暂停',
    decision:'等待决策',handover:'停止中',review:'待验收',interrupted:'中断待核对',failed:'失败',cancelled:'已取消',outdated:'待复核',
    rejected:'已驳回',progress:'已采纳进度',conflict:'回写冲突',complete:'已验收'};
  const ended=['complete','progress','conflict','rejected','failed','cancelled','outdated'];
  const methods={smart:'智能分配',assign:'指定成员',claim:'自主领取'};
  const active=o=>!ended.includes(o.state);
  const rememberKey=scope=>'jiepai-plan:'+JSON.stringify(scope);
  const project=id=>state.projects.find(p=>p.id===id);
  const digest=async obj=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ProjectAccess.stable(obj)))),
    b=>b.toString(16).padStart(2,'0')).join('');
  async function catalog(p,g){
    const old=new Map(g.tasks.map(t=>[t.id,t.extra]));
    return Promise.all(p.tasks.map(async entry=>{
      const {id,title,parent,dependency,status,priority,phase,due,completedOn,progressLog,...semantic}=entry;
      const fingerprint=await digest([semantic,p.requirements.filter(x=>x.task===id),p.defects.filter(x=>x.task===id)]);
      return {projectId:p.id,id,title,parent,dependency,status,priority,phase,due,completedOn,
        extra:(old.get(id)||[]).filter(k=>k!==dependency),fingerprint};
    }));
  }
  const same=(a,b)=>ProjectAccess.stable(a)===ProjectAccess.stable(b);
  async function sync(scope,g,tasks,serial,drop=false){
    if(ProjectAccess.identity()?.generation!==scope.generation||localStorage.getItem(STORAGE_KEY)!==storedValue)
      throw Error('来源或工作区已变化，未同步排期。');
    const next=await api('/queue/context',{...scope,expectedRevision:g.revision,tasks,serial,drop});
    try{localStorage.setItem(rememberKey(scope),'1');}catch{}
    return next;
  }
  // Only projects explicitly linked to a plan get a derived, read-only task catalog.
  const writing=new Map();
  async function saved(){
    if(!AgentClient.enabled)return;
    const src=ProjectAccess.identity();if(!src)return;
    for(const p of state.projects){
      const scope=AgentWorkflow.scope(p.id,src),key=rememberKey(scope);
      if(localStorage.getItem(key)!=='1')continue;
      const apply=async()=>{
        const q=await api('/orders?'+new URLSearchParams(scope)),g=q.graph;
        if(!g.revision)return;
        const latest=project(p.id);
        if(!latest)return;
        const tasks=await catalog(latest,g);
        if(project(p.id)!==latest)return;
        if(!same(g.tasks,tasks))await sync(scope,g,tasks,g.serial);
        await refreshPrerequisites(scope,q,latest);
      };
      const task=(writing.get(key)||Promise.resolve()).then(apply).catch(()=>{
        if(view==='agent')toast('个人项目已保存。请到「协作 → 任务依赖」核对排期同步。');
      });
      writing.set(key,task);
      task.finally(()=>{if(writing.get(key)===task)writing.delete(key);});
    }
  }
  async function refreshPrerequisites(scope,q,p){
    if(!p||state.selected!==p.id||ProjectAccess.identity()?.generation!==scope.generation)return;
    for(const row of q.orders.filter(o=>o.state==='waiting'&&o.executor==='mock'&&o.reason.includes('前置快照'))){
      const context=ProjectAccess.context(state,p.id,row.taskId);
      if(context.predecessor?.status==='done'&&localStorage.getItem(STORAGE_KEY)===storedValue)
        await api('/orders/'+row.id,{...scope,action:'refresh',version:row.version,context});
    }
  }
  async function render(c,screen,key){
    const {m,get,post,member,task,field,btn,title,check,text,note,raw,show,people,route,tasks,empty,when,scope}=c;
    const q=await get('/orders'),g=q.graph;
    const draft=await catalog(m.project,g),drift=!same(g.tasks,draft);
    const options=tasks.filter(([id])=>!m.parents.has(id)&&m.tasks.get(id)?.status==='todo');
    const chosen=options.some(([id])=>id===(key||m.selected))?key||m.selected:options[0]?.[0]||'';
    const open=q.orders.filter(active);
    const settings=title('排期 r'+g.revision,btn('plan','管理依赖')+btn('new','新建派工','','ag-primary'));
    const prompt=!g.revision?'首次派工前，请同步本项目的任务目录。任务正文与个人进度保留在原处。':drift?'个人任务与排期不一致，请先核对任务目录。':'';
    const goPlan=()=>route('plan',chosen);
    if(screen==='plan'){
      const id=key&&m.tasks.has(key)?key:chosen||tasks[0]?.[0],selected=draft.find(t=>t.id===id);
      const missing=g.tasks.filter(t=>!m.tasks.has(t.id));
      const affected=draft.filter(t=>t.extra.some(x=>!m.tasks.has(x)));
      const form=show('任务依赖',title('项目任务目录 · '+draft.length+' 项',btn('back','查看队列'))+
        note('确认后，本机调度器按个人任务同步标题、日期、状态、阶段、优先级和原有关系，正文只保留版本摘要。附加前置独立保存，不会改动时间图和进度树。')+
        (missing.length?note('原项目已移除 '+missing.map(x=>x.title).join('、')+'。将解除相关附加前置，请先核对。','ag-warning')+
          '<label class="co-check"><input type="checkbox" name="drop" required>确认移除上述关联并复核受影响任务</label>':'')+
        field('taskId','查看任务',tasks,id)+
        (selected?'<div class="co-summary"><span>母任务<b>'+esc(selected.parent?task(selected.parent):'无')+'</b></span>'+
          '<span>原直接前置<b>'+esc(selected.dependency?task(selected.dependency):'无')+'</b></span><span>排期修订<b>r'+g.revision+'</b></span></div>'+
          title('附加前置 · 须全部完成')+
          '<div class="co-picker">'+draft.filter(x=>x.id!==id&&x.id!==selected.dependency).map(x=>
            check('extra',(x.status==='done'?'已完成 · ':'')+x.title,x.id,selected.extra.includes(x.id))).join('')+'</div>':
          empty('本项目暂无任务。'))+
        check('serial','仅允许一个任务执行，保留其余前置关系','yes',g.serial)+
        raw('目录与版本摘要 · 只发往本机服务',draft),{back:()=>route('queue')},g.revision?'保存排期':'确认同步目录',async fd=>{
          if(selected)selected.extra=fd.getAll('extra');
          if(fd.has('drop'))for(const item of affected)item.extra=item.extra.filter(x=>m.tasks.has(x));
          await sync(scope,g,draft,fd.has('serial'),fd.has('drop'));return route('queue');
        });
      if(form)form.elements.taskId.onchange=()=>route('plan',form.elements.taskId.value).catch(e=>{const x=form.querySelector('.form-error');x.hidden=false;x.textContent=e.message;});
      return;
    }
    if(screen==='directives'||screen==='revise'){
      const states={pending:'待重排',proposed:'待审批',dismissed:'未采用',active:'已生效',superseded:'已替代'};
      const kinds={user:'用户要求',delegate:'总设计师委派',meeting:'会议决定',proposal:'成员提议'};
      if(screen==='revise'){
        const d=q.directives.find(x=>x.id===key);
        if(!d)throw Error('指令已变更，请重新打开。');
        return show('重排任务',title(task(d.taskId)+' · r'+d.revision)+note(d.body)+
          note('原始交付保留待复核状态。生效后，新委派会在实际上下文中收到此要求。继续前请在队列核对受影响任务。')+
          field('action','处理方式',[['accept','确认生效'],['dismiss','撤销或不采用']],'accept')+text('reason','重排说明或处理原因'),
          {},'确认处理',async fd=>{await post('/directives',{id:key,revision:d.revision,...Object.fromEntries(fd)});return route('directives');});
      }
      return show('待办指令',note('普通咨询保留在会话中。涉及计划的消息在这里按任务修订处理。')+
        (q.directives.map(d=>'<section class="co-entry">'+title(task(d.taskId)+' · r'+d.revision,
          ['pending','proposed'].includes(d.status)?btn('revise','处理',d.id,'ag-primary'):btn('task','查看任务',d.taskId))+
          '<small>'+esc(kinds[d.kind]+' · '+states[d.status]+' · '+member(d.actor)+' · '+when(d.at))+'</small><p>'+esc(d.body)+'</p>'+
          (d.reason?note(d.reason):'')+'</section>').join('')||empty('没有待处理的要求。')),{revise:id=>route('revise',id)});
    }
    if(screen==='order'&&prompt)return goPlan();
    if(screen==='order'){
      if(!chosen)throw Error('暂无可派工的末级任务。');
      const taskId=chosen,p=AgentWorkflow.preview(taskId),record=m.tasks.get(taskId);
      const previous=q.orders.find(o=>o.taskId===chosen&&!active(o)&&o.state!=='complete');
      const roles=[['','不限职责'],...Object.entries(AgentRoster.roles).map(([id,x])=>[id,x[0]])];
      const requestId=crypto.randomUUID();
      const form=show('新建派工',field('taskId','任务',options,chosen)+
        note('排期 r'+g.revision+' · 当前选择本机模拟器，不会调用模型。真实模型需先在本机 CLI 核对本次输入。')+
        (previous?note('保留上次运行与结果，从检查点新开派工。'):'')+
        '<div class="co-pair">'+field('method','分配方式',Object.entries(methods),'smart')+
        field('role','匹配职责',roles,'')+'</div>'+field('member','指定成员',people,m.lead)+
        text('goal','目标',record.description||record.title,true,4000)+text('acceptance','验收条件 · 每行一条','独立核验「'+record.title+'」的交付结果')+
        AgentCapacity.dispatch(c)+text('paths','占用文件或模块 · 项目内相对路径，每行一项','',false,3000)+
        field('scenario','模拟执行',[['success','模拟完成'],['failure','模拟失败'],['delay','延迟 30 秒'],['expired','模拟过期']],'success')+
        raw('核对本机任务上下文',p.context)+(m.health?.configured?.real?btn('local','前往本机 CLI · 真实调用',chosen):''),{},
        '确认加入模拟队列',async fd=>{
          const frozen=await AgentWorkflow.freezeInput(p,{goal:fd.get('goal'),acceptance:fd.get('acceptance').split('\n').map(x=>x.trim()).filter(Boolean),awaitPrerequisite:true});
          const method=fd.get('method');
          await post('/orders',{...frozen,...AgentCapacity.task(fd),requestId,method,role:method==='assign'?'':fd.get('role'),member:method==='assign'?fd.get('member'):'',
            paths:fd.get('paths').split('\n').map(x=>x.trim()).filter(Boolean),planRevision:g.revision,teamRevision:m.teamRevision||0,executor:'mock',
            mode:'stage',scenario:fd.get('scenario'),previous:previous?.id||null});
          await post('/queue/advance');return route('queue');
        });
      if(form){
        const mode=()=>{form.elements.member.closest('label').hidden=form.elements.method.value!=='assign';
          form.elements.role.closest('label').hidden=form.elements.method.value==='assign';};
        form.elements.method.onchange=mode;mode();
        form.elements.taskId.onchange=()=>route('order',form.elements.taskId.value).catch(()=>{});
      }
      return;
    }
    const act=async (id,action,fields={})=>{
      const current=q.orders.find(o=>o.id===id);
      await post('/orders/'+id,{action,version:current.version,...fields});await post('/queue/advance');return route('queue');
    };
    if(screen==='assign'){
      const o=q.orders.find(o=>o.id===key),claim=o.method==='claim';
      return show(claim?'按职责领取':'改派任务',title(task(o.taskId))+note(o.role?'匹配职责 · '+AgentRoster.roles[o.role][0]:'未限定职责')+
        field('member','执行成员',people,o.member||m.lead),{},claim?'确认领取':'确认改派',fd=>act(o.id,claim?'claim':'reassign',{member:fd.get('member')}));
    }
    const entry=o=>{
      const t=task(o.taskId),running=o.runId&&active(o);
      let controls=o.runId?btn('run','运行详情',o.runId):btn('task','查看任务',o.taskId);
      if(active(o)){
        if(o.state==='proposed')controls+=btn('approve','批准提议',o.id);
        else if(!running){
          if(!o.held)controls+=btn('front','插队',o.id)+btn('pause','暂停',o.id);
          else controls+=btn('resume','重新核对并恢复',o.id);
          if(o.method!=='claim'||o.state==='claimable')controls+=btn('assign',o.method==='claim'?'领取':'改派',o.id);
          if(o.state==='waiting'&&o.reason.includes('前置快照'))controls+=btn('confirm','确认前置',o.id);
        }else if(o.state==='interrupted')controls+=btn('check','核对原运行',o.id);
        else if(o.executor==='mock'&&['running','paused'].includes(o.state))
          controls+=o.state==='paused'?btn('resume','继续',o.id):btn('pause','暂停',o.id);
        if(!['review','handover'].includes(o.state))controls+=btn('cancel',running?'停止并接管':'取消',o.id,'ag-quiet');
      }else if(o.state!=='complete'&&m.tasks.get(o.taskId)?.status==='todo'&&!open.some(x=>x.taskId===o.taskId))
        controls+=o.executor==='mock'?btn('retry','重新派工',o.taskId):btn('local','核对后新开',o.taskId);
      const tags=[o.executor==='mock'?'模拟':o.executor,methods[o.method],o.member?member(o.member):'待分配',o.difficulty+(o.critical?' · 关键':''),when(o.createdAt)];
      return '<section class="co-entry" data-order="'+esc(o.taskId)+'"><div class="co-title"><h3>'+esc(t)+'</h3><span class="co-state" data-state="'+o.state+'">'+
        esc(o.execution==='queued'&&o.state==='running'?'已领取 · 待启动':label[o.state]||o.state)+'</span></div><small>'+esc(tags.join(' · '))+'</small><p>'+esc(o.reason)+'</p>'+
        (o.paths.length||o.leaseUntil?note('占用 '+(o.paths.join('、')||'仅执行名额')+(o.leaseUntil?' · 租约至 '+when(o.leaseUntil):'')):'')+
        '<div class="co-line">'+controls+'</div></section>';
    };
    const counts=[['等前置',open.filter(o=>o.state==='waiting').length],['已领取 / 执行中',open.filter(o=>o.state==='running').length],
      ['待处理',open.filter(o=>['review','proposed','decision','interrupted'].includes(o.state)).length]];
    show('派工队列',settings+(prompt?note(prompt,'ag-warning'):'')+
      '<div class="co-summary">'+counts.map(([n,v])=>'<span>'+n+'<b>'+v+'</b></span>').join('')+'</div>'+
      note((g.serial?'单任务串行':'允许并行')+' · '+(q.global==='stopped'?'所有项目已停止':q.control==='open'?'可按分配顺序领取':'暂停派发')+' · 每项派工保留自己的验收记录')+
      (open.map(entry).join('')||empty('暂无待办派工。'))+
      (q.orders.some(o=>!active(o))?'<details><summary>已结束的派工</summary>'+q.orders.filter(o=>!active(o)).map(entry).join('')+'</details>':''),
      {plan:goPlan,new:()=>route('order',chosen),retry:id=>route('order',id),assign:id=>route('assign',id),
        confirm:id=>act(id,'refresh',{context:AgentWorkflow.preview(q.orders.find(o=>o.id===id).taskId).context}),
        ...Object.fromEntries(['front','pause','resume','approve','check','cancel'].map(op=>[op,id=>{
          if(op==='cancel'&&!confirm('取消当前派工？正在运行的任务须等待停止回执。'))return;
          return act(id,op==='cancel'?'takeover':op);
        }]))});
  }
  async function localOrder(scope,frozen,requestId,method,options={}){
    const q=await api('/orders?'+new URLSearchParams(scope)),g=q.graph;
    if(!g.revision||!same(g.tasks,await catalog(project(scope.projectId),g)))throw Error('请先在「协作 → 任务依赖」核对并同步排期。');
    const {bindingId,expectedRevision,member,resource,model,teamRevision,checkId,files,write}=frozen.fields;
    return api('/orders',{...scope,...options,bindingId,expectedRevision,requestId,method,member:method==='assign'?member:'',teamRevision,
      planRevision:g.revision,executor:frozen.view.plan.channel,mode:'stage',paths:frozen.view.plan.write,confirmation:true,
      candidates:[{resource,model,member,checkId,files,write,proof:frozen.view.proof}]});
  }
  return Object.freeze({render,saved,label,active,refreshPrerequisites,localOrder});
})();
