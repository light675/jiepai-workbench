'use strict';
const AgentViews=(()=>{
  const layouts=[['chat','对话工作台','chat'],['board','阶段看板','board'],['org','团队组织图','tree']];
  const stateLabels={queued:['排队中','clock'],running:['执行中','pulse'],cancelled:['已取消','close'],failed:['执行失败','alert'],
    paused:['已暂停','pause'],interrupted:['中断待核对','alert'],waiting:['等前置','clock'],succeeded:['执行结束','check'],
    pausing:['暂停中','pause'],stopping:['停止中','stop']};
  const stages=[['idle','待调度'],['busy','执行中'],['blocked','受阻'],['review','待验收'],['done','已验收']];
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
  function taskButton(m,t,rich=false){
    const r=m.latest.get(t.id),owner=member(m,r?.member);
    const detail=blocker(m,t)||r?.application?.reason||r?.reviewReason||(r?.decision==='accepted'?'已通过验收':r?.reason)||t.phase;
    return '<button class="ag-task'+(rich?' ag-tile':'')+'" data-ag="task" '+idAttr(t.id)+' aria-pressed="'+(m.selected===t.id)+'">'+
      '<span class="ag-line"><small>'+esc(recordNumber('tasks',t))+'</small>'+tag(m,t)+'</span>'+
      '<strong>'+esc(t.title)+'</strong>'+
      (rich && detail?'<small>'+esc(detail)+'</small>':'')+
      (rich?'<span class="ag-owner">'+(owner?avatar(owner)+esc(owner.name):'未分配')+
        '<span>'+esc(t.due||'')+'</span></span>':'')+'</button>';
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
    const {ready,global,paused,badge,status,resume}=control;
    return '<header class="ag-bar"><div class="ag-project">'+
      '<span class="brand-mark" data-icon="pulse"></span><div><h1 title="'+esc(m.project.name)+'">'+esc(m.project.name)+'</h1>'+
      '<small>'+(m.sample?'隔离样例 · 回放':'Agent 工作空间')+'</small></div></div>'+
      '<nav class="ag-layouts" aria-label="工作空间布局">'+layouts.map(([id,name,symbol])=>
        act('layout',name,symbol,'',idAttr(id)+' aria-pressed="'+(m.layout===id)+'"')).join('')+'</nav>'+
      '<div class="ag-controls"><span class="ag-sim">'+icon('diamond')+badge+'</span>'+
      (m.sample?act('sample','退出样例','left') :
        '<span class="ag-link-status" role="status">'+esc(status)+'</span>'+
        mini('pause',resume,paused?'play':'pause',(!ready||!m.scope||global?'disabled':''))
        +act('stop','紧急停止','stop','ag-danger','title="紧急停止本项目" aria-label="紧急停止本项目" '+(!ready||!m.scope?'disabled':'')))+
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
  function members(m) {
    const busyCount=m.roster.filter(r=>assigned(m,r.id).some(t=>isLive(m.latest.get(t.id)))).length;
    return '<aside class="ag-people" aria-label="会话列表"><div class="ag-rail-top">'+title('会话')+mini('members','收起成员','left')+'</div>'+
      '<div class="ag-scroll ag-peers"><div class="ag-kicker">团队 · '+m.roster.length+'</div>'+
      m.roster.map(r=>{
        const list=assigned(m,r.id).filter(t=>isLive(m.latest.get(t.id)));
        return '<button type="button" class="ag-person" data-ag="talk" '+idAttr(r.id)+' aria-pressed="'+(m.channel===r.id)+'">'+
          avatar(r)+'<span><strong>'+esc(r.name)+'</strong><small>'+esc(r.role)+'</small></span>'+
          (list.length?'<span class="ag-count" title="活动任务">'+list.length+'</span>':'')+'</button>';
      }).join('')+
      '<div class="ag-kicker">群聊</div>'+act('talk','项目讨论组','chat','ag-group',idAttr('team')+' aria-pressed="'+(m.channel==='team')+'"')+
      (m.sample?'<div class="ag-kicker">专题会</div><p class="ag-muted">暂无专题会</p>':AgentCollab.decorate(m))+'</div>'+
      '<div class="ag-rail-foot"><small>'+esc(busyCount?busyCount+' 位成员有活动任务':'暂无活动任务')+'</small></div></aside>';
  }
  function feed(m){
    const messages=[];
    if(m.sample){
      const list=AgentDemo.conversations[m.channel]||[];
      for(const [who,when,text,taskId] of list)messages.push({who,when,text,taskId,key:who+when});
    }
    for(const x of m.messages){
      const from=member(m,x.channel);
      messages.push({who:x.speaker||'user',raw:x,when:time(x.at),text:x.text,taskId:x.taskId,key:x.id,
        flag:x.impact?(m.channel===m.lead && x.channel!==m.lead?'同步自 '+(from?.name||'项目讨论组'):'影响计划 · 总设计师可见'):'已记录'});
    }
    if(!m.sample && m.channel!=='team'){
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
      return '<div class="ag-welcome"><div class="ag-welcome-mark">'+(who?avatar(who):icon('chat'))+'</div>'+
        '<h3>'+esc(lead?'本阶段要交付什么？':who?who.name+' · '+who.role:AgentDiscussion.label(m,m.channel))+'</h3>'+
        '<p>'+esc(who?.description||'记录团队范围内的讨论。')+'。在下方添加说明，或选择一项任务查看委派预览。</p>'+
        '<p class="ag-muted">'+(m.sample?'隔离样例只回放预设事件。':m.health?.configured?.real?'发送后可以指定模型回答，需另行核对输入。':'消息只在本机记录，不会调用模型。')+'</p>'+
        (lead&&!m.sample&&m.health?.ready&&storedValue?act('coop','目标拆解','list','ag-quiet','data-id="breakdowns"'):'')+'</div>';
    }
    return messages.map(x=>{
      const author=member(m,x.who);
      const task=m.tasks.get(x.taskId);
      return '<article class="ag-post">'+avatar(author)+'<div><div class="ag-sender"><strong>'+esc(author?.name||'我')+'</strong>'+
        '<small>'+esc(x.activity?'运行记录':author?.role||x.flag)+'</small><time>'+esc(x.when)+'</time></div><p>'+esc(x.text)+'</p>'+
        AgentDiscussion.message(m,x.raw)+(x.activity?act('run','查看原始记录','clock','ag-quiet',idAttr(x.key)):'')+
        (task?taskButton(m,task):'')+'</div></article>';
    }).join('');
  }
  function chat(m){
    const r=member(m,m.channel);
    const draft=m.drafts[m.channel]||'';
    const t=m.tasks.get(m.selected);
    return '<div class="ag-chat"><header class="ag-line ag-subhead"><div>'+mini('members','切换成员','menu')+
      '<strong>'+esc(r?.name||AgentDiscussion.label(m,m.channel))+'</strong><span class="ag-muted">'+esc(r?.role||'项目内会话')+'</span>'+
      helpButton('agent-chat','会话')+'</div>'+mini('tasks','阶段与任务','list')+'</header>'+
      '<section class="ag-log ag-scroll" aria-label="会话内容">'+feed(m)+'</section>'+
      '<div class="ag-compose-wrap">'+(t?'<div class="ag-context">'+icon('tasks')+
        '<button data-ag="task" '+idAttr(t.id)+'>'+esc(recordNumber('tasks',t)+' · '+t.title)+'</button>'+tag(m,t)+
        mini('unpin','取消引用','close')+'</div>':'')+
      '<form class="ag-compose" id="ag-compose">'+AgentDiscussion.extras(m)+'<textarea name="text" maxlength="4000" aria-label="消息内容" rows="2" placeholder="补充要求或记录问题，Ctrl + Enter 发送">'+esc(draft)+'</textarea>'+
      '<div class="ag-line"><label><input name="impact" type="checkbox" '+(m.impact?'checked':'')+'> 影响计划，抄送总设计师</label>'+
        '<div>'+(!m.sample && t && t.status==='todo' && !isLive(m.latest.get(t.id))?act('preview','委派预览','agent','ag-quiet',idAttr(t.id)):'')+
        '<button type="submit" class="ag-btn ag-primary" '+(!draft.trim()?'disabled':'')+'>记入会话'+icon('send')+'</button></div></div></form>'+
      '<small class="ag-footnote">'+(m.sample?'仅限样例会话，退出样例不影响项目。':
        '<span data-connection="'+(m.live?'live':'poll')+'">'+(m.live?'实时连接':m.scope?'定期刷新':'本机会话')+'</span> · 发送不会自动调用模型。')+'</small></div></div>';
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
      '<div class="ag-line ag-list-head"><strong>任务 · '+m.rows.length+'</strong>'+
        (m.sample?'':act('history','运行记录','clock','ag-quiet'))+'</div>'+
      (m.rows.map(t=>taskButton(m,t)).join('')||'<p class="ag-muted">项目还没有任务。请返回项目添加一项。</p>')+'</div></section>';
  }
  function board(m){
    const rows=m.rows.filter(t=>!m.parents.has(t.id) && label(m,t)[2]!=='personal');
    const ignored=m.rows.length-rows.length;
    return '<section class="ag-board ag-scroll"><header class="ag-overview"><div>'+title('阶段看板')+phasePick(m)+
      '<p>'+esc(m.project.description||'选择卡片查看直接前置、委派进展和验收结论。')+'</p></div>'+progress(m)+'</header>'+
      '<div class="ag-columns">'+stages.map(([key,name])=>{
        const tasks=rows.filter(t=>label(m,t)[2]===key);
        return '<section class="ag-column" data-state="'+key+'"><h3><i></i>'+name+'<small>'+tasks.length+'</small></h3>'+
          (tasks.map(t=>taskButton(m,t,true)).join('')||'<span class="ag-none">暂无任务</span>')+'</section>';
      }).join('')+'</div>'+(ignored?'<p class="ag-footnote">另有 '+ignored+' 项母任务或个人已完成任务，可在任务清单中查看。</p>':'')+'</section>';
  }
  function org(m){
    function person(r){
      const owned=assigned(m,r.id);
      const current=owned.find(t=>isLive(m.latest.get(t.id)))||owned.find(t=>t.status!=='done');
      return '<article class="ag-node" draggable="'+(m.custom&&r.id!==m.lead)+'" data-member="'+esc(r.id)+'" data-chosen="'+(m.member===r.id)+'">'+
        '<button class="ag-person" data-ag="member" '+idAttr(r.id)+'>'+avatar(r)+'<span><strong>'+esc(r.name)+'</strong><small>'+
        esc(r.role)+'</small></span>'+icon('chevron-right')+'</button>'+
        (current?'<button class="ag-node-job" data-ag="task" '+idAttr(current.id)+'>'+tag(m,current)+'<span>'+esc(current.title)+'</span></button>':
        '<span class="ag-node-job">暂无活动任务</span>')+
        (m.custom?'<small>'+esc((r.temporary?'临时 · ':r.candidate?'候选 · ':'')+(r.parent?'汇报给 '+member(m,r.parent)?.name:'唯一负责人'))+'</small><br>':'')+
        act('talk',m.custom?'私聊':'联系'+r.name,'chat','ag-quiet',idAttr(r.id))+
        (m.custom?act('team','配置','agent','ag-quiet',idAttr(r.id)):'')+'</article>';
    }
    const lead=m.roster.find(r=>r.id===m.lead);
    if(m.custom)return '<section class="ag-org ag-scroll"><div class="ag-line">'+title('团队组织图')+
      act('team','添加成员','plus','',idAttr('new'))+'</div><p class="ag-muted">拖到新上级卡片，或从配置中选择汇报人。调整汇报关系不会提升权限。</p>'+
      '<div class="ag-tree"><span class="ag-user">我 · 最终决策</span><div class="ag-lead">'+person(lead)+'</div>'+
      AgentTeam.tree(m,person)+'</div></section>';
    const groups=[['协调与研究','echo','nova'],['架构与实现','beta','gamma'],['质量与交付','delta','sigma']];
    return '<section class="ag-org ag-scroll"><div class="ag-line">'+title('团队组织图')+'<small>功能分组不改变成员权限</small></div>'+
      '<div class="ag-tree"><span class="ag-user">我 · 最终决策</span><div class="ag-lead">'+(lead?person(lead):'暂无总设计师')+'</div>'+
      '<div class="ag-branches">'+groups.map(([name,...ids])=>'<div><h3>'+name+'</h3>'+ids.map(id=>member(m,id)).filter(Boolean).map(person).join('')+'</div>').join('')+
      '</div></div></section>';
  }
  function personInfo(m,r){
    if(!r)return '';
    return '<section class="ag-side"><header class="ag-subhead ag-line">'+title('成员资料')+mini('hide-detail','收起详情','close')+'</header>'+
      '<div class="ag-scroll ag-details"><div class="ag-person">'+avatar(r)+'<div><strong>'+esc(r.name)+'</strong><small>'+esc(r.role)+'</small></div></div>'+
      '<p>'+esc(r.description)+'</p>'+(r.effective?AgentTeam.facts(r,m.roster)+act('team','编辑资料与权限','agent','',idAttr(r.id)):
      '<dl><dt>模型</dt><dd>未绑定真实模型</dd><dt>节点</dt><dd>'+(m.sample?'独立样例':m.health?.capabilities?.simulate?'本机模拟':'未配置')+'</dd></dl>')+
      act('talk','发起私聊','chat','ag-primary',idAttr(r.id))+'<h3>关联任务</h3>'+
      (assigned(m,r.id).map(t=>taskButton(m,t)).join('')||'<p>暂无关联任务</p>')+'</div></section>';
  }
  function history(m){
    return '<section class="ag-side"><header class="ag-subhead ag-line">'+title('运行记录')+mini('tasks','返回任务','left')+'</header>'+
      '<div class="ag-scroll ag-details">'+(m.records.map(r=>'<button class="ag-task" data-ag="run" '+idAttr(r.id)+'>'+
        '<span class="ag-line"><small>'+time(r.createdAt)+' · 修订 '+r.revision+'</small>'+tag(m,{id:r.taskId},r)+'</span>'+
        '<strong>'+esc(r.title)+'</strong><small>'+esc((r.generation!==m.scope?.generation?'历史绑定 · ':'')+(r.simulated?'模拟 · ':'')+r.id.slice(0,8))+'</small></button>').join('')||
        '<p>当前项目暂无运行记录。</p>')+(m.moreRuns?act('more-runs','加载更早记录','clock'):'')+'</div></section>';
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
        (m.health?.configured?.real?act('local','本机 CLI','agent','ag-primary',idAttr(t.id)):'')+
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
    const issue=m.sample?'':m.issue||(!m.health?'正在连接本机运行服务…':m.health.reason||
      (m.health.localProfileIssue?'本机执行配置已过期或不可用。请重新核对许可，项目仍可正常编辑。':''));
    const info=(m.sample?'':storageWarning || (!storedValue?'这是未保存的示例。保存后可整理任务和记录会话，也可直接查看 ZTransfer 样例。':''));
    const reset=!m.sample&&m.health?.accessReset&&!m.resetRead?'已恢复或升级主控。请先核对旧执行与挂起工单，再重新授权或配对。':'';
    const control=dispatchStatus(m);
    return '<div class="ag-app" data-layout="'+esc(m.layout)+'">'+toolbar(m,control)+
      '<div class="ag-ribbon"><div>'+act('back','返回项目','left','ag-quiet')+
        '<span class="ag-separator"></span><span class="ag-stage" title="'+esc(m.phase||'全部阶段')+'">'+esc(m.phase||'全部阶段')+'</span>'+
        (m.sample?'<small>阶段模式 · 手动</small>':AgentCycles.ribbon(m.cycle))+'</div><div>'+
        (!m.sample?act('coop','协作','layers','ag-quiet','data-id="queue" title="派工、会话与专题会" aria-label="协作"')+
          (m.health?.capabilities?.real&&!m.health?.hub?act('coop','本机工具','layers','ag-quiet','data-id="breakdownResources" title="启用或核对本机模型与文件目录"'):'')+
          act('team','团队与资源','agent','ag-quiet','title="团队与资源" aria-label="团队与资源"')+
          act('sample','ZTransfer 样例','book','ag-quiet')+act('history','运行记录','clock','ag-quiet','title="运行记录" aria-label="运行记录"'):
          '<small>独立样例 · 不写入个人数据</small>'+act('reset-replay','重置样例','swap','ag-quiet'))+
        (m.layout!=='chat'||!hasSide?mini('tasks','阶段与任务','list'):'')+'</div></div>'+
      (control.message?'<div class="ag-banner ag-dispatch-state" role="status"><span>'+esc(control.message)+'</span>'+
        (control.waiting?act('history','核对运行','clock','ag-quiet'):act('coop','控制与席位','layers','ag-quiet',idAttr('access')))+'</div>':'')+
      ((issue||info||m.notice||reset)?'<div class="ag-banner" role="status"><span>'+esc(m.notice||issue||info||reset)+'</span>'+
        (m.notice?mini('dismiss','关闭提示','close'):issue?act('refresh','重新连接','swap','ag-quiet'):storageWarning?act('back','返回个人项目','left'):
          info?act('save-sample','保存当前示例','plus','ag-quiet'):act('reset-read','已知悉','check','ag-quiet'))+'</div>':'')+
      '<div class="ag-body'+(m.people?' people-on':'')+(hasSide?' panel-on':'')+(m.forcePanel?' reveal':'')+'">'+
        (m.layout==='chat' && m.people?members(m):'')+
        (m.layout==='chat'?chat(m):m.layout==='board'?board(m):org(m))+
        (hasSide?side(m):'')+'</div></div>';
  }
  return Object.freeze({render,act,mini,tag,avatar,title,time,blocker,member,isLive,taskButton,layouts,dispatchStatus});
})();
