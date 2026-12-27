'use strict';
const AgentBreakdown=(()=>{
  const labels={model:'总设计师 · 模型提案',user:'手工草稿',director:'总设计师提案',proposal:'成员提议',fixture:'测试替身 · 不可写入'};
  const states={draft:'待核对',pending:'待核实写入',applied:'已加入项目',declined:'已退回',conflict:'已保留冲突'};
  const sha=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(ProjectAccess.stable(value)))))
    .map(n=>n.toString(16).padStart(2,'0')).join('');
  const rows=(form,verify=true)=>[...form.querySelectorAll('[data-bd-row]')].map(f=>{
    const val=k=>f.elements[k].value.trim();
    return {title:val('label'),phase:val('phase'),after:Number(val('after')),acceptance:val('acceptance'),
      ...(verify?readDates(f):{start:val('start'),due:val('due')})};
  });
  function newTask(phase='准备',title=''){
    return {title,phase,after:0,acceptance:'',start:today(),due:''};
  }
  function decision(u,d,state,reason,receipt){
    return u.post('/breakdowns/decision',{id:d.id,version:d.version,state,reason,proof:d.proof,receipt,confirmed:true});
  }
  async function matching(p,packet){
    const by=new Map(p.tasks.map(t=>[t.id,t])),items=packet.tasks.map(t=>by.get(t.id));
    if(!items.some(Boolean))return (await sha(p))===packet.base?'safe':'changed';
    if(!items.every(Boolean)||await sha(items)!==packet.receipt)return 'changed';
    return 'written';
  }
  async function apply(u,d,write){
    const p=currentProject(),packet=d.packet;
    const before=await matching(p,packet);
    if(!u.valid()||currentProject()!==p||pendingSync)throw Error('工作区已更新，先检查任务提案。');
    if(before==='changed')throw Error('本次内容已改变，请保留两边的记录并核对。');
    if(before==='safe'){
      if(!write)throw Error('工作区中没有这组记录，请先核对写入结果。');
      const status=await u.get('/hosting');
      if(status.status!=='personal'&&(status.status!=='active'||status.id!==packet.host||status.revision!==packet.revision)||
        status.status==='personal'&&packet.host)throw Error('项目主本已切换或更新，请重新检查。');
      const fresh=await u.get('/breakdowns',{id:d.id});
      if(fresh.state!=='pending'||fresh.version!==d.version||fresh.proof!==d.proof||!u.valid()||p!==currentProject()||pendingSync)
        throw Error('提案或项目已更新，未追加任务。');
      const next=structuredClone(state);
      next.projects.find(x=>x.id===p.id).tasks.push(...packet.tasks);
      if(!await persist(validateWorkspace(next)))throw Error('写入未完成，草稿仍在。请刷新后核对原记录。');
    }
    if(!u.valid()||await matching(currentProject(),packet)!=='written')throw Error('请核对已保存的任务，暂不回执。');
    try{await decision(u,d,'applied','原项目保存后核对任务编号、正文及依赖。',packet.receipt);}
    catch{throw Error('任务已保存，回执待核实。刷新后打开「目标拆解」补登记已有结果。');}
    u.paint();return u.route('breakdownView',d.id);
  }
  function edit(u,st){
    const {show,btn,note,text,field,title,route,m,attr}=u,{draft,items}=st;
    const maximum=draft?24:12;
    const content=(draft?title(labels[draft.origin]+' · '+u.member(draft.creator))+note(st.goal):
      text('goal','本次目标',st.goal,true,4000))+note('按前后顺序列出任务。每项可选择一个较早的任务作为前置。多前置可在「任务依赖」补充。')+
      items.map((x,i)=>'<fieldset data-bd-row data-date-scope class="bd-row"><legend>任务 '+(i+1)+'</legend>'+
        '<div class="bd-grid"><label>任务名称<input required maxlength="120" name="label"'+attr('value',x.title)+'></label>'+
        '<label>阶段<input required maxlength="60" name="phase"'+attr('value',x.phase)+'></label>'+
        field('after','前置任务',[['0','独立执行'],...items.slice(0,i).map((t,n)=>[String(n+1),(n+1)+' · '+(t.title||'待命名')])],String(x.after))+'</div>'+
        text('acceptance','验收依据',x.acceptance,true,350)+'<details class="bd-date"><summary>日期 · '+esc(x.start||'未定')+
        ' 至 '+esc(x.due||'未定')+'</summary>'+dateFields(x.start,x.due)+'</details>'+
        (items.length>1?btn('remove','移除第 '+(i+1)+' 项',String(i+1),'ag-quiet'):'')+'</fieldset>').join('')+
      (items.length<maximum?btn('more','追加一项'):'')+note('调整后的任务会在下一步一起核对，不会直接派工。');
    function sync(form){st.items=rows(form,false);if(!draft)st.goal=form.elements.goal.value;}
    function change(form,index){
      sync(form);
      if(index){
        if(st.items.some(t=>t.after===index)&&!confirm('其他任务以这一项为前置。移除后将解除这些关联，继续吗？'))return;
        st.items.splice(index-1,1);
        for(const t of st.items)t.after=t.after===index?0:t.after>index?t.after-1:t.after;
      }else st.items.push(newTask(st.items.at(-1)?.phase||'准备'));
      const updated=edit(u,st);
      const fields=updated?.querySelectorAll('[data-bd-row]');
      fields?.[index?Math.min(index-1,fields.length-1):fields.length-1]?.querySelector('[name=label]')?.focus();
    }
    const form=show('整理任务组',content,{more:(_,f)=>change(f),remove:(id,f)=>change(f,+id)},'预览任务组',async(fd,f)=>{
      sync(f);st.goal=st.goal.trim();st.items=rows(f);
      if(!st.goal||st.items.some(t=>!t.title||!t.phase||!t.acceptance))throw Error('请补齐目标、任务名称、阶段和验收依据。');
      if(new Set(st.items.map(t=>t.title)).size!==st.items.length)throw Error('请使用不同的任务名称。');
      if(!draft){
        const body={goal:st.goal,tasks:st.items.map(({start,due,...t})=>t)};
        if(st.previous!==JSON.stringify(body))st.requestId=crypto.randomUUID();
        st.previous=JSON.stringify(body);
        st.draft=await u.post('/breakdowns',{...body,requestId:st.requestId});
      }
      m.breakdownEdit=st;
      return route('breakdownCheck',st.draft.id);
    });
    if(form)form.addEventListener('input',e=>{
      sync(form);
      const f=e.target.closest('[data-bd-row]');
      if(f){
        const n=[...form.querySelectorAll('[data-bd-row]')].indexOf(f);
        if(e.target.name==='label')for(const select of form.querySelectorAll('[name=after]')){
          const opt=select.options[n+1];if(opt)opt.textContent=(n+1)+' · '+(st.items[n].title||'待命名');
        }
        queueMicrotask(()=>{const x=rows(form,false)[n];if(x)f.querySelector('summary').textContent='日期 · '+(x.start||'未定')+' 至 '+(x.due||'未定');});
      }
    });
    return form;
  }

  async function review(u,st){
    const {btn,note,show,title,check,raw,route,post}=u,{draft:d,items}=st;
    const project=currentProject(),base=await sha(project);
    const startNumber=project.tasks.reduce((n,t)=>Math.max(n,t.number),0)+1;
    const same=items.filter(t=>project.tasks.some(x=>x.title===t.title));
    return show('核对即将追加的任务',title(st.goal,btn('edit','继续编辑'))+
      note('项目「'+project.name+'」原有 '+project.tasks.length+' 项，本次新增 '+items.length+' 项。项目完成率会按新的末级任务总数计算。')+
      (same.length?note('与已有任务重名 · '+same.map(x=>x.title).join('、')+'。确认后将独立创建。','ag-warning'):'')+
      items.map((t,i)=>'<section class="co-entry">'+title((i+1)+' · '+t.title)+note(t.phase+' · '+(t.after?'前置 '+t.after+' · '+items[t.after-1].title:'无前置'))+
        note((t.start||'未定')+' 至 '+(t.due||'未定'))+'<p>'+esc(t.acceptance)+'</p></section>').join('')+
      raw('原始提案与来源',{origin:labels[d.origin],id:d.id,call:d.call_id,digest:d.digest,items:d.original.tasks})+
      check('checked','已核对任务组与项目。仅追加未完成任务，不自动执行或签收。','yes'),
      {edit:()=>route('breakdownEdit',d.id)},'确认加入项目',async fd=>{
        if(!fd.has('checked'))throw Error('请先勾选核对项。');
        if(!u.valid()||await sha(currentProject())!==base)throw Error('项目已变更，请重新核对。');
        const prepared=await post('/breakdowns/prepare',{id:d.id,version:d.version,digest:d.digest,confirmed:true,tasks:items,base,startNumber});
        return apply(u,prepared,true);
      });
  }
  async function resource(u){
    const {post,get,show,note,btn,route,title}=u;
    const info=await get('/execution');
    const go=()=>route('breakdownResources');
    if(!info.authorized&&info.spaces){
      return show('启用本机工作区',AgentLocal.approval(info)+btn('team','团队与资源'),{},'启用并核对目录',async (fd,form)=>{
        await AgentLocal.activateSpace(u.m,info,fd.has('space'),()=>form.isConnected&&dialog.open&&u.valid());
        if(form.isConnected&&dialog.open&&u.valid())return go();
      });
    }
    if(!info.authorized){
      const form=info.available?'<label>本次授权码<input name="code" type="password" autocomplete="new-password" required maxlength="128"></label>':'';
      return show('本机资源与预检',note(info.reason||'本项目还没有本机授权。')+
        note('在执行端配置只读资源，选择已有的本机模型与允许使用的文件，再启动本机执行。这里仅填写限时授权码。不要输入 API Key。')+
        form+btn('team','团队与资源'),{},info.available?'确认绑定本项目':'',async (f,el)=>{
          const code=f.get('code').trim();el.elements.code.value='';
          await post('/execution/activate',{code});return go();
        });
    }
    return show('本机资源与预检',title(info.label,btn('team','团队与资源'))+
      note('核实程序、账号和已配置模型。预检不会发送当前目标。总设计师应选只读资源，并配置相应节点和成员权限。')+
      (info.spaces?note('本机独立目录 · '+info.location)+note('当前授权到 '+u.when(info.expiresAt)+'，已发现 '+info.files.length+' 个文本文件。授权期间可以随时撤销。'):'')+
      info.resources.map(r=>'<section class="co-entry">'+title(AgentLocal.toolName(r),btn('probe','检查程序与模型',r.id))+
        (r.check?.catalog?note('模型目录 · '+r.check.catalog.length+' 项，前往「团队与资源」选用。'):'')+
        note(r.channel+' · '+r.id+' · '+(r.mode==='read'?'只读':'隔离改动')+' · '+(r.check?r.check.stage==='failed'?r.check.reason:'已预检 · '+u.when(r.check.at):'待检查'))+
        note(r.matches.some(x=>x.member===u.m.lead&&!x.reason)?'总设计师 · '+(r.matches.find(x=>x.member===u.m.lead&&!x.reason).name||r.model):'总设计师尚未分配此工具')+'</section>').join('')+
      btn('lead','回到总设计师对话')+btn('revoke','撤销本机执行授权'),
      {lead:()=>u.exit('talk',u.m.lead),probe:async id=>{
        await post('/execution/probe',{resource:id},{signal:AbortSignal.timeout(62000)});return go();
      },revoke:async()=>{
        if(!confirm('停止本项目的本机执行并撤销当前授权？历史副本保留。'))return;
        await post('/execution/revoke');return go();
      }});
  }
  async function detail(u,d){
    const {title,btn,note,route,show,member,when,raw,check}=u;
    const original=d.original;
    const head=title(states[d.state],d.call_id?btn('calls','调用记录'):'')+note(labels[d.origin]+' · '+member(d.creator)+' · '+when(d.created))+
      '<p>'+esc(original.goal)+'</p>';
    const preview=raw('原始提案与标识',{id:d.id,call:d.call_id,message:d.message_id,digest:d.digest,tasks:original.tasks});
    const actions={calls:()=>route('calls'),decline:async()=>{
      const reason=prompt('请说明退回理由。');if(!reason)return;
      await decision(u,d,'declined',reason);return route('breakdownView',d.id);
    },edit:()=>route('breakdownEdit',d.id),tasks:()=>u.exit('tasks'),cycles:()=>route('cycles')};
    if(d.state==='draft'){
      const rows=original.tasks.map((t,i)=>'<section class="co-entry">'+title((i+1)+' · '+t.title)+
        note(t.phase+' · '+(t.after?'前置 '+t.after:'无前置'))+'<p>'+esc(t.acceptance)+'</p></section>').join('');
      return show('任务提案',head+rows+preview+btn('decline','退回并说明')+
        (d.origin==='fixture'?note('此建议来自测试替身，不能直接写入项目。'):btn('edit','编辑与核对','','ag-primary')),actions);
    }
    if(d.state==='pending'){
      const status=await matching(currentProject(),d.packet);
      const written=status==='written',changed=status==='changed';
      return show('核实任务写入',head+note(changed?'编号、任务或项目已改变。请保留现状，逐项核对两边差异。':
        written?'所有任务及内容都已找到。只补登记回执，不再写入。':'尚未写入，项目与核对时一致。可以手动继续。','ag-warning')+
        raw('已确认的任务',d.packet.tasks,true)+preview+btn('abandon','保留现状并结束本次写入')+
        (changed?'':check('checked',written?'确认登记已保存结果':'确认将这组未完成任务加入原项目','yes')),
        {...actions,abandon:async()=>{
          const reason=prompt('记录原因。已有任务会原样保留，结束后不可通过此提案再次写入。');
          if(!reason)return;
          await decision(u,d,'conflict',reason);return route('breakdownView',d.id);
        }},changed?'':written?'仅补回执':'继续写入',async fd=>{
          if(!fd.has('checked'))throw Error('请先完成核对。');
          return apply(u,d,!written);
        });
    }
    return show('处理记录',head+note(d.decision)+(d.state==='applied'?
      title('已加入 '+d.packet.tasks.length+' 项',btn('tasks','查看阶段任务')+btn('cycles','自主迭代'))+
      d.packet.tasks.map(t=>'<div class="co-row"><span>'+esc(t.title)+'</span>'+btn('task','查看任务',t.id)+'</div>').join(''):'')+
      (d.packet?raw('确认版本',d.packet.tasks):'')+preview,actions);
  }
  async function render(u,screen,key){
    const {m,title,btn,route,get,note,show,member,when,empty}=u;
    if(screen==='breakdownResources')return resource(u);
    if(screen==='breakdownAsk')return AgentDiscussion.ask(u,{message:m.messages.find(x=>x.id===key),breakdown:true});
    if(screen==='breakdownNew'){
      const msg=m.messages.find(x=>x.id===key);
      const st={goal:msg?.text||'',items:[newTask()]};
      m.breakdownEdit=st;return edit(u,st);
    }
    if(['breakdownEdit','breakdownCheck','breakdownView'].includes(screen)){
      const d=await get('/breakdowns',{id:key});
      if(screen==='breakdownView'||d.state!=='draft'||d.origin==='fixture')return detail(u,d);
      const next=m.breakdownEdit?.draft?.id===key?m.breakdownEdit:{draft:d,goal:d.original.goal,
        items:d.original.tasks.map(x=>({...x,start:today(),due:''}))};
      m.breakdownEdit=next;
      return screen==='breakdownCheck'?review(u,next):edit(u,next);
    }
    const list=await get('/breakdowns',key?{before:key}:{});
    return show('目标拆解',title('从一个目标开始',btn('lead','联系总设计师')+btn('new','手工整理','','ag-primary'))+
      note(m.health?.configured.real?'在总设计师会话里发送目标，再点击「请总设计师拆解」。每次调用都要先核对输入。':
        '真实模型执行未开启。可以先手工整理，或使用原项目中的 AI 规划。')+
      btn('resources','本机资源与预检')+btn('calls','模型调用')+title('任务提案')+
      (list.items.map(d=>'<section class="co-entry">'+title(d.goal,btn('view',states[d.state],d.id,d.state==='pending'?'ag-primary':''))+
        note(labels[d.origin]+' · '+member(d.creator)+' · '+d.n+' 项 · '+when(d.changed))+'</section>').join('')||
        empty('还没有任务提案。确认后才会写入原项目。'))+
      (list.before?btn('older','查看更早记录',String(list.before)):'')+(key?btn('latest','返回最新'):''),
      {new:()=>route('breakdownNew'),lead:()=>u.exit('talk',m.lead),resources:()=>route('breakdownResources'),view:id=>route('breakdownView',id),
        calls:()=>route('calls'),older:id=>route('breakdowns',id),latest:()=>route('breakdowns')});
  }
  return Object.freeze({render});
})();
