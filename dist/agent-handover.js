'use strict';
const AgentHandover=(()=>{
  const kinds={queued:'排队',paused:'已暂停',interrupted:'已中断',failed:'失败',succeeded:'已交付',cancelled:'取消',recheck:'待复核',
    review:'审核',application:'回写',reconcile:'核对',session:'切换会话',model:'更换模型',node:'迁移节点',phase:'阶段收尾',capacity:'上下文检查',periodic:'周期检查',note:'工作记录'};
  function manifest(data,real=false){
    if(!data)return '';
    const {raw,note}=AgentCollab.tools;
    const caption=(real?'实际资料':'所选资料')+' · '+data.manifest.length+' 份 · '+data.bytes+' / '+data.limit+' 字节';
    const entries=data.manifest.map(x=>'<li><b>'+esc(x.title+' · r'+x.revision)+'</b> '+esc(x.source+' · '+x.bytes+' 字节')+
      '<br><small>'+esc((x.selected==='manual'?'指定':'自动')+' · '+x.digest)+'</small></li>').join('');
    return '<details class="ag-evidence kb-manifest" '+(data.manifest.length?'open':'')+'><summary>'+esc(caption)+'</summary>'+
      (entries?'<ol class="kb-log">'+entries+'</ol>':note('未加载额外的知识条目。'))+
      (data.omitted.length?raw('未选原因 · '+data.omitted.length,data.omitted.map(x=>x.title+' · '+x.reason).join('\n')):'')+
      (data.retry?note('重试差异 · '+data.retry):'')+note('资料摘要 '+data.digest)+'</details>';
  }
  async function context(c,key){
    const {m,get,post,btn,title,check,note,field,raw,route,show,empty,people,member,text,attr}=c;
    const queue=await get('/orders');
    const available=new Map(queue.graph.tasks.map(x=>[x.id,x.title]));
    for(const x of m.latest.values())if(!x.retired)available.set(x.taskId,x.title);
    const chosen=typeof key==='object'?key.task:available.has(key)?key:available.has(m.selected)?m.selected:[...available.keys()][0]||'';
    const data=await get('/context',{task:chosen}),cfg=data.config;
    const anchor=key?.point||cfg.checkpoint;
    const settings=data.items.map(d=>{
      const fixed=cfg.include.find(x=>x.id===d.id),ignored=cfg.exclude.includes(d.id);
      const action=fixed?'pin':ignored?'exclude':'auto';
      return '<div class="kb-source"><div><strong>'+esc(d.title+' · r'+d.revision)+'</strong>'+
        note(AgentKnowledge.desc(d)+(d.member?' · '+member(d.member):'')+' · '+d.bytes+' 字节')+
        (fixed&&fixed.revision!==d.revision?note('此前指定 r'+fixed.revision+'，保存即改用当前版本。','kb-alert'):'')+
        (d.experiment?.failed?note('失败经验 · '+d.experiment.parameters+' / '+d.experiment.baseline+' / '+d.experiment.outcome,'kb-alert'):'')+'</div>'+
        field('pick-'+d.id,'装配方式',[['auto',d.automatic&&d.layer!=='personal'?'自动匹配':'默认不选'],['pin','指定当前版本'],['exclude','排除']],action)+'</div>';
    }).join('');
    const gone=cfg.include.filter(x=>!data.items.some(d=>d.id===x.id));
    const fromFD=fd=>{
      const include=[],exclude=[];
      for(const x of data.items){
        const v=fd.get('pick-'+x.id);
        if(v==='pin')include.push({id:x.id,revision:x.revision});
        if(v==='exclude')exclude.push(x.id);
      }
      return {mode:fd.get('mode'),limit:Number(fd.get('limit')),include,exclude,reason:fd.get('reason'),
        checkpoint:anchor&&fd.has('carry')?{id:anchor.id,digest:anchor.digest}:null};
    };
    const form=show('任务上下文',title('输入设置 · r'+data.version,btn('scope','读取设置')+btn('plan','同步任务')+btn('kb','知识库'))+
      field('task','配置范围',[['','项目通用 / 无任务会话'],...[...available]],chosen)+
      (available.size?'':note('当前没有已同步或已委派任务。先在「任务依赖」核对项目目录。'))+
      (!chosen?note('此处的手工模式会关闭本项目所有自动知识检索。每项任务仍可单独指定材料。'):
        data.manual?note('项目已关闭自动检索。此处仅能手工指定。'):'')+
      '<div class="co-pair">'+field('mode','选取策略',[['auto','按作用范围自动选择'],['manual','只用手工指定版本']],cfg.mode)+
      '<label>附加资料上限 · UTF-8 字节<input type="number" name="limit" min="256" max="98000" required'+attr('value',cfg.limit)+'></label></div>'+
      note('任务目标、验收条件、有效指令与授权文件单独核算。指定的条目仍要满足成员、目录、模型和节点范围。')+
      (gone.length?note('有 '+gone.length+' 份指定材料已停用或不再适用。再次保存会移除相关引用。','kb-alert'):'')+
      (anchor?check('carry','核对并附上交接 '+anchor.id.slice(0,8)+' · '+(anchor.next||anchor.digest.slice(0,12)),'yes',true):'')+
      (settings?'<div class="kb-list">'+settings+'</div>':empty('这个范围尚无已批准材料。'))+
      text('reason','与失败实验相比，本次重试改变了什么',cfg.reason,false,1400)+
      title('按成员试装',btn('try','预览资料'))+'<div class="co-pair">'+field('member','成员',people,people.find(x=>m.roster.find(r=>r.id===x[0])?.kind==='engineer')?.[0]||'gamma')+
      field('executor','试装目标',[['mock','模拟'],['codex','Codex'],['opencode','OpenCode']],'mock')+'</div>'+
      note('此处不打开工程文件。目录、节点、指定模型与技能展开值以最终 CLI 预览为准。')+
      '<section aria-live="polite" id="kb-preview"></section>',{scope:async(_,form)=>{
          const selected=form.elements.task.value;
          const lock=[...form.querySelectorAll('.co-body :is(input,select,textarea)')].filter(el=>!el.disabled);
          for(const el of lock)el.disabled=true;
          try{await route('context',{task:selected});}
          finally{if(form.isConnected){form.elements.task.value=chosen;for(const el of lock)el.disabled=false;}}
        },kb:()=>route('knowledge'),plan:()=>route('plan',chosen),
        try:async(_,form)=>{
          const fd=new FormData(form),cfg=fromFD(fd),input=await post('/context/preview',{task:chosen,config:cfg,executor:fd.get('executor'),member:fd.get('member')});
          const box=form.querySelector('#kb-preview');
          box.innerHTML=input.blocks.map(v=>note(v,'kb-alert')).join('')+manifest(input)+raw('试装内容',input.material,true);
          box.scrollIntoView({block:'nearest'});
        }},'保存输入设置',async(fd,form)=>{
          await post('/context',{task:chosen,config:fromFD(fd),expected:data.version});
          return route('context',{task:chosen});
        });
    if(form){
      form.dataset.loadedTask=chosen;
      form.elements.task.onchange=()=>{
        const chosenTask=form.elements.task.value;
        if(chosenTask===chosen)return;
        if(m.busy){form.elements.task.value=chosen;return;}
        form.querySelector('[data-co=scope]').click();
      };
    }
  }
  async function history(c,key){
    const {show,route,btn,when,member,title,field,tasks,task,get,empty,note}=c;
    const id=key?.task||'';
    const data=await get('/handover',{task:id,before:key?.before||0});
    const entries=data.items.map(x=>'<div class="co-row"><div><h3>'+esc(task(x.task))+'</h3>'+
      note((kinds[x.kind]||x.kind)+' · '+member(x.member)+' · '+when(x.at)+' · '+x.runId.slice(0,8))+'</div>'+
      '<div class="co-line">'+btn('details','查看交接',x.id)+btn('run','运行',x.runId)+'</div></div>').join('');
    const form=show('运行交接',title('执行检查点',btn('filter','应用筛选')+btn('make','补充记录','','ag-primary'))+
      field('task','筛选任务',[['','所有任务'],...tasks],id)+
      (entries||empty('委派后会在暂停、交付和回写等节点自动记录现场。'))+
      '<div class="co-line">'+(data.more?btn('more','更早的记录'):'')+(key?.before?btn('reset','回到最新'):'')+'</div>'+
      note('服务在运行期间每五分钟检查一次现场。手工补充可记录尚未完成的事项、失败路线和交接约定。'),
      {make:()=>route('makePoint'),details:id=>route('checkpoint',id),more:()=>route('handover',{task:id,before:data.items.at(-1).seq}),
        reset:()=>route('handover',{task:id}),filter:(_,form)=>route('handover',{task:form.elements.task.value})});
    if(form)form.elements.task.onchange=()=>form.querySelector('[data-co=filter]').click();
  }
  async function make(c,key){
    const {get,show,field,text,post,route,empty,member,when}=c;
    const {records}=await get('/runs',{limit:100});
    const rows=records.filter(r=>r.generation===c.scope.generation);
    if(!rows.length)return show('补充检查点',empty('请先委派一项任务。'));
    const opts=rows.map(r=>[r.id,r.title+' · '+member(r.member)+' · '+when(r.createdAt)+' · '+r.id.slice(0,8)]);
    return show('补充检查点',field('runId','对应运行',opts,key||rows[0].id)+
      field('kind','检查原因',['session','model','node','phase','capacity','note'].map(k=>[k,kinds[k]]),'session')+
      text('done','已完成','',false)+text('todo','未完成事项')+text('tests','已执行测试及证据','',false)+
      text('failed','失败路线和原因','',false)+text('latest','最近用户要求','',false)+text('next','下一步'),
      {},'追加检查点',async fd=>{
        const saved=await post('/handover',Object.fromEntries(fd));return route('checkpoint',saved.id);
      });
  }
  async function point(c,key){
    const {get,post,show,title,note,btn,raw,route,member,when}=c;
    const item=await get('/handover',{id:key}),p=item.payload;
    let report;
    return show('检查点详情',title(p.title,btn('run','原运行',item.run_id)+btn('more','补充记录',item.run_id))+
      note([kinds[item.kind],when(item.at),member(item.member),p.model||p.executor,p.simulated?'模拟 / 替身':'实际执行'].join(' · '))+
      '<div class="co-line">'+btn('verify','核对现场与产物',key,'ag-primary')+btn('back','所有记录')+'</div><div id="kb-check" aria-live="polite"></div>'+
      '<div class="kb-brief">'+[['目标',p.goal],['已完成',p.notes.done||p.done],['未完成',p.notes.todo||p.todo],['下一步',p.notes.next||p.next],
        ['用户要求',p.notes.latest||p.directive?.body],['测试',p.notes.tests],['失败路线',p.notes.failed||p.failed],['工作副本',p.workspace],
        ['改动',p.changes.join('、')],['基准',p.baseline],['交付证据',p.version]].filter(([,v])=>v).map(([k,v])=>'<div><b>'+k+'</b><span>'+esc(v)+'</span></div>').join('')+'</div>'+
      raw('验收与测试记录',p.tests)+raw('文件、来源及证据',p)+note('记录摘要 '+item.digest),
      {back:()=>route('handover'),more:id=>route('makePoint',id),verify:async(id,form)=>{
        report=await post('/handover/check',{id});
        const box=form.querySelector('#kb-check');
        box.innerHTML=report.verified?note(report.files==='no-files'?'模拟记录一致，无实际文件。':'原始文件、工作副本及交付版本与记录一致。')+
          btn('use','加入对应任务上下文')+note('下一步仍需保存所选材料并重新确认委派。'):note(report.issues.join('。'),'kb-alert');
        box.scrollIntoView({block:'nearest'});
      },use:()=>{if(report?.verified)return route('context',{task:report.task,point:report});}});
  }
  function render(c,screen,key){
    if(screen==='context')return context(c,key);
    if(screen==='makePoint')return make(c,key);
    if(screen==='checkpoint')return point(c,key);
    return history(c,key);
  }
  return Object.freeze({render,manifest});
})();
