'use strict';
const AgentEngineering=(()=>{
  const kinds={git:'Git',snapshot:'文件夹快照',hybrid:'混合工程'};
  const rights={propose:'建立副本',test:'运行测试',review:'本机外审',merge:'交付',restore:'回退',reclaim:'回收'};
  const states={preparing:'准备中',editing:'编辑中',failed:'失败',cancelled:'已撤回',interrupted:'待恢复',submitted:'待核验',approved:'待合并',merged:'已交付',rejected:'已退回'};
  const size=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB';
  const short=x=>x?.slice(0,12)||'—';
  const summary=items=>'<div class="co-summary en-stats">'+items.map(([label,value])=>'<span>'+esc(label)+'<b>'+esc(String(value))+'</b></span>').join('')+'</div>';
  const badge=(label,ok=false)=>'<span class="en-badge" data-ok="'+ok+'">'+esc(label)+'</span>';
  const line=(heading,meta,controls='',tag='')=>'<div class="co-row en-item"><div><strong>'+esc(heading)+'</strong>'+tag+'<small>'+esc(meta)+'</small></div><div class="co-line">'+controls+'</div></div>';
  const secret=(name,label,length)=>'<label>'+esc(label)+'<input type="password" name="'+name+'" required autocomplete="off" spellcheck="false" minlength="'+length+'" maxlength="'+length+'"></label>';
  const agree=(fd,k='confirm')=>{if(!fd.has(k))throw Error('请核对内容并勾选确认项。');};
  function diff(c,p){
    return p.changed.map((it,i)=>{
      const h=it.before.missing?'新建':short(it.before.sha256),b=it.after,change=p.patch[i];
      const head=line(it.name,h+' → '+short(b.sha256)+' · '+size(b.size),'',badge(change.binary?'二进制':'第 '+change.line+' 行起'));
      return '<section class="en-file">'+head+(change.binary?c.raw('文件校验值',it):
        '<pre class="en-diff"><del>'+esc(change.old||'')+'</del><ins>'+esc(change.next||'')+'</ins></pre>'+
        (change.truncated?c.note('长差异已截断，签署前请在作业目录复核全文。','ag-warning'):''))+'</section>';
    }).join('');
  }
  function baseView(c,p){
    const g=p.base?.git,inv=p.inventory;
    return line(p.label,p.root,'',badge(kinds[p.kind]))+c.note('有效权限 · '+(p.rights.map(r=>rights[r]).join('、')||'只读'))+
      (inv?summary([['目录规模',(inv.truncated?'至少 ':'')+inv.files+' 个文件'],['总体积',size(inv.bytes)],['跳过目录及链接',inv.ignored+inv.links]])+
        c.note('授权清单内共 '+p.base.manifest.items.length+' 项，合计 '+size(p.base.manifest.bytes)+'。隐藏项、依赖与链接不计入规模。'):'')+
      (g?line(g.branch,short(g.commit)+' · 未提交 '+g.dirtyCount+' 项，其中清单外 '+g.outsideCount+' 项 · 忽略 '+g.ignoredCount+' 项')+
        (g.dirty.length?c.raw('清单内未提交文件',g.dirty.map(x=>x.status+'  '+x.name).join('\n'),true):'')+
        (g.ignored.length?c.raw('忽略项',g.ignored):''):'')+
      (p.locks.length?c.note('正在占用 · '+p.locks.join('、'),'ag-warning'):'')+
      c.raw('授权文件与基线',p.base?.manifest.items||{代码:p.code,资料:p.assets},!p.base);
  }
  async function sources(c){
    const {get,btn,title,note,show,route,post,when,empty}=c,info=await get('/sources');
    const auth=info.authorized;
    const bound=info.items.map(x=>{
      const s=info.choices.find(y=>y.id===x.id);
      return line(x.label,kinds[x.kind]+' · '+(s?.root||'等待当前授权'),s?
        (!x.main?btn('main','设为主要',x.id):'')+btn('source','只读预检',s.key)+
        (s.allow.includes('propose')?btn('begin','新建作业',x.id,'ag-primary'):''):'',x.main?badge('主要工作区',true):'');
    }).join('');
    return show('工程来源',title('已绑定',btn('list','查看交付'))+(bound||empty('尚未绑定工程。仍可管理个人项目与任务。'))+
      title('节点授权',auth?btn('revoke','撤回授权','','ag-danger'):'')+
      (auth?note('实际文件操作 · 本机授权至 '+when(info.expiresAt)+' · '+info.tests.length+' 项已批准测试 · '+(info.ocr&&info.reviewer?'独立审查 '+info.reviewer:'人工审查'))+
        info.choices.filter(s=>!s.id).map(x=>line(x.label,kinds[x.kind]+' · '+x.root,btn('source','预检与绑定',x.key))).join(''):
        !info.configured?note('未启用工程文件访问。请按「工程交付」文档签发许可，限定目录、文件和操作。桌面入口用 --engineering 加载许可，自托管主控请核对服务配置。'):
        note(info.reason||'请先核对本机授权。')+secret('code','本机工程授权码 · 仅本次提交使用',48)),
      {source:key=>route('source',key),list:()=>route('engineering'),begin:id=>route('propose',id),
        main:async id=>{await post('/sources/primary',{id});return route('sources');},
        revoke:async()=>{if(confirm('立即撤回本项目的工程授权？已保存的作业和版本保留。')){await post('/sources/revoke');return route('sources');}}},
      !auth&&info.configured?'激活本项目授权':'',async fd=>{await post('/sources/activate',{code:fd.get('code').trim()});return route('sources');});
  }
  async function source(c,key){
    const {show,check,post,get,note,route}=c,p=await post('/sources/preview',{key});
    const already=(await get('/sources')).choices.find(x=>x.key===key)?.id;
    const init=p.create&&p.kind!=='snapshot';
    return show('来源预检',baseView(c,p)+(already?note('该来源已绑定，预检未更改文件。'):
      check('primary','设为主要工作区','yes')+check('confirm',p.create?'在上述位置新建工程目录':'绑定现有工程，保留未提交文件','yes')+
      (init?check('init','在新建目录初始化 Git 和 main 分支','yes'):'')),{},already?'返回来源':p.create?'创建并绑定':'绑定此目录',async fd=>{
        if(!already){
          agree(fd);if(init)agree(fd,'init');
          await post('/sources/bind',{key,proof:p.proof,create:p.create,init,primary:fd.has('primary'),confirmed:true});
        }
        return route('sources');
      });
  }
  async function list(c,before){
    const {get,title,btn,m,task,member,show,when,route,note,empty}=c;
    const [data,src]=await Promise.all([get('/changes',before?{before}:{}),get('/sources')]);
    const primary=src.items.find(x=>x.main);
    const permitted=src.choices.find(x=>x.id===primary?.id&&x.allow.includes('propose'));
    const rows=data.items.map(x=>line(task(x.task),[member(x.member),x.origin==='manual'?'人工副本':x.fixture?'替身验证':'CLI',when(x.at),short(x.id)].join(' · '),
      btn('open','查看',x.id),badge(states[x.state]||x.state,x.state==='merged'))).join('');
    return show('工程交付',title(primary?.label||'选择工作区',btn('sources','工程来源')+btn('versions','稳定版本'))+
      (permitted?line('新建隔离作业',m.selected?'当前任务 · '+task(m.selected):'选择任务和允许写入的文件',btn('propose','人工副本',primary.id,'ag-primary')+(m.selected&&m.health?.configured?.real?btn('local','本机 CLI',m.selected):'')):
        note('绑定授权工程后，可在独立副本上编辑和验收。已交付记录始终保留。'))+
      title(before?'更早的作业':'最近作业',before?btn('first','回到最新'):'')+
      (rows||empty('还没有工程作业。'))+(data.more?btn('older','更早记录',data.items.at(-1).seq):''),
      {sources:()=>route('sources'),open:id=>route('change',id),propose:id=>route('propose',id),versions:()=>route('versions'),first:()=>route('engineering'),older:id=>route('engineering',id)});
  }
  async function propose(c,id,parent=null){
    const {show,post,get,note,m,field,people,tasks,check,text,route,raw}=c;
    const src=(await get('/sources')).choices.find(s=>s.id===id);
    if(!src)throw Error('授权失效，请在工程来源重新核对。');
    const preview=await post('/sources/preview',{key:src.key}),target=parent?.task||m.selected;
    const tasksAvailable=tasks.filter(([id])=>{
      try{return !AgentWorkflow.preview(id).blocks.length;}catch{return false;}
    });
    if(!tasksAvailable.length)throw Error('没有可委派的末级任务，请先核对任务和直接前置。');
    const member=parent?.member||m.roster.find(x=>x.kind==='engineer')?.id||people.find(x=>x[0]==='gamma')?.[0];
    const selected=tasksAvailable.some(x=>x[0]===target)?target:tasksAvailable[0][0];
    const ready=parent?tasksAvailable.filter(x=>x[0]===parent.task):tasksAvailable;
    if(!ready.length)throw Error('原任务目前不能委派。');
    const requestId=crypto.randomUUID(),previews=new Map(ready.map(([id])=>[id,AgentWorkflow.preview(id)]));
    const dirty=preview.base.git?.dirty.filter(d=>preview.code.includes(d.name))||[];
    return show(parent?'接续修复':'建立人工副本',baseView(c,preview)+
      (parent?raw('原验收意见与需修复项',parent.repair.details,true):'')+
      '<div class="co-pair">'+field('task','关联任务',ready,selected)+field('member','交付作者',people,member)+'</div>'+
      text('goal','交付目标',parent?.goal||'',true,4000)+text('checks','验收条件 · 每行一条，按顺序编号',parent?.acceptance.map(x=>x.check).join('\n')||'',true,32000)+
      note('以下勾选项允许改动。清单内其他文件仅用于基线和测试。')+
      '<div class="co-picker">'+src.files.map(n=>check('paths',n,n,!!parent?.paths.includes(n))).join('')+'</div>'+
      (dirty.length?check('dirty','允许纳入选中文件的未提交改动，单独保护原工作文件与暂存内容','yes'):'')+
      check('confirm','确认任务、作者、写入范围和基线。仅创建本机副本，不调用模型。','yes'),{},'建立副本',async fd=>{
        agree(fd);
        const paths=fd.getAll('paths');
        if(!paths.length)throw Error('请至少选择一个文件。');
        if(paths.some(n=>preview.locks.includes(n)))throw Error('文件已被其他作业占用。');
        if(dirty.some(d=>paths.includes(d.name)))agree(fd,'dirty');
        const acceptance=fd.get('checks').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
        if(parent&&JSON.stringify(acceptance)!==JSON.stringify(parent.acceptance.map(x=>x.check)))throw Error('修复需要沿用原验收条件。如需调整，请重新委派。');
        const binding=await AgentWorkflow.freezeInput(previews.get(fd.get('task')),{goal:fd.get('goal'),acceptance});
        const row=await post('/changes',{source:id,...binding,member:fd.get('member'),paths,requestId,baseline:preview.base.digest,
          confirmed:true,includeDirty:fd.has('dirty'),...parent?{parent:parent.id}:{}});
        return route('change',row.id);
      });
  }
  const operation=(c,row,op,fields)=>c.post('/changes/'+row.id+'/'+op,{version:row.version,...fields});
  function edit(c,op,row){
    const {show,field,text,check,route,note}=c;
    const forms={
      upload:['更新作业文件',field('file','授权路径',row.paths.map(n=>[n,n]),row.paths[0])+
        '<label>选择替换内容<input type="file" name="content" required></label><progress hidden aria-label="上传进度"></progress>'+
        check('confirm','覆盖副本内的此文件。原工程不变。','yes'),'写入副本'],
      seal:['提交候选',text('summary','操作摘要')+text('limitations','限制与未完成项','',false,1400)+
        check('confirm','封存当前差异，提交独立核验。','yes'),'封存送审'],
      cancelChange:['撤回作业',text('reason','撤回原因')+check('confirm','释放文件占用，保留现有副本。','yes'),'确认撤回'],
      rejectChange:['退回候选',text('reason','退回原因与修复要求')+check('confirm','保留原交付与证据，创建关联修复单。','yes'),'退回并说明原因'],
      reclaim:['回收副本',check('confirm','移除已关闭的作业副本。保留分支、基线、封存差异和审核记录。','yes'),'确认回收']
    };
    const [title,fields,ok]=forms[op],request=crypto.randomUUID();
    return show(title,line(row.title,short(row.id)+' · '+row.member)+note(row.workspace||'已回收')+fields,{},ok,async(fd,form)=>{
      agree(fd);
      if(op==='upload'){
        const file=fd.get('content'),progress=form.querySelector('progress');
        progress.hidden=false;progress.max=file.size||1;
        let offset=0;
        do{
          if(!c.valid())throw Error('工作区已变更，已停止上传。');
          const data=new Uint8Array(await file.slice(offset,offset+250000).arrayBuffer());
          let input='';
          for(let i=0;i<data.length;i+=8192)input+=String.fromCharCode(...data.subarray(i,i+8192));
          const res=await operation(c,row,'upload',{upload:request,offset,total:file.size,name:fd.get('file'),data:btoa(input)});
          if(res.offset!==offset+data.length)throw Error('分块接收位置不一致，请重新核对。');
          offset=res.offset;progress.value=offset||1;
        }while(offset<file.size);
      }
      if(op==='seal')await operation(c,row,'seal',{summary:fd.get('summary'),limitations:fd.get('limitations')});
      if(op==='cancelChange')await operation(c,row,'cancel',{reason:fd.get('reason')});
      if(op==='rejectChange')await c.api('/runs/'+row.id+'/reviews',{decision:'reject',version:row.artifactVersion,reason:fd.get('reason')});
      if(op==='reclaim')await operation(c,row,'reclaim',{confirmed:true,digest:row.proposal.digest});
      return route('change',row.id);
    });
  }

  async function detail(c,row){
    const {show,note,btn,title,member,route,raw,post,get}=c;
    const st=row.state,authorized=await get('/sources'),src=authorized.choices.find(x=>x.id===row.source);
    const p=row.proposal,handlers={};
    const button=(op,label,primary='')=>{handlers[op]=()=>route(op,row.id);return btn(op,label,row.id,primary);};
    let body=line(row.title,member(row.member)+' · '+short(row.id)+' · 修订 '+row.version,btn('run','运行详情',row.id),badge(states[st],st==='merged'))+
      note((row.simulated?'替身验证 · ':'')+row.reason)+(row.recheck?note(row.recheck,'ag-warning'):'')+
      summary([['基线',short(row.base.digest)],['写入范围',row.paths.length+' 个文件'],['候选',short(p?.digest)]])+
      raw('任务目标与验收条件',row.goal+'\n'+row.acceptance.map(x=>x.id+'  '+x.check).join('\n'))+
      raw('工作目录与授权路径',{目录:row.workspace,暂存保护:row.staged,分支:row.branch,写入范围:row.paths},st==='editing');
    if(row.parent){
      body+=line('关联修复',short(row.parent),btn('previous','原始交付',row.parent));
      handlers.previous=id=>route('change',id);
    }
    if(['editing','interrupted'].includes(st)&&row.origin==='manual'){
      handlers.resume=async()=>{
        if(!confirm('已核对工作目录和未提交内容，继续本次作业？'))return;
        await operation(c,row,'resume',{confirmed:true});return route('change',row.id);
      };
      body+=note('请在列出的工作目录编辑，或选择文件写入副本。只能变更授权路径，提交前关闭占用文件的程序。')+
        '<div class="co-line">'+(st==='interrupted'?btn('resume','核对后恢复',row.id,'ag-primary'):
          button('upload','更新文件')+button('seal','封存送审','ag-primary'))+button('cancelChange','撤回作业')+'</div>';
    }
    if(p){
      body+=title('变更清单',badge(p.changed.length+' 个文件'))+diff(c,p)+raw('基准与候选校验',{基准:row.base,交付:p.manifest,提交:p.git});
      const matrix=await get('/assurance',{id:row.id});
      const external=await get('/external-review',{id:row.id});
      body+=AgentApproval.evidence(c,row,matrix,external,handlers);
      if(['submitted','approved'].includes(st)){
        if(row.recheck||row.decision==='needs_recheck')body+=button('cancelChange','保留并释放旧作业');
        else body+=title('独立核验',btn('seats','控制与席位'))+'<div class="co-line">'+
          button('test','登记测试')+button('audit','人工审计')+
          (src?.allow.includes('review')&&authorized.reviewer&&p.changed.some(x=>x.after.type==='code')?button('external','Open Code Review'):'')+
          button('director','总设计师签署')+button('rejectChange','退回修复','ag-danger')+'</div>'+
          (matrix.approved?button('merge','预览并交付','ag-primary'):note('每项测试、审计意见和签署须对应同一候选及团队版本。'));
        handlers.seats=()=>route('access');
      }
      if(row.repair){
        body+=title('关联修复单')+note(row.repair.details.reason)+raw('需修复及已通过条件',row.repair.details)+
          (row.repair.successor?btn('next','查看后续作业',row.repair.successor):button('workspace','接续修复','ag-primary'));
        handlers.next=id=>route('change',id);
      }
      if(st==='merged'){
        body+=title('稳定版本',btn('history','查看版本'))+
          (row.decision==='pending'?btn('run','进入原任务验收',row.id,'ag-primary'):note('业务回写状态见运行详情。'));
        handlers.history=()=>route('versions');
      }
      if(['merged','rejected'].includes(st)&&!row.reclaimed&&src?.allow.includes('reclaim'))body+=button('reclaim','回收作业副本');
    }
    return show('作业详情',body,handlers);
  }
  async function render(c,screen,id){
    if(screen==='sources')return sources(c);
    if(screen==='source')return source(c,id);
    if(screen==='engineering')return list(c,id);
    if(screen==='propose')return propose(c,id);
    if(['versions','stable','restore','business','settle'].includes(screen))return AgentApproval.versions(c,screen,id);
    const row=await c.get('/changes',{id});
    if(screen==='change')return detail(c,row);
    if(screen==='workspace')return propose(c,row.source,row);
    if(['upload','seal','cancelChange','rejectChange','reclaim'].includes(screen))return edit(c,screen,row);
    return AgentApproval.act(c,screen,row);
  }
  return Object.freeze({render,summary,badge,line,short,secret,diff,agree,size});
})();
