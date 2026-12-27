'use strict';
const AgentRules=(()=>{
  const {input,num,zone,when,pair,line,summary,section,group,toggle,checked,entries,hours,period,connect,download,list,events,states}=AgentPlanner;
  const actions={inspect:'巡检主本',review:'审查证据',backup:'生成备份',notice:'发送汇报',cycle:'启动迭代',device:'委派设备'};
  const kinds={once:'指定时间',interval:'固定周期',event:'项目事件',condition:'条件满足',dependency:'前置完成'};
  const units={minute:'分钟',hour:'小时',day:'天',week:'周'};
  const filters={progress:'末级完成率 (%)',open:'未完成末级任务',defects:'未解决缺陷',failures:'累计失败运行',active:'在途运行',pending:'待验收运行',blocked:'受阻末级任务'};
  const tests={ge:'≥',gt:'>',le:'≤',lt:'<',eq:'='};
  const pinned=type=>type==='cycle'||type==='device';
  const can=v=>v.enabled&&v.policy.spec.enabled&&v.policy.spec.expires>v.now&&v.policy.hostId===v.host?.id;
  const scheduling=s=>kinds[s.kind]+(s.kind==='interval'?' · 每 '+s.every+' '+units[s.unit]:'');
  const getType=item=>actions[item.type]+(item.kind?' · '+events[item.kind]:'');
  const ready=v=>v.host?.status==='active';
  function home(u,v){
    const {btn,title,show,m,note,empty,route,member}=u,p=v.policy.spec,live=can(v)&&ready(v);
    const pending=v.fires.filter(f=>['waiting','queued','running'].includes(f.state));
    const listHTML=v.rules.map(r=>{
      const s=r.spec,alive=r.state==='enabled'||pending.some(f=>r.id===f.rule_id);
      return '<article class="rp-item"><div><div class="co-line"><b>'+esc(s.name)+'</b><span class="rp-state" data-on="'+alive+'">'+states[r.state]+'</span></div>'+
        note(getType(s.action)+' · '+scheduling(s.schedule)+' · v'+r.revision+' · '+member(r.author))+
        note((r.nextAt?'下次 '+when(r.nextAt,s.schedule.tz)+' '+s.schedule.tz+'　':'')+'已执行 '+r.issued+' / '+s.maxRuns+' 次')+
        note(r.reason)+'</div>'+line(btn('detail','记录',r.id)+(live&&r.state!=='revoked'?btn('editRule',alive?'修改':'重新核对',r.id):'')+
          (alive?btn('disable','停用',r.id):'')+(r.state!=='revoked'?btn('revoke','撤销',r.id):''))+'</article>';
    }).join('');
    const stats=summary([['已启用',v.rules.filter(x=>x.state==='enabled').length],['在途与等待',pending.length],['今日剩余',live?v.budget.remaining+' / '+p.daily:'未授权']]);
    const controls=btn('policy','授权与工作时段')+(live?btn('off','关闭自动化'):'');
    return show('自动化规则',stats+(!v.enabled?note('服务已停用自动化，历史记录仍可查看。','hs-warn'):
      !ready(v)?section(note('后台执行需要已托管的主本。托管前不会启动任何规则。')+line(btn('host','项目托管'))):
      section(title(live?'项目授权有效':'先设置自动化范围',controls)+note(live?list(p.allow,actions)+' · '+p.tz+' · 有效至 '+when(p.expires,p.tz):
        '默认关闭。选择动作、每日次数和项目工作时段，再核对每条规则。')+(v.paused?note('派发已暂停或停止。','hs-warn'):'')+
        (m.ruleSource?note('已有一份待安排的'+actions[m.ruleSource.type]+'计划，确认前不会提交。')+line(btn('source','继续安排')):'')))+
      title('项目规则',btn('history','执行与审计')+(live?btn('newRule','新建规则','','ag-primary'):''))+
      (listHTML||empty('尚未创建规则。')),{
        host:()=>route('hosting'),policy:()=>route('rulePolicy'),off:()=>route('ruleStop','off'),newRule:()=>route('ruleNew'),
        source:()=>route('ruleNew','source'),editRule:id=>route('ruleEdit',id),history:()=>route('ruleHistory'),
        detail:id=>route('ruleHistory',id),disable:id=>route('ruleStop',{op:'disable',id}),revoke:id=>route('ruleStop',{op:'revoke',id})
      });
  }
  function policy(u,v){
    const {show,check,post,note,route,title}=u,p=v.policy.spec;
    const access=(id,label,all,selected)=>section(title(label)+'<div class="rp-checks">'+all.map(k=>check(id,actions[k],k,selected.includes(k))).join('')+'</div>');
    const keys=['project','free'],resources=v.resources;
    const nodes=resources.map((x,i)=>{
      const n=p.nodes.find(y=>y.id===x.id),id='node'+i;
      keys.push(id+'W',id+'P');
      const battery=x.battery==null?'无电量读数':x.battery+'%',ac=x.ac==null?'供电未知':x.ac?'外接电源':'使用电池';
      const idle=x.idle==null?'空闲状态未知':x.idle?'空闲':'有人使用';
      return '<details class="rp-details" '+(n?'open':'')+'><summary>'+esc(x.name)+' · '+esc(x.live?idle+' / '+ac+' / '+battery:'离线')+'</summary>'+
        section(check(id,'限制此设备','1',!!n)+note('空闲增强与活动降载需要设备提供粗粒度读数。读数缺失时仅使用相同的并发值。')+
          '<div class="rp-triple">'+num(id+'A','正常并发',n?.base??1,1,12)+num(id+'B','使用中',n?.busyLimit??1,0,12)+
          num(id+'C','空闲时',n?.idleLimit??1,1,12)+'</div>'+pair(num(id+'D','电量下限 (%)',n?.minBattery??0,0,100)+
          check(id+'AC','需要外接电源','1',n?.ac))+hours(u,id+'W','设备工作时段',n?.window)+hours(u,id+'P','禁止付费时段',n?.noPaid))+'</details>';
    }).join('');
    const form=show('授权与工作时段',
      note('本项目作用于已托管主本。时段策略还会约束经过资源预算检查的新调用。修改后需重新确认旧规则。','hs-warn')+
      pair(input('tz','业务时区',p.tz)+num('duration','从现在起授权小时',can(v)?Math.max(1,Math.floor((p.expires-v.now)/3600000)):168,1,8784))+
      pair(num('daily','每天最多执行次数',p.daily)+num('parallel','同时执行上限',p.parallel,1,12))+
      access('allow','允许动作',v.actions,p.allow)+access('delegated','其中可委托总设计师的动作',v.delegated,p.delegated)+
      note('委托受席位有效期、团队版本和项目预算约束。设备与迭代需你逐份确认。')+
      title('工作时段')+note('未勾选表示不限。起止相同表示所选日期全天，跨夜算入起始日。')+
      hours(u,'project','只在指定时段新增工作',p.window)+hours(u,'free','指定时段禁止付费调用',p.noPaid)+
      title('设备策略')+nodes+check('checked','我确认以上范围、预算和授权期限。','1'),{},'确认授权',async f=>{
        checked(f);
        const nodes=[];
        resources.forEach((x,i)=>{
          const k='node'+i;
          if(f.has(k))nodes.push({id:x.id,base:+f.get(k+'A'),busyLimit:+f.get(k+'B'),idleLimit:+f.get(k+'C'),minBattery:+f.get(k+'D'),
            ac:f.has(k+'AC'),window:period(f,k+'W'),noPaid:period(f,k+'P')});
        });
        const spec={enabled:true,tz:f.get('tz').trim(),expires:v.now+Number(f.get('duration'))*3600000,
          daily:+f.get('daily'),parallel:+f.get('parallel'),allow:f.getAll('allow'),delegated:f.getAll('delegated'),
          window:period(f,'project'),noPaid:period(f,'free'),nodes};
        await post('/rules/policy',{hostId:v.host.id,expectedRevision:v.policy.revision,spec,confirmed:true});
        return route('rules');
      });
    connect(form,keys);
  }
  function stop(u,v,key){
    const {show,note,post,route,check}=u,all=key==='off',r=v.rules.find(x=>x.id===key?.id);
    if(!all&&!r)throw Error('请刷新后再确认规则。');
    const label=all?'关闭项目自动化':(key.op==='revoke'?'撤销':'停用')+' · '+r.spec.name;
    const requestId=crypto.randomUUID();
    return show(label,note('取消尚未派发的项并保留历史。已下发的作业需核对实际停止状态，已发生的外部动作无法撤回。','hs-warn')+
      note(all?'重新启用后仍需逐条确认。':key.op==='revoke'?'撤销后不能再次启用此编号。':'可修改后重新预览并启用。')+
      check('checked','已核对停止范围。','1'),{},'确认操作',async f=>{
        checked(f);
        if(all)await post('/rules/policy',{spec:{enabled:false},expectedRevision:v.policy.revision,hostId:v.policy.hostId,confirmed:true});
        else await post('/rules/'+key.op,{id:r.id,expectedRevision:r.revision,requestId,confirmed:true});
        return route('rules');
      });
  }
  function initial(v,template,source){
    const t=v.templates.find(x=>x.id===template),p=v.policy.spec,tz=p.tz;
    const from=zone(v.now+120000,tz),type=t.type;
    return {name:t.name,template,action:source?.type===type?source:{type},schedule:{kind:pinned(type)?'once':'interval',tz,
      from,until:zone(p.expires,tz),missed:'skip',window:null,...pinned(type)?{}:{every:1,unit:'day'}},filters:[],combine:'all',
      dependencies:[],stableSeconds:0,maxRuns:pinned(type)?1:30,parallel:1,overlap:'merge',stop:{kind:'limit'},event:null};
  }
  function newRule(u,v,useSource){
    const {m,note,show,title,post,route,btn,field,text}=u,source=m.ruleSource;
    return show('新建规则',title('用一句话开始')+text('phrase','描述触发条件和一项动作','',false,400)+
      note('例如“每个工作日九点巡检”“每两小时备份，错过补跑一次”。本机识别有限句式，生成草稿后可再修改。')+
      title('或直接选择模板')+field('template','模板',v.templates.map(t=>[t.id,t.name]),useSource&&source?source.type==='cycle'?'software':'research':'inspection')+
      '<div class="rp-list">'+v.templates.map(t=>'<p><b>'+esc(t.name)+'</b>'+esc(t.help)+'</p>').join('')+'</div>'+
      (source?note('已从计划预览带入一份待核对的'+actions[source.type]+'计划。'):'')+
      line(btn('cycles','预览迭代计划')+btn('nodes','预览设备作业')),{cycles:()=>route('cycles'),nodes:()=>route('nodes')},
      '生成可编辑草稿',async f=>{
        const input=f.get('phrase').trim(),parsed=input?await post('/rules/parse',{input,tz:v.policy.spec.tz}):null;
        const s=parsed?.spec||initial(v,f.get('template'),source);
        if(source?.type===s.action.type)s.action=source;
        m.ruleDraft={spec:s,id:null,expectedRevision:0,policyRevision:v.policy.revision,info:parsed?.note||''};
        return route('ruleEdit');
      });
  }
  function condition(u,f){
    const {field,btn}=u;
    return '<div class="rp-condition">'+field('field','指标',entries(filters),f?.field||'progress')+
      field('op','比较',entries(tests),f?.op||'ge')+num('value','数值',f?.value??50,0,10000000)+btn('drop','移除')+'</div>';
  }
  function edit(u,v,key){
    const {m,post,note,show,title,route,field,check,btn,raw,tasks}=u,p=v.policy.spec;
    if(key){
      const r=v.rules.find(x=>x.id===key);if(!r)throw Error('找不到要编辑的规则。');
      m.ruleDraft={id:r.id,expectedRevision:r.revision,spec:r.spec,policyRevision:v.policy.revision};
    }
    const d=m.ruleDraft;
    if(!d)return route('ruleNew');
    const s=d.spec,sch=s.schedule,action=s.action,source=pinned(action.type)&&action.proof?action:m.ruleSource;
    const allowed=v.actions.filter(x=>p.allow.includes(x));
    const options=[...new Set([action.type,...allowed])].map(x=>[x,actions[x]+(allowed.includes(x)?'':'（尚未授权）')]);
    const form=show(d.id?'修改规则':'编辑规则',
      (d.info?note(d.info):'')+pair(input('name','规则名称',s.name)+field('action','执行动作',options,action.type))+
      group('notice',field('report','内容',[['progress','进度汇报'],['daily','日总结']],action.kind||'progress')+note('仅投递到该事件当前确认的目标。目标或授权变化时需重新预览。'))+
      group('bound',note(source?'已附上'+actions[source.type]+'计划。执行前会再次校验原授权。':'请从自主迭代或设备派工预览页选择“安排执行”。','hs-warn')+
        (source?raw('核对已附计划',source.intent):'')+line(btn('cycles','自主迭代')+btn('nodes','设备管理')))+
      title('触发时机')+pair(field('kind','触发来源',entries(kinds),sch.kind)+input('tz','业务时区',sch.tz))+
      pair(input('from','开始（含）',sch.from,'datetime-local')+input('until','结束（不含）',sch.until,'datetime-local'))+
      group('interval',pair(num('every','间隔',sch.every||1,1,525600)+field('unit','单位',entries(units),sch.unit||'day')))+
      group('timed',field('missed','错过触发',[['skip','跳过过期时刻'],['merge','合并补跑一次']],sch.missed))+
      group('event',field('event','项目事件',v.triggers.map(x=>[x,events[x]]),s.event||'project'))+
      group('stable',num('stable','持续满足后触发，恢复后再次计时（秒）',s.stableSeconds,0,86400))+
      hours(u,'when','限制规则工作时段',sch.window)+
      title('组合条件',btn('add','增加条件'))+field('combine','判断方式',[['all','全部满足'],['any','任一满足']],s.combine)+
      '<div class="rp-filters">'+s.filters.map(f=>condition(u,f)).join('')+'</div>'+
      '<details class="rp-details" '+(s.dependencies.length||sch.kind==='dependency'?'open':'')+'><summary>必须先确认完成的任务</summary>'+
      '<div class="co-picker">'+tasks.map(([id,label])=>check('needs',label,id,s.dependencies.includes(id))).join('')+'</div></details>'+
      title('运行与停止')+pair(num('maxRuns','最多执行次数',s.maxRuns,1,100000)+num('parallel','规则并发上限',s.parallel,1,p.parallel))+
      pair(field('overlap','并发已满',[['merge','合并为一次'],['queue','按顺序排队'],['skip','跳过']],s.overlap)+
        field('stop','终止条件',[['limit','达到次数或有效期'],['complete','全部任务确认完成'],['task','指定任务确认完成']],s.stop.kind))+
      group('stopTask',field('task','指定任务',tasks,s.stop.task||''))+
      note('前置任务须通过必要的验收并完成回写。补跑和排队仍受有效期、预算与时段限制。单次触发与已核对的执行计划仅提交一次。'),
      {cycles:()=>route('cycles'),nodes:()=>route('nodes'),add:(_,form)=>{
        if(form.querySelectorAll('.rp-condition').length>=12)throw Error('每条规则最多使用 12 个条件。');
        form.querySelector('.rp-filters').insertAdjacentHTML('beforeend',condition(u));
      },drop:(_,form,el)=>el.closest('.rp-condition').remove()},'预览执行效果',async f=>{
        const type=f.get('action'),kind=f.get('kind');
        if(pinned(type)&&(!source?.proof||source.type!==type))throw Error('请先从相应计划预览页带入已核对的计划。');
        const act=pinned(type)?source:type==='notice'?{type,kind:f.get('report')}:{type};
        const schedule={kind,tz:f.get('tz').trim(),from:f.get('from'),until:f.get('until'),missed:f.get('missed')||'skip',window:period(f,'when'),
          ...kind==='interval'?{every:+f.get('every'),unit:f.get('unit')}:{}};
        const spec={name:f.get('name'),template:type===action.type?s.template:'custom',action:act,schedule,
          event:kind==='event'?f.get('event'):null,filters:f.getAll('field').map((field,i)=>({field,op:f.getAll('op')[i],value:+f.getAll('value')[i]})),
          combine:f.get('combine'),dependencies:f.getAll('needs'),stableSeconds:+f.get('stable'),maxRuns:+f.get('maxRuns'),parallel:+f.get('parallel'),
          overlap:f.get('overlap'),stop:{kind:f.get('stop'),...f.get('stop')==='task'?{task:f.get('task')}:{}}};
        const b={spec,id:d.id,expectedRevision:d.expectedRevision,policyRevision:d.policyRevision};
        m.ruleDraft=b;
        const result=await post('/rules/preview',b);
        m.rulePreview={b,result,requestId:crypto.randomUUID()};return route('rulePreview');
      });
    if(!form)return;
    connect(form,['when']);
    const f=k=>form.elements.namedItem(k);
    const refresh=()=>{
      const kind=f('kind').value,type=f('action').value,once=kind==='once'||pinned(type);
      toggle(form,'notice',type==='notice');toggle(form,'bound',pinned(type));toggle(form,'interval',kind==='interval');
      toggle(form,'timed',['once','interval'].includes(kind));toggle(form,'event',kind==='event');
      toggle(form,'stable',['condition','dependency'].includes(kind));toggle(form,'stopTask',f('stop').value==='task');
      if(kind==='dependency')form.querySelector('.rp-details').open=true;
      for(const k of ['parallel','maxRuns']){if(once)f(k).value='1';f(k).readOnly=once;}
    };
    for(const k of ['action','kind','stop'])f(k).addEventListener('change',refresh);
    refresh();
  }
  function preview(u,v){
    const {m,show,post,note,title,route,raw,btn,check,task}=u,x=m.rulePreview;
    if(!x)return route('rules');
    const {b,result:r,requestId}=x,s=r.spec,sch=s.schedule,e=r.effect,p=v.policy.spec;
    const conditions=s.filters.map(f=>filters[f.field]+' '+tests[f.op]+' '+f.value+'（当前 '+r.metrics[f.field]+'）');
    return show('确认规则',title(s.name,btn('edit','继续修改'))+
      summary([['执行动作',getType(s.action)],['每次并发上限',s.parallel],['最多执行',s.maxRuns+' 次']])+
      note('项目授权 v'+r.policyRevision+' · 每日剩余 '+r.budget.remaining+' 次 · 主本 r'+r.hostRevision+' · '+(r.authority==='user'?'用户':r.authority))+
      title(scheduling(sch)+' · '+sch.tz)+note('生效 '+sch.from.replace('T',' ')+' 至 '+sch.until.replace('T',' '))+
      (r.upcoming.length?'<ol class="rp-upcoming">'+r.upcoming.map(t=>'<li>'+esc(t.time.replace('T',' '))+'<span>'+(t.inside?'计划时刻':'已在规则窗口外')+'</span></li>').join('')+'</ol>':
        note(s.event?events[s.event]+'时判断':'持续满足 '+s.stableSeconds+' 秒后触发，条件恢复后才会再次触发。'))+
      (conditions.length?note((s.combine==='all'?'同时满足':'满足其一')+'　'+conditions.join('、')):'')+
      (s.dependencies.length?note('前置任务　'+s.dependencies.map(task).join('、')):'')+
      (!r.test.ok?note('当前条件未满足。事件或计划到达时再次判断。','hs-warn'):'')+
      note('这里只列计划时刻。实际派发还会检查项目与设备时段、授权、并发和剩余额度。')+
      (pinned(s.action.type)?note(e.simulated?'演练计划会写入托管样例，保留最终签收。':'将按已附计划使用现有权限与预算处理选定任务。确认前请再次核对。','hs-warn'):'')+
      raw('动作与范围',e,pinned(s.action.type)||s.action.type==='notice')+raw('核对完整规则、时段与摘要',{spec:s,working:p.window,proof:r.proof})+
      check('checked','我已核对动作、有效期、目标与预算，确认后台执行。','1'),{edit:()=>route('ruleEdit')},'确认生效',async f=>{
        checked(f);
        await post('/rules/save',{...b,proof:r.proof,requestId,confirmed:true});
        m.ruleDraft=m.rulePreview=null;if(pinned(s.action.type))m.ruleSource=null;
        return route('rules');
      });
  }
  function history(u,v,key){
    const {title,btn,show,note,empty,raw,get,route,member}=u,tz=v.policy.spec.tz;
    const r=v.rules.find(x=>x.id===key);
    const rows=v.fires.filter(f=>!key||f.rule_id===key),revisions=v.versions.filter(x=>!key||x.id===key);
    return show(r?r.spec.name+' · 历史':'执行与审计',title('最近触发 · '+tz,btn('back','返回规则'))+
      (rows.map(f=>'<article class="rp-item"><div><b>'+esc(actions[f.action])+' · '+esc(states[f.state])+'</b>'+
        note(when(f.planned,tz)+' · v'+f.revision+' · '+(kinds[f.source]||f.source))+
        note(f.reason)+(f.result?.metrics?note('末级进度 '+f.result.metrics.progress+'% · 未完成 '+f.result.metrics.open+' · 缺陷 '+f.result.metrics.defects):'')+
        raw('标识与执行结果',f)+'</div>'+line((f.result?.backupId?btn('backup','下载备份',f.id):'')+
          (f.work?btn(f.action==='cycle'?'cycle':'run','查看执行',f.work):''))+'</article>').join('')||empty('暂无触发记录。'))+
      title('版本记录')+revisions.map(x=>'<div class="co-row">'+note(when(x.at,tz)+' · '+member(x.author)+' · '+actions[x.action]+' · '+states[x.state])+
        btn('version','核对 v'+x.revision,x.id+'/'+x.revision)+'</div>').join('')+raw('最近审计记录',v.audit.filter(x=>!key||x.rule_id===key)),{
        back:()=>route('rules'),cycle:id=>route('cycles',id),version:id=>route('ruleVersion',id),
        backup:async id=>{
          const b=await get('/rules/backup',{id});
          const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(b.workspace))),x=>x.toString(16).padStart(2,'0')).join('');
          if(digest!==b.digest)throw Error('备份内容与摘要不符。');
          download('jiepai-r'+b.revision+'-'+b.digest.slice(0,10)+'.json',b.workspace);
        }
      });
  }
  async function render(u,name,key){
    const v=await u.get('/rules');
    if(name==='ruleHistory')return history(u,v,key);
    if(name==='ruleVersion'){
      const [id,revision]=key.split('/'),r=await u.get('/rules/version',{id,revision});
      return u.show('规则版本 v'+revision,u.note(r.spec.name+' · '+u.member(r.author))+u.raw('核对保存的规则',r,true)+
        line(u.btn('back','返回记录')),{back:()=>u.route('ruleHistory',id)});
    }
    if(name==='ruleStop')return stop(u,v,key);
    if(name==='rulePolicy')return policy(u,v);
    if(ready(v)&&can(v)){
      if(name==='ruleNew')return newRule(u,v,key==='source');
      if(name==='ruleEdit')return edit(u,v,key);
      if(name==='rulePreview')return preview(u,v);
    }
    return home(u,v);
  }
  function schedule(u,type,intent,proof){
    u.m.ruleSource={type,intent:{...u.scope,...intent},proof};
    return u.route('ruleNew','source');
  }
  return {render,schedule};
})();
