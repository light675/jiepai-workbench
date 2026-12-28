'use strict';
const AgentViews=(()=>{
  const layouts=[['chat','对话工作台','chat'],['org','团队运行图','tree']];
  const stateLabels={queued:['排队中','clock'],running:['执行中','pulse'],cancelled:['已取消','close'],failed:['执行失败','alert'],
    paused:['已暂停','pause'],interrupted:['中断待核对','alert'],waiting:['等前置','clock'],succeeded:['执行结束','check'],
    pausing:['暂停中','pause'],stopping:['停止中','stop']};
  const act=(op,label,symbol='',kind='',attrs='')=>'<button type="button" data-ag="'+op+'" class="ag-btn '+kind+'" '+attrs+'>'+
    (symbol?icon(symbol):'')+esc(label)+'</button>';
  const mini=(op,label,sym,attrs='')=>act(op,'',sym,'ag-mini','aria-label="'+esc(label)+'" title="'+esc(label)+'" '+attrs);
  const idAttr=id=>'data-id="'+esc(id)+'"';
  const time=value=>value?new Date(value).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}):'';
  const title=(label,level=2)=>'<div class="ag-title"><h'+level+'>'+esc(label)+'</h'+level+'>'+helpButton('agent',label)+'</div>';
  const avatar=m=>'<span class="ag-avatar" data-hue="'+esc(m?.color||'blue')+'" aria-hidden="true">'+esc(m?.avatar||Array.from(m?.name||'我')[0])+'</span>';
  const member=(m,id)=>m.roster.find(r=>r.id===id);
  const assigned=(m,id)=>m.project.tasks.filter(t=>m.latest.get(t.id)?.member===id);
  const isLive=r=>['running','queued','paused','stopping','pausing','interrupted'].includes(r?.status);
  function label(m,t,r=m.latest.get(t.id)){
    if(r?.recheck)return ['待复核','alert','blocked'];
    const order=m.cooperation?.orders.find(o=>o.taskId===t.id&&!o.runId&&AgentQueue.active(o));
    if(order)return [AgentQueue.label[order.state]||'排队','clock',order.held||order.state==='waiting'?'blocked':'idle'];
    if(r?.application?.status==='conflict')return ['回写冲突','alert','blocked'];
    if(r?.application?.status==='failed')return ['写入失败','alert','blocked'];
    if(r?.application?.status==='pending')return [r.application.attemptedAt?'待核对回执':'待写回','clock','review'];
    if(r?.decision==='accepted')return ['已验收','check','done'];
    if(r?.decision==='pending')return ['待验收','check','review'];
    if(r?.decision==='rejected')return ['已退回','left','blocked'];
    if(r?.decision==='needs_recheck')return ['待复核','alert','blocked'];
    if(r && stateLabels[r.status])return [...stateLabels[r.status],r.status==='running'?'busy':['cancelled','queued'].includes(r.status)?'idle':'blocked'];
    if(t.status==='done')return ['个人已完成','check','personal'];
    if(m.tasks.get(t.dependency)?.status==='todo')return ['等前置','clock','blocked'];
    if(m.parents.has(t.id))return ['母任务','layers','parent'];
    return ['待调度','clock','idle'];
  }
  const status=([text,symbol,tone])=>'<span class="ag-tag" data-state="'+tone+'">'+icon(symbol)+esc(text)+'</span>';
  const tag=(m,t,r)=>status(label(m,t,r));
  function blocker(m,t){
    const prev=m.tasks.get(t.dependency);
    const order=m.cooperation?.orders.find(o=>o.taskId===t.id&&!o.runId&&AgentQueue.active(o));
    if(order)return order.reason;
    const pending=m.cooperation?.graph.tasks.find(o=>o.id===t.id)?.extra.filter(id=>m.tasks.get(id)?.status!=='done');
    if(pending?.length)return '等待附加前置 · '+pending.map(id=>m.tasks.get(id)?.title||'已移除').join('、');
    if(m.sample && t.id==='offline')return '等待「修复断线重连」和「研究分片过期策略」';
    if(prev && prev.status!=='done')return '等待「'+prev.title+'」确认完成';
    if(m.parents.has(t.id))return '母任务由你确认，请选择末级任务委派。';
    return '';
  }
  function taskButton(m,t){
    return '<button class="ag-task" data-ag="task" '+idAttr(t.id)+' aria-pressed="'+(m.selected===t.id)+'">'+
      '<span class="ag-line"><small>'+esc(recordNumber('tasks',t))+'</small>'+tag(m,t)+'</span>'+
      '<strong>'+esc(t.title)+'</strong></button>';
  }
  function dispatchStatus(m){
    const h=m.health,ready=!!h?.ready&&!m.issue,global=m.cooperation?.global==='stopped';
    const held=global||m.control==='stopped',paused=m.control!=='open';
    const real=h?.capabilities?.real||h?.engineering,hub=h?.hub;
    const badge=m.sample?'模拟回放':!ready?'协作':h.capabilities?.simulate?(real||hub?'含模拟':'模拟'):hub?'主控':'本机';
    const items=m.active.filter(r=>r.generation===m.scope?.generation);
    const waiting=items.filter(r=>r.status==='interrupted'||r.status==='stopping'||held&&r.executor!=='mock');
    const detail=global?'全局已停派':held?'项目已停派':paused?'派发已暂停':'';
    const status=m.issue?'离线':!h?'连接中':!ready?'不可用':detail||(waiting.length?'待核对':
      hub?'主控已连接':real?'按授权执行':h.capabilities?.simulate?'本机已连接':'本机执行关闭');
    const resume=global?'请先在控制与席位核对全局停止':paused?'恢复项目派发':'暂停项目派发';
    let message='';
    if(ready&&!m.sample&&m.scope){
      if(waiting.length)message=(detail?detail+'。':'')+waiting.length+' 项运行待核对。请检查原进程或设备回执。';
      else if(global)message='全局派发已停止。请在「控制与席位」核对各项目。';
      else if(held)message='本项目已停止新派发。恢复前请核对原执行。';
      else if(paused)message='本项目已暂停新派发。已开始的运行请单独核对。';
    }
    return {ready,global,paused,badge,status,resume,message,waiting:waiting.length};
  }
  function toolbar(m,control){
    const {badge,status}=control;
    return '<header class="ag-bar"><div class="ag-project">'+
      mini('back','返回项目','left')+'<div class="studio-name"><h1 title="'+esc(m.project.name)+'">'+esc(m.project.name)+'</h1>'+
      '<small><span class="ag-sim">'+esc(badge)+'</span>'+
      (m.sample?' · 隔离样例':'<span class="ag-link-status" role="status">'+esc(status)+'</span>')+'</small></div></div>'+
      '<nav class="ag-layouts" aria-label="工作空间布局">'+layouts.map(([id,name,symbol])=>
        act('layout',name,symbol,'',idAttr(id)+' aria-pressed="'+(m.layout===id)+'"')).join('')+'</nav>'+
      '<div class="ag-controls">'+(m.sample?act('sample','退出样例','left','ag-quiet'):
        act('coop','工程交付','layers','ag-quiet',idAttr('releases')+' title="工程交付" aria-label="工程交付"')+
        act('team','团队与资源','agent','ag-quiet','title="团队与资源" aria-label="团队与资源"'))+
      mini('theme','外观设置','palette')+helpButton('agent','工作空间')+'</div></header>';
  }
  function progress(m){
    const stats=progressTotals(leafTasks(m.project));
    const scoped=[...m.latest.values()].filter(r=>m.tasks.has(r.taskId) && (!m.phase || m.tasks.get(r.taskId).phase===m.phase));
    const accepted=scoped.filter(r=>r.decision==='accepted'&&!r.recheck).length;
    return '<div class="ag-metrics">'+[['项目完成',stats.done,stats.total],['Agent 验收',accepted,scoped.length]].map(([text,num,den])=>
      '<div class="ag-metric"><div class="ag-line"><span>'+text+'</span><strong>'+(den?num+' / '+den:'暂无委派')+'</strong></div>'+
      '<progress value="'+num+'" max="'+(den||1)+'" aria-label="'+text+'"></progress></div>').join('')+'</div>';
  }
  function members(m){
    const people=StudioUI.team(m);
    return '<aside class="ag-people" aria-label="会话列表"><div class="ag-rail-top">'+title('会话')+mini('members','收起会话','left')+'</div>'+
      '<div class="ag-scroll ag-peers"'+(m.loadingTeam?' inert aria-busy="true"':'')+'><div class="ag-kicker">私聊 <small>'+people.length+'</small>'+
      (m.pastPeers?.length?act('coop','历史私聊','clock','ag-quiet studio-past',idAttr('pastPeers')):'')+'</div>'+
      people.map(row=>StudioUI.compact(m,row)).join('')+
      '<div class="ag-kicker studio-group-title">群聊'+(m.sample?'':'<span>'+
        mini('coop','管理群聊','sliders',idAttr('topics'))+mini('coop','新建群聊','plus',idAttr('newTopic'))+'</span>')+'</div>'+
      act('talk','项目讨论组','chat','ag-group',idAttr('team')+' aria-pressed="'+(m.channel==='team')+'"')+
      (m.sample?'':AgentCollab.decorate(m))+'</div>'+
      (m.sample?'':AgentCollab.quickLinks())+'<div class="ag-rail-foot"></div></aside>';
  }
  function feed(m,additions){
    const messages=[];
    const progress=window.Crew?.progress(m);
    if(m.sample){
      const list=AgentDemo.conversations[m.channel]||[];
      for(const [who,when,text,taskId] of list)messages.push({who,when,text,taskId,key:who+when});
    }
    for(const x of additions||m.messages){
      const from=member(m,x.channel);
      messages.push({who:x.speaker||'user',raw:x,when:time(x.at),text:x.text,taskId:x.taskId,key:x.id,
        flag:x.impact?(m.channel===m.lead && x.channel!==m.lead?'同步自 '+(from?.name||'项目讨论组'):'影响计划 · 总设计师可见'):'已记录'});
    }
    if(!additions&&!m.sample && m.channel!=='team'){
      const rows=[...m.latest.values()].filter(r=>(r.member===m.channel||m.channel===m.lead) && m.tasks.has(r.taskId));
      for(const r of rows.sort((a,b)=>b.createdAt-a.createdAt).slice(0,5).reverse()){
        const moment=r.application?.ackAt||r.reviewedAt||r.finishedAt||r.startedAt||r.createdAt;
        const state=label(m,m.tasks.get(r.taskId),r)[0];
        messages.push({who:r.member,when:time(moment),taskId:r.taskId,activity:true,key:r.id,
          text:(r.simulated?'模拟动态':'运行动态')+' · '+state+' · 修订 '+r.revision});
      }
    }
    if(!messages.length) {
      const who=member(m,m.channel);
      const lead=m.channel===m.lead;
      const group=!who;
      const message=lead?(m.crew?.loaded?'已载入 '+m.crew.loaded+' 名成员的角色说明。':'')+
        (m.crew?.intake?'已接入「'+m.crew.intake.name+'」。先讨论目标，或点击「分析工程」核对已有成果。':'先和总设计师讨论目标，确认方案后再开始执行。'):
        group?'所有参与者都可以在这里交流。点名需要回复的成员，避免全员重复发言。':who.description||'向这位成员补充要求或询问进展。';
      return '<div class="ag-welcome"><div class="ag-welcome-mark">'+(who?avatar(who):icon('chat'))+'</div>'+
        '<h3>'+esc(lead?'这个项目想做什么？':who?who.name+' · '+StudioUI.role(who):AgentDiscussion.label(m,m.channel))+'</h3>'+
        '<p>'+esc(message)+'</p>'+
        (m.sample?'<p class="ag-muted">隔离样例只回放预设事件。</p>':'')+
        (lead&&!m.sample&&m.health?.ready&&storedValue&&!m.loadingTeam&&!m.crew?.readiness?.[m.channel]&&(!m.custom||!who?.effective?.models?.length)?act('team','配置团队与模型','agent','ag-quiet'):'')+'</div>';
    }
    return messages.map(x=>{
      const author=member(m,x.who)||(x.who!=='user'?{name:'已归档成员',role:'历史会话'}:null);
      const task=m.tasks.get(x.taskId);
      return '<article class="ag-post"'+(x.raw?' data-message="'+esc(x.key)+'"':'')+'>'+avatar(author)+'<div><div class="ag-sender"><strong>'+esc(author?.name||'我')+'</strong>'+
        '<small>'+esc(x.activity?'运行记录':author?StudioUI.role(author):x.flag)+'</small><time>'+esc(x.when)+'</time></div><p>'+esc(x.text)+'</p>'+
        AgentDiscussion.message(m,x.raw)+(x.activity?act('run','查看原始记录','clock','ag-quiet',idAttr(x.key)):'')+
        (task?taskButton(m,task):'')+(progress?.(x.raw)||'')+'</div></article>';
    }).join('');
  }
  function chat(m,control){
    const r=member(m,m.channel);
    const draft=m.drafts[m.channel]||'';
    const t=m.tasks.get(m.selected),lead=m.channel===m.lead;
    const topic=m.topics.find(x=>x.id===m.channel);
    const archived=!!topic?.archived;
    const tty=r&&!archived&&window.RoleTerminal?.view(m);
    const work=window.Crew?.workButton?.(m);
    const hint=work?'和总设计师讨论方案，或询问执行进度…':lead?'先讨论方案。可用「开始执行」「自动下一阶段」或「请审查」开头。':
      r?'给 '+r.name+' 发消息…':'输入消息，用「点名」选择需要回复的成员。';
    const status=StudioUI.review(m)||({discuss:'讨论方案',step:'按阶段执行',continuous:'自动下一阶段',review:'等待审查'})[m.crew?.directive];
    const live=window.Crew&&m.scope&&!m.issue&&!m.health?.capabilities?.simulate;
    const note=tty?.note?tty.note:m.sample?'仅在样例中记录。':!m.scope?'保存项目后可开始对话。':m.issue?'连接中断，草稿保留在当前窗口。':
      !live?'消息只记入会话。':!r?'仅点名的成员会被邀请回复。':work?
        (window.Crew.resumable?.(m)?'点「继续调度」让总设计师先检查已有改动，再接手工作，不重发原请求。':
          m.crew.work.enabled?'普通消息只讨论。发出开工指令后，角色可读写工程并运行命令。':
          m.crew.work.granted?'工程授权已失效，点「开始执行」核对并撤销旧授权。':'普通讨论和分析只读。点「开始执行」授权团队读写工程和运行命令。'):
        lead?'讨论方案时不会自动开工。':'按角色已选模型和授权回复。';
    const context=(!archived&&window.Crew?window.Crew.warning(m):'')+(t?'<div class="ag-context">'+icon('tasks')+
      '<button data-ag="task" '+idAttr(t.id)+'>'+esc(recordNumber('tasks',t)+' · '+t.title)+'</button>'+tag(m,t)+
      mini('unpin','取消引用','close')+'</div>':'');
    const header='<header class="ag-line ag-subhead"><div>'+mini('members','切换会话','menu')+
      '<strong title="'+esc(r?.name||AgentDiscussion.label(m,m.channel))+'">'+esc(r?.name||AgentDiscussion.label(m,m.channel))+'</strong>'+
      '<span class="ag-muted">'+esc(r?StudioUI.role(r):AgentDiscussion.audience(m,m.channel).length+' 位成员')+'</span>'+
      helpButton('agent-chat','会话')+'</div>'+
      (tty?(window.Crew?.effort?.(m)||''):'')+
      '<div class="studio-shortcuts">'+(tty&&work?work:'')+
      StudioUI.controls(m,control)+mini('tasks','项目任务','list')+'</div></header>';
    const log='<section class="ag-log ag-scroll"'+(tty?.visible?' hidden':'')+' aria-label="会话内容" data-room="'+esc(m.channel)+'" data-crew="'+(window.Crew?.viewId(m)||'')+'">'+feed(m)+'</section>';
    // The history tab remains read-only, including when there is no live CLI.
    // Show existing handoff drafts without sending them to a terminal.
    if(tty){
      const pending=!tty.visible&&(draft||m.linked[m.channel]||m.retry[m.channel]);
      const prior=pending?'<aside class="role-draft" data-role-draft><strong>未发送的草稿</strong>'+
        '<p>'+esc(draft||m.retry[m.channel]?.text||'')+'</p>'+AgentDiscussion.extras(m)+'</aside>':'';
      const latest=tty.visible?'':'<div class="role-history-end"><button type="button" class="ag-btn ag-latest" data-ag="latest" hidden>'+icon('chevron')+'回到最新</button></div>';
      return '<div class="ag-chat is-terminal">'+header+context+tty.panel+log+latest+prior+'</div>';
    }
    return '<div class="ag-chat">'+header+(tty?.panel||'')+log+
      '<div class="ag-compose-wrap"><button type="button" class="ag-btn ag-latest" data-ag="latest" hidden>'+icon('chevron')+'回到最新</button>'+
      context+
      (archived?'<div class="studio-archived">已归档，仅供查看。'+act('coop','管理群聊','sliders','ag-quiet',idAttr('topics'))+'</div>':
      '<form class="ag-compose" id="ag-compose"><div class="studio-tools">'+AgentDiscussion.extras(m)+
      (r&&!m.sample&&window.Crew&&m.scope?window.Crew.controls(m,r.id):'')+
      (work||(status&&lead?'<small class="studio-mode">'+esc(status)+'</small>':''))+'</div>'+
      '<textarea name="text" maxlength="4000" aria-label="消息内容" rows="2" '+(m.loadingTeam?'disabled placeholder="正在读取团队…"':'placeholder="'+esc(hint)+'"')+'>'+esc(draft)+'</textarea>'+
      '<div class="ag-line">'+(window.Crew?.effort?.(m)||'')+'<label '+(lead?'hidden':'')+'><input name="impact" type="checkbox" '+(m.impact&&!lead?'checked':'')+'> 抄送总设计师</label>'+
        '<div>'+(!m.sample && t && t.status==='todo' && !isLive(m.latest.get(t.id))?act('preview','委派预览','agent','ag-quiet',idAttr(t.id)):'')+
        '<button type="submit" class="ag-btn ag-primary" title="Ctrl + Enter" '+(m.loadingTeam||window.Crew?.savingEffort?.(m)||!draft.trim()?'disabled':'')+'>发送'+icon('send')+'</button></div></div></form>')+
      '<small class="ag-footnote"><span data-connection="'+(m.live?'live':'poll')+'">'+(m.live?'实时连接':m.scope?'定期刷新':'本机会话')+'</span> · '+esc(note)+'</small></div></div>';
  }
  function phasePick(m){
    const phases=[...new Set(m.project.tasks.map(t=>t.phase).filter(Boolean))];
    return '<select class="ag-phase" aria-label="当前阶段" data-ag-change="phase" '+(m.sample?'disabled':'')+'>'+
      (m.sample?'':option('','全部阶段',m.phase))+phases.map(name=>option(name,name,m.phase)).join('')+'</select>';
  }
  function taskList(m){
    return '<section class="ag-side" aria-label="阶段与任务"><header class="ag-subhead ag-line">'+title('阶段与任务')+
      mini('hide-detail','收起详情','close')+'</header><div class="ag-scroll ag-task-list">'+phasePick(m)+
      '<p class="ag-goal">'+esc(m.project.description||'从清单选择一项任务，确认上下文和验收条件。')+'</p>'+progress(m)+
      (m.sample?'':act('sample','查看演练样例','book','ag-quiet'))+
      '<div class="ag-line ag-list-head"><strong>任务 · '+m.rows.length+'</strong>'+
        (m.sample?'':act('history','运行记录','clock','ag-quiet'))+'</div>'+
      (m.rows.map(t=>taskButton(m,t)).join('')||'<p class="ag-muted">项目还没有任务。请返回项目添加一项。</p>')+'</div></section>';
  }
  function personInfo(m,r){
    if(!r)return '';
    const preference=window.Crew?.effort?.(m,r);
    return '<section class="ag-side"><header class="ag-subhead ag-line">'+title('成员资料')+mini('hide-detail','收起详情','close')+'</header>'+
      '<div class="ag-scroll ag-details"><div class="ag-person">'+avatar(r)+'<div><strong>'+esc(r.name)+'</strong><small>'+esc(StudioUI.role(r))+'</small></div></div>'+
      '<p>'+esc(r.description)+'</p><dl><dt>汇报</dt><dd>'+esc(member(m,r.parent)?.name||'用户')+'</dd>'+
      (preference?'':'<dt>模型</dt><dd>'+esc(r.effective?.models?.map(x=>x.name).join('、')||'未绑定模型')+'</dd>')+
      '<dt>工作端</dt><dd>'+esc(r.effective?.nodes?.map(x=>x.name).join('、')||(m.sample?'独立样例':'尚未分配'))+'</dd></dl>'+
      (preference?'<h3>本项目的模型与强度</h3>'+preference:'')+
      (m.sample?'':act('team','角色与工具','agent','',idAttr(r.id))+(window.Crew&&m.scope?window.Crew.controls(m,r.id):''))+
      StudioUI.history(m,r.id)+
      act('talk','发起私聊','chat','ag-primary',idAttr(r.id))+'<h3>关联任务</h3>'+
      (assigned(m,r.id).map(t=>taskButton(m,t)).join('')||'<p>暂无关联任务</p>')+'</div></section>';
  }
  function history(m){
    const crew=StudioUI.history(m);
    return '<section class="ag-side"><header class="ag-subhead ag-line">'+title('运行记录')+mini('tasks','返回任务','left')+'</header>'+
      '<div class="ag-scroll ag-details">'+crew+(m.records.map(r=>'<button class="ag-task" data-ag="run" '+idAttr(r.id)+'>'+
        '<span class="ag-line"><small>'+time(r.createdAt)+' · 修订 '+r.revision+'</small>'+tag(m,{id:r.taskId},r)+'</span>'+
        '<strong>'+esc(r.title)+'</strong><small>'+esc((r.generation!==m.scope?.generation?'历史绑定 · ':'')+(r.simulated?'模拟 · ':'')+r.id.slice(0,8))+'</small></button>').join('')||
        (crew?'':'<p>当前项目暂无运行记录。</p>'))+(m.moreRuns?act('more-runs','加载更早记录','clock'):'')+'</div></section>';
  }
  const eventNames={queued:'已排队',running:'执行中','simulation-input':'已冻结输入',artifact:'生成产物',failed:'执行失败',succeeded:'执行结束',
    paused:'用户暂停',cancelled:'已取消',interrupted:'服务中断',review:'已审核',applying:'准备回写',application:'回写结果','project-control':'项目控制',
    'cli-event':'模型事件','cli-exit':'进程回执','file-baseline':'文件基准',reconcile:'人工核对',stopping:'停止中'};
  function log(m,r){
    const lines=m.sample?['回放输入 · '+r.title,'回放状态 · '+r.reason].map(s=>'<li>'+esc(s)+'</li>').join(''):
      m.events.map(e=>'<li><small>#'+e.seq+' · '+time(e.at)+'</small><strong>'+esc(eventNames[e.type]||e.type)+'</strong>'+
        '<span>'+esc(e.data.reason||e.data.note||e.data.status||e.data.version||e.data.mode||e.data.action||'')+'</span></li>').join('');
    return '<details class="ag-events" '+(m.logsOpen?'open':'')+'><summary>运行日志 · '+(m.sample?'样例回放':m.events.length)+'</summary>'+
      '<ol>'+lines+'</ol>'+(m.moreEvents?act('more-events','继续加载'):'')+'</details>';
  }
  function runInfo(m,r){
    if(m.sample)return '<p class="ag-muted">样例事件回放 · 不含真实产物、文件或测试。</p>'+log(m,r);
    if(!r.input)return '<p role="status">正在核对运行详情…</p>';
    const a=r.application;
    const controls=[],manual=r.executor==='workspace';
    if(r.engineering)controls.push(act('change','工程交付','check','ag-primary',idAttr(r.id)));
    if(r.remote){
      controls.push(act('nodeJob','设备与回执','layers','',idAttr(r.id)));
      if(r.status==='interrupted')controls.push(act('reconcile','核对原作业','alert'));
      if(isLive(r)&&r.status!=='stopping')controls.push(act('cancel','停止作业','stop','ag-danger'));
    }else if(!manual){
    if(!r.local&&['running','queued'].includes(r.status))controls.push(act('pause-run','暂停','pause'));
    if(r.status==='paused')controls.push(act('resume','继续','play'));
    if(r.status==='interrupted')controls.push(r.local?act('local-check','核对原进程','alert'):act('reconcile','核对后恢复','play'));
    if(isLive(r)&&(!r.local||!['interrupted','stopping'].includes(r.status)))controls.push(act('cancel','取消运行','stop','ag-danger'));
    const retry=['failed','cancelled'].includes(r.status)||['rejected','needs_recheck'].includes(r.decision);
    if(retry&&!r.retired)controls.push(r.local?act('local-retry','核对并新开运行','swap','',idAttr(r.taskId)):act('retry','重试 / 改派','swap'));
    }
    const changes=AgentWorkflow.changes(r);
    const canDecide=r.decision==='pending'&&!r.recheck&&(!r.engineering||r.engineering.state==='merged');
    const waiting=a && ['pending','failed'].includes(a.status)&&!r.recheck;
    return '<div class="ag-note">'+(r.simulated?'模拟运行 · ':'')+esc(r.id.slice(0,8))+' · 修订 '+r.revision+' · '+esc(manual?'人工副本':({success:'正常完成',failure:'执行失败',delay:'延迟 30 秒',expired:'产物过期'})[r.scenario]||r.executor)+
      (r.previousId?' · '+act('run','上次运行','left','ag-quiet',idAttr(r.previousId)):'')+'</div>'+
      (controls.length?'<div class="ag-actions">'+controls.join('')+'</div>':'')+
      (r.recheck?'<p class="ag-warning">'+esc(r.recheck)+'</p>':'')+
      (r.dispatchContext?.memory?AgentHandover.manifest(r.dispatchContext.memory,true):'')+
      (r.dispatchContext?'<details class="ag-evidence"><summary>前置产物、计划与指令</summary><pre>'+esc(JSON.stringify(r.dispatchContext,null,2))+'</pre></details>':'')+
      (r.local?AgentLocal.details(r):'')+
      (r.remote?'<p class="ag-note">'+esc((r.remote.device?'设备 '+r.remote.device.slice(0,8)+' · 连接代次 '+r.remote.epoch:'等待设备')+
        ' · 事件 '+r.remote.seq+' · '+r.reason)+'</p>'+(r.artifact?'<details class="ag-evidence"><summary>原文证据与逐项差异</summary><pre>'+
        esc(JSON.stringify(r.artifact.diff,null,2))+'</pre></details>':''):'')+
      '<details class="ag-evidence"><summary>委派目标与快照</summary><p>'+esc(r.input.goal)+'</p>'+
      '<ol>'+r.input.acceptance.map(check=>'<li>'+esc(check.check)+'</li>').join('')+'</ol>'+
      '<pre>'+esc(JSON.stringify(r.input.context,null,2))+'</pre></details>'+
      (r.artifact?'<section class="ag-proof"><h3>'+(r.simulated?'模拟产物':'交付产物')+'</h3><p>'+esc(r.artifact.summary)+'</p>'+
      '<details class="ag-evidence"><summary>文件与测试证据</summary><p>'+esc(r.version)+'</p><small>SHA-256 · '+esc(r.artifact.digest)+'</small>'+
      '<ul>'+r.artifact.checks.map(x=>'<li>'+esc(x.check)+' · '+esc(x.result)+'</li>').join('')+'</ul>'+
      '<p>'+esc(r.artifact.files.length+' 个文件')+'</p></details></section>':'')+
      (changes.length && (canDecide||waiting||a?.status==='conflict')?'<div class="ag-warning">对照时发现变化 · '+esc(changes.join('、'))+
        '<details><summary>查看新旧差异</summary><pre>'+esc(changedText(m,r))+'</pre></details></div>':'')+
      (r.reviewReason?'<p>审核意见 · '+esc(r.reviewReason)+'</p>':'')+
      (canDecide?'<div class="ag-review">'+(r.simulated?'<h3>模拟验收</h3><p>采纳会写入当前个人任务。进度点会标注「模拟」。</p>':
        '<h3>人工验收</h3><p>采纳只更新个人任务与进度，不合并工程。请先检查原文与独立测试证据。</p>')+
        '<textarea rows="2" maxlength="2000" data-ag-note aria-label="验收说明" placeholder="填写进度内容或退回原因">'+esc(m.notes[r.id]||'')+'</textarea>'+
        '<div class="ag-actions">'+act('progress','只采纳进度点','plus')+act('complete','采纳并完成','check','ag-primary')+
        (r.engineering?'':act('reject','退回并说明原因','left','ag-quiet'))+'</div></div>':'')+
      (a?'<p class="ag-receipt">'+esc(a.reason||a.settledNote||({applied:'已写入个人项目',pending:'已验收，等待浏览器确认',conflict:'需要手工核对',failed:'保存失败'})[a.status])+'</p>':'')+
      (waiting?act('apply',a.attemptedAt?'核对回执':'重试写入','check','ag-primary'):'')+
      (a?.status==='conflict'?'<p>已保留交付结果。重新确认当前任务后可重新委派。</p>':'')+
      log(m,r);
  }
  function changedText(m,r){
    const now=m.tasks.has(r.taskId)?ProjectAccess.context(state,m.project.id,r.taskId):null;
    if(!now)return '原任务不存在。';
    const before=r.input.context;
    return ProjectAccess.diff(before,now).map(key=>key+'\n原 '+JSON.stringify(before[key],null,2)+'\n现 '+JSON.stringify(now[key],null,2)).join('\n')||
      '内容相同，工作区绑定代次或来源已变化。';
  }
  function detail(m){
    const t=m.tasks.get(m.selected),r=m.detail||m.latest.get(m.selected);
    const who=member(m,r?.member);
    const waiting=t&&blocker(m,t);
    const fresh=t && !m.parents.has(t.id) && t.status!=='done';
    return '<section class="ag-side" aria-label="任务详情"><header class="ag-subhead ag-line">'+title('任务详情')+
      '<div>'+mini('tasks','阶段与任务','list')+mini('hide-detail','收起详情','close')+'</div></header>'+
      '<div class="ag-scroll ag-details">'+
      (t?'<div class="ag-line"><small>'+esc(recordNumber('tasks',t)+' · '+(t.phase||'未设阶段'))+'</small>'+tag(m,t,r)+'</div>'+
        '<h3 class="ag-detail-title">'+esc(t.title)+'</h3>':'<div class="ag-warning">原任务已删除或不在此项目。历史结果仅供查看。</div>')+
      (waiting?'<div class="ag-warning">'+esc(waiting)+'</div>':'')+
      (t?.description?'<p>'+esc(t.description)+'</p>':'')+
      (who?'<button class="ag-assignee" data-ag="talk" '+idAttr(who.id)+'>'+avatar(who)+'<span>'+esc(who.name+' · '+who.role)+'</span>'+icon('chat')+'</button>':'')+
      (r?.reason && (m.sample || !['accepted','rejected'].includes(r.decision))?'<p class="ag-muted">'+esc(r.reason)+'</p>':'')+
      (t&&!m.sample?'<div class="ag-actions">'+(!isLive(r) && (fresh||!r) && (!r?.decision||r.decision!=='pending' || r.generation!==m.scope?.generation)?
        act('preview',m.health?.capabilities?.simulate?'模拟委派':'委派预览','agent',m.health?.configured?.real?'':'ag-primary',idAttr(t.id)):'')+
        (m.health?.configured?.real?act('local','本机执行','agent','ag-primary',idAttr(t.id)):'')+
        act('edit','原任务','edit','',idAttr(t.id))+act('history','历史','clock','ag-quiet')+'</div>':'')+
      (r?runInfo(m,r):'<p class="ag-muted">还没有运行。选择委派预览后，确认任务和允许传递的内容。</p>')+
      '</div></section>';
  }
  function side(m){
    if(m.panel==='history')return history(m);
    if(m.panel==='member')return personInfo(m,member(m,m.member));
    if(m.panel==='detail')return detail(m);
    return taskList(m);
  }
  function render(m){
    const hasSide=m.panel!=='closed';
    const issue=m.sample?'':m.issue||(!m.health?'':m.health.reason||
      (m.health.localProfileIssue?'本机执行配置已过期或不可用。请重新核对许可，项目仍可正常编辑。':''));
    const info=(m.sample?'':storageWarning || (!storedValue?'这是未保存的示例。保存后可整理任务和记录会话，也可直接查看 ZTransfer 样例。':''));
    const reset=!m.sample&&m.health?.accessReset&&!m.resetRead?'已恢复或升级主控。请先核对旧执行与挂起工单，再重新授权或配对。':'';
    const control=dispatchStatus(m);
    return '<div class="ag-app" data-layout="'+esc(m.layout)+'">'+toolbar(m,control)+
      (control.message?'<div class="ag-banner ag-dispatch-state" role="status"><span>'+esc(control.message)+'</span>'+
        (control.waiting?act('history','核对运行','clock','ag-quiet'):control.global?act('coop','控制与席位','layers','ag-quiet',idAttr('access')):'')+'</div>':'')+
      ((issue||info||m.notice||reset)?'<div class="ag-banner" role="status"><span>'+esc(m.notice||issue||info||reset)+'</span>'+
        (m.notice?mini('dismiss','关闭提示','close'):issue?act('refresh','重新连接','swap','ag-quiet'):storageWarning?act('back','返回个人项目','left'):
          info?act('save-sample','保存当前示例','plus','ag-quiet'):act('reset-read','已知悉','check','ag-quiet'))+'</div>':'')+
      '<div class="ag-body'+(m.people?' people-on':'')+(hasSide?' panel-on':'')+(m.forcePanel?' reveal':'')+'">'+
        (m.layout==='chat' && m.people?members(m):'')+
        (m.layout==='chat'?chat(m,control):StudioUI.monitor(m,control))+
        (hasSide?side(m):'')+'</div></div>';
  }
  return Object.freeze({render,feed,act,mini,tag,avatar,title,time,blocker,member,isLive,taskButton,layouts,dispatchStatus});
})();
