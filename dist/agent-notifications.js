'use strict';
const AgentNotifications=(()=>{
  const {input,num,when,pair,line,summary,section,hours,period,connect,checked,events,entries,list}=AgentPlanner;
  const modes={online:'正常接收',transient:'首次离线后恢复',offline:'持续离线',refused:'明确拒收',lost:'已接收但断开',timeout:'已接收但响应超时'};
  const labels={simulation:'本机模拟端',oracle:'甲骨文已有 QQ Bot'};
  const status={queued:'排队',sending:'等待回执',retry:'等待重试',simulated:'模拟端已接收',accepted:'Bot 已接收',unknown:'结果未知',
    frozen:'已冻结',suppressed:'已去重',failed:'已确认未投递'};
  const templates={brief:'简短说明',metrics:'说明与任务计数',reminder:'操作提醒'};
  const label=t=>t.spec.destination+' · '+(t.spec.purpose==='test'?'测试':'项目')+' · '+labels[t.spec.transport];
  const getTarget=(v,id)=>v.items.find(t=>t.id===id);
  const connection=(v,k)=>v.connections.find(c=>c.transport===k);
  function recipients(u,v){
    const {btn,note,empty}=u;
    return v.items.map(t=>{
      const s=t.spec,tests=s.purpose==='test';
      return '<article class="rp-item"><div><div class="co-line"><b>'+esc(label(t))+'</b><span class="rp-state" data-on="'+t.active+'">'+
        (t.active?'已启用':'已停止')+'</span></div>'+note(tests?'仅接收单条手动测试。':list(s.events,events))+
        note('有效至 '+when(s.expires,s.tz)+' '+s.tz+' · 今日剩余 '+t.budget.remaining+' / '+s.limit)+
        (t.nextProgress?note('下次进度 '+when(t.nextProgress,s.tz)):'')+(t.nextDaily?note('下次日总结 '+when(t.nextDaily,s.tz)):'')+
        '</div>'+line((t.active?btn('write',tests?'预览测试':'手动消息',t.id):'')+btn('editTarget','设置',t.id)+
          (s.enabled?btn('disable','停用',t.id):''))+'</article>';
    }).join('')||empty('项目还没有通知目标。先设置连接，再分别授权测试和项目目标。');
  }
  function main(u,v){
    const {show,route,title,btn,note,raw}=u,c=v.counts,n=(...names)=>names.reduce((s,k)=>s+(c[k]||0),0);
    return show('通知与回执',(!v.enabled?note('服务已关闭投递。历史记录仍可核对。','hs-warn'):v.paused?note('项目处于暂停或停止状态。','hs-warn'):'')+
      summary([['待发与在途',n('queued','sending','retry')],['结果未知',n('unknown')],['Bot 已接收',n('accepted')]])+
      line(btn('log','投递记录')+btn('audit','审计')+(v.items.some(x=>x.spec.enabled)?btn('stop','停止本项目通知'):''))+
      title('全局连接')+v.connections.map(c=>{
        const k=c.transport;
        return '<article class="rp-item"><div><b>'+esc(labels[k])+'</b>'+note(k==='simulation'?
          (c.connected?'演练 · '+modes[c.config.mode]+' · 已接收 '+n('simulated')+' 条':'默认关闭，仅用于本机演练。'):c.note)+
          (c.missing.length?raw('待核实的外部条件',c.missing):'')+'</div>'+
          line(btn('check','检查',k)+btn('configure','配置',k))+'</article>';
      }).join('')+title('本项目的目标',btn('addTarget','添加目标','','ag-primary'))+recipients(u,v),{
        log:()=>route('notificationLog'),audit:()=>route('notificationAudit'),stop:()=>route('notificationStop'),
        configure:k=>route('notificationConnection',k),check:k=>route('notificationCheck',k),
        addTarget:()=>route('notificationAdd'),editTarget:id=>route('notificationTarget',{id}),write:id=>route('notificationWrite',id),
        disable:id=>route('notificationStop',id)
      });
  }
  function configure(u,v,key){
    const {show,check,post,note,field,route,title,raw}=u,c=connection(v,key),p=c.config,sim=key==='simulation';
    const setup=c.setup,mayEnable=sim||setup?.remaining>0;
    const html=sim?field('mode','本机模拟场景',entries(modes),p.mode||'online')+
      note('由主控创建只监听回环地址的临时接收端。所有演练回执均独立标记，关闭服务后端口释放。'):
      note(c.note,'hs-warn')+(c.missing.length?raw('需核实',c.missing,true):'')+
      input('profile','已授权连接的本地代号',setup?.profile||p.profile||'','text',setup?'readonly':'required maxlength="30" placeholder="例如 existing-bot"')+
      input('credentialRef','受保护的凭据引用',setup?.credentialRef||p.credentialRef||'','text',setup?'readonly':'required maxlength="36" placeholder="例如 vault:bot-main"')+
      (setup?note('仅限已核实的唯一私聊目标 · '+(setup.purpose==='test'?'单条测试':'项目通知')+' · 剩余 '+setup.remaining+' / '+setup.maximum+
        ' 条 · '+new Date(setup.validUntil).toLocaleString('zh-CN')+' 截止')+(mayEnable?
        input('code','启用时输入主控签发的通知授权码','','password','autocomplete="new-password" maxlength="48"'):''):'')+
      note('只保存本地代号和引用。不要粘贴密钥、地址或号码。契约绑定前不能启用实发。');
    return show(labels[key],title('全局连接 · v'+c.revision)+html+
      (mayEnable?check('enabled','开启此连接',1,c.connected):'')+
      note('修改连接将停止该连接下所有项目的目标，当前有 '+c.targets+' 个目标需要重新核对。','hs-warn')+
      check('checked','我已核对连接范围和受影响的目标。',1),{},mayEnable?'保存连接':p.enabled?'停用并保存引用':'仅保存引用',async f=>{
        checked(f);
        const body={transport:key,expectedRevision:c.revision,confirmed:true,enabled:f.has('enabled'),
          ...sim?{mode:f.get('mode')}:{profile:f.get('profile').trim(),credentialRef:f.get('credentialRef').trim(),
            ...f.has('enabled')?{code:f.get('code').trim()}:{}}};
        await post('/notifications/connection',body);return route('notifications');
      });
  }
  function add(u,v){
    const {show,note,route,btn,field}=u,available=v.connections.filter(c=>c.connected&&(!c.setup||c.setup.remaining));
    if(!available.length)return show('添加目标',note('请先开启一个已核实的连接。本机演练只产生模拟回执。')+
      line(btn('back','返回设置')),{back:()=>route('notifications')});
    const form=show('目标用途',pair(field('transport','连接',available.map(x=>[x.transport,labels[x.transport]]),available[0].transport)+
      field('purpose','用途',[['test','仅测试'],['project','项目通知']],'test'))+note('测试目标只能收单条手动测试，不能订阅项目事件。创建后不能改变目标用途。'),
      {},'下一步',f=>route('notificationTarget',{purpose:f.get('purpose'),transport:f.get('transport')}));
    if(form){
      const update=()=>{
        const k=available.find(c=>c.transport===form.elements.transport.value)?.setup?.purpose;
        for(const opt of form.elements.purpose.options)opt.disabled=!!k&&opt.value!==k;
        if(k)form.elements.purpose.value=k;
      };
      form.elements.transport.onchange=update;update();
    }
    return form;
  }
  function target(u,v,key){
    const {show,note,post,check,title,field,route}=u,r=key.id?getTarget(v,key.id):null,s=r?.spec||{};
    const purpose=s.purpose||key.purpose,transport=s.transport||key.transport,c=connection(v,transport),test=purpose==='test';
    const setup=c.setup;
    if(setup&&(setup.purpose!==purpose||setup.remaining<1||r&&s.destination!==setup.target))throw Error('本次许可仅能使用指定用途和目标。请重新核实。');
    const form=show(test?'授权测试目标':'授权项目目标',title(labels[transport])+
      (r?note(label(r)+' · v'+r.revision):input('destination','本地目标代号',setup?.target||'','text',setup?'readonly':'required maxlength="30" placeholder="例如 demo-test"'))+
      (setup?note('实际授权不超过 '+new Date(setup.validUntil).toLocaleString('zh-CN')+'，所有项目合计还可投递 '+setup.remaining+' 条。'):'')+
      note('请使用管理员核实的代号，不要在此填写真实 QQ 号、群号或个人资料。'+(transport==='simulation'?'当前只在主控内演练。':''))+
      (test?note('测试内容固定，不携带项目资料。'):section(title('订阅事件')+
        '<div class="rp-checks">'+v.kinds.map(k=>check('event',events[k],k,(s.events||['stage','delivery','failure']).includes(k))).join('')+'</div>'+
        field('template','消息模板',entries(templates),s.template||'brief')+
        check('delegate','允许拥有协调权限的总设计师对该目标提交自定义消息',1,s.delegate)+
        title('汇报频率')+pair(num('minutes','进度间隔（分钟，0 为关闭）',s.minutes||0,0,10080)+input('dailyAt','日总结时刻（留空关闭）',s.dailyAt||'','time',''))+
        note('需同时勾选对应事件。错过多次只汇总一次。使用自动化规则时，可关闭这里的周期汇报。')))+
      pair(input('tz','业务时区',s.tz||'Asia/Shanghai')+num('ttl','从现在起授权小时',r?.active?Math.max(1,Math.floor((s.expires-v.now)/3600000)):24,1,8784))+
      pair(num('limit','每日最多投递条数',Math.min(s.limit||12,setup?.maximum||1440),1,setup?.maximum||1440)+num('dedup','相同自动摘要去重秒数',s.dedupSeconds??60,0,86400))+
      hours(u,'quiet','启用静默时段',s.quiet)+note('目标设置变化后，旧的待发项会被冻结。已在途的消息请核对接收记录。')+
      check('checked','我已核实目标、用途、期限、消息内容和次数限制。',1),{},'授权此目标',async f=>{
        checked(f);
        const spec={purpose,transport,destination:s.destination||f.get('destination').trim(),enabled:true,tz:f.get('tz').trim(),
          expires:Math.min(v.now+Number(f.get('ttl'))*3600000,setup?.validUntil||Infinity),minutes:+f.get('minutes'),dailyAt:f.get('dailyAt')||'',template:f.get('template')||'brief',
          quiet:period(f,'quiet'),dedupSeconds:+f.get('dedup'),limit:+f.get('limit'),events:f.getAll('event'),delegate:f.has('delegate')};
        await post('/notifications/route',{id:r?.id||null,spec,expectedRevision:r?.revision||0,connectionRevision:c.revision,confirmed:true});
        return route('notifications');
      });
    connect(form,['quiet']);
  }

  async function compose(u,v,id,original){
    const {show,route,title,note,field,text}=u,r=getTarget(v,id),s=r.spec;
    const test=s.purpose==='test';
    if(!r.active)throw Error('请先核对授权。');
    const base={target:r.id,revision:r.revision,kind:'custom',intent:test?'test':'send',text:''};
    if(original)return route('notificationPreview',{...base,intent:'resend',kind:original.kind,original:original.id});
    if(test)return route('notificationPreview',base);
    const form=show('手动消息',title(label(r))+field('kind','消息类型',s.events.map(k=>[k,events[k]]),s.events[0])+
      '<div class="rp-custom">'+text('text','简短项目说明','',false,160)+'</div>'+
      note('预览前会过滤敏感格式。请勿输入人员资料、路径、原始日志、凭据、代码或链接。预览不会投递。'),{},'预览消息',async f=>{
        const kind=f.get('kind');
        return route('notificationPreview',{...base,kind,text:kind==='custom'?f.get('text').trim():''});
      });
    if(form){
      const refresh=()=>{form.querySelector('.rp-custom').hidden=form.elements.kind.value!=='custom';};
      form.elements.kind.addEventListener('change',refresh);refresh();
    }
  }
  async function preview(u,v,b){
    const {show,route,note,check,post,title}=u,r=getTarget(v,b.target);
    const result=await post('/notifications/preview',b),requestId=crypto.randomUUID();
    const simulated=r.spec.transport==='simulation',retry=b.intent==='resend';
    return show(retry?'复核原消息并重新投递':'消息预览',title(label(r))+note('尚未投递。'+(simulated?'仅交给本机模拟端。':'确认后交给已有 Bot。'))+
      '<div class="rp-notice"><b>'+esc(result.rendered?result.rendered.split('\n')[0]:result.content.title)+'</b><p>'+esc(result.content.summary)+'</p></div>'+
      note('今日剩余 '+result.budget.remaining+' / '+result.budget.limit+' 条'+(result.quiet?' · 静默至 '+when(result.quiet,r.spec.tz):''))+
      (result.uncertain?check('risk','先前的消息可能已经送达。我理解重新提交可能产生两条消息。',1):'')+
      check('checked','已核对目标与正文，确认将此消息加入投递队列。',1),{},simulated?'提交模拟队列':'确认提交给 Bot',async f=>{
        checked(f);if(result.uncertain&&!f.has('risk'))throw Error('请先核对重复发送风险。');
        await post('/notifications/submit',{...b,proof:result.proof,confirmed:true,requestId,acknowledgeRisk:f.has('risk')});
        return route('notificationLog');
      });
  }
  function history(u,v){
    const {show,route,note,btn,title,empty,raw}=u;
    const rows=v.outbox.map(x=>{
      const r=getTarget(v,x.target),s=r?.spec,active=r?.active,stamp=when(x.created,s?.tz||'Asia/Shanghai');
      return '<article class="rp-item" data-notice-state="'+x.status+'"><div><b>'+esc(events[x.kind])+' · '+esc(status[x.status])+'</b>'+
        note(stamp+' · '+labels[x.transport]+' · '+(s?.destination||'旧目标')+' · 尝试 '+x.attempts+' 次')+
        note(x.reason+(x.nextAt?' 下次核对 '+when(x.nextAt,s.tz):''))+
        (x.receipt?note('回执 '+x.receipt):'')+raw('内容与投递标识',x)+'</div>'+line(
          (active&&x.status==='unknown'?btn('lookup','只查回执',x.id):'')+
          (active&&['unknown','failed','frozen'].includes(x.status)&&!v.outbox.some(r=>r.original===x.id)?btn('again','核对后重发',x.id):''))+'</article>';
    }).join('');
    return show('投递记录',title('最近消息',btn('back','通知设置'))+
      note('“Bot 已接收”只表示已有接收证据。结果未知时先查回执，无法确认时系统不会重发。')+
      (rows||empty('尚无投递记录。')),{
        back:()=>route('notifications'),lookup:id=>route('notificationLookup',id),again:id=>{
          const r=v.outbox.find(x=>x.id===id);return compose(u,v,r.target,r);
        }
      });
  }
  async function render(u,name,key){
    const v=await u.get('/notifications'),{show,btn,post,route,note,check,raw}=u;
    const back={back:()=>route('notifications')};
    const returnBtn=line(btn('back','返回设置'));
    if(name==='notificationConnection')return configure(u,v,key);
    if(name==='notificationAdd')return add(u,v);
    if(name==='notificationTarget')return target(u,v,key);
    if(name==='notificationCheck'){
      const result=await post('/notifications/check',{transport:key},{signal:AbortSignal.timeout(18000)});
      return show('检查连接',note(result.note)+note('已检查连接范围，没有发送测试消息。')+raw('核对结果',result,true)+returnBtn,back);
    }
    if(name==='notificationWrite')return compose(u,v,key);
    if(name==='notificationPreview')return preview(u,v,key);
    if(name==='notificationLog')return history(u,v);
    if(name==='notificationAudit')return show('通知审计',note('当前项目的投递、目标及本账号的连接变更。')+raw('最近操作',v.audit,true)+returnBtn,back);
    if(name==='notificationLookup')return show('只查回执',note('按原请求核对接收记录。此操作不发送正文，不会重发。')+
      check('checked','确认查询原回执。',1),{},'查询',async f=>{
        checked(f);await post('/notifications/reconcile',{id:key,confirmed:true});return route('notificationLog');
      });
    if(name==='notificationStop'){
      const t=key?getTarget(v,key):null;
      return show(t?'停止目标 · '+t.spec.destination:'停止本项目通知',
        note('冻结待发与重试项。在途记录可能已经送达，需另行核对。重新启用后历史不会自动重发。','hs-warn')+
        check('checked','已核对停止范围。',1),{},'确认停止',async f=>{
          checked(f);
          if(t)await post('/notifications/route',{id:t.id,spec:{enabled:false},connectionRevision:connection(v,t.spec.transport).revision,
            expectedRevision:t.revision,confirmed:true});
          else await post('/notifications/freeze',{confirmed:true});
          return route('notifications');
        });
    }
    return main(u,v);
  }
  return {render};
})();
