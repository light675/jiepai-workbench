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
    sync(m);
  }
  // Packets contain the cumulative text, never a delta or a final reply.
  // Patch only the running entry. Keep selection, IME and scroll position intact.
  function sync(m,only){
    const view=slots.get(m),log=document.querySelector('#ag-root .ag-log');
    if(!view||view.scope!==identity(m)||!log||log.dataset.crew!==String(view.id)||log.dataset.room!==m.channel)return;
    const nearEnd=log.scrollHeight-log.scrollTop-log.clientHeight<56;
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
      view={id:++last,m,scope,pending:new Set(),generation:0};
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
        const label={queued:'排队中',waiting:'等待工作端',running:'回复中',stopping:'停止中',paused:'已暂停',
          stopped:'已停止',failed:'回复失败',interrupted:'回复中断',done:'已回复'}[j.state]||'状态未知';
        const name=m.roster.find(x=>x.id===j.member)?.name||'已归档成员';
        const reason=j.reason&&j.reason!==label?' · '+j.reason:'';
        return '<div class="crew-job" data-job-state="'+esc(j.state)+'"><span>'+esc(name+' · '+label+
          (j.model?' · '+j.model:'')+reason)+'</span>'+
          (j.state==='running'?'<p data-crew-preview="'+esc(j.id)+'"></p>':'')+'</div>';
      }).join('');
    };
  }
  function controls(m,member){
    const v=slots.get(m),c=m.crew;
    if(!v||!c||v.scope!==identity(m))return '';
    const mode=c.members[member]||'open';
    const live=c.jobs.some(j=>j.member===member&&['queued','waiting','running','paused','stopping'].includes(j.state));
    const src=member===m.lead&&c.intake;
    const opener=src?'<button type="button" class="ag-btn ag-quiet" data-intake="'+v.id+'" '+
      (src.busy||v.pending.has('intake')?'disabled':'')+'>'+(src.busy?'正在分析工程':src.proposals.length?'核对待办 · '+src.proposals.length:'分析工程')+'</button>':'';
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
    const el=document.createElement('dialog'),review=src.proposals.length>0;
    el.className='intake-dialog';el.setAttribute('aria-labelledby','intake-title');
    el.innerHTML='<form><h2 id="intake-title">'+(review?'核对待办':'分析工程')+'</h2><p>'+esc(src.name)+' · '+
      (review?'勾选需要的建议，项目秘书只登记待办，不派工。':'将工程摘要和项目记录交给架构工程师和总设计师分析，可能消耗账号额度。摘要也会用于本项目后续角色对话，刷新后需要重新确认。本次仅给出建议，不改文件、不添加任务。')+'</p>'+
      (review?'<div class="intake-items">'+src.proposals.map((p,i)=>'<label><input type="checkbox" name="task" value="'+i+'"><span><strong>'+esc(p.title)+'</strong><small>'+esc(p.phase)+' · '+esc(p.text)+'</small></span></label>').join('')+'</div>':'')+
      '<p role="alert"></p><footer><button type="button" class="button" data-cancel>取消</button>'+
      (review?'<button type="button" class="button" data-repeat>重新分析</button>':'')+
      '<button type="submit" class="button primary">'+(review?'登记选中待办':'确认分析')+'</button></footer></form>';
    document.body.appendChild(el);
    el.addEventListener('close',()=>el.remove(),{once:true});
    el.querySelector('[data-cancel]').onclick=()=>el.close();
    el.querySelector('[data-repeat]')?.addEventListener('click',()=>{
      if(confirm('重新提交工程摘要和项目记录给两位成员的模型？将替换尚未登记的建议，可能消耗账号额度。'))void submit(false);
    });
    el.querySelector('form').onsubmit=e=>{e.preventDefault();void submit(review);};
    el.showModal();
    async function submit(accept){
      const status=el.querySelector('[role=alert]');
      if(v.pending.has('intake'))return;
      if(v.scope!==identity(m)||slots.get(m)!==v){status.textContent='当前项目已经切换。';return;}
      const indices=[...el.querySelectorAll('input:checked')].map(x=>Number(x.value));
      if(accept&&!indices.length){status.textContent='请先选择待登记的任务。';return;}
      ++v.generation;v.pending.add('intake');
      const buttons=el.querySelectorAll('button');buttons.forEach(x=>x.disabled=true);
      try{
        const result=await AgentClient.request('/crew/'+(accept?'accept':'analyze'),{...m.scope,confirmed:true,
          ...(accept?{root:src.root,indices}:{revision:src.revision})});
        if(v.scope===identity(m)){
          update(m,result);
          m.notice=accept?'秘书已登记 '+indices.length+' 项待办。尚未开工。':'架构工程师将先核对已有工程，总设计师随后向你汇报。';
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
  return {send,pull,receiver,controls,warning,progress,preview,sync,viewId:m=>slots.get(m)?.id||''};
})();
