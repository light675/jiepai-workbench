'use strict';
const AgentCycles=(()=>{
  const labels={stage:'阶段自主迭代',project:'全项目自主迭代',running:'执行中',held:'待核对',paused:'已暂停',gate:'待确认阶段',ready:'待开启下一阶段',
    final:'待签收最终成果',signed:'已签收',stopped:'已停止',takeover:'已接管',queued:'待调度','queued-run':'已排队',capacity:'等待额度',
    waiting:'等待条件',recheck:'待复核',passed:'已通过',retry:'待重试',meeting:'专题复盘',acceptance:'待验收',stopping:'停止中',failed:'失败',rejected:'已退回',
    'phase-verified':'阶段证据','user-confirmed':'阶段确认','final-review':'最终核验','user-signed':'最终签收',emergency:'紧急停止'};
  const modeOptions=[['stage',labels.stage],['project',labels.project]];
  const desc=k=>labels[k]||k;
  const terminal=s=>['signed','stopped','takeover'].includes(s);
  const entries={pause:'暂停',resume:'恢复',takeover:'接管',stop:'停止本次迭代',confirm:'确认本阶段',startNext:'开启下一阶段',
    sign:'签收最终成果',verify:'重新核验',mode:'切换模式',instruction:'补充指令',priority:'调整优先级',associate:'接收原执行',recheck:'复核与重排'};
  const why={stop:'终止本次自动调度并请求取消在途作业。已写入的进度仍保留，请到运行监控核对实际退出。',
    takeover:'将任务交回手动处理。保留正在执行的作业，停止自动验收和写入。需要时请另行取消。',
    pause:'暂停派工。模拟运行可继续，CLI 将请求终止，核对后须从检查点新开运行。',
    resume:'沿用原授权和总上限，仍有异常的分支需要单独核对。',confirm:'只记录本阶段的确认。后续阶段须另行开启。',
    startNext:'按原计划进入下一阶段。',sign:'记录你对最终成果的签收意见。请先核对目标、验收依据与证据。',
    verify:'重新读取主本、运行记录及产物，重建当前阶段的验收依据。'};
  function ribbon(v){
    const status=v?.active?(v.simulated?'演练 · ':'')+(v.mode==='stage'?'阶段':'全项目')+' '+v.phase+'/'+v.phases+' · '+desc(v.status):'自主迭代';
    return '<small class="cy-status"><button type="button" data-ag="coop" data-id="cycles" title="查看自主迭代">'+esc(status)+'</button></small>';
  }
  const num=(name,label,value,min,max)=>'<label>'+esc(label)+'<input type="number" name="'+name+'" min="'+min+'" max="'+max+'" value="'+value+'" required></label>';
  const local=t=>{const d=new Date(t);return new Date(t-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};
  const date=(key,label,t)=>'<label>'+esc(label)+'<input type="datetime-local" name="'+key+'" '+(t?'required value="'+local(t)+'"':'')+'></label>';
  const pair=(a,b)=>'<div class="co-pair">'+a+b+'</div>';
  const line=x=>'<div class="co-line">'+x+'</div>';
  const tag=(label,state='')=>'<span class="co-state" data-state="'+esc(state)+'">'+esc(label)+'</span>';
  const openOnly=f=>{if(!f.has('checked'))throw Error('请先核对并勾选确认项。');};
  const overview=(u,s)=>u.title(s.goal,tag(desc(s.mode))+tag(s.simulated?'演练 · 会写入主本':'真实 CLI',s.simulated?'waiting':''))+
    u.note('限制 · '+s.limits)+u.note('交付 · '+s.acceptance)+u.note('截至 '+u.when(s.deadline)+' · 并行 '+s.parallel+' · 每项最多 '+s.maxRounds+
    ' 轮 · 累计最多 '+s.maxRuns+' 次 · 连续 '+s.stall+' 轮无进展复盘 · 会议发言上限 '+s.meetingBudget);
  const author=(m,r)=>m.custom?!['director','auditor','tester'].includes(r.kind):!['alpha','delta','sigma'].includes(r.id);
  function draft(u,h,fallback){
    const {m,title,note,field,text,btn,check,show,route,empty}=u,p=h.project,before=fallback?.plan;
    const parents=new Set(p.tasks.map(t=>t.parent).filter(Boolean));
    const list=p.tasks.filter(t=>t.status==='todo'&&!parents.has(t.id));
    if(!list.length)return show('新建迭代',empty('暂无待完成的末级任务。请先新建或拆分任务。')+btn('goal','前往目标拆解'),{goal:()=>route('breakdowns')});
    const runners=[];
    if(m.health?.capabilities.simulate)runners.push(['mock','模拟演练 · 仅限测试项目']);
    if(m.health?.configured?.real)runners.push(['cli','本机 CLI · 限已授权的文件与模型']);
    if(!runners.length)return show('新建迭代',empty('没有启用的执行端。请检查本机服务开关。'));
    const checked=new Set(before?.tasks.map(x=>x.taskId)||list.slice(0,120).map(t=>t.id));
    const content=pair(field('mode','迭代模式',modeOptions,before?.mode||'stage'),field('executor','执行端',runners,before?.executor||runners[0][0]))+
      note('阶段模式逐段等待确认。全项目模式需选择全部待完成的末级任务，按证据自动推进到最终待签收。')+
      text('goal','总目标',before?.goal||p.description||'',true,1000)+
      pair(text('limits','限制与禁止事项',before?.limits||'',true,1000),text('acceptance','交付条件',before?.acceptance||'',true,1000))+
      pair(field('arrange','阶段划分',[['auto','按依赖自动分组'],['manual','逐项指定阶段']],before?.auto===false?'manual':'auto'),
        date('deadline','结束时间 · 本机时区，最长 31 天',before?.deadline||Date.now()+86400000))+
      '<fieldset class="cp-limits"><legend>资源与停止条件</legend>'+
      num('parallel','并行数',before?.parallel||1,1,12)+num('maxRounds','每项最多轮数',before?.maxRounds||3,1,50)+
      num('maxRuns','总派工上限',before?.maxRuns||Math.min(360,list.length*3),1,3000)+
      num('stall','无进展轮数',before?.stall||2,2,20)+num('meetingBudget','复盘发言上限',before?.meetingBudget||6,2,100)+'</fieldset>'+
      title('纳入范围 · 最多 120 项',btn('choose','全选')+btn('clear','清空'))+
      '<div class="co-picker">'+list.map(t=>check('pick',recordNumber('tasks',t)+'  '+t.title,t.id,checked.has(t.id))).join('')+'</div>'+
      note('母任务始终需要你单独确认。演练也会更新所选托管任务，请使用独立的演练项目。','hs-warn');
    const mark=on=>(id,form)=>form.querySelectorAll('[name=pick]').forEach((x,i)=>x.checked=on&&i<120);
    return show('新建迭代 · 目标与边界',content,{choose:mark(true),clear:mark(false)},'设置逐项验收',async f=>{
      const ids=f.getAll('pick');
      if(!ids.length||ids.length>120)throw Error('请选择 1 至 120 个待完成任务。');
      if(f.get('mode')==='project'&&ids.length!==list.length)throw Error('全项目模式需要纳入全部待完成的末级任务。');
      const plan={mode:f.get('mode'),executor:f.get('executor'),auto:f.get('arrange')==='auto',goal:f.get('goal').trim(),
        limits:f.get('limits').trim(),acceptance:f.get('acceptance').trim(),deadline:Date.parse(f.get('deadline'))};
      for(const k of ['parallel','maxRounds','maxRuns','stall','meetingBudget'])plan[k]=Number(f.get(k));
      plan.tasks=ids.map(taskId=>before?.executor===plan.executor&&before.tasks.find(t=>t.taskId===taskId)||{taskId});
      m.cycleDraft={ref:{hostId:h.id,expectedRevision:h.revision,digest:h.digest},plan};
      return route('cycleItems');
    });
  }

  function candidates(u,data){
    const opts=[];
    for(const r of data?.resources||[]){
      if(!r.check||r.check.stage==='failed'||Date.now()-r.check.at>=600000)continue;
      for(const x of r.matches){
        const who=u.m.roster.find(t=>t.id===x.member);
        if(x.reason||!who||!author(u.m,who))continue;
        const label=[who.name,r.channel,x.name||r.model,r.account,r.mode==='patch'?'改副本':'只读',(x.terms||r.terms)==='local'?'本机':x.cents?'单次封顶 '+x.cents+' 美分':'外部模型'].join(' · ');
        opts.push({value:{member:x.member,model:x.model,resource:r.id,checkId:r.check.id},label,mode:r.mode,terms:x.terms||r.terms});
      }
    }
    return opts;
  }
  function deliveryChoice(u,i,t,d){
    const {field,note,text,check}=u,s=d.sources;
    if(!s?.authorized||!s.tests.length||!s.choices.some(x=>x.id&&x.kind==='git'&&['merge','review','test','propose'].every(a=>x.allow.includes(a))))return '';
    const v=t.delivery;
    return '<div class="cy-delivery">'+check('deliver'+i,'通过固定测试和摘要审计后，自动合并到本机 Git 分支',1,!!v)+
      '<div data-delivery-options'+(v?'':' hidden')+'>'+
      note('限 B、C 级普通任务。每个改动文件选择完整正文或 SHA-256。旧版应退出 1 并输出失败记录，候选须退出 0、最后一行与约定相同且无错误输出。')+
      note('只选你已核实的本机脚本。它可以读取授权工程清单中的所有文件。测试程序需可信，不能依赖候选内的可执行代码。')+
      pair(field('test'+i,'独立测试',s.tests.map(x=>[x.key,x.label]),v?.test||s.tests[0].key),
        text('expect'+i,'成功输出的完整末行',v?.expected||'',false,300))+
      text('repair'+i,'测试或摘要不符时给执行人的修复说明',v?.repair||'',false,560)+
      note('计划截止需在两项许可内。最晚 '+u.when(Math.min(d.executionExpiry,s.expiresAt))+'。只在本次计划中生效。')+'</div></div>';
  }
  function formItems(u,h,d,data){
    const {m,show,route,field,title,btn,check,note,text,post}=u,{plan}=d;
    const real=plan.executor==='cli',opts=candidates(u,data);
    const writers=m.roster.filter(x=>author(m,x)).map(x=>[x.id,x.name+' · '+x.role]);
    const engineer=m.roster.find(x=>x.kind==='engineer'||x.id==='gamma')?.id;
    if(real&&!opts.length)return show('执行端尚未就绪',note(data?.reason||'请先为执行成员绑定本机资源并核对权限。在任务详情的本机 CLI 完成探测后，再继续。','hs-warn')+
      line(btn('team','团队与资源')+btn('local','前往本机 CLI',plan.tasks[0].taskId)+btn('edit','返回上一步')),{edit:()=>route('cycleNew','edit')});
    if(!writers.length)throw Error('请先增加一位执行成员。');
    const subset=(i,t)=>title('候选 · 仅勾选同一执行方式')+opts.map((x,j)=>check('actors'+i,x.label,j,
      t.candidates?.some(v=>v.member===x.value.member&&v.resource===x.value.resource&&v.model===x.value.model))).join('')+
      title('授权文件 · 未选文件不发送')+data.files.map((name,j)=>{
        const access=[['none','不发送'],['quote','只读 · 原文佐证'],['read','只读 · 背景']];
        if(data.write.includes(name))access.push(['sha256','改动 · SHA-256'],['equals','改动 · 完整正文'],['engineering','改动 · 工程验收']);
        const before=t.criteria?.find(x=>x.file===name);
        const how=before?.kind||(t.write?.includes(name)?'engineering':t.files?.includes(name)?'read':'none');
        return '<div class="cy-file" data-i="'+i+'" data-f="'+j+'">'+field('file'+i+'_'+j,name,access,how)+
          '<div class="cy-check">'+text('want'+i+'_'+j,'原文片段、目标摘要或完整正文',before?.expected||'',false,1200)+'</div></div>';
      }).join('')+note('只读任务至少核对一条原文。已绑定的工程默认等待独立测试、审计、签署与人工合并。未绑定工程只改隔离副本。')+
      deliveryChoice(u,i,t,d);
    const mock=(i,t)=>pair(field('member'+i,'执行人',writers,t.member||engineer),field('scenario'+i,'演练情景',
      [['success','正常完成'],['failure,success','首次失败，第二轮完成'],['incomplete','持续缺少证据'],['failure','持续失败'],['delay','延迟 30 秒'],['expired','产物过期']],t.scenarios?.join(',')||'success'));
    const items=plan.tasks.map((t,i)=>{
      const original=h.project.tasks.find(x=>x.id===t.taskId);
      const acceptance=original.description?.startsWith('验收依据 · ')?original.description.slice('验收依据 · '.length,500):'';
      return '<section class="cy-item">'+title((i+1)+' · '+original.title)+
        pair(text('job'+i,'任务目标',t.goal||original.title,true,900),text('criterion'+i,'验收依据',t.criteria?.[0]?.label||acceptance||(!real?'核对模拟回执与任务编号':''),true,500))+
        '<div class="cp-limits">'+(!plan.auto?num('phase'+i,'阶段',t.phase||1,1,120):'')+
        num('priority'+i,'优先级',t.priority??50,0,999)+num('rounds'+i,'最多轮数',Math.min(t.maxRounds||plan.maxRounds,plan.maxRounds),1,plan.maxRounds)+
        field('level'+i,'最低能力',[['C','C · 基础'],['B','B · 常规'],['A','A · 复杂'],['S','S · 核心']],t.difficulty||'B')+'</div>'+
        date('due'+i,'单项截止时间 · 可留空',t.deadline)+check('critical'+i,'关键任务 · 额度不足时保留现场，不自动换模型',1,t.critical)+
        (real?subset(i,t):mock(i,t))+'</section>';
    }).join('');
    const form=show('逐项验收 · '+desc(plan.mode),title(plan.goal,btn('edit','返回目标'))+
      note((plan.auto?'阶段按已登记的依赖自动划分。':'从第 1 阶段起连续编号，前置任务不得晚于后续任务。')+
        (real?(data.fixture?'当前为进程替身，不能验证真实模型。':'未授权其他工具或文件。优先级越大越靠前。'):'当前使用模拟器。'))+
      items+(real&&opts.some(x=>x.terms!=='local')?check('external','允许把本轮已选择的任务上下文和文件发送给勾选的外部模型',1,plan.allowNetwork):''),
      {edit:()=>route('cycleNew','edit')},'预览计划',async f=>{
        const tasks=plan.tasks.map(({taskId},i)=>{
          const x={taskId,goal:f.get('job'+i).trim(),priority:Number(f.get('priority'+i)),maxRounds:Number(f.get('rounds'+i)),difficulty:f.get('level'+i),
            critical:f.has('critical'+i),deadline:f.get('due'+i)?Date.parse(f.get('due'+i)):null,criteria:[]};
          if(!plan.auto)x.phase=Number(f.get('phase'+i));
          const label=f.get('criterion'+i).trim();
          if(!real)return {...x,member:f.get('member'+i),scenarios:f.get('scenario'+i).split(','),criteria:[{kind:'simulation',label}]};
          const chosen=f.getAll('actors'+i).map(v=>opts[Number(v)]);
          if(!chosen.length||chosen.length>12)throw Error('第 '+(i+1)+' 项需要勾选 1 至 12 个候选。');
          x.candidates=chosen.map(y=>y.value);x.files=[];x.write=[];
          data.files.forEach((file,j)=>{
            const kind=f.get('file'+i+'_'+j);
            if(kind==='none')return;
            x.files.push(file);
            if(kind==='read')return;
            if(kind!=='quote')x.write.push(file);
            if(kind==='engineering'){
              if(!x.criteria.some(v=>v.kind===kind))x.criteria.push({kind,label});
            }else x.criteria.push({kind,label,file,expected:f.get('want'+i+'_'+j)});
          });
          if(!x.criteria.length||chosen.some(y=>(y.mode==='patch')!==!!x.write.length))throw Error('第 '+(i+1)+' 项需要匹配所选候选的读写方式，并指定验收证据。');
          if(f.has('deliver'+i)){
            if(!x.write.length||x.criteria.some(y=>!['equals','sha256'].includes(y.kind)))throw Error('第 '+(i+1)+' 项需要为全部写入文件设置目标正文或摘要。');
            x.delivery={test:f.get('test'+i),expected:f.get('expect'+i).trim(),repair:f.get('repair'+i).trim()};
            if(!x.delivery.expected||!x.delivery.repair)throw Error('第 '+(i+1)+' 项需填写测试成功末行与修复说明。');
          }
          return x;
        });
        plan.tasks=tasks;plan.allowNetwork=f.has('external');
        d.preview=await post('/cycles/preview',{...d.ref,plan});
        d.requestId=crypto.randomUUID();
        return route('cycleReview');
      });
    const sync=el=>{
      const cell=el.closest('.cy-file');
      if(!cell)return;
      const box=cell.querySelector('.cy-check');
      const required=['quote','sha256','equals'].includes(el.value);
      box.hidden=!required;box.querySelector('textarea').required=required;
    };
    if(form&&real){
      form.querySelectorAll('.cy-file select').forEach(sync);
      form.addEventListener('change',e=>{
        if(e.target.matches('.cy-file select'))sync(e.target);
        if(e.target.matches('.cy-delivery input[type=checkbox]'))
          e.target.closest('.cy-delivery').querySelector('[data-delivery-options]').hidden=!e.target.checked;
      });
    }
    return form;
  }

  function preview(u,d){
    const {m,note,show,route,check,btn,raw,post,member}=u,{spec:s,blockers}=d.preview;
    const approval=d.preview.deliveryProof;
    const permission=v=>!v?'':'<div class="cy-delivery">'+note('会修改原工程 · '+v.label+' / '+v.branch,'hs-warn')+
      note((d.sources?.choices.find(x=>x.id===v.source)?.root||v.label)+' · 基线 '+v.commit.slice(0,12))+
      note('测试 '+v.testLabel+' · 最后一行须为「'+v.expected+'」')+
      note('失败后按此说明修复 · '+v.repair)+raw('核对目标文件与固定测试的 SHA-256',{文件:v.targets,脚本:v.script},true)+'</div>';
    const items=[...s.items].sort((a,b)=>a.phase-b.phase).map(t=>'<section class="co-entry"><h3>第 '+t.phase+' 阶段 · '+esc(t.title)+'</h3>'+
      note(t.goal)+note(t.candidates?t.candidates.map(x=>member(x.member)+' · '+x.channel+' / '+x.name+' · '+x.terms).join('，'):member(t.member)+' · 模拟演练')+
      note(t.criteria.map(x=>x.label+' · '+x.kind+(x.file?' / '+x.file:'')).join('，'))+
      (t.files?note('读取 '+t.files.join('、')+' · 改副本 '+(t.write.join('、')||'无')):'')+
      permission(t.delivery)+raw('核对执行资源、授权基准和验收规则',t)+'</section>').join('');
    const confirm=s.simulated?'仅对演练项目操作。我确认通过的模拟结果也会写入托管任务。':'我已核对发送内容、候选与资源上限，允许自动执行、核验并更新托管任务。';
    return show('启动前核对',overview(u,s)+note('主本 r'+d.ref.expectedRevision+' · '+s.phases+' 个阶段 · '+s.items.length+' 项任务')+
      line(btn('edit','修改验收与候选')+btn('back','修改目标')+(blockers.length||approval?'':btn('schedule','安排执行')))+items+raw('计划摘要',d.preview.proof)+
      (s.executor==='cli'?note('等待派工期间，程序或额度读数到期会对本次指定的资源重新探测一次。仅核对可用性，不发送任务或推断剩余额度。'):'')+
      (blockers.length?note('有未结束的工作，不能启动。请先处理后重新预览。','hs-warn')+raw('在途记录',blockers,true):
        note('关闭页面后服务继续执行。最终成果须由你签收。','hs-warn')+check('checked',confirm,1)+
        (approval?check('deliveryConfirm','已核对分支、文件和脚本，确认不涉及公共接口、数据库结构、目录约定或依赖。授权本轮按规则测试、复核与合并，不含发布和最终签收。',1):'')),
      {edit:()=>route('cycleItems'),back:()=>route('cycleNew','edit'),
        schedule:()=>AgentRules.schedule(u,'cycle',{...d.ref,plan:d.plan},d.preview.proof)},blockers.length?'':'确认并启动',async f=>{
        openOnly(f);
        if(approval&&!f.has('deliveryConfirm'))throw Error('本轮会改动原工程，请单独确认预授权。');
        const v=await post('/cycles/start',{...d.ref,plan:d.plan,proof:d.preview.proof,requestId:d.requestId,confirmed:true,
          ...approval?{deliveryProof:approval}:{}});
        m.cycleDraft=null;return route('cycles',v.id);
      });
  }
  function receipt(u,c){
    return AgentReceipt.render(u,c);
  }
  function changes(u,c,op,task){
    const {m,show,route,post,note,btn,text,check,raw}=u;
    const base={id:c.id,version:c.version,action:op};
    const body=task?{...base,taskId:task}:base;
    const item=c.spec.items.find(t=>t.id===task);
    const input=op==='mode'?note(desc(c.spec.mode)+' → '+desc(c.spec.mode==='stage'?'project':'stage')):op==='instruction'?text('instruction','补充要求','',true,1800):
      op==='priority'?num('priority','优先级',item.priority,0,999):'';
    const simple=!!why[op],evidence=['confirm','sign'].includes(op);
    return show(entries[op],(item?u.title(item.title):overview(u,c.spec))+
      note(why[op]||'先检查这次变更会影响的任务和已有交付。','hs-warn')+
      (evidence?receipt(u,c):'')+input+text('reason',evidence?'验收意见':'操作原因','',true,500)+
      (simple?check('checked',c.spec.simulated&&evidence?'仅确认演练成果，不作正式交付。':'我已核对本次操作和影响。',1):''),
      AgentReceipt.actions(u,c),simple?entries[op]:'预览影响',async f=>{
        body.reason=f.get('reason').trim();
        if(op==='mode')body.mode=c.spec.mode==='stage'?'project':'stage';
        if(op==='priority')body.priority=Number(f.get('priority'));
        if(op==='instruction')body.instruction=f.get('instruction').trim();
        if(simple){
          openOnly(f);
          await post('/cycles/action',{...body,confirmed:true,...(evidence?{gate:c.activeGate}:{})});
          return route('cycles',c.id);
        }
        const {impact,proof}=await post('/cycles/impact',body);
        m.cycleImpact={body,impact,proof};
        return route('cycleImpact');
      });
  }
  function impact(u,x){
    const {show,title,note,check,post,raw,m,route}=u;
    const {body:b,impact:i}=x;
    return show('核对变更',title(entries[b.action])+note(i.notice,'hs-warn')+
      note(b.reason)+(i.affected?note('关联任务 · '+i.affected.map(u.task).join('、')):'')+
      raw('变更范围与依据',i,true)+
      (i.renewal?check('renewal','再次授权本项按以上文件摘要和测试规则自动合并。未勾选时交由人工核对。',1):'')+
      check('checked','确认影响，保留旧计划并新增修订。',1),
      {},'确认修改',async f=>{
        openOnly(f);
        await post('/cycles/action',{...b,proof:x.proof,confirmed:true,...i.renewal&&f.has('renewal')?{renewalProof:i.renewal.proof}:{}});
        m.cycleImpact=null;return route('cycles',b.id);
      });
  }
  function dashboard(u,h,data){
    const {btn,note,raw,title,empty,show,route,when,member}=u,c=data.current,live=c&&!terminal(c.status),enabled=h.status==='active';
    const actions={...AgentReceipt.actions(u,c),create:()=>route('cycleNew'),host:()=>route('hosting'),view:id=>route('cycles',id),focus:()=>route('cycles'),
      control:(id,form,el)=>{u.m.cycleAction={c,op:id,task:el.dataset.task};return route('cycleChange');},
      meeting:id=>route('meeting',id),inspect:()=>route('supervision'),checkVersion:()=>route('versions')};
    const history=data.items.filter(row=>row.id!==c?.id).map(row=>'<div class="co-row"><span>'+esc(when(row.created_at))+
      ' · 第 '+row.phase+' 阶段 · '+esc(desc(row.state))+'</span>'+btn('view','打开记录',row.id)+'</div>').join('');
    const head=!enabled?note('自主迭代需要唯一的托管主本。个人项目仍可手动派工，运行结果等待你采纳。')+
      line(btn('host','前往项目托管','','ag-primary')):data.items.some(x=>!terminal(x.state))?
      (live?'':line(btn('focus','返回进行中的计划'))):title('主本 r'+h.revision,btn('create','新建迭代','','ag-primary'));
    if(!c)return show('自主迭代',head+empty('还没有迭代计划。')+note('阶段模式逐段停下等待确认。全项目模式自动推进，最终由你签收。'),actions);
    const command=(k,task='',type='')=>btn('control',entries[k],k,type).replace('data-co=',(task?'data-task="'+esc(task)+'" ':'')+'data-co=');
    const controls={running:['pause'],paused:['resume'],held:['resume','verify'],gate:['confirm','verify'],ready:['startNext'],final:['sign','verify']};
    const count=c.steps.filter(x=>x.status==='passed').length,s=c.spec;
    const band='<section class="hs-summary" data-cycle-state="'+esc(c.status)+'">'+title(desc(c.status),tag('计划 r'+c.revision)+tag('第 '+c.phase+' / '+s.phases+' 阶段'))+
      '<div class="cy-progress"><progress value="'+count+'" max="'+c.steps.length+'"></progress><b>'+count+' / '+c.steps.length+' 项</b></div>'+
      note(c.note)+(live?line((controls[c.status]||[]).map((x,i)=>command(x,'',i?'':'ag-primary')).join('')+
        command('mode')+command('takeover')+command('stop','','cy-stop')):'')+'</section>';
    const by=new Map(s.items.map(t=>[t.id,t]));
    const tasks=[...c.steps].sort((a,b)=>a.phase-b.phase).map(step=>{
      const t=by.get(step.task);
      const attempts=c.attempts.filter(x=>x.task_id===t.id);
      return '<section class="co-entry">'+title('第 '+t.phase+' 阶段 · '+t.title,tag(desc(step.status),step.status))+
        note('第 '+step.round+' / '+t.maxRounds+' 轮 · '+member(step.provenance?.member||t.member)+' · '+step.reason)+
        (t.delivery?note(step.integration?'Git 已合并 · '+step.integration.revision.slice(0,12):
          step.manualReview?'自动合并已停用，需人工核对。':'本轮预授权 · '+t.delivery.branch+' · '+t.delivery.testLabel):'')+
        (live&&step.hold&&step.inspection?.state==='recheck'&&!step.integration?
          note('先核对现场。若已补登记稳定版，请接收原执行，保留原提交。','hs-warn')+line(btn('checkVersion','前往稳定版本')):'')+
        (step.inspection?raw('预授权核对记录 · 规则执行',step.inspection):'')+
        (step.best?note('最佳 · 第 '+step.best.round+' 轮，得分 '+step.best.score):'')+
        line((step.run||step.previous?btn('run','运行详情',step.run||step.previous):'')+(step.meeting?btn('meeting','查看复盘',step.meeting):'')+
        (live?command('instruction',t.id)+(!step.run&&step.status!=='passed'?command('priority',t.id):'')+
        (step.hold||['capacity','waiting'].includes(step.status)?command('recheck',t.id):'')+
        (step.hold&&step.run?command('associate',t.id):''):''))+
        (attempts.length?raw('尝试、原始证据与差异 · '+attempts.length,attempts):'')+'</section>';
    }).join('');
    return show('自主迭代',head+band+(data.control!=='open'?note('项目派发已暂停或停止，请在控制与席位中核对。','hs-warn'):'')+
      overview(u,s)+(['gate','final','signed','ready'].includes(c.status)?receipt(u,c):'')+tasks+title('验收与变更',btn('inspect','运行监控'))+
      c.gates.map(x=>raw(desc(x.kind)+' · '+when(x.at)+' · 第 '+x.phase+' 阶段',x)+
        (x.report.verified===true&&x.id!==c.activeGate?line(AgentReceipt.buttons(u,x)):'')).join('')+
      raw('计划修订与原始依据',{plan:s,versions:c.versions})+(history?title('其他迭代')+history:''),actions);
  }
  async function render(u,name,id){
    const {get,m}=u;
    if(name==='cycleChange'&&m.cycleAction){const {c,op,task}=m.cycleAction;return changes(u,c,op,task);}
    if(name==='cycleImpact'&&m.cycleImpact)return impact(u,m.cycleImpact);
    const h=await get('/hosting'),d=m.cycleDraft;
    if(name==='cycleNew'&&h.status==='active')return draft(u,h,id==='edit'&&h.id===d?.ref.hostId?d:null);
    if((name==='cycleItems'||name==='cycleReview')&&d){
      if(h.id!==d.ref.hostId||h.revision!==d.ref.expectedRevision||h.digest!==d.ref.digest||h.status!=='active')throw Error('主本已变化，请核对后重新拟定计划。');
      if(name==='cycleReview')return preview(u,d);
      const data=d.plan.executor==='cli'?await get('/execution'):null;
      d.executionExpiry=data?.expiresAt;
      d.sources=data?.authorized&&!data.fixture&&data.resources.some(r=>r.terms==='local'&&r.mode==='patch')?await get('/sources'):null;
      return formItems(u,h,d,data);
    }
    return dashboard(u,h,await get('/cycles',id?{id}:{}));
  }
  return Object.freeze({render,ribbon});
})();
