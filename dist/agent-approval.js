'use strict';
const AgentApproval=(()=>{
  const decisions={unverified:'未验证',na:'不适用',pass:'通过',fail:'失败',object:'有异议',clear:'无阻断',approve:'同意',reject:'退回'};
  const kind={test:'独立测试',audit:'审计',director:'总设计师',repair:'修复请求'};
  const reviewStates={running:'正在审查',completed:'审查完毕',cancelled:'已停止',failed:'未能完成',partial:'部分审查',interrupted:'已中断',preview:'已预检'};
  function evidence(c,row,matrix,external,handlers){
    const {line,short,badge}=AgentEngineering,{title,note,member,when,raw,btn,route,post}=c;
    const identity=x=>({'rule:test':'预授权 · 固定测试','rule:audit':'预授权 · 摘要审计','rule:director':'预授权 · 验收规则'}[x]||member(x));
    const tests=matrix.tests.map(a=>line(a.id+'  '+a.check,a.evidence?identity(a.actor)+' · '+short(a.digest):'暂无本版凭据','',
      badge(decisions[a.decision],a.decision==='pass'))).join('');
    const history=row.ledger.map(x=>raw([x.actor.startsWith('rule:')?'规则记录':kind[x.kind],x.criterion,identity(x.actor),decisions[x.decision],when(x.at)].filter(Boolean).join(' · '),
      {证据:x.payload,签署摘要:x.digest,记录:x.id,团队修订:x.team})).join('');
    handlers.stopReview=async id=>{await post('/external-review/cancel',{id:row.id,review:id});return route('change',row.id);};
    const reports=external.items.map(x=>{
      const report=x.result;
      const heading=line('Open Code Review · '+reviewStates[x.state],member(x.reporter)+' · '+when(x.created_at),
        x.state==='running'?btn('stopReview','请求停止',x.id):'');
      if(x.state==='preview')return heading+note('仅预检，未交给模型。');
      if(!report?.reviewed)return heading+note('核实运行状态后刷新，不会自动签署。');
      return heading+note((report.reason||'')+'已审查 '+report.reviewed.length+' / '+report.total_files+' 个文件，剩余项需要人工核对。')+
        report.reviewed.map(item=>'<div class="en-file">'+line(item.path,item.impact||'未报告行为变化')+
          item.findings.map(f=>raw(f.severity+' · 第 '+f.line+' 行',f.quote+'\n\n'+f.content+'\n建议 · '+f.suggestion,true)).join('')+'</div>').join('')+
        report.skipped.map(f=>note(f.path+' · '+f.reason)).join('')+raw('工具、模型与证据摘要',report);
    }).join('');
    return title('验收条件',badge(matrix.pass?'测试齐备':'需补充',matrix.pass))+tests+
      (history?title('审核记录',badge('团队修订 '+matrix.teamRevision))+history:'')+
      (reports?title('独立审查材料')+reports:'');
  }
  function seat(fd){
    const value=fd.get('seat').trim();
    if(!/^[a-f0-9]{64}$/.test(value))throw Error('请提供当前项目中对应职责的有效席位凭单。');
    return {seat:value};
  }
  function assurance(c,screen,row,src){
    const {show,field,post,note,text,route,check,raw}=c,{secret,agree,line}=AgentEngineering;
    const base={id:row.id,version:row.version,digest:row.proposal.digest};
    const files=row.proposal.changed.map(x=>[x.name,x.name]);
    const head=line(row.title,row.goal)+raw('验收条件',row.acceptance.map(x=>x.id+'  '+x.check).join('\n'),true)+
      note('本次为 '+kind[screen]+'。需在控制与席位中签发对应成员的凭单，不能由交付作者签署。');
    if(screen==='test'){
      const methods=[...(src.tests?.length?[['script','节点批准的固定测试']]:[]),['hash','文件校验值'],['contains','文本包含'],
        ['manual','人工测试原始记录'],['unverified','未验证'],['na','不适用']];
      const form=show('逐项登记测试',head+
        field('criterion','验收条件',row.acceptance.map(a=>[a.id,a.id+'  '+a.check]),row.acceptance[0].id)+field('method','验证方法',methods,methods[0][0])+
        '<div class="en-method"><div data-when="script">'+field('test','固定用例',(src.tests||[]).map(t=>[t.key,t.label]))+note('将在封存副本内运行授权的 Node.js 脚本。输出需包含预期值并成功退出。')+'</div>'+
        '<div data-when="hash contains">'+field('name','复核文件',row.proposal.manifest.items.filter(x=>!x.missing).map(x=>[x.name,x.name]))+'</div>'+
        '<div data-when="script hash contains">'+text('expected','预期输出、内容或 SHA-256','',true,2000)+'</div>'+
        '<div data-when="manual">'+field('outcome','复核结论',[['fail','失败'],['pass','通过']])+text('transcript','原始多行记录 · 去除私人信息','',true,24000)+'</div></div>'+
        text('reason','输入与阈值依据、验证环境或缺失原因','',true,1200)+secret('seat','测试工程师席位凭单',64),{},'提交此项测试',async fd=>{
          const fields=Object.fromEntries([...fd.entries()].filter(([k])=>k!=='seat'));
          await post('/assurance/test',{...base,...fields},seat(fd));return route('change',row.id);
        });
      function change(){
        for(const div of form.querySelectorAll('[data-when]')){
          div.hidden=!div.dataset.when.split(' ').includes(form.elements.method.value);
          for(const el of div.querySelectorAll('input,select,textarea'))el.disabled=div.hidden;
        }
      }
      if(form){form.elements.method.onchange=change;change();}
      return;
    }
    const audit=screen==='audit';
    const checks=row.ledger.map(x=>raw(kind[x.kind]+' · '+(x.criterion||'')+' '+decisions[x.decision],x.payload)).join('');
    return show(audit?'独立审计':'总设计师验收',head+checks+
      (audit?field('location','核验文件',files,files[0][0])+field('decision','审查结论',[['unverified','未验证'],['object','提出异议'],['clear','无阻断']])+
        text('coverage','需求、变更、权限、数据与测试覆盖','',true,3000)+text('objection','异议与上报内容','',false,2400):
        field('decision','验收决定',[['reject','退回并创建修复单'],['approve','签署验收']])+
        text('impact','影响范围、关联任务与版本变化','',true,1800)+
        (row.proposal.sensitive.length?raw('需单独复核的路径',row.proposal.sensitive,true):'')+
        check('publicChange','已单独复核公共接口、目录规范、依赖与存储变化','yes')+
        check('confirmed','同意对本次候选与逐项证据签署验收。合并仍需用户确认。','yes'))+
      text('reason','判断依据','',true,1200)+secret('seat',audit?'审计工程师席位凭单':'总设计师席位凭单',64),{},audit?'保存审计意见':'登记验收决定',async fd=>{
        const decision=fd.get('decision');
        if(!audit&&decision==='approve')agree(fd,'confirmed');
        const payload=audit?{location:fd.get('location'),coverage:fd.get('coverage'),objection:fd.get('objection')}:
          {impact:fd.get('impact'),confirmed:fd.has('confirmed'),publicChange:fd.has('publicChange')};
        await post('/assurance/'+screen,{...base,reason:fd.get('reason'),decision,...payload},seat(fd));
        return route('change',row.id);
      });
  }

  function review(c,row,src){
    const {show,raw,note,check,route,post}=c,{secret,agree,diff}=AgentEngineering;
    const base={id:row.id,version:row.version,digest:row.proposal.digest};
    return show('本机独立审查',note('仅在运行目录内，用改动过的授权文本建立独立仓库。Open Code Review 检查范围和规则。下一步可送交本机 '+src.reviewer+'，不影响人工通道。')+
      diff(c,row.proposal)+secret('seat','审计工程师席位凭单',64),{},'让 OCR 只读预检',async fd=>{
        const auth=seat(fd);
        const res=await post('/external-review/preview',base,auth),packet=res.packet;
        return show('核对本机模型输入',note(packet.version+' · '+packet.mode+' · '+res.endpoint+' · '+packet.reviewer.model)+
          packet.items.map(item=>raw(item.path+' · 授权差异',item.diff,true)+raw('审查规则',item.rules)).join('')+
          packet.skipped.map(x=>note(x.path+' · '+x.reason)).join('')+
          (packet.items.length?check('confirm','仅提交上述文件的差异、新增行、规则和路径给该本机模型。其输出仍须人工审计。','yes'):
            note('没有符合条件的差异，请改用人工审计。')),{},packet.items.length?'确认并请求本机审查':'返回',async next=>{
            if(packet.items.length){
              agree(next);await post('/external-review',{...base,review:res.id,proof:res.proof,confirmed:true},auth);
            }
            return route('change',row.id);
          });
      });
  }
  async function promote(c,row,params){
    const {post,note,raw,show,check,text,route}=c,{short,line,agree,size}=AgentEngineering;
    const restore=params.action==='restore',requestId=crypto.randomUUID(),payload={id:row.id,version:row.version,...params};
    const {plan,proof,label,root}=await post('/delivery/preview',payload);
    return show(restore?'核对恢复范围':'最后核对交付',line(label,root)+
      note((plan.base.git?.branch||'文件快照')+' · '+short(plan.base.manifest.digest)+' → '+short(plan.manifest.digest))+
      plan.changes.map(x=>line(x.name,(x.before.missing?'新建':short(x.before.sha256))+' → '+
        (x.after.missing?'移除':short(x.after.sha256))+' · '+size(x.after.size))).join('')+
      raw('完整版本及依据',plan)+text('reason',restore?'恢复原因与影响任务':'交付说明','',true,1400)+
      check('confirm',restore?'确认更新上述文件并生成新版本。受影响的业务状态仍须核对。':'确认将核验过的版本写入原工程，并再次检查实际文件。','yes'),{},
      restore?'恢复并复验':'合并并复验',async fd=>{
        agree(fd);
        const result=await post('/delivery',{...payload,proof,requestId,confirmed:true,reason:fd.get('reason')});
        return route('stable',result.id);
      });
  }

  async function versions(c,screen,id){
    const {get,post,title,route,show,field,text,check,member,task,note,btn,empty,when,raw}=c;
    const {line,short,badge,agree}=AgentEngineering;
    if(screen==='settle'){
      return show('核对中断的交付',note('意向编号 '+id)+
        note('只会校验文件、分支和证据，不会重复执行写入。若现场只完成了部分操作，请先保留原件并手工核对。')+
        field('action','处理方式',[['verify','与目标完全一致，补登记版本'],['discard','仍为原始基线，放弃本次意向']],'verify')+
        text('reason','现场核对记录','',true,1400)+check('confirm','已检查分支、文件和中间副本。','yes'),{},'核对并记录',async fd=>{
          agree(fd);await post('/delivery/reconcile',{id,action:fd.get('action'),confirmed:true,reason:fd.get('reason')});
          return route('versions');
        });
    }
    const actions=(await get('/restorations')).items;
    const pending=actions.filter(a=>['pending','conflict'].includes(a.status));
    if(screen==='business'){
      const a=actions.find(x=>x.id===id);
      if(!a)throw Error('没有匹配的业务记录。');
      return show('个人任务复核',line(task(a.task),a.original)+note(a.detail||'原进度不会移除。若有后续改动，将保留现状并提示冲突。')+
        field('decision','业务处理',[['reopen',a.action==='complete'?'重新打开任务并追加回退记录':'仅追加回退记录'],['keep','保留现状，记录人工核对结果']],'reopen')+
        text('reason','核对依据','',true,500)+check('confirm','已核对回退范围、原始记录和后续修改。','yes'),{},'确认业务处理',async fd=>{
          agree(fd);
          const result=await AgentWorkflow.restore(a,c.scope,fd.get('reason').trim(),fd.get('decision')==='keep');
          if(result.status==='conflict')throw Error(result.detail||'业务记录有变化，请手工处理。');
          return route('versions');
        });
    }
    const handles={business:id=>route('business',id),stable:id=>route('stable',id),settle:id=>route('settle',id),open:id=>route('change',id)};
    const tasks=values=>values.map(a=>line(task(a.task),a.detail||a.original,['pending','conflict'].includes(a.status)?btn('business','复核原任务',a.id):'',
      badge(({pending:'待核对',conflict:'冲突',reopened:'已同步',kept:'保留现状'})[a.status],['reopened','kept'].includes(a.status)))).join('');
    if(screen==='stable'){
      const v=await get('/versions',{id}),r=await get('/changes',{id:v.change_id});
      const from=async side=>promote(c,r,{action:'restore',stable:id,side});
      return show('稳定版 #'+v.seq,line(r.title,(v.operation==='merge'?'合并':'回退')+' · '+when(v.at)+' · '+short(v.revision||v.digest),
        btn('open','原始交付',r.id),badge('已复验',true))+
        note(v.evidence.reason)+raw('授权文件与版本校验值',v.manifest)+raw('签署、理由与关联任务',v.evidence)+
        (v.operation==='merge'&&r.decision==='pending'?btn('run','核对并采纳到原任务',r.id,'ag-primary'):'')+
        (v.operation==='restore'?title('业务处理')+(tasks(actions.filter(x=>x.stable===id))||note('没有需要同步的原回执。')):'')+
        title('恢复版本')+note('回退将写入授权文件并创建新版本。先查看具体清单，未确认不会写入。')+
        '<div class="co-line">'+btn('target','预览恢复到此版')+(v.operation==='merge'?btn('base','预览退回交付前'):'')+btn('all','全部版本')+'</div>',
        {...handles,target:()=>from('stable'),base:()=>from('base'),all:()=>route('versions')});
    }
    const [history,sources]=await Promise.all([get('/versions'),get('/sources')]);
    return show('稳定版本',(history.pending.length?title('需核对现场')+history.pending.map(x=>line((x.action==='restore'?'回退':'合并')+' · '+short(x.id),when(x.at),
      btn('settle','核对现场',x.id))).join(''):'')+(pending.length?title('待复核的原任务')+tasks(pending):'')+
      title('交付记录',btn('work','工程交付'))+(history.items.map(x=>line('#'+x.seq+'  '+(sources.items.find(s=>s.id===x.source)?.label||'工程'),
        when(x.at)+' · '+short(x.revision||x.digest),btn('stable','查看与恢复',x.id),badge(x.operation==='merge'?'合并':'回退',true))).join('')||
        empty('通过测试、审计与验收后，核对原工程并完成合并，即可在此查看。')),
      {...handles,work:()=>route('engineering')});
  }
  async function act(c,screen,row){
    if(screen==='merge')return promote(c,row,{action:'merge'});
    const src=await c.get('/sources');
    if(screen==='external')return review(c,row,src);
    return assurance(c,screen,row,src);
  }
  return Object.freeze({evidence,act,versions});
})();
