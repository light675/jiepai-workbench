'use strict';
window.Crew=(()=>{
  let last=0;
  const slots=new WeakMap();
  const views=new Map();
  const identity=m=>new URLSearchParams(m.scope).toString();
  const esc=s=>String(s).replace(/[&<>"']/g,a=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[a]));
  async function send(m,body){
    const result=await AgentClient.request('/crew/messages',{...m.scope,...body});
    if(result.notice)m.notice=result.notice;
    return result;
  }
  async function pull(m,draw){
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
    const crew=await AgentClient.request('/crew?'+scope);
    if(identity(m)===scope&&view.generation===version&&slots.get(m)===view)m.crew=crew;
  }
  function controls(m,member){
    const v=slots.get(m),c=m.crew;
    if(!v||!c||v.scope!==identity(m))return '';
    const mode=c.members[member]||'open';
    const live=c.jobs.some(j=>j.member===member&&['queued','waiting','running','paused','stopping'].includes(j.state));
    if(!live&&mode==='open')return '';
    const button=(next,label)=>'<button type="button" data-crew="'+next+'" data-view="'+v.id+'" data-member="'+esc(member)+'"'+
      (v.pending.has(member)?' disabled':'')+'>'+label+'</button>';
    return '<span class="crew-controls">'+(mode==='open'?button('paused','暂停成员'):button('open',mode==='stopped'?'重新启用':'恢复成员'))+
      (mode==='stopped'?'':button('stopped','终止成员'))+'</span>';
  }
  document.addEventListener('click',async e=>{
    const b=e.target.closest?.('button[data-crew]');
    if(!b)return;
    const {crew:mode,member,view}=b.dataset,v=views.get(Number(view));
    if(!v||v.scope!==identity(v.m)||v.pending.has(member))return;
    const m=v.m;
    ++v.generation;v.pending.add(member);b.disabled=true;
    try{
      const data=await AgentClient.request('/crew/control',{...m.scope,member,mode});
      if(v.scope===identity(m))m.crew=data;
    }catch(error){m.notice=error.message;}
    finally{
      ++v.generation;v.pending.delete(member);
      if(v.scope===identity(m)&&b.isConnected)v.draw();
    }
  });
  return {send,pull,controls};
})();
