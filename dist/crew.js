'use strict';
window.Crew=(()=>{
  let last=0;
  const slots=new WeakMap();
  const views=new Map();
  const identity=m=>new URLSearchParams(m.scope).toString();
  const esc=s=>String(s).replace(/[&<>"']/g,a=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[a]));
  async function send(m,body){
    const result=await AgentClient.request('/crew/messages',{...m.scope,...body});
    if(result.notice){
      m.notice=result.notice;
      // Even after the transient banner is dismissed, keep the real delivery
      // receipt with this message. A stored message need not have queued work.
      m.receipts=[{id:result.id||body.id,channel:body.channel,note:result.notice,queued:result.scheduled>0},
        ...(m.receipts||[]).filter(x=>x.id!==body.id)].slice(0,500);
    }
    return result;
  }
  const sameRun=(a,b)=>a?.state==='running'&&b.state==='running'&&a.id===b.id&&a.member===b.member&&
    a.channel===b.channel&&a.startedAt===b.startedAt;
  function update(m,crew){
    const lastJobs=new Map((m.crew?.jobs||[]).map(j=>[j.id,j]));
    for(const job of crew.jobs){
      const last=lastJobs.get(job.id);
      if(sameRun(last,job)&&last.preview?.length>(job.preview||'').length)job.preview=last.preview;
    }
    m.crew=crew;
    slots.get(m)?.refreshWork?.();
    sync(m);
  }
  // Packets contain the cumulative text, never a delta or a final reply.
  // Patch only the running entry. Keep selection, IME and scroll position intact.
  function sync(m,only){
    const view=slots.get(m),log=document.querySelector('#ag-root .ag-log');
    if(!view||view.scope!==identity(m)||!log||log.dataset.crew!==String(view.id)||log.dataset.room!==m.channel)return;
    const nearEnd=log.scrollHeight-log.scrollTop-log.clientHeight<=2;
    let changed=false;
    for(const el of log.querySelectorAll('[data-crew-preview]')){
      const id=el.dataset.crewPreview;
      if(only&&id!==only.id)continue;
      const job=only||m.crew.jobs.find(j=>j.id===id);
      if(job?.state!=='running'||job.channel!==m.channel)continue;
      const text=job.preview||'';
      if(el.textContent===text)continue;
      el.textContent=text;changed=true;
    }
    if(changed&&nearEnd)log.scrollTop=log.scrollHeight;
  }
  function preview(m,packet){
    if(!packet||typeof packet.preview!=='string'||m.channel!==packet.channel)return;
    const job=m.crew?.jobs?.find(j=>j.id===packet.id&&j.channel===packet.channel&&j.member===packet.member);
    if(job?.state!=='running'||(job.preview||'').length>packet.preview.length)return;
    job.preview=packet.preview;
    sync(m,job);
  }
  function receiver(m,draw){
    const scope=identity(m);
    let view=slots.get(m);
    if(!view||view.scope!==scope){
      if(view)views.delete(view.id);
      view={id:++last,m,scope,pending:new Set(),generation:0,effortMembers:new Map()};
      slots.set(m,view);views.set(view.id,view);
      if(views.size>5)views.delete(views.keys().next().value);
    }
    view.draw=draw;
    const version=view.generation;
    return crew=>{
      if(identity(m)===scope&&view.generation===version&&slots.get(m)===view)update(m,crew);
    };
  }
  async function pull(m,draw){
    const apply=receiver(m,draw);
    apply(await AgentClient.request('/crew?'+identity(m)));
  }
  function targets(m,profile){
    if(profile)return {person:profile};
    const direct=m.roster.find(r=>r.id===m.channel);
    if(direct)return {person:direct};
    const room=AgentDiscussion.audience(m,m.channel);
    const people=m.roster.filter(r=>room.includes(r.id));
    const choices=people.filter(r=>m.crew?.efforts?.[r.id]?.model);
    const members=choices.length?choices:people;
    const selected=slots.get(m)?.effortMembers.get(m.channel);
    const mentions=m.linked?.[m.channel]?.mentions||[];
    const person=members.find(r=>r.id===selected)||members.find(r=>mentions.includes(r.id))||
      members.find(r=>r.id===m.lead)||members[0];
    return {person,members};
  }
  const effortOption=(id,text,selected)=>'<option value="'+esc(id)+'"'+(selected===id?' selected':'')+'>'+esc(text)+'</option>';
  function effort(m,profile){
    if(m.sample||!m.scope||m.health?.capabilities?.simulate)return '';
    const v=slots.get(m),{person,members}=targets(m,profile);
    if(!person)return '';
    const id=person.id,config=m.crew?.efforts?.[id],value=config?.value||'default';
    const levels=Array.isArray(config?.levels)?config.levels:[];
    const available=config?.available&&config?.model&&config?.channel&&(levels.length||value!=='default');
    const obsolete=value!=='default'&&!levels.includes(value);
    const model=config?.model||person.effective?.models?.find(x=>x.status==='configured')?.name||'';
    const displayed=config?.effectiveModel||model;
    const readonly=!v||m.loadingTeam||m.expired||m.issue||m.fromHosting||v.savingEffort;
    const notice=v?.effortNotice;
    const hint=config?.hint||(!model?'请先为成员配置模型':obsolete?'当前档位已失效，请重新选择':available?'仅对本项目的后续调用生效':'当前模型使用默认强度');
    const status=notice?.member===id&&notice.model===model?notice:null;
    const title=person.name+' · '+hint;
    const values=['default',...new Set([...(available?levels:[]),value].filter(x=>x&&x!=='default'))];
    return '<span class="crew-effort" data-crew-effort="'+(profile?'profile':'chat')+'" data-member="'+esc(id)+
      '" data-view="'+(v?.id||'')+'" data-model="'+esc(model)+'" data-channel="'+esc(config?.channel||'')+
      '" data-expected="'+esc(value)+'" aria-busy="'+!!v?.savingEffort+'">'+
      (members?'<select data-ag-change="effort-member" aria-label="选择要调整推理强度的成员" title="仅切换设置对象，不会点名或发消息"'+
        (readonly?' disabled':'')+'>'+members.map(p=>effortOption(p.id,p.name+' · '+StudioUI.role(p),id)).join('')+'</select>':'')+
      '<span data-effort-model title="'+esc(displayed||hint)+'">'+esc(displayed||(m.loadingTeam?'正在读取模型…':'未配置模型'))+'</span>'+
      '<label>'+(config?.preference?'推理偏好':'推理')+'<select data-ag-change="effort" aria-label="'+esc(person.name)+'的推理强度" title="'+esc(title)+'"'+
        (readonly||!available?' disabled':'')+'>'+values.map(x=>effortOption(x,StudioUI.effortLabel(x,config?.defaultLevel),value)).join('')+'</select></label>'+
      '<small data-effort-status role="status" aria-live="polite" data-error="'+!!status?.error+'">'+
      esc(status?.text||(profile||obsolete?hint:!available&&config?.hint||''))+'</small></span>';
  }
  function changeEffort(m,target,perform,draw){
    const root=target.closest('[data-crew-effort]'),v=slots.get(m);
    if(!v||!root||v.id!==Number(root.dataset.view)||v.scope!==identity(m)||m.sample||m.expired||m.fromHosting)return;
    const profile=root.dataset.crewEffort==='profile'?m.roster.find(r=>r.id===m.member):null;
    const {person,members}=targets(m,profile);
    const {member,model,channel,expected}=root.dataset,value=target.value;
    const reset=()=>{target.value=target.dataset.agChange==='effort-member'?member:expected;draw();};
    if(!person||person.id!==member||v.savingEffort||m.busy||m.issue||m.loadingTeam)return reset();
    if(target.dataset.agChange==='effort-member'){
      if(!members?.some(r=>r.id===value))return reset();
      v.effortMembers.set(m.channel,value);
      return draw();
    }
    const cfg=m.crew?.efforts?.[member];
    if(!cfg?.available||!model||!channel||model!==cfg.model||channel!==cfg.channel||cfg.value!==expected||
       value!=='default'&&(!Array.isArray(cfg.levels)||!cfg.levels.includes(value)))return reset();
    if(value===expected)return;
    return perform(async()=>{
      const valid=()=>!m.expired&&slots.get(m)===v&&identity(m)===v.scope;
      ++v.generation;
      v.savingEffort=true;
      v.effortNotice={member,model,text:'保存中…'};
      draw();
      try{
        const next=await AgentClient.request('/crew/effort',{...m.scope,member,model,channel,value,expected});
        if(!valid())return;
        const saved=next?.efforts?.[member];
        if(!saved||saved.model!==model||saved.channel!==channel||saved.value!==value)
          throw Error('成员设置已变化，请刷新后核对。');
        update(m,next);
        const success=v.effortNotice={member,model,text:saved.preference?'已保存 · 下次任务或新终端生效':'已保存 · 下次调用生效'};
        setTimeout(()=>{if(valid()&&v.effortNotice===success){v.effortNotice=null;v.draw();}},3000);
      }catch(e){
        if(valid())v.effortNotice={member,model,error:true,text:e.message||'未确认保存结果，请刷新后核对。'};
      }finally{
        ++v.generation;
        v.savingEffort=false;
      }
    });
  }
  function warning(m){
    if(m.sample||m.loadingTeam||!m.scope||!m.crew)return '';
    const room=AgentDiscussion.audience(m,m.channel);
    const direct=m.roster.find(x=>x.id===m.channel);
    const mentions=m.linked[m.channel]?.mentions||[];
    const targets=direct?[direct]:m.roster.filter(x=>room.includes(x.id)&&(mentions.includes(x.id)||mentions.includes('all')));
    const blocked=targets.filter(x=>m.crew.readiness?.[x.id]?.ready===false);
    const member=blocked[0],info=m.crew.readiness?.[member?.id];
    if(!info||m.issue)return '';
    const {code,message}=info;
    const next={
      TEAM:['teams','选择团队'],APPLY_TEAM:['teams','应用团队'],NO_MODEL:['roles','配置模型'],
      CHAT_OFF:['tools','对话授权'],MODEL_UNAVAILABLE:['roles','检查模型'],OFFLINE:['tools','检查工作端']
    }[code];
    const label=(direct?'':member.name+(blocked.length>1?' 等 '+blocked.length+' 人':'')+' · ')+message;
    return '<div class="crew-warning" role="status" data-readiness="'+esc(code)+'"><span>'+esc(label)+'</span>'+
      (next?'<button type="button" class="ag-btn ag-quiet" data-ag="configure-'+next[0]+'" data-id="'+esc(member.id)+'">'+next[1]+'</button>':'')+'</div>';
  }
  function progress(m){
    const jobs=new Map(),notices=new Map();
    if(!m.sample){
      for(const x of m.receipts||[])if(x.channel===m.channel)notices.set(x.id,x);
      for(const j of m.crew?.jobs||[]){
        if(j.channel!==m.channel||!j.messageId)continue;
        if(!jobs.has(j.messageId))jobs.set(j.messageId,[]);
        jobs.get(j.messageId).push(j);
      }
    }
    return message=>{
      if(!message||message.channel!==m.channel)return '';
      const receipt=notices.get(message.id);
      const note=receipt?'<small class="crew-receipt" data-queued="'+receipt.queued+'">'+esc(receipt.note)+'</small>':'';
      return note+(jobs.get(message.id)||[]).map(j=>{
        const prompt=j.state==='running'&&StudioUI.terminalHint(m,j.member);
        const label=prompt?'待你核对':((j.coordination||j.directive==='failure-review')&&StudioUI.labelFor(j)[0])||
          (j.direct&&({running:'CLI 执行中',failed:'执行失败',interrupted:'执行中断',done:'本轮结束'})[j.state])||
          {queued:'排队中',waiting:'等待工作端',running:'回复中',stopping:'停止中',paused:'已暂停',
          stopped:'已停止',failed:'回复失败',interrupted:'回复中断',done:'已回复'}[j.state]||'状态未知';
        const name=m.roster.find(x=>x.id===j.member)?.name||'已归档成员';
        const reason=prompt?' · '+prompt:j.reason&&j.reason!==label?' · '+j.reason:'';
        const past=StudioUI.historical(j);
        const caution=!past&&j.direct&&['failed','interrupted'].includes(j.state)?' · 未自动重试，请先核对工程改动。':'';
        const status=[past?'历史':'',label,StudioUI.handoffLabel(m,j)].filter(Boolean).join(' · ');
        return '<div class="crew-job" data-job-state="'+esc(past?'history':j.state)+'"><span>'+esc(name+' · '+status)+
          StudioUI.modelRecord(j)+esc(reason+caution)+'</span>'+
          (j.state==='running'?'<p data-crew-preview="'+esc(j.id)+'"></p>':'')+'</div>';
      }).join('');
    };
  }
  const activeJob=j=>['queued','waiting','running','paused','stopping'].includes(j.state);
  // Only intercept explicit user shortcuts in the director chat. The service
  // still parses the original text and checks the grant independently.
  function workMessage(m,text){
    const work=m.crew?.work;
    if(!work||m.sample||!m.scope||m.channel!==m.lead||m.health?.capabilities?.simulate)return;
    const first=text.trim().replace(/^@[^\s，,：:]+[\s，,：:]+/u,'')
      .replace(/^(?:请|麻烦你|现在|可以了?|同意|确认|按方案|按计划|我们|就这样|好的?|OK|那就|总设计师|[，,。\s])+/iu,'')
      .split(/[，。!！,\n：:]/,1)[0].trim();
    if(/^(?:修改执行|动手吧|(?:直接|立即)?(?:开始执行|开始实施|开始开发|开始工作|继续执行|开工|开始)(?:吧|了)?|(?:开始执行(?:并|后)?)?(?:自动(?:进入|推进到|进行|开始|继续)?下(?:一|个|一个)?阶段|自动推进(?:后续|所有|全部|各个)?阶段|持续(?:推进|工作|调度|执行)|连续执行|自动执行全部阶段|自动继续)(?:吧|即可|执行)?)$/u.test(first))return work;
  }
  function resumable(m){
    const c=m.crew;
    return !m.issue&&!m.expired&&!m.sample&&!m.fromHosting&&!m.loadingTeam&&m.scope&&m.channel===m.lead&&
      !m.health?.capabilities?.simulate&&c?.work?.enabled&&c.work.challenge&&c.mode==='open'&&
      m.control==='open'&&!c.jobs.some(activeJob)&&c.resumeFrom;
  }
  function resumeWork(m,id,valid,perform){
    const view=slots.get(m);
    if(!view||!valid()||view.scope!==identity(m)||!id||resumable(m)!==id||view.pending.has('resume'))
      throw Error('当前调度或授权已变化，请刷新核对。');
    return perform(async()=>{
      ++view.generation;view.pending.add('resume');view.draw();
      try{
        const crew=await AgentClient.request('/crew/resume',{...m.scope,job:id,workChallenge:m.crew.work.challenge});
        if(valid()&&view.scope===identity(m)&&slots.get(m)===view){
          update(m,crew);
          m.notice='已交总设计师先核对工程改动，再继续调度。';
        }
      }finally{++view.generation;view.pending.delete('resume');}
    });
  }
  function workButton(m){
    const c=m.crew,w=c?.work;
    if(!w||m.sample||!m.scope||m.channel!==m.lead||m.health?.capabilities?.simulate)return '';
    const jobs=c.jobs.filter(j=>j.direct&&activeJob(j));
    const state=['running','stopping','waiting','queued','paused'].find(s=>jobs.some(j=>j.state===s));
    const id=resumable(m),pending=slots.get(m)?.pending.has('resume');
    const resume=id?'<button type="button" class="ag-btn" data-ag="resume-work" data-id="'+esc(id)+
      '" title="总设计师先核对已有工程改动，再继续调度，不重复执行旧请求。"'+
      (pending?' disabled':'')+'>'+(pending?'提交中…':'继续调度')+'</button>':'';
    const label=m.issue?'连接中断':StudioUI.terminalHint(m,m.lead)?'待你核对':(w.enabled&&StudioUI.review(m,!!state))||
      {running:'CLI 执行中',stopping:'停止中',waiting:'等待工作端',queued:'开工排队中',paused:'已暂停'}[state]||
      (w.enabled?'工程已授权':w.granted?'授权已失效':w.available?'未授权写入':'工程不可用');
    return '<span class="crew-work"><small>'+esc(label)+'</small>'+resume+
      '<button type="button" class="ag-btn" data-ag="start-work" aria-haspopup="dialog"'+
      (m.loadingTeam||m.issue||pending?' disabled':'')+'>'+(state?'工程授权':'开始执行')+'</button></span>';
  }
  function openWork(m,valid,perform,fromDraft=false){
    const v=slots.get(m),lead=m.lead,team=m.teamRevision,task=m.tasks.get(m.selected);
    let w=m.crew?.work,pending=false;
    if(!v||!w||!workButton(m)||!valid()||document.querySelector('.crew-work-dialog'))return;
    const el=document.createElement('dialog');
    el.className='crew-work-dialog';el.setAttribute('aria-labelledby','crew-work-title');
    const find=s=>el.querySelector(s);
    const current=()=>valid()&&slots.get(m)===v&&identity(m)===v.scope&&m.channel===lead&&m.lead===lead&&m.teamRevision===team;
    const stale=()=>!current()||!m.crew?.work||w.challenge!==m.crew.work.challenge||w.enabled!==m.crew.work.enabled||w.granted!==m.crew.work.granted;
    function reason(action){
      if(stale())return '项目、工程授权或团队已变化，请关闭后重新打开。';
      const c=m.crew;
      if(m.issue)return '连接已中断，请先重新连接。';
      if(c.intake?.busy||v.pending.has('intake'))return '请等工程分析结束后再操作。';
      if(c.jobs.some(activeJob))return '团队有未结束的工作，请等它完成或先终止，再开工或更改授权。';
      if(action==='revoke')return '';
      if(!c.work.available||!c.work.challenge)return c.work.reason||'工程暂不可用，请检查工程目录和工作端。';
      if(action!=='launch')return '';
      if(c.mode!=='open')return '请先恢复项目。';
      if(m.retry[lead])return '上一条消息尚无回执，请先核对会话。';
      const r=c.readiness?.[lead];
      if(r?.ready===false)return r.message||'总设计师暂不可用，请检查团队与资源。';
      if(task&&(m.tasks.get(task.id)?.title!==task.title||m.selected!==task.id))return '引用的任务已变化，请关闭后重新打开。';
      return '';
    }
    function refresh(){
      const blocked=reason(w.enabled?'launch':'enable');
      find('[data-block]').textContent=blocked;
      find('[data-accept]').disabled=pending||!!blocked;
      if(find('[data-revoke]'))find('[data-revoke]').disabled=pending||!!reason('revoke');
      find('[data-close]').disabled=pending;
    }
    function render(){
      const host=AgentClient.hub?'服务器':'本机';
      const kind={local:'本机工程',server:'服务器工程',new:host+'工作区',github:host+' GitHub 工程'}[w.kind]||'项目工程';
      const detail=w.kind==='github'?'使用当前工作区中的独立副本。首次授权会克隆公开仓库，不会自动推送。':
        w.kind==='new'?'首次授权会在当前工作区创建空工程。':'开工后可直接修改此目录中的文件。';
      el.innerHTML='<h2 id="crew-work-title">'+(w.enabled?'开始执行':'授权工程访问')+'</h2>'+
        '<div class="crew-work-target"><div>'+kind+' · '+esc(w.name||m.project.name)+'</div>'+
          (w.enabled||w.granted?'<button type="button" class="button" data-revoke>撤销授权</button>':'')+'</div>'+
        '<p>开工会启动团队终端并读取各自职责，可能产生模型费用。团队将信任此目录并自动执行命令，可能修改或删除文件。</p>'+
        (w.enabled?'<p>总设计师收到指令后，团队可使用各自的 CLI 读写工程、执行命令和运行测试。普通讨论和分析仍为只读。</p>'+
          '<fieldset><legend>执行范围</legend><label><input type="radio" name="range" value="step" checked> 当前阶段</label>'+
          '<label><input type="radio" name="range" value="continuous"> 连续执行，自动进入下一阶段</label></fieldset>'+
          (task?'<p>引用任务 · '+esc(task.title)+'</p>':'')+
          '<label>本次目标（可选）<textarea rows="2" maxlength="3000" placeholder="默认按已确认的方案执行"></textarea></label>'+
          '<small>这条指令单独发送，聊天草稿和附件会保留。</small>':
          '<p>'+detail+'各角色将使用配置的 CLI 读写工程、执行命令和运行测试。命令可能以工作端账号权限执行，请只授权可信工程。</p>'+
          '<p>授权仅对本项目生效，工作结束后可撤销。普通讨论和分析仍为只读。</p>'+
          (fromDraft?'<p><strong>指令尚未发送。</strong>授权后请回到输入框核对原文，再点「发送」。</p>':'<p>授权后还需发送开工指令。</p>'))+
        '<p role="status" data-block></p><p role="alert"></p><footer><button type="button" class="button" data-close>关闭</button>'+
        '<button type="button" class="button primary" data-accept>'+(w.enabled?'发送开工指令':'授权读写和执行命令')+'</button></footer>';
      find('[data-close]').onclick=()=>el.close();
      find('[data-accept]').onclick=()=>submit(w.enabled?'launch':'enable');
      if(find('[data-revoke]'))find('[data-revoke]').onclick=()=>submit('revoke');
      refresh();
    }
    function submit(action){
      const launch=action==='launch',enable=action==='enable';
      if(pending||m.busy||reason(action)){refresh();return;}
      perform(async()=>{
        pending=true;++v.generation;refresh();
        const status=find('[role=alert]');
        status.textContent=launch?'正在发送开工指令…':enable?'正在准备工程，请稍候…':'正在撤销授权…';
        try{
          if(!launch){
            const crew=await AgentClient.request('/crew/work',{...m.scope,enabled:enable,confirmed:true,challenge:w.challenge},
              {signal:AbortSignal.timeout(140000)});
            if(!current()){el.close();return;}
            update(m,crew);w=crew.work;
            render();
            m.notice=!w.enabled?'已撤销工程授权。':fromDraft?'已授权，尚未开工。请核对输入框中的原文，再点「发送」。':'工程已授权，尚未开工。';
            if(!enable||fromDraft)el.close();
            else find('input:checked')?.focus();
            return;
          }
          // Never consume or turn an unsent chat draft into an execution command.
          const continuous=find('input:checked').value==='continuous';
          const text=(continuous?'自动下一阶段，':'开始执行，')+(find('textarea').value.trim()||
            (continuous?'按确认的方案连续执行各阶段。':'按确认的方案实施当前阶段。'));
          const body={channel:lead,text,impact:false,taskId:task?.id||'',workChallenge:w.challenge};
          const key=JSON.stringify(body);
          if(m.workRetry?.key!==key)m.workRetry={key,id:crypto.randomUUID()};
          const result=await send(m,{...body,id:m.workRetry.id});
          delete m.workRetry;
          if(current()){
            m.toBottom=true;
            m.notice=result.notice||(result.duplicate?'已收到这条开工指令，请核对运行记录。':
              result.scheduled>0?'开工指令已排队，可在「团队运行图」查看。':'指令已记录，未派工。请检查团队与资源。');
          }
          el.close();
        }catch(error){
          status.textContent=error.message+(launch&&!error.status?' 尚未收到回执，请先核对会话和工程改动。':'');
        }
        finally{++v.generation;pending=false;if(el.open)refresh();}
      });
    }
    render();document.body.appendChild(el);v.refreshWork=refresh;
    el.addEventListener('cancel',e=>{if(pending)e.preventDefault();});
    el.addEventListener('close',()=>{
      delete v.refreshWork;el.remove();
      if(fromDraft&&current())document.querySelector('#ag-compose textarea')?.focus({preventScroll:true});
    },{once:true});
    el.showModal();
  }
  function controls(m,member){
    const v=slots.get(m),c=m.crew;
    if(!v||!c||v.scope!==identity(m))return '';
    const mode=c.members[member]||'open';
    const live=c.jobs.some(j=>j.member===member&&activeJob(j));
    const src=member===m.lead&&c.intake;
    const opener=src?'<button type="button" class="ag-btn ag-quiet" data-intake="'+v.id+'" '+
      (src.busy||v.pending.has('intake')?'disabled':'')+'>'+(src.busy?'正在分析工程':'分析工程')+'</button>':'';
    if(!live&&mode==='open')return opener;
    const button=(next,label)=>'<button type="button" data-crew="'+next+'" data-view="'+v.id+'" data-member="'+esc(member)+'"'+
      (v.pending.has(member)?' disabled':'')+'>'+label+'</button>';
    return opener+'<span class="crew-controls">'+(mode==='open'?button('paused','暂停成员'):button('open',mode==='stopped'?'重新启用':'恢复成员'))+
      (mode==='stopped'?'':button('stopped','终止成员'))+'</span>';
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest?.('button[data-intake]');
    if(!b||b.disabled||document.querySelector('dialog.intake-dialog'))return;
    const v=views.get(Number(b.dataset.intake)),m=v?.m,src=m?.crew?.intake;
    if(!src||v.scope!==identity(m)||src.busy)return;
    const el=document.createElement('dialog');
    el.className='intake-dialog';el.setAttribute('aria-labelledby','intake-title');
    el.innerHTML='<form><h2 id="intake-title">分析工程</h2><p>'+esc(src.name)+' · '+
      '将工程摘要和项目记录交给架构工程师和总设计师分析，可能消耗账号额度。摘要也会用于本项目后续角色对话，刷新后需要重新确认。</p>'+
      '<p>项目秘书会把分析出的新待办自动记入任务清单，不派工、不修改工程文件。</p>'+
      '<p role="alert"></p><footer><button type="button" class="button" data-cancel>取消</button>'+
      '<button type="submit" class="button primary">确认分析</button></footer></form>';
    document.body.appendChild(el);
    el.addEventListener('close',()=>el.remove(),{once:true});
    el.querySelector('[data-cancel]').onclick=()=>el.close();
    el.querySelector('form').onsubmit=e=>{e.preventDefault();void submit();};
    el.showModal();
    async function submit(){
      const status=el.querySelector('[role=alert]');
      if(v.pending.has('intake'))return;
      if(v.scope!==identity(m)||slots.get(m)!==v){status.textContent='当前项目已经切换。';return;}
      ++v.generation;v.pending.add('intake');
      const buttons=el.querySelectorAll('button');buttons.forEach(x=>x.disabled=true);
      try{
        const result=await AgentClient.request('/crew/analyze',{...m.scope,confirmed:true,revision:src.revision});
        if(v.scope===identity(m)){
          update(m,result);
          m.notice='架构工程师将先核对已有工程，总设计师随后向你汇报。项目秘书会自动登记新待办。';
        }
        el.close();
      }catch(error){status.textContent=error.message;buttons.forEach(x=>x.disabled=false);}
      finally{++v.generation;v.pending.delete('intake');if(v.scope===identity(m))v.draw();}
    }
  });
  document.addEventListener('click',async e=>{
    const b=e.target.closest?.('button[data-crew]');
    if(!b)return;
    const {crew:mode,member,view}=b.dataset,v=views.get(Number(view));
    if(!v||v.scope!==identity(v.m)||v.pending.has(member))return;
    const m=v.m;
    ++v.generation;v.pending.add(member);b.disabled=true;
    try{
      const data=await AgentClient.request('/crew/control',{...m.scope,member,mode});
      if(v.scope===identity(m))update(m,data);
    }catch(error){m.notice=error.message;}
    finally{
      ++v.generation;v.pending.delete(member);
      if(v.scope===identity(m)&&b.isConnected)v.draw();
    }
  });
  return {send,pull,receiver,effort,changeEffort,savingEffort:m=>!!slots.get(m)?.savingEffort,
    controls,workButton,workMessage,openWork,resumable,resumeWork,warning,progress,preview,sync,viewId:m=>slots.get(m)?.id||''};
})();
