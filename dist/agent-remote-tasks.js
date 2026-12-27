'use strict';
const AgentRemoteTasks=(()=>{
  const checkCurrent=input=>{
    const scope=AgentWorkflow.preview(input.taskId);
    if(scope.source!==input.source||scope.projectId!==input.projectId||ProjectAccess.diff(scope.context,input.context).length)
      throw Error('任务内容已变化，请重新预览。');
  };
  const active=r=>['queued','interrupted','running','stopping'].includes(r.status);
  async function detail(c,id,name,h){
    const {get,post,route,show,title,btn,raw,when,note,member,api,check,field}=c;
    const {row,pair,job,save,checked,ways,jobs}=h;
    const [r]=(await get('/nodes/jobs',{id})).items;
    if(!r)throw Error('未找到本项目和当前数据代次下的作业。');
    const full=await api('/runs/'+r.id),p=r.plan,device=p.options.find(n=>n.node===r.remote.device);
    if(name==='nodeRetry'){
      if(!r.retryable)throw Error('需要原设备确认退出和保留无冲突的完整基准。');
      const nodes=p.options.map(x=>[x.node,x.name+' · '+x.node.slice(0,8)]);
      return show('核对后重派',note('仅能选择原授权范围。原任务、模型工具、基准和可改文件会重新核对。')+
        field('device','目标设备',nodes,nodes[0][0])+raw('原交付范围',p)+
        check('checked','已确认上次执行结束，副本与外部操作均已核实。','1'),{},'选择设备与文件',async fd=>{
          checked(fd);return route('nodeOrder',{target:fd.get('device'),previous:full,plan:p});
        });
    }
    const logs=(await api('/events?runId='+r.id+'&limit=200')).items;
    return show('节点作业',title(r.title,btn('run','进入任务验收',r.id,'ag-primary')+btn('back','设备列表'))+
      pair([['运行状态',jobs[r.status]],['执行者',member(r.member)],['绑定',ways[p.strategy]],['设备',device?.name||'等待分配'],
        ['进程号',r.remote.pid||'无'],['已核实退出',r.remote.confirmed?'是':'尚未核实'],['设备代次',r.remote.epoch||'—'],['时限',when(p.deadline)]])+
      (device?.roleSelected||p.options[0]?.roleSelected?note('角色选用的 OpenCode 模型 · '+(device||p.options[0]).model):'')+
      ((device||p.options[0])?.fallback?note('原首选 · '+(device||p.options[0]).fallback.from+' · '+(device||p.options[0]).fallback.reason):'')+
      note(r.reason)+
      '<div class="co-line">'+(active(r)?btn('askJob','核对原作业')+(!r.needsStop?btn('cancelJob','停止并核对','','ag-danger'):''):'')+
      (r.retryable?btn('retryJob','核对后重派'):'')+(r.remote.receipt?btn('proof','下载已核验回执'):'')+'</div>'+
      (r.needsStop&&active(r)?title('离线终止证明')+note('设备已撤销且无法重连时，在原执行端确认进程退出后导出签名的终止记录。')+
        '<label>在本机选择证明文件<input name="stopFile" type="file" accept=".json"></label>'+btn('stopProof','核对终止证明'):'')+
      (full.artifact?title('交付摘要')+note(full.artifact.summary)+raw('原文与变更差异',full.artifact.diff,true):'')+
      title('作业事件')+logs.slice(-30).reverse().map(e=>row(e.data.note||e.data.reason||e.type,when(e.at)+' · '+e.type,'')).join('')+
      raw('派发快照与清单',p)+raw('最近事件详情',logs),{
        back:()=>route('nodes'),
        askJob:async()=>{await api('/runs/'+id+'/actions',{action:'reconcile'});return job(id);},
        cancelJob:async()=>{if(confirm('请求停止这项作业？收到可靠退出回执前不会释放占用。')){
          await api('/runs/'+id+'/actions',{action:'cancel'});return job(id);}},
        stopProof:async(_,form)=>{
          const file=form.elements.stopFile.files[0];if(!file||file.size>4096)throw Error('请先选择原节点的终止证明。');
          const proof=JSON.parse(await file.text());
          if(!confirm('核对签名并停止该项作业？离线结果不会被自动采用。'))return;
          await post('/nodes/jobs/stop-proof',{proof,id,confirmed:true});return job(id);
        },
        proof:async()=>save(await get('/nodes/jobs/receipt',{id}),'jiepai-'+id+'-receipt.json'),
        retryJob:()=>route('nodeRetry',id)
      });
  }
  async function order(c,key,name,h){
    const {m,get,post,show,route,field,empty,title,btn,note,check,when,raw,text,member,people,tasks,attr}=c;
    const {row,pair,input,job,checked,ways}=h;
    if(name==='nodePreview'){
      const {preview,request,snapshot,requestId}=key;
      const {plan:p,selection}=preview;
      return show('确认节点派工',title(snapshot.context.task.title)+
        pair([['范围',ways[p.strategy]],['截止',when(p.deadline)],['成员',member(p.member)],['候选数',p.options.length]])+
        note(p.transfer+'。'+p.returns)+note('当前判断 · '+selection.reason)+
        p.options.map((x,i)=>row(x.name+' · '+x.node.slice(0,8),x.label+' · '+x.model+(x.fallback?'（首选 '+x.fallback.from+' 额度不足，已切换）':'')+' · '+x.timeout+' 秒 · 授权至 '+when(x.expires)+
          (x.terms==='paid'?' · 按量计费，单次封顶 '+x.cents+' 美分':x.terms==='included'?' · 已确认账号内含':''),
          h.tag(selection.trace[i]?.eligible?'当前可用':'需等待',selection.trace[i]?.eligible))).join('')+
        (p.options.some(x=>x.roleSelected)?note('请确认上方最终模型。提交后不再切换模型或自动重试。'):'')+
        (selection.trace.some(x=>x.reasons?.length)?note([...new Set(selection.trace.flatMap(x=>x.reasons))].join('；')):'')+
        title('将交给设备的清单')+p.options[0].manifest.map(f=>row(f.name,f.size+' 字节 · '+f.sha256,h.tag(p.write.includes(f.name)?'修改副本':'只读'))).join('')+
        raw('委派目标、任务与计划依据',{task:snapshot.context,scope:p.context,goal:key.goal,acceptance:key.acceptance})+
        raw('调度与资源核对',selection.trace)+'<div class="co-line">'+btn('schedule','安排执行')+'</div>'+
        check('checked','授权上述设备和账号处理这份清单与上下文，并将原文、结果和证据交给主控。','1'),
        {schedule:()=>{checkCurrent(snapshot);return AgentRules.schedule(c,'device',request,preview.proof);}},
        '确认并派发',async fd=>{
          checked(fd);checkCurrent(snapshot);
          const r=await post('/nodes/jobs',{...request,confirmed:true,proof:preview.proof,requestId});
          return job(r.id);
        });
    }
    const id=key?.target||key,prior=key?.previous,previous=key?.plan;
    const data=await get('/nodes'),n=data.items.find(x=>x.id===id);
    if(!data.dispatch||!n?.access.active)throw Error('请先在主控和设备开启本项目派工。');
    const roots=n.capabilities.roots.filter(r=>n.access.policy.roots.includes(r.id)&&r.modes.length);
    if(!roots.length)throw Error('没有可用工作区。请检查设备端文件清单。');
    const others=data.items.filter(x=>x.id!==id&&x.access.active);
    const validTasks=tasks.filter(([id])=>!AgentWorkflow.preview(id).blocks.length);
    const current=prior?.taskId||validTasks.find(x=>x[0]===m.selected)?.[0]||validTasks[0]?.[0];
    if(!current||!validTasks.some(x=>x[0]===current))throw Error('没有可派发的末级任务，请先确认前置任务与当前进度。');
    const used=prior?.input,memberId=previous?.member||m.roster.find(x=>x.kind==='tester')?.id||(m.custom?m.lead:'delta');
    const form=show('新建节点作业',title(n.name,btn('device','查看设备',n.id))+
      note((prior?'重派 · '+prior.id.slice(0,8)+'。':'')+'只会提交经选择的文件。预览时已将输入送到主控，确认后才会传给执行端。')+
      '<div class="co-pair">'+field('task','委派任务',prior?validTasks.filter(x=>x[0]===current):validTasks,current)+
      field('who','执行成员',prior?people.filter(x=>x[0]===memberId):people,memberId)+'</div>'+
      text('goal','本次目标',used?.goal||m.tasks.get(current)?.title||'')+
      text('acceptance','验收条件 · 每行一项',used?.acceptance.map(a=>a.check).join('\n')||'提供原文与可复核的交付证据。')+
      '<div class="co-pair">'+field('strategy','设备选择',Object.entries(ways).filter(([id])=>!prior||id==='fixed'),'fixed')+
      field('difficulty','最低能力',Array.from('CBAS',g=>[g,g]),previous?.difficulty||'B')+'</div>'+
      '<div id="nd-others" hidden>'+note('第一台设备固定作为首选。其他设备也需开放相同标识、适配器和文件基准。')+
      (others.map(x=>check('others',x.name+' · '+x.id.slice(0,8),x.id)).join('')||empty('没有其他已授权的设备。'))+'</div>'+
      check('critical','核心任务 · 只等待固定设备','yes',previous?.critical)+
      '<div class="co-pair">'+field('minutes','有效时长',[['5','5 分钟'],['30','30 分钟'],['120','2 小时'],['1440','1 天']],'30')+
      field('priority','调度优先级',[['20','低'],['50','普通'],['90','高']],'50')+'</div>'+
      title('工程与适配器')+field('root','工作区',roots.map(x=>[x.id,x.label+' · '+x.id]),previous?.root||roots[0].id)+
      '<div id="nd-fields"></div><div id="nd-files"></div>'+
      check('previewOk','已检查任务、文件和敏感信息，允许发到本主控进行预检。','1'),
      {device:node=>route('nodeDetail',node)},'预览任务与范围',async(fd,form)=>{
        if(!fd.has('previewOk'))throw Error('请先确认预检范围。');
        const strategy=fd.get('strategy'),targets=[n.id,...strategy==='fixed'?[]:fd.getAll('others')];
        const root=roots.find(x=>x.id===fd.get('root')),files=[];
        if(strategy!=='fixed'&&targets.length===1)throw Error('请选择其他已批准的设备。');
        if(fd.get('mode')==='sync'){
          for(const [i,path] of root.files.entries()){
            const file=fd.get('file-'+i);
            if(!file?.name)continue;
            if(file.name!==path.split('/').at(-1)||file.size>98304)throw Error('请核对 '+path+' 的文件名和 96 KiB 上限。');
            const content=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
            files.push({name:path,text:content});
          }
          if(!files.length)throw Error('请先选择同步文件。');
        }
        const snapshot=AgentWorkflow.preview(fd.get('task'));
        const goal=fd.get('goal').trim(),acceptance=fd.get('acceptance').split('\n').map(x=>x.trim()).filter(Boolean);
        const frozen=await AgentWorkflow.freezeInput(snapshot,{goal,acceptance});
        const request={...frozen,member:fd.get('who'),strategy,targets,workspace:fd.get('mode'),mode:previous?.mode||'stage',
          root:root.id,adapter:fd.get('adapter'),teamRevision:m.teamRevision||0,write:fd.getAll('write'),files,
          difficulty:fd.get('difficulty'),priority:Number(fd.get('priority')),critical:fd.has('critical'),
          deadline:Date.now()+Number(fd.get('minutes'))*60000,...prior?{previousId:prior.id}:{}};
        const preview=await post('/nodes/jobs/preview',request);
        return route('nodePreview',{snapshot,request,preview,goal,acceptance,requestId:crypto.randomUUID()});
      });
    if(!form)return;
    const f=form.elements;
    function selectedModel(){
      const tool=n.capabilities.adapters.find(x=>x.id===f.adapter.value),el=form.querySelector('#nd-role-model');
      if(!el)return;
      const chosen=m.roster.find(x=>x.id===f.who.value)?.effective?.models?.find(x=>
        x.node===n.id&&x.channel==='opencode'&&x.status==='configured'&&(!n.roleQuotas?.[tool?.id]||x.quota===n.roleQuotas[tool.id]));
      const found=chosen&&(tool?.catalog?.includes(chosen.name)||tool?.catalog?.includes(chosen.name.split('#')[0]));
      el.textContent=tool?.terms!=='role'?'':chosen?'角色首选 · '+chosen.name+(found?'':' · 当前目录未找到，请重新探测'):
        '请先在「团队成员」为该角色设置本工作端的 OpenCode 模型。';
      el.hidden=!el.textContent;
    }
    const refreshFiles=()=>{
      const root=roots.find(x=>x.id===f.root.value),tool=n.capabilities.adapters.find(x=>x.id===f.adapter.value);
      form.querySelector('#nd-files').innerHTML=(tool?note(tool.name+' · '+tool.version+' · '+tool.timeout+' 秒'+(tool.model&&tool.terms!=='role'?' · '+tool.model:'')):'')+
        '<p id="nd-role-model" role="status" class="at-tip" hidden></p>'+
        (f.mode.value==='sync'?note('每份文件至多 96 KiB，总计至多 192 KiB。仅支持 UTF-8。可跳过无关文件。')+
          root.files.map((x,i)=>'<label>'+esc(x)+'<input type="file" name="file-'+i+'"></label>').join(''):
          note('固定工作区将读取设备已登记的完整清单，成功后回传所列原文。')+raw('固定清单',root.manifest,true))+
        (tool?.write?title('允许修改的副本文件')+root.write.map(n=>check('write',n,n,previous?.write.includes(n))).join(''):'');
      selectedModel();
    };
    f.who.onchange=selectedModel;
    const refreshRoot=()=>{
      const r=roots.find(x=>x.id===f.root.value);
      const list=n.capabilities.adapters.filter(x=>r.actions.includes(x.id)&&n.access.policy.adapters.includes(x.id));
      form.querySelector('#nd-fields').innerHTML='<div class="co-pair">'+field('mode','输入方式',r.modes.map(x=>[x,x==='sync'?'同步文件':'远端固定工作区']),previous?.workspace||r.modes[0])+
        field('adapter','工具',list.map(x=>[x.id,x.name+' · '+x.grade]),previous?.adapter||list[0]?.id)+'</div>';
      f.mode.onchange=refreshFiles;f.adapter.onchange=refreshFiles;refreshFiles();
    };
    f.root.onchange=refreshRoot;
    f.strategy.onchange=()=>form.querySelector('#nd-others').hidden=f.strategy.value==='fixed';
    f.task.onchange=()=>{f.goal.value=m.tasks.get(f.task.value)?.title||'';};
    refreshRoot();
  }
  return {detail,order};
})();
