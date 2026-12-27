'use strict';
const AgentCollab=(()=>{
  const api=AgentClient.request;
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
    if(screen==='libraryMount')return 'knowledge';
    if(screen==='repository')return 'releases';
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
      const canReload=!submit||screen==='breakdownResources';
      modal(label,'<form id="ag-coop" class="ag-form" data-screen="'+esc(screen)+'">'+
        '<div class="co-main"><div class="co-heading"'+(tab==='cycles'?' tabindex="-1" autofocus':'')+'><div><span title="'+esc(m.project.name)+'">'+esc(m.project.name)+'</span>'+
        helpButton(Object.hasOwn(SECTION_GUIDES,'agent-'+tab)?'agent-'+tab:'agent',label)+'</div>'+
        (canReload?'<button class="ag-btn ag-quiet" type="button" data-co="reload" title="重新读取"><span class="co-dot" data-live="'+(!!m.live)+'"></span>刷新</button>':'')+'</div>'+
        '<div class="dialog-body co-body">'+html+'<p class="form-error" role="alert" hidden></p></div>'+
        (submit?'<div class="dialog-actions">'+(tab==='progressNotice'?cancelButton():'<button class="ag-btn" type="button" data-tab="'+esc(tab)+'">返回列表</button>')+
          '<button type="submit" class="ag-btn ag-primary">'+esc(submit)+'</button></div>':'')+'</div></form>');
      dialog.querySelector('#dialog-title').title=label;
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
      if(['progressNotice','releases','repository','winLink','libraryMount'].includes(name))return ProjectStudio.panel(ctx,name,keyValue);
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
      if(['topics','calls','bulletins','pastPeers','pastConversation'].includes(tabFor(name)))return AgentDiscussion.render(ctx,name,key);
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
    return (m.topics||[]).filter(t=>!t.archived).map(t=>
      AgentViews.act('talk',t.label,'chat','ag-group co-link',
        attr('data-id',t.id)+attr('title',t.label)+' aria-pressed="'+(m.channel===t.id)+'"')).join('');
  }
  function quickLinks(){
    return '<nav aria-label="项目资料" class="studio-links">'+
      [['bulletins','公告板','flag'],['knowledge','工程知识库','book'],['progressNotice','进度通知','bell']].map(([id,label,sym])=>
        AgentViews.act('coop',label,sym,'ag-group co-link',attr('data-id',id))).join('')+'</nav>';
  }
  return Object.freeze({open,decorate,quickLinks,tools});
})();
