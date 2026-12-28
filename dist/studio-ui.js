'use strict';
// Both the collaboration service and the task runner can report work. Keep
// their identifiers separate; a crew conversation can have no project task.
const StudioUI=(()=>{
  const states={
    running:['进行中','busy'],queued:['排队中','wait'],paused:['已暂停','wait'],stopping:['停止中','wait'],
    pausing:['暂停中','wait'],waiting:['等待中','wait'],failed:['执行失败','error'],interrupted:['待核对','error'],
    stopped:['已停止','quiet'],cancelled:['已取消','quiet'],done:['已结束','done'],succeeded:['已结束','done'],
    review:['待验收','wait'],accepted:['已验收','done'],idle:['空闲','quiet'],offline:['状态未知','quiet']
  };
  const active=new Set(['running','queued','waiting','paused','pausing','stopping']);
  const reviewStates={queued:['复核排队','wait'],waiting:['等待复核','wait'],running:['复核中','busy'],
    failed:['复核失败','error'],interrupted:['复核中断','error'],done:['已复核','done']};
  const outcomes={scheduled:['已安排调度','done'],continued:['已接手','done'],waiting:['等待成员','wait'],
    complete:['已完成','done'],blocked:['待你决定','blocked']};
  // The first server patch marked historical failures only in the reason.
  // Keep the stored failure for the history panel but never count it as live.
  const marked=/^历史记录 · \d{2}-\d{2} \d{2}:\d{2}（北京时间） · /;
  const historical=j=>!active.has(j.state)&&(j.handled===true||j.historical===true||marked.test(j.reason));
  const handoffLabel=(m,j)=>!j.handled?'':j.member===m.lead?'已转入下一轮':'已交总设计师';
  const fixing=j=>j?.directive==='failure-review'&&j.state==='done'&&j.reason?.includes('按复核方案修正');
  // An action on a completed turn is a receipt. Only a live successor can
  // say that more work is actually running.
  function labelFor(j){
    if(j?.state==='done'&&Object.hasOwn(outcomes,j.coordination))return outcomes[j.coordination];
    if(j?.state==='running'&&j.coordination==='continued')return ['继续推进','busy'];
    if(j?.state==='running'&&j.coordination==='scheduled')return ['调度中','busy'];
    if(j?.state==='queued'&&j.coordination==='scheduled')return ['调度排队中','wait'];
    if((j?.state==='waiting'||j?.state==='queued')&&j.coordination==='waiting')return ['等待核对','wait'];
    if(j?.directive==='failure-review'){
      if(fixing(j))return ['已安排修正','done'];
      // Old workspaces had a terminal review with no outcome field.
      if(j.state==='done'&&!j.handled&&!j.coordination&&(!j.reason||j.reason.includes('已停止自动推进')))
        return ['推进受阻','blocked'];
      if(reviewStates[j.state])return reviewStates[j.state];
    }
    return states[j?.state]||states.offline;
  }
  function review(m,liveOnly=false){
    const c=m.crew;
    if(m.issue||!c)return '';
    if(c.mode==='stopped'||m.control==='stopped')return '已停止';
    if(c.mode==='paused'||m.control==='paused')return '已暂停';
    const entries=(c.jobs||[]).filter(j=>j.member===m.lead&&!historical(j)&&
      (j.coordination||j.directive==='failure-review'||j.directive==='step'||j.directive==='continuous'));
    const latest=entries.find(j=>active.has(j.state))||(!liveOnly&&entries[0]);
    return latest?.coordination||latest?.directive==='failure-review'?labelFor(latest)[0]:'';
  }
  const rank={running:0,stopping:1,pausing:1,paused:2,queued:3,waiting:4};
  // A connected PTY can still be waiting for a person, including when
  // opened manually without a job. Never infer a prompt from past reasons.
  function terminalHint(m,member){
    const tty=m.crew?.terminal,s=tty?.sessions?.[member];
    if(!tty?.available||m.sample||m.expired||m.fromHosting||m.issue||!s?.id||s.member!==member)return '';
    return (s.state==='live'||s.state==='starting')&&typeof s.hint==='string'?s.hint.trim():'';
  }
  // Only the worker can confirm a role read its instructions. Keep this
  // independent from task progress and from the browser's WebSocket status.
  const briefLabels={starting:'启动终端中',connected:'待读取职责',sent:'等待回执',delivered:'职责已送达',read:'已读取职责',
    failed:'自检失败',waiting:'等待自检',closed:'终端已关闭'};
  function briefing(m,member){
    const b=m.crew?.terminal?.briefing?.[member];
    if(!b||m.sample||m.expired||m.fromHosting||m.issue||typeof b.state!=='string'||!Object.hasOwn(briefLabels,b.state))return;
    const label=briefLabels[b.state],reason=typeof b.reason==='string'?b.reason.trim():'';
    const title='开工自检 · '+label+(reason&&reason!==label?' · '+reason:'');
    const badge='<span data-briefing="'+b.state+'" title="'+esc(title)+'">'+label+'</span>';
    return {state:b.state,badge,reason};
  }
  const attr=id=>'data-id="'+esc(id)+'"';
  const stamp=x=>Number(x.finishedAt||x.updatedAt||x.startedAt||x.createdAt||x.at||0);
  function jobs(m){
    const seen=new Set();
    const runs=[...m.active,...m.latest.values()].filter(x=>{
      if(seen.has(x.id)||x.generation&&x.generation!==m.scope?.generation)return false;
      seen.add(x.id);return true;
    }).map(r=>({...r,source:'task',state:r.recheck?'interrupted':r.decision==='accepted'?'accepted':
      r.decision==='pending'?'review':r.status,node:r.remote?.device?'远程工作端':r.local?'本机':r.simulated?'模拟运行':''}));
    const crew=(m.crew?.jobs||[]).map(j=>({...j,finishedAt:j.endedAt,source:'crew'}));
    return [...runs,...crew].sort((a,b)=>(rank[a.state]??10)-(rank[b.state]??10)||stamp(b)-stamp(a));
  }
  function describe(m,person,rows){
    const owned=rows.filter(j=>j.member===person.id);
    const last=owned.find(j=>!historical(j)||j.handled&&!j.historical);
    const handoff=last&&historical(last)?handoffLabel(m,last):'';
    const current=handoff?null:last,memberMode=m.crew?.members?.[person.id];
    const live=owned.filter(j=>active.has(j.state)).length;
    const status=m.issue?'offline':!live&&memberMode&&memberMode!=='open'?memberMode:!current?'idle':'';
    const hint=terminalHint(m,person.id);
    const [label,tone]=hint?['待你核对','wait']:status?(states[status]||states.offline):labelFor(current);
    return {person,current,owned,live,label,tone,handoff,hint};
  }
  function team(m){
    const rows=jobs(m);
    return m.roster.map(r=>describe(m,r,rows));
  }
  function clock(seconds){
    const s=Math.floor(seconds),min=Math.floor(s/60),h=Math.floor(min/60);
    const pad=n=>String(n).padStart(2,'0');
    return (h?h+':':'')+pad(min%60)+':'+pad(s%60);
  }
  function duration(j){
    if(!j?.startedAt||!Number.isFinite(+j.startedAt))return '';
    if(j.finishedAt>=j.startedAt)return '<time>耗时 '+esc(clock((j.finishedAt-j.startedAt)/1000))+'</time>';
    if(j.state!=='running')return '';
    return '<time data-elapsed="'+Number(j.startedAt)+'" aria-label="运行时长">--:--</time>';
  }
  function updateElapsed(root){
    for(const el of root.querySelectorAll('[data-elapsed]')){
      const value='已用 '+clock(Math.max(0,Date.now()-Number(el.dataset.elapsed))/1000);
      if(value!==el.textContent)el.textContent=value;
    }
  }
  function role(r){
    return r.role==='执行工程师'?'执行者':r.role==='审计工程师'?'独立审核员':r.role;
  }
  function compact(m,line){
    const {person,live,label,tone}=line;
    return '<button type="button" class="ag-person" data-ag="talk" '+attr(person.id)+' aria-pressed="'+(m.channel===person.id)+'" title="'+
      esc(person.name+' · '+role(person)+' · '+label)+'">'+AgentViews.avatar(person)+
      '<strong>'+esc(person.name)+'</strong><small>'+esc(role(person))+'</small>'+
      (live||tone==='error'||tone==='blocked'||tone==='wait'?'<span class="studio-dot" data-tone="'+tone+'" aria-label="'+esc(label)+'"></span>':'')+'</button>';
  }
  function effortLabel(value,defaultLevel){
    const names={'pref-low':'低','pref-medium':'中','pref-high':'高','pref-ultra':'极高',minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'超高',ultra:'极高',max:'最高',persistent:'持续',none:'无',off:'关闭',auto:'自动',adaptive:'自适应'};
    const name=id=>Object.hasOwn(names,id)?names[id]:id;
    return value==='default'?'跟随模型'+(defaultLevel&&defaultLevel!=='default'?'（'+name(defaultLevel)+'）':''):name(value);
  }
  // Job rows are immutable snapshots. A current preference cannot describe
  // an older invocation, even if both happen to share the same model name.
  function recorded(j){
    const model=typeof j?.model==='string'&&j.model;
    const level=typeof j?.effort==='string'&&j.effort;
    if(j?.source==='task'&&!model&&!level)return '';
    return (model||'模型未记录')+' · '+(level?(level.startsWith('pref-')?'推理偏好 ':'推理 ')+effortLabel(level,j.defaultLevel):'强度未记录');
  }
  function modelRecord(j){
    const text=recorded(j);
    return text?' · <span data-effort-record>'+esc(text)+'</span>':'';
  }
  function where(p,j){
    const f=p.effective;
    const model=f?.models?.find(x=>x.status==='configured')||f?.models?.[0];
    const node=f?.nodes?.find(x=>x.id===model?.node);
    const nodeName=f?.nodes?.find(x=>x.id===j?.node)?.name||j?.node||node?.name||'';
    const modelName=j?.source==='crew'?recorded(j):j?.model||model?.name||'';
    return [nodeName,modelName].filter(x=>typeof x==='string'&&x.length).join(' · ');
  }
  function summary(m,j){
    if(j?.coordination)return j.reason||(j.state==='running'?'核对已有成果并推进后续工作':labelFor(j)[0]);
    if(fixing(j))return j.reason;
    if(j?.directive==='failure-review'&&!['failed','interrupted'].includes(j.state))
      return j.state==='done'?j.reason||(j.handled?'已交总设计师接手':'复核结束，已停止自动推进'):
        active.has(j.state)?'核对成员失败原因和工程改动':j.reason;
    const hint=['failed','interrupted','waiting','paused'].includes(j?.state)||j?.state==='running'&&j.direct?j?.reason:'';
    return hint||m.tasks.get(j?.taskId)?.title||j?.title||j?.text||j?.reason||'';
  }
  function history(m,member){
    const entries=(m.crew?.jobs||[]).filter(j=>!member||j.member===member);
    if(!entries.length)return '';
    const rows=entries.slice(0,member?6:120).map(j=>{
      const name=m.roster.find(r=>r.id===j.member)?.name||'已归档成员';
      const hint=j.state==='running'&&terminalHint(m,j.member);
      const label=hint?'待你核对':labelFor(j)[0];
      const time=Number(j.endedAt||j.startedAt||j.at);
      const at=time?new Date(time).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}):'';
      const text=hint||summary(m,j)?.replace(marked,'')||label;
      const status=[historical(j)?'历史':'',label,handoffLabel(m,j)].filter(Boolean).join(' · ');
      const canOpenTask=j.taskId&&m.tasks.has(j.taskId);
      const action=hint?'talk':canOpenTask?'task':j.channel?'talk':'';
      const body='<small>'+esc([at,member?'':name,status].filter(Boolean).join(' · '))+modelRecord(j)+'</small><span>'+esc(text)+'</span>';
      return action?'<button type="button" class="studio-event" data-ag="'+action+'" '+attr(hint?j.member:canOpenTask?j.taskId:j.channel)+'>'+body+'</button>':
        '<div class="studio-event">'+body+'</div>';
    }).join('');
    return !member&&m.records?.length?'<details class="studio-events"><summary>近期角色记录</summary>'+rows+'</details>':
      '<section class="studio-events"><h3>近期角色记录</h3>'+rows+'</section>';
  }
  function formatRow(m,j){
    const title=summary(m,j);
    const offer=j?.id&&j.id===m.crew?.resumeFrom&&j.directive==='failure-review'&&!j.coordination;
    const what=offer?'上轮复核已结束，可在总设计师对话中继续调度。':title||'未关联任务';
    const content='<span>'+esc(what)+'</span>'+duration(j);
    const canOpenTask=j?.taskId&&m.tasks.has(j.taskId);
    const run=!m.sample&&j?.source==='task';
    const action=canOpenTask?'task':run?'run':j?.channel?'talk':'';
    const id=canOpenTask?j.taskId:run?j.id:j?.channel;
    return action?'<button type="button" class="studio-job" data-ag="'+action+'" '+attr(id)+' title="'+esc(what)+'">'+content+'</button>':
      '<span class="studio-job" title="'+esc(what)+'">'+content+'</span>';
  }
  function personCard(m,line){
    const {act,mini,avatar}=AgentViews;
    const {person:p,current:j,label,tone,live,hint}=line;
    const check=briefing(m,p.id);
    const prompt=hint||(!j&&!line.handoff&&check&&['failed','waiting'].includes(check.state)&&check.reason);
    const address=where(p,j)||(!m.sample?'未选择模型':'隔离样例');
    const parent=m.roster.find(x=>x.id===p.parent);
    return '<article class="ag-node studio-node" data-tone="'+tone+'" draggable="'+(m.custom&&p.id!==m.lead)+'" data-chosen="'+
      (m.panel==='member'&&m.member===p.id)+'" data-member="'+esc(p.id)+'">'+
      '<div class="studio-owner"><button type="button" class="ag-person" data-ag="member" '+attr(p.id)+' title="查看'+esc(p.name)+'的资料">'+
        avatar(p)+'<span><strong>'+esc(p.name)+'</strong><small>'+esc(role(p))+'</small></span></button>'+
      '<div class="studio-presence"><span class="studio-status"><i></i>'+esc(label)+(!hint&&live>1?' ×'+live:'')+'</span>'+
      (check?.badge||'')+'</div></div>'+
      (prompt?'<button type="button" class="studio-job studio-prompt" data-ag="talk" '+attr(p.id)+' title="'+esc(prompt)+
        '"><span>'+esc(prompt)+'</span></button>':j?formatRow(m,j):line.owned.some(historical)?
        '<button type="button" class="studio-job studio-idle" data-ag="member" '+attr(p.id)+'>'+
        (line.handoff?esc(line.handoff)+' · 查看记录':'本轮暂无任务 · 查看历史')+'</button>':
        '<span class="studio-job studio-idle">'+esc(p.temporary?'项目临时成员':p.id===m.lead?'等待你的指令':parent?'向 '+parent.name+' 汇报':'暂无活动任务')+'</span>')+
      '<div class="studio-actions"><small title="'+esc(address)+'">'+esc(address)+'</small>'+
      mini('talk','与 '+p.name+' 私聊','chat',attr(p.id))+
      (m.sample?'':mini('team','配置 '+p.name,'sliders',attr(p.id)))+'</div></article>';
  }
  function controls(m,control){
    const {act}=AgentViews;
    if(m.sample)return act('reset-replay','重置样例','swap','ag-quiet');
    const {paused,global,resume,ready}=control;
    return '<div class="studio-control" role="group" aria-label="项目控制">'+
      act('pause',paused?'恢复':'暂停',paused?'play':'pause','ag-quiet',
        'title="'+esc(resume)+'" aria-label="'+esc(resume)+'" '+(!ready||!m.scope||global?'disabled':''))+
      act('stop','停止','stop','ag-danger','title="紧急停止本项目" aria-label="紧急停止本项目" '+(!ready||!m.scope||m.control==='stopped'?'disabled':''))+'</div>';
  }
  // Each reporting line belongs to a real member ID. Grouping by supervisor
  // lets the graph fold into one column without losing its reporting chain.
  function graph(m,people){
    const lead=people.find(x=>x.person.id===m.lead);
    if(!lead)return '<p class="ag-muted">请在团队与资源中选择团队。</p>';
    const ordered=[lead],visited=new Set([m.lead]),groups=new Map();
    const available=new Set(people.map(x=>x.person.id));
    for(const row of people){
      const p=row.person;
      if(p.id===m.lead)continue;
      const parent=available.has(p.parent)?p.parent:m.lead;
      if(!groups.has(parent))groups.set(parent,[]);
      groups.get(parent).push(row);
    }
    const tree=['<div class="studio-lead">'+personCard(m,lead)+'</div>'];
    for(const branch of ordered){
      const parent=branch.person,list=(groups.get(parent.id)||[]).filter(x=>!visited.has(x.person.id));
      if(!list.length)continue;
      for(const x of list){visited.add(x.person.id);ordered.push(x);}
      tree.push('<section class="studio-branch" data-parent="'+esc(parent.id)+'" aria-label="'+esc(parent.name)+'的直属成员">'+
        (parent.id===m.lead?'':'<h3>'+esc(parent.name)+' 的直属成员</h3>')+
        '<div class="studio-children">'+list.map(x=>personCard(m,x)).join('')+'</div></section>');
    }
    return '<div class="studio-tree"><svg class="studio-wires" aria-hidden="true"></svg>'+tree.join('')+'</div>';
  }
  function monitor(m,control){
    const {act,mini}=AgentViews;
    const people=team(m),busy=people.filter(row=>row.tone==='busy').length;
    const waiting=people.filter(row=>row.tone==='wait'||row.tone==='blocked').length,errors=people.filter(row=>row.tone==='error').length;
    const metric=(tone,value,label)=>'<span data-tone="'+tone+'"><i></i>'+label+' <b>'+value+'</b></span>';
    return '<section class="ag-org ag-scroll studio-monitor" aria-label="团队运行图">'+
      '<header class="studio-monitor-header"><div class="studio-metrics"><h2>团队运行图</h2>'+helpButton('agent','团队运行图')+
      metric('busy',busy,'进行中')+metric('wait',waiting,'等待')+metric('error',errors,'异常')+'</div>'+
      '<div class="studio-shortcuts">'+(m.sample?'':act('history','运行记录','clock','ag-quiet'))+
      mini('tasks','查看项目任务','list')+controls(m,control)+'</div></header>'+
      graph(m,people)+'</section>';
  }
  function draw(tree){
    const svg=tree.querySelector('svg.studio-wires'),root=tree.getBoundingClientRect();
    if(!svg||!root.width||!root.height)return;
    const items=new Map([...tree.querySelectorAll('[data-member]')].map(el=>[el.dataset.member,el]));
    const path=[];
    for(const section of tree.querySelectorAll('.studio-branch')){
      const parent=items.get(section.dataset.parent);
      if(!parent)continue;
      const pr=parent.getBoundingClientRect();
      const sx=pr.left+pr.width/2-root.left,sy=pr.bottom-root.top;
      const list=[...section.querySelectorAll('[data-member]')],first=list[0].getBoundingClientRect();
      const upper=first.top-root.top-15;
      for(const el of list){
        const r=el.getBoundingClientRect();
        const x=r.left-root.left,mid=r.top+r.height/2-root.top;
        const lane=Math.max(2,x-11);
        const chain='M'+sx+' '+sy+(parent.closest('.studio-lead')?'':' v7 H2')+' V'+upper+' H'+lane+' V'+mid+' H'+x;
        path.push('<path d="'+chain+'" class="'+(el.dataset.tone==='busy'?'studio-wire-live':'')+'"/>');
      }
    }
    svg.innerHTML=path.join('');
  }
  let observer=null,timer=null;
  function unmount(){
    observer?.disconnect();observer=null;
    clearInterval(timer);timer=null;
  }
  function mount(root){
    unmount();
    const tree=root.querySelector('.studio-tree');
    if(!tree)return;
    updateElapsed(tree);
    if(tree.querySelector('[data-elapsed]'))timer=setInterval(()=>updateElapsed(tree),1000);
    observer=new ResizeObserver(()=>{if(tree.isConnected)draw(tree);});
    observer.observe(tree);
    for(const card of tree.querySelectorAll('[data-member]'))observer.observe(card);
    draw(tree);
  }
  return Object.freeze({team,compact,controls,role,monitor,mount,unmount,formatRow,historical,history,review,labelFor,handoffLabel,effortLabel,modelRecord,terminalHint,briefing});
})();
