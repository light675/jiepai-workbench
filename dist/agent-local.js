'use strict';
const AgentLocal=(()=>{
  const api=AgentClient.request,flow=AgentWorkflow;
  const btn=(action,label,style='')=>'<button type="button" class="ag-btn '+style+'" data-exec="'+action+'">'+esc(label)+'</button>';
  const modes={read:'只读分析',patch:'隔离副本改动'};
  const terms={local:'本机 Ollama',subscription:'已有 ChatGPT 登录',free:'免费模型',role:'按角色选择 OpenCode',included:'账号内含',paid:'按量计费'};
  const when=ms=>new Date(ms).toLocaleString('zh-CN',{hour12:false});
  const line=(label,value)=>'<p><b>'+esc(label)+'</b>'+esc(value)+'</p>';
  const toolName=r=>r.localOnly?'OpenCode · 本机 Ollama':r.channel==='codex'?'Codex CLI · '+r.account:
    r.freeOnly?'OpenCode · 免费模型':r.channel+' · '+r.account;
  function approval(data){
    return '<h3>本机独立工作区</h3><p>仅此项目可以使用下方目录。授权有效期最长七天，可随时撤销。不会读取其他项目。</p>'+
      '<pre class="ag-evidence" style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(data.location)+'</pre>'+
      '<p>在这里放入供模型查看的文本文件。每次提交前可核对所选文件和全文，原文件只读。</p>'+
      '<p>将核对 '+esc(data.resources.map(toolName).join('、'))+' 的程序、登录及模型目录。核对不会向模型发送任务或调用推理。</p>'+
      '<label class="ex-check"><input type="checkbox" name="space" required>允许本项目使用独立目录并检查以上工具</label>'+
      '<p role="status" data-local-progress></p>';
  }
  async function activateSpace(m,data,approved,live){
    if(!approved)throw Error('请先核对本机工作区和工具清单。');
    const s=await flow.ensure(m.project.id);
    if(!live()||s.projectId!==m.scope?.projectId||s.generation!==m.scope.generation||s.instance!==m.scope.instance)throw Error('工作区已变更，请重新核对。');
    await api('/execution/activate',{...s,confirmed:true,space:data.challenge});
    if(!live())return;
    const roster=await api('/teams/roster?'+new URLSearchParams(s));
    if(!live())return;
    AgentTeam.apply(m,roster);
    for(const [i,target] of data.resources.entries()){
      if(!live())return;
      const output=dialog.querySelector('[data-local-progress]');
      if(output)output.textContent='核对目录 '+(i+1)+' / '+data.resources.length+' · '+toolName(target);
      await api('/execution/probe',{...s,resource:target.id},{signal:AbortSignal.timeout(62000)});
    }
  }
  function details(r){
    const x=r.local,plan=x.plan,d=r.artifact?.diff;
    const usage=x.stats?.usage;
    const patches=d?.patches.map(p=>'<p>'+esc(p.file+' · 第 '+p.line+' 行')+'</p><pre class="ex-minus">'+esc(p.before)+'</pre>'+
      '<pre class="ex-plus">'+esc(p.after)+'</pre>').join('');
    return '<details class="ag-evidence ex-receipt" open><summary>'+esc((x.fixture?'进程替身':'本机 CLI')+' · '+modes[x.mode])+'</summary>'+
      '<p>'+esc(plan.channel+' '+(x.version||'')+' · '+plan.nodeName)+'</p>'+
      (plan.fallback?'<p>首选额度不足 · '+esc(plan.fallback.from)+'，已使用已确认的备用模型。</p>':'')+
      '<p>指定模型 · '+esc(x.model)+'</p><p>程序回报 · '+esc(x.stats?.reportedModel||'未返回独立模型名')+'</p>'+
      '<p>'+esc(plan.label)+' · '+esc(x.workspace)+'</p>'+
      '<p>结束状态 · '+esc(x.outcome||'未收到回执')+' · 退出码 '+esc(x.exitCode??'未知')+'</p>'+
      (usage?'<p>输入 '+esc(usage.input??'未知')+' · 输出 '+esc(usage.output??'未知')+' Token · 费用未知</p>':'')+
      '<small>基准 SHA-256</small><pre>'+esc(x.baseline)+'</pre>'+
      (d?'<p>依据 · '+esc(d.evidence.name+' 第 '+d.evidence.line+' 行')+'</p><pre>'+esc(d.evidence.quote)+'</pre>'+
        (patches?'<h3>副本差异 · 未合并</h3>'+patches:'<p>只读交付，副本内容未变化。</p>')+
        '<p class="ag-warning">上述原文与差异已定位。功能与验收条件仍需独立复核。</p>':'')+'</details>';
  }
  function reconcile(r,shell,perform,select){
    const form=shell('核对中断的本机进程','ag-cli-check','<p>服务无法自动续接这次运行。请在执行端核对原进程及副本，确认已停止后可解除占用。再次派发会创建独立副本。</p>'+
      '<p>'+esc(r.local.workspace)+'</p><label>核对依据<textarea name="reason" required maxlength="500" rows="3"></textarea></label>'+
      '<label class="ex-check"><input type="checkbox" name="confirmed" required>已核实原执行端停止</label>','记录核对结论');
    form.onsubmit=e=>{
      e.preventDefault();
      perform(async()=>{
        const next=await api('/runs/'+r.id+'/actions',{action:'reconcile',confirmedStopped:form.elements.confirmed.checked,reason:form.elements.reason.value});
        dialog.close();select(next);
      });
    };
  }
  async function open(m,id,previous,{perform,select,team}){
    const scope=await flow.ensure(m.project.id);
    m.scope=scope;
    const query='?'+new URLSearchParams(scope);
    const task=flow.preview(id);
    const before=previous?.input;
    let values={goal:before?.goal||m.previewDrafts['task:'+id]?.goal||task.context.task.description||task.context.task.title,
      acceptance:before?.acceptance.map(x=>x.check).join('\n')||m.previewDrafts['task:'+id]?.acceptance||'核对「'+task.context.task.title+'」的交付结果'};
    const prior=previous?.local?.plan;
    let data=await api('/execution'+query),resourceId=data.resources?.find(x=>x.id===prior?.resource)?.id||
      data.resources?.find(x=>x.channel===previous?.executor)?.id||data.resources?.[0]?.id;
    let chosen=previous?.member||'',frozen,requestId,revoking=false,inputRevision=0;
    let chosenFiles=prior?.files.map(f=>f.name),chosenWrite=prior?.write;
    const current=()=>data.resources?.find(x=>x.id===resourceId);
    if(prior&&data.spaces&&(!current()?.localOnly||prior.resource!==resourceId||prior.terms!=='local'))chosenFiles=[];
    const label=x=>toolName(x)+' · '+(x.model==='@role'?'按角色选择':x.model)+' · '+modes[x.mode];
    const status=x=>x?.stage==='failed'?'不可用 · '+x.reason:x&&Date.now()-x.at>=600000?'预检已过期，请重新核对程序与模型':
      x?.stage==='tested'?'已实测':x?.stage==='fixture'?'仅进程替身':x?.stage==='connected'?'节点已核对，尚未完成交付':'仅配置，未核对';
    function now(){
      const s=flow.scope();
      if(!form.isConnected||!dialog.open||s?.generation!==scope.generation||s.instance!==scope.instance||s.projectId!==scope.projectId||pendingSync)
        throw Error('项目或浏览器绑定已变化，请重新预览。');
    }
    modal('本机 CLI · '+task.context.task.title,'<form id="ag-local" class="ag-form" autocomplete="off"></form>');
    const form=dialog.querySelector('#ag-local');
    async function refresh(){
      const next=await api('/execution'+query);now();
      if(next.authorized&&next.teamRevision!==m.teamRevision){
        const roster=await api('/teams/roster'+query);now();AgentTeam.apply(m,roster);
      }
      const before=current();
      data=next;resourceId=current()?.id||data.resources?.[0]?.id;
      const after=current();
      if(data.spaces&&(!data.authorized||['id','channel','provider','account','localOnly'].some(k=>before?.[k]!==after?.[k]))){
        chosenFiles=null;chosenWrite=null;
      }
      render();
    }
    function render(){
      const a=current(),c=a?.check,roster=m.roster;
      const candidates=a?.matches.filter(r=>!r.reason)||[];
      const eligible=candidates.find(r=>r.member===chosen)||candidates[0];
      chosen=eligible?.member||'';
      const canStart=eligible&&c&&c.stage!=='failed'&&Date.now()-c.at<600000&&!task.blocks.length&&m.control==='open'&&!AgentViews.isLive(m.latest.get(id));
      const help='<details class="ag-evidence"><summary>执行器与权限边界</summary>'+
        Object.values(data.adapters).map(x=>'<p><b>'+esc(x.name)+'</b> · '+esc(x.modes.map(k=>modes[k]).join(' / '))+' · '+esc(x.stream)+
          '</p><p>'+esc(x.session)+'。可请求取消，不支持原地暂停。'+esc(x.network)+'。</p>').join('')+
        '<p>通过执行端授权文件指定目录、文件、程序和模型。任务只能使用明示的文件清单。模型不获得命令行工具，改动由服务核对原文后写入独立副本。</p></details>';
      let content=data.fixture?'<p class="ag-warning">验收环境 · 进程替身，不代表真实模型联调。</p>':'';
      let submit='',disabled=false;
      if(!data.authorized&&data.spaces){
        content+=approval(data);submit='启用并核对目录';
      }else if(!data.authorized){
        content+='<p class="ag-warning">'+esc(data.reason||'请先取得本机授权。')+'</p>'+
          '<p>请在节点运行 <code>node agent/permit.cjs</code> 生成限时授权，在启动服务前指定独立授权文件。请勿输入 API Key 或登录密码。</p>';
        if(data.available){
          content+='<label>本次授权码<input name="code" type="password" autocomplete="new-password" required maxlength="128"></label>';
          submit='绑定本项目';
        }
      }else if(revoking){
        content+='<p>撤销后会停止本项目的本机运行。历史结果与独立副本保留。'+(data.spaces?'可重新确认启用。':'再次使用需要节点签发新授权。')+'</p>'+btn('keep','保留授权');
        submit='确认撤销';
      }else if(frozen){
        const v=frozen.view,p=v.plan;
        content+='<h3>最后核对 · '+esc(modes[p.mode])+'</h3><div class="ag-facts">'+
          line('项目',m.project.name)+line('成员',roster.find(r=>r.id===p.member)?.name||'未知')+
          (p.fallback?line('已切换备用模型',p.fallback.from+' · '+p.fallback.reason):'')+
          line('程序',p.channel+' '+c.version)+line('指定模型',p.model)+line('调用范围',terms[p.terms]+(p.upperCents?' · 单次封顶 '+p.upperCents+' 美分':'')+' · '+p.nodeName)+
          line('输入内容',p.inputBytes+' 字节，'+p.files.length+' 个文件')+line('允许改动',p.write.join('、')||'无')+
          (p.engineering?line('工程交付',p.engineering.kind+' · '+(p.engineering.branch||'文件快照')+' · '+p.engineering.baseline.slice(0,12)):'')+
          AgentHandover.manifest(p.memory)+
          line('时限',Math.round(p.timeoutMs/1000)+' 秒，授权至 '+when(v.expiresAt))+'</div>'+
          '<details class="ag-evidence" open><summary>展开核对实际输入 · 包括文件正文与任务上下文</summary><pre>'+esc(v.input)+'</pre></details>'+
          '<details class="ag-evidence"><summary>文件版本与输入摘要</summary><pre>'+esc(JSON.stringify({files:p.files,input:p.inputDigest},null,2))+'</pre></details>'+
          '<p class="ag-warning">'+(p.terms==='local'?'内容将提交给本机模型服务。':'内容会离开本机，提交给指定的模型服务。')+
          '不允许模型调用工具。本机只在独立副本中应用获准差异，不会合并或发布。</p>'+
          (previous?'':'<label>执行方式<select name="queueMode"><option value="">立即执行</option>'+
            '<option value="assign">按指定成员排队</option><option value="smart">智能排队 · 限已核对成员</option>'+
            '<option value="claim">由已核对成员领取</option></select></label>'+
            '<details class="ag-evidence"><summary>排队选项 · 难度、时限与资源保留</summary>'+
            AgentCapacity.dispatch(AgentCollab.tools)+'</details>')+
          '<label class="ex-check"><input name="confirm" type="checkbox" required>我已核对并允许本次输入、资源与修改范围</label>'+btn('edit','返回检查');
        submit=previous?'确认新开运行':'确认本次调用';
      }else{
        content+='<div class="ag-line"><strong>'+esc(data.label)+'</strong>'+btn('revoke','撤销本机授权')+'</div>'+
          '<small>授权至 '+esc(when(data.expiresAt))+' · 可读 '+data.files.length+' 个文件</small>'+
          (data.spaces?'<details class="ag-evidence"><summary>查看项目目录与文件规则</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+esc(data.location)+'</pre><p>仅显示此目录首层的 README.md 和至多 47 个可用文本文件，每个不超过 96 KiB。添加文件后可重新读取。</p>'+btn('reload','重新读取文件')+'</details>':'')+
          '<label>授权模型与运行方式<select name="resource">'+data.resources.map(x=>option(x.id,label(x),resourceId)).join('')+'</select></label>'+
          '<div class="ag-facts">'+line('账号别名',a.provider+' · '+a.account)+line('来源',a.localOnly?'本机 Ollama · 仅回环':a.endpoint||terms[a.terms])+
          line('检查',status(c)+(c?.version?' · '+c.version:''))+
          (a.check?.catalog?line('已发现模型',a.check.catalog.length+' 项'):'')+
          line('读取上限',data.spaces?(a.localOnly?'仅发送下方勾选文件':'外部通道，请重新勾选要发送的文件'):data.files.join('、'))+line('写入上限',a.mode==='patch'?data.write.join('、'):'无')+'</div>'+
          '<details class="ag-evidence"'+(data.spaces&&!a.localOnly?' open':'')+'><summary>本次文件范围 · 可以缩小授权</summary>'+data.files.map(name=>
            '<div class="co-file"><label class="ex-check"><input type="checkbox" name="files" value="'+esc(name)+'" '+
            ((chosenFiles||(data.spaces?(a.localOnly?['README.md']:[]):data.files)).includes(name)?'checked':'')+'>读取 '+esc(name)+'</label>'+
            (a.mode==='patch'&&data.write.includes(name)?'<label class="ex-check"><input type="checkbox" name="write" value="'+esc(name)+'" '+
            ((chosenWrite||data.write).includes(name)?'checked':'')+'>副本写入</label>':'')+'</div>').join('')+'</details>'+
          '<div class="ag-actions">'+btn('probe','核对程序与模型')+btn('team','团队与资源')+'</div>'+
          (candidates.length?'<label>可用成员<select name="member">'+candidates.map(y=>{
            const m=roster.find(z=>z.id===y.member);
            return option(y.member,m?m.name+' · '+m.role+(y.name?' · '+y.name:'')+(y.fallback?' · 备用':''):'请刷新团队',chosen);
          }).join('')+'</select></label>':'<p class="ag-warning">请在团队中匹配上述接入方式、模型标识、服务地址和账号。授权本机节点读取，外部调用需联网，修改需副本写入权。</p>')+
          a.matches.filter(x=>x.reason).map(x=>'<small>'+esc((roster.find(r=>r.id===x.member)?.name||'成员')+' · '+x.reason)+'</small>').join('')+
          '<label>本次目标<textarea name="goal" required maxlength="4000" rows="2" '+(previous?'readonly':'')+'>'+esc(values.goal)+'</textarea></label>'+
          '<label>验收条件 · 每行一条<textarea name="acceptance" required maxlength="16000" rows="3" '+(previous?'readonly':'')+'>'+esc(values.acceptance)+'</textarea></label>'+
          (task.blocks.length?'<p class="ag-warning">'+esc(task.blocks.join('。'))+'</p>':'')+
          (m.control!=='open'||AgentViews.isLive(m.latest.get(id))?'<p class="ag-warning">已有在途任务或项目暂停派发，可撤销本机授权。</p>':'');
        submit='预览本次输入';disabled=!canStart;
      }
      form.innerHTML='<div class="dialog-body">'+content+help+'<p class="form-error" role="alert" hidden></p><small role="status"></small></div>'+
        '<div class="dialog-actions">'+cancelButton()+(submit?'<button class="ag-btn ag-primary" type="submit" '+(disabled?'disabled':'')+'>'+esc(submit)+'</button>':'')+'</div>';
      form.querySelector('[type=submit]')?.toggleAttribute('data-locked',disabled);
      dialog.scrollTop=0;
    }

    form.oninput=e=>{
      inputRevision++;
      const k=e.target.name;
      if(k==='resource'){resourceId=e.target.value;if(data.spaces)chosenFiles=null;render();}
      if(k==='member')chosen=e.target.value;
      if(k==='files'||k==='write'){
        const row=e.target.closest('.co-file');
        if(k==='files'&&!e.target.checked&&row.querySelector('[name=write]'))row.querySelector('[name=write]').checked=false;
        if(k==='write'&&e.target.checked)row.querySelector('[name=files]').checked=true;
        chosenFiles=new FormData(form).getAll('files');
        if(current()?.mode==='patch')chosenWrite=new FormData(form).getAll('write');
      }
      if(k==='goal'||k==='acceptance'){
        values[k]=e.target.value;
        form.dataset.edited='true';
      }
    };
    form.onclick=e=>{
      const action=e.target.closest('[data-exec]')?.dataset.exec;
      if(!action||m.busy)return;
      e.preventDefault();
      if(action==='team'){
        if(!previous){
          m.previewDrafts['task:'+id]={...values,member:chosen,scenario:'success'};
        }
        dialog.close();return team();
      }
      if(action==='edit'){frozen=null;return render();}
      if(action==='keep'){revoking=false;return render();}
      if(action==='revoke'){revoking=true;return render();}
      if(action==='reload')return perform(refresh);
      if(action==='probe')perform(async()=>{
        now();
        const target=resourceId;
        form.querySelector('[role=status]').textContent='请稍候，正在检查指定程序、已有登录和模型…';
        const check=await api('/execution/probe',{...scope,resource:target},{signal:AbortSignal.timeout(62000)});
        now();await refresh();
        if(check.stage==='failed')throw Error(check.reason);
      });
    };
    form.onsubmit=e=>{
      e.preventDefault();
      if(m.busy||pendingSync||form.querySelector('[type=submit]')?.disabled)return;
      perform(async()=>{
        now();
        if(!data.authorized&&data.spaces){
          await activateSpace(m,data,form.elements.space.checked,()=>form.isConnected&&dialog.open&&!pendingSync);
          if(form.isConnected&&dialog.open){now();await refresh();}
          return;
        }
        if(!data.authorized){
          const code=form.elements.code.value.trim();
          form.elements.code.value='';
          await api('/execution/activate',{...scope,code});
          now();return refresh();
        }
        if(revoking){
          await api('/execution/revoke',scope);
          dialog.close();m.notice='已撤销本机授权，原运行的停止结果可在记录中查看。';return;
        }
        if(frozen){
          if(!form.elements.confirm.checked)throw Error('请先确认输入清单。');
          const source=await flow.ensure(m.project.id);
          now();
          if(source.generation!==scope.generation||ProjectAccess.diff(task.context,flow.preview(id).context).length)
            throw Error('个人任务已变化，请重新预览。');
          if(form.elements.queueMode?.value){
            await AgentQueue.localOrder(scope,frozen,requestId,form.elements.queueMode.value,AgentCapacity.task(new FormData(form)));
            delete m.previewDrafts['task:'+id];dialog.close();m.notice='已提交本机派工，请到「协作 → 派工队列」核对状态。';return;
          }
          const saved=await api('/runs',{...frozen.fields,requestId,executor:frozen.view.plan.channel,mode:'stage',
            confirmed:true,proof:frozen.view.proof,...(previous?{previousId:previous.id}:{})});
          delete m.previewDrafts['task:'+id];
          dialog.close();select(saved);return;
        }
        const resource=current(),member=resource.matches.find(x=>x.member===chosen&&!x.reason);
        if(!member||!resource.check)throw Error('请先核对资源与成员授权。');
        const version=inputRevision,entry=new FormData(form),files=entry.getAll('files'),write=entry.getAll('write');
        if(!files.length)throw Error('请在「本次文件范围」中选择要发送的文件。');
        const checkInput=()=>{now();if(version!==inputRevision)throw Error('输入范围已变化，请重新预览。');};
        const b=await flow.freezeInput(task,{goal:values.goal,acceptance:values.acceptance.split('\n').map(x=>x.trim()).filter(Boolean)});
        checkInput();
        if(previous&&(previous.bindingId!==b.bindingId||previous.revision!==b.expectedRevision))throw Error('原任务已更新，请按最新修订新建委派。');
        const fields={...b,resource:resource.id,model:member.model,member:member.member,teamRevision:data.teamRevision,checkId:resource.check.id,
          files,write};
        const view=await api('/execution/preview',fields);
        checkInput();frozen={view,fields};requestId=crypto.randomUUID();
        render();
      });
    };
    render();
  }
  return Object.freeze({open,reconcile,details,approval,activateSpace,toolName});
})();
