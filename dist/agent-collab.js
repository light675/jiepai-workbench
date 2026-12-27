'use strict';
const AgentCollab=(()=>{
  const api=AgentClient.request;
  const navigation=[
    ['任务与计划',[['queue','派工队列','分配 领取 重试'],['breakdowns','目标拆解','拆分 新建任务'],['plan','任务依赖','前置 顺序'],['directives','待办指令','用户要求']]],
    ['项目运行',[['hosting','项目托管','迁移 主本 退回'],['cycles','自主迭代','阶段 签收 验收'],['rules','自动化规则','定时 周期 触发'],
      ['notifications','通知与回执','QQ Bot 消息 甲骨文'],['supervision','运行监控','心跳 看门狗 接管']]],
    ['沟通与记录',[['topics','主题会话','群聊 讨论'],['meetings','专题会','会议 纪要'],['bulletins','公告板','规范 决议'],['calls','模型调用','会话 记录']]],
    ['工程与验收',[['sources','工程来源','仓库 目录 Git 绑定'],['engineering','工程交付','测试 合并 审计 修复 Open Code Review'],
      ['versions','稳定版本','回退 恢复'],['shapes','接口分析','API HAR']]],
    ['知识与交接',[['knowledge','工程知识库','Skills AGENTS.md 记忆'],['context','任务上下文','文件 引用'],['handover','运行交接','检查点']]],
    ['资源与权限',[['capacity','额度与预算','成本 配额 统计 评测 导出'],['nodes','设备管理','节点 终端 SSH 配对'],['access','控制与席位','停止 授权 权限']]]
  ];
  function nav(tab){
    const sections=navigation.map(([name,links])=>'<div role="group" class="co-section" aria-label="'+name+'"><span>'+name+'</span>'+
      links.map(([id,label,terms])=>'<button type="button" data-tab="'+id+'" data-search="'+terms+'" aria-pressed="'+(id===tab)+'">'+label+'</button>').join('')+'</div>').join('');
    return '<nav class="co-nav" aria-label="项目协作"><div class="co-find"><input type="search" placeholder="查找功能" aria-label="筛选协作功能" autocomplete="off" maxlength="40"></div>'+
      '<div class="co-links">'+sections+'<span class="co-no-match" role="status" hidden>没找到相关功能</span></div></nav>';
  }
  function navigate(form){
    const rail=form.querySelector('.co-nav'),query=rail.querySelector('input'),sections=[...rail.querySelectorAll('.co-section')];
    const list=()=>[...rail.querySelectorAll('.co-section:not([hidden]) [data-tab]:not([hidden])')];
    function filter(){
      const tokens=query.value.trim().toLowerCase().split(/\s+/);
      for(const group of sections){
        for(const link of group.querySelectorAll('button')){
          const words=[group.getAttribute('aria-label'),link.textContent,link.dataset.search].join(' ').toLowerCase();
          link.hidden=!tokens.every(t=>words.includes(t));
        }
        group.hidden=!group.querySelector('button:not([hidden])');
      }
      rail.querySelector('.co-no-match').hidden=!!list().length;
      rail.querySelector('.co-links').scrollTop=0;
    }
    query.addEventListener('input',filter);
    rail.addEventListener('keydown',e=>{
      if(e.isComposing||e.keyCode===229)return;
      const from=e.target,rows=list(),n=rows.indexOf(from);
      if(e.key==='Escape'&&query.value){
        e.preventDefault();e.stopPropagation();query.value='';filter();query.focus();return;
      }
      if(from===query&&e.key==='Enter'){
        e.preventDefault();e.stopPropagation();
        if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey)return;
        if(rows.length===1)rows[0].click();else rows[0]?.focus();
        return;
      }
      if(e.altKey||e.metaKey||e.ctrlKey||e.shiftKey||!rows.length)return;
      const arrow=narrow.matches?['ArrowRight','ArrowLeft']:['ArrowDown','ArrowUp'];
      if(arrow.includes(e.key)||n>=0&&['Home','End'].includes(e.key)){
        e.preventDefault();e.stopPropagation();
        const next=e.key==='Home'?0:e.key==='End'?rows.length-1:e.key===arrow[0]?n+1:n<0?rows.length-1:n-1;
        (rows[next]||(narrow.matches?rows[(next+rows.length)%rows.length]:query)).focus();
      }
    });
    const narrow=matchMedia('(max-width:720px)');
    const active=rail.querySelector('[aria-pressed=true]');
    const reveal=()=>active?.scrollIntoView({block:'nearest',inline:'nearest'});
    reveal();
    let mobile=narrow.matches;
    const observer=new ResizeObserver(()=>{
      if(!form.isConnected)return observer.disconnect();
      const changed=mobile!==narrow.matches;
      mobile=narrow.matches;
      if(changed&&mobile&&query.value){query.value='';filter();}
      // A shorter rail can hide the current panel even when the breakpoint does not change.
      if(!query.value)reveal();
    });
    observer.observe(rail);
  }
  const attr=(name,x)=>' '+name+'="'+esc(String(x))+'"';
  const btn=(key,label,id='',kind='')=>'<button type="button" class="ag-btn '+kind+'" data-co="'+esc(key)+'"'+attr('data-key',id)+'>'+esc(label)+'</button>';
  const title=(label,tail='')=>'<div class="co-title"><h3>'+esc(label)+'</h3><div class="co-line">'+tail+'</div></div>';
  const check=(key,label,value,selected=false)=>'<label class="co-check"><input type="checkbox" name="'+key+'"'+attr('value',value)+(selected?' checked':'')+'>'+esc(label)+'</label>';
  const text=(key,label,value='',required=true,max=2000)=>'<label>'+esc(label)+'<textarea rows="2" name="'+key+'" maxlength="'+max+'"'+(required?' required':'')+'>'+esc(value)+'</textarea></label>';
  const note=(value,cls='')=>'<p class="co-hint '+cls+'">'+esc(value)+'</p>';
  const options=(list,value)=>list.map(([id,label])=>option(id,label,value)).join('');
  const field=(key,label,items,value)=>'<label>'+esc(label)+'<select name="'+key+'">'+options(items,value)+'</select></label>';
  const when=at=>at?new Date(at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):'';
  const raw=(heading,obj,open=false)=>'<details class="ag-evidence" '+(open?'open':'')+'><summary>'+esc(heading)+'</summary><pre>'+esc(typeof obj==='string'?obj:JSON.stringify(obj,null,2))+'</pre></details>';
  const empty=msg=>'<div class="co-empty">'+esc(msg)+'</div>';
  const tools={api,btn,title,check,text,note,options,field,when,raw,empty,attr};
  function tabFor(screen){
    if(screen.startsWith('breakdown'))return 'breakdowns';
    if(screen.startsWith('rule'))return 'rules';
    if(screen.startsWith('notification'))return 'notifications';
    if(screen.startsWith('node'))return 'nodes';
    if(screen.startsWith('shape'))return 'shapes';
    if(screen.startsWith('cycle'))return 'cycles';
    if(['capStats','capRules','capRead','capExport'].includes(screen))return 'capacity';
    if(['hostInspect','hostLog','hostExport'].includes(screen))return 'hosting';
    if(['source','authorize'].includes(screen))return 'sources';
    if(['stable','restore','settle','business'].includes(screen))return 'versions';
    if(['change','propose','workspace','upload','seal','cancelChange','test','audit','director','external','rejectChange','merge','reclaim'].includes(screen))return 'engineering';
    if(['doc','writeDoc','signDoc','skillTest','compareDoc','syncDoc','minutesDoc','syncDiff'].includes(screen))return 'knowledge';
    if(['checkpoint','makePoint'].includes(screen))return 'handover';
    return ({order:'queue',assign:'queue',revise:'directives',newTopic:'topics',meeting:'meetings',createMeeting:'meetings',
      minutes:'meetings',decision:'meetings',compose:'topics',ask:'calls',callPreview:'calls',notice:'bulletins',attachment:'topics'})[screen]||screen;
  }
  async function open(m,screen,key,hooks){
    const {perform,go,paint,valid}=hooks;
    const scope=await AgentWorkflow.ensure(m.project.id);
    if(!valid())return;
    if(m.scope&&m.scope.generation!==scope.generation)throw Error('工作区已更新，请重新进入协作。');
    m.scope=scope;
    const query='?'+new URLSearchParams(scope);
    const member=id=>m.roster.find(x=>x.id===id)?.name||(id==='user'?'用户':'已归档成员');
    const task=id=>m.tasks.get(id)?.title||'已移除任务';
    const people=m.roster.map(r=>[r.id,r.name+' · '+r.role]);
    const tasks=m.project.tasks.map(t=>[t.id,recordNumber('tasks',t)+' '+t.title]);
    const post=(route,body={},options={})=>api(route,{...scope,...body},options);
    const get=(route,params={})=>api(route+query+([...Object.keys(params)].length?'&'+new URLSearchParams(params):''));
    let epoch=0;
    const close=()=>{epoch++;dialog.close();};
    const exit=(action,id)=>{close();queueMicrotask(()=>{if(valid())setTimeout(()=>{if(valid())go(action,id);},0);});};
    function show(label,html,handlers={},submit='',save){
      if(!valid())return;
      const here=epoch,tab=tabFor(screen);
      modal('项目协作','<form id="ag-coop" class="ag-form" data-screen="'+esc(screen)+'">'+
        nav(tab)+
        '<div class="co-main"><div class="co-heading"><div><small>'+esc(m.project.name)+'</small><h2'+(tab==='cycles'?' tabindex="-1" autofocus':'')+'>'+esc(label)+
        helpButton(Object.hasOwn(SECTION_GUIDES,'agent-'+tab)?'agent-'+tab:'agent-coop',label)+'</h2></div><button class="ag-btn ag-quiet" type="button" data-co="reload" title="重新读取"><span class="co-dot" data-live="'+(!!m.live)+'"></span>刷新</button></div>'+
        '<div class="dialog-body co-body">'+html+'<p class="form-error" role="alert" hidden></p></div>'+
        (submit?'<div class="dialog-actions"><button class="ag-btn" type="button" data-tab="'+esc(tab)+'">返回列表</button>'+
          '<button type="submit" class="ag-btn ag-primary">'+esc(submit)+'</button></div>':'')+'</div></form>');
      const form=dialog.querySelector('#ag-coop');
      const live=()=>form.isConnected&&dialog.open&&valid()&&epoch===here;
      const invoke=f=>perform(async()=>{
        if(!live())return;
        if(!sameSource())throw Error('项目或数据来源已更换，操作未提交。');
        await f();
      });
      form.onclick=e=>{
        const el=e.target.closest('[data-co],[data-tab]');
        if(!el||!live())return;
        e.preventDefault();const {co,tab:next,key:id}=el.dataset;
        if(next)return invoke(()=>route(next));
        if(co==='reload')return invoke(()=>route(screen,key));
        if(co==='run')return exit('run',id);
        if(co==='talk')return exit('talk',id);
        if(co==='task')return exit('task',id);
        if(co==='local')return exit('local',id);
        if(co==='team')return exit('team');
        if(handlers[co])return invoke(()=>handlers[co](id,form,el));
      };
      form.onsubmit=e=>{
        e.preventDefault();
        if(!live()||!save||pendingSync)return;
        invoke(()=>save(new FormData(form),form));
      };
      navigate(form);
      return form;
    }
    const sameSource=()=>valid()&&scope.projectId===state.selected&&ProjectAccess.identity()?.generation===scope.generation;
    const ctx={...tools,post,get,show,scope,m,member,task,people,tasks,route,exit,close,go,paint,valid:sameSource};
    async function route(name,keyValue=''){
      const prior={epoch,screen,key};
      epoch++;screen=name;key=keyValue;
      if(!sameSource())return;
      try{return await loadPanel(name,keyValue);}
      catch(error){
        if(epoch===prior.epoch+1){epoch=prior.epoch;screen=prior.screen;key=prior.key;}
        throw error;
      }
    }
    async function loadPanel(name,keyValue){
      if(tabFor(name)==='breakdowns')return AgentBreakdown.render(ctx,name,keyValue);
      if(tabFor(name)==='rules')return AgentRules.render(ctx,name,keyValue);
      if(tabFor(name)==='notifications')return AgentNotifications.render(ctx,name,keyValue);
      if(tabFor(name)==='nodes')return AgentNodes.render(ctx,name,keyValue);
      if(tabFor(name)==='shapes')return AgentApiShapes.render(ctx,name);
      if(tabFor(name)==='cycles')return AgentCycles.render(ctx,name,keyValue);
      if(name==='supervision')return AgentSupervision.render(ctx);
      if(tabFor(name)==='capacity')return AgentCapacity.render(ctx,name,keyValue);
      if(tabFor(name)==='hosting')return AgentHosting.render(ctx,name);
      if(['sources','engineering','versions'].includes(tabFor(name)))return AgentEngineering.render(ctx,name,keyValue);
      if(tabFor(name)==='knowledge')return AgentKnowledge.render(ctx,name,key);
      if(['context','handover'].includes(tabFor(name)))return AgentHandover.render(ctx,name,key);
      if(tabFor(name)==='meetings')return AgentMeet.render(ctx,name,key);
      if(['topics','calls','bulletins'].includes(tabFor(name)))return AgentDiscussion.render(ctx,name,key);
      if(name==='access')return access(ctx);
      return AgentQueue.render(ctx,name,key);
    }
    return route(screen,key);
  }
  async function access(c){
    const {m,post,get,member,people,show,route}=c;
    const [queue,seats]=await Promise.all([get('/orders'),get('/seats')]);
    const active=seats.items.filter(s=>!s.revoked&&s.deadline>Date.now()&&s.revision===(m.teamRevision||0));
    const refresh=()=>route('access');
    show('控制与席位',title('派发控制')+
      note('只暂停派发会保留已经运行的任务。暂停项目时，模拟器暂停，无法暂停的 CLI 需要停止并核实退出。紧急停止后不会自动恢复。')+
      '<div class="co-line">'+(queue.global==='open'?btn('switch',queue.control==='open'?'暂停新派发':'恢复本项目')+
      (queue.control==='stopped'?'':btn('hold','暂停项目')):'')+btn('global',queue.global==='open'?'停止全部项目':'解除全部项目的总开关','','ag-danger')+'</div>'+
      note('本项目 · '+({open:queue.global==='open'?'可派发':'受全局限制',paused:'已暂停派发',stopped:'已停止派发'})[queue.control]+
        '　全部项目 · '+(queue.global==='open'?'无全局限制':'已停止派发')+'。终止结果以原执行端回执为准。')+
      title('本机成员授权',btn('team','团队与资源'))+
      note('限当前项目、团队版本和有效时长。席位用于成员提议、领取、发言和签署，不能读取用户令牌、控制其他项目或启动本机工具。凭单只展示一次。')+
      '<div class="co-pair">'+field('member','授予成员',people,m.lead)+field('minutes','时长',[['5','5 分钟'],['30','30 分钟'],['120','2 小时']],'5')+'</div>'+
      (active.length?active.map(s=>'<div class="co-row">'+esc(member(s.member)+' · 至 '+when(s.deadline))+btn('revoke','撤销',s.id)+'</div>').join(''):empty('未发放有效席位。'))+
      '<div id="co-key" hidden><label>一次性展示 · 请勿写入消息或日志<input type="password" autocomplete="off" readonly></label>'+btn('reveal','显示或隐藏')+'</div>',
      {switch:async()=>{await post('/controls',{mode:queue.control==='open'?'paused':'open'});return refresh();},
        hold:async()=>{await post('/controls/project');return refresh();},
        global:async()=>{
          const mode=queue.global==='open'?'stopped':'open';
          if(!confirm(mode==='stopped'?'停止当前工作区所有项目？将请求终止受控执行。':'解除全局停止？已停用的项目仍须单独恢复。'))return;
          await api('/controls/all',{mode});return refresh();
        },revoke:async id=>{await post('/seats',{revoke:id});return refresh();},
        reveal:(_,form)=>{const field=form.querySelector('#co-key input');field.type=field.type==='text'?'password':'text';field.select();}},
      '生成临时席位',async(fd,form)=>{
        const seat=await post('/seats',{member:fd.get('member'),minutes:Number(fd.get('minutes')),confirmed:true});
        const box=form.querySelector('#co-key');box.hidden=false;box.querySelector('input').value=seat.secret;
        box.scrollIntoView({block:'nearest'});
        const b=form.querySelector('[type=submit]');b.disabled=true;b.setAttribute('data-locked','');
      });
  }
  function decorate(m){
    const active=(m.topics||[]).filter(t=>!t.archived);
    const topics=active.slice(0,12).map(t=>AgentViews.act('talk',t.label,'chat','ag-group co-link',
      attr('data-id',t.id)+' aria-pressed="'+(m.channel===t.id)+'"')).join('');
    return topics+'<div class="ag-kicker">协作</div>'+
      [['topics','主题与讨论组','chat'],['meetings','专题会','agent'],['bulletins','公告板','book'],['knowledge','工程知识库','book'],['engineering','工程交付','check']].map(([id,label,sym])=>
      AgentViews.act('coop',label,sym,'ag-group co-link',attr('data-id',id))).join('');
  }
  return Object.freeze({open,decorate,tools});
})();
