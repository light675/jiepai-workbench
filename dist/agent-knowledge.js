'use strict';
const AgentKnowledge=(()=>{
  const layers={project:'项目记忆',shared:'团队共享',personal:'成员个人',task:'当前任务',global:'全局记忆'};
  const categories={charter:'项目总纲',standard:'工程规范',architecture:'架构',interface:'接口',decision:'决策',experiment:'实验',
    issue:'问题',release:'版本',meeting:'会议',handover:'交接',skill:'技能'};
  const actions={draft:'保存草稿',approve:'批准启用',disable:'停用',restore:'历史版转草稿',trial:'受限测试',endorse:'总设计师审核',
    'export-request':'申请导出',sync:'核对同步'};
  const badge=d=>d.active===d.revision?'生效中':d.revision===d.head?'未生效':'历史版本';
  const seat='<label>席位凭单 · 留空表示用户本人<input type="password" name="seat" maxlength="64" autocomplete="off"></label>';
  const signed=(fd,form)=>{
    const value=fd.get('seat')?.trim();if(form.elements.seat)form.elements.seat.value='';return value?{seat:value}:{};
  };
  const line=(c,name,label,value='',max=160,required=true)=>'<label>'+esc(label)+'<input name="'+name+'"'+c.attr('value',value)+
    ' maxlength="'+max+'"'+(required?' required':'')+'></label>';
  const mdFile='<label>选择本地 Markdown 文档<input type="file" name="md" accept=".md,.markdown,text/markdown"></label>';
  async function readFile(file,agents=false){
    if(!file||!file.name||!(agents?/^AGENTS\.md$/i:/\.(md|markdown)$/i).test(file.name))throw Error(agents?'请选择 AGENTS.md。':'请选择 Markdown 文件。');
    if(file.size>384000)throw Error('文件过大，请拆分后导入。');
    let content;
    try{content=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());}
    catch{throw Error('仅支持 UTF-8 编码。');}
    if(content.length>96000||content.includes('\0'))throw Error('内容超过 96000 字符或含有无效字符。');
    return content;
  }
  // Only emit fixed local tags. Source links, embeds and raw HTML remain passive text.
  function markdown(source){
    let output='',code=false;
    const inline=s=>esc(s).replace(/\*\*([^*\n]{1,500})\*\*/g,'<strong>$1</strong>').replace(/\x60([^\x60\n]{1,400})\x60/g,'<code>$1</code>');
    for(const row of source.replace(/\r\n?/g,'\n').split('\n')){
      if(/^\x60{3}/.test(row)){output+=code?'</pre>':'<pre>';code=!code;continue;}
      if(code){output+=esc(row)+'\n';continue;}
      const h=row.match(/^(#{1,6})\s+(.+)/);
      if(h)output+='<h4 class="kb-h'+h[1].length+'">'+inline(h[2])+'</h4>';
      else if(/^[-*] /.test(row))output+='<p class="kb-bullet">'+inline(row.slice(2))+'</p>';
      else if(/^> /.test(row))output+='<blockquote>'+inline(row.slice(2))+'</blockquote>';
      else output+=row.trim()?'<p>'+inline(row)+'</p>':'<div class="kb-gap"></div>';
    }
    return '<article class="kb-markdown">'+output+(code?'</pre>':'')+'</article>';
  }
  function diff(oldText,newText){
    if(oldText===newText)return '<p class="co-hint">正文一致</p>';
    const a=oldText.split('\n'),b=newText.split('\n'),rows=[];
    let i=0,j=0;
    function emit(kind,n,text){rows.push('<div class="kb-'+kind+'"><small>'+n+'</small><span>'+esc(text||' ')+'</span></div>');}
    while(i<a.length&&j<b.length&&a[i]===b[j]){i++;j++;}
    let end=a.length,last=b.length;
    while(end>i&&last>j&&a[end-1]===b[last-1]){end--;last--;}
    // Limit work for large imports. When the matrix would be too big, show complete old and new blocks.
    const height=end-i,width=last-j,base=i,off=j;
    const grid=(height+1)*(width+1)<=360000?new Uint32Array((height+1)*(width+1)):null;
    const pos=(u,v)=>(u-base)*(width+1)+v-off;
    if(grid)for(let u=end-1;u>=i;u--)for(let v=last-1;v>=j;v--)
      grid[pos(u,v)]=a[u]===b[v]?1+grid[pos(u+1,v+1)]:Math.max(grid[pos(u+1,v)],grid[pos(u,v+1)]);
    while(i<end||j<last){
      if(i<end&&j<last&&a[i]===b[j]){emit('keep',String(j+1),a[i]);i++;j++;}
      else if(i<end&&(!grid||j===last||grid[pos(i+1,j)]>=grid[pos(i,j+1)])){emit('minus','− '+(i+1),a[i]);i++;}
      else{emit('plus','+ '+(j+1),b[j]);j++;}
    }
    return '<section class="kb-diff" aria-label="正文差异">'+rows.join('')+'</section>';
  }
  function desc(d){return [categories[d.category],layers[d.layer],d.directory?d.directory+'/':'',d.source].filter(Boolean).join(' · ');}
  async function list(c){
    const {m,get,btn,show,route,empty,field,when,attr,note,title}=c;
    const filter=m.kbQuery||{q:'',category:'',layer:'',offset:0};
    const page=await get('/knowledge',filter);
    const entries=page.items.map(d=>'<div class="kb-entry"><button type="button" data-co="read"'+attr('data-key',d.id)+'>'+
      '<span class="kb-tag">'+esc(categories[d.category])+'</span><strong>'+esc(d.title)+'</strong><small>'+esc(layers[d.layer]+
        (d.member?' · '+c.member(d.member):'')+(d.directory?' · '+d.directory+'/':'')+'　'+when(d.at))+'</small></button>'+
      '<span class="co-state" data-state="'+(d.active===d.revision?'complete':'waiting')+'">r'+d.revision+' · '+badge(d)+'</span></div>').join('');
    const move=offset=>{m.kbQuery={...filter,offset};return route('knowledge');};
    const search=form=>{
      const fd=new FormData(form);m.kbQuery={q:fd.get('q').trim(),category:fd.get('category'),layer:fd.get('layer'),offset:0};
      return route('knowledge');
    };
    const form=show('工程知识库',title('文档目录 · '+page.total,btn('mount','挂载资料')+btn('newDoc','新建 / 导入','','ag-primary'))+
      '<div class="kb-filters"><label>搜索正文和标题<input type="search" name="q" placeholder="规则、协议或关键字" maxlength="140"'+attr('value',filter.q)+'></label>'+
      field('category','分类',[['','全部分类'],...Object.entries(categories)],filter.category)+field('layer','范围',[['','全部范围'],...Object.entries(layers)],filter.layer)+
      btn('find','检索')+'</div>'+(entries?'<section class="kb-list">'+entries+'</section>':empty(filter.q?'未找到匹配的条目。':'暂时没有条目。可以从一份工程规范或会议决议开始。'))+
      '<div class="co-line">'+(filter.offset?btn('prev','上一页'):'')+(filter.offset+80<page.total?btn('next','下一页'):'')+
      (filter.q||filter.category||filter.layer?btn('clear','清除条件'):'')+'</div>'+
      note('只有已批准的版本才可装入任务。全局条目会跨项目使用，请先去除私人信息。'),
      {read:id=>route('doc',{id,revision:page.items.find(d=>d.id===id)?.revision}),newDoc:()=>route('writeDoc'),mount:()=>route('libraryMount'),toContext:()=>route('context'),find:(_,form)=>search(form),
        prev:()=>move(filter.offset-80),next:()=>move(filter.offset+80),clear:()=>{m.kbQuery=null;return route('knowledge');}});
    if(form)form.elements.q.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();form.querySelector('[data-co=find]').click();}};
  }
  async function write(c,d){
    const {get,post,route,btn,title,check,text,field,show,note,people}=c;
    const [q,team]=await Promise.all([get('/orders'),get('/teams')]);
    const editing=!!d.id;
    const pick=(name,heading,opts,chosen)=>'<details class="kb-pick"'+(chosen?.length?' open':'')+'><summary>'+heading+' · '+(chosen?.length||'全部')+'</summary>'+
      (opts.length?'<div class="co-picker">'+opts.map(([id,label])=>check(name,label,id,chosen?.includes(id))).join('')+'</div>':note('暂无选项，先同步任务或保存团队。'))+'</details>';
    const roles=team.enabled?[...new Set(team.config.members.map(m=>m.kind))]:Object.keys(AgentRoster.roles).slice(0,7);
    const nodes=team.config?.nodes||[];
    const form=show(editing?'修订文档':'新建知识条目',title(editing?'基于 r'+d.revision+' 创建草稿':'记录来源与适用范围',btn('load','读取文件')+btn('previewMD','预览正文'))+
      mdFile+'<div class="co-pair">'+line(c,'title','标题',d.title||'')+line(c,'source','来源',d.source||'用户记录',520)+'</div>'+
      (editing?note(desc(d)):'<div class="co-pair">'+field('layer','记忆层级',Object.entries(layers),d.layer||'project')+
        field('category','文档分类',Object.entries(categories),d.category||'standard')+'</div>')+
      '<div data-if="personal">'+field('member','所属成员',people,d.member||people[0]?.[0])+'</div>'+
      '<div data-if="global">'+note('全局草案不会自动公开。正文和来源均需去除私有信息，禁止绑定目录、任务或节点。')+'</div>'+
      '<div class="kb-editor">'+text('content','Markdown 正文',d.content||'',true,96000)+'</div><div id="kb-reader" hidden></div>'+
      '<div data-if="experiment">'+title('实验记录')+'<div class="co-pair">'+line(c,'parameters','实验参数',d.experiment?.parameters,800)+
        line(c,'baseline','基线版本',d.experiment?.baseline,300)+'</div>'+text('outcome','实验结论',d.experiment?.outcome,true,1200)+
        check('failed','失败经验，再次使用时需说明重试差异','yes',d.experiment?.failed)+'</div>'+
      '<div data-if="skill">'+title('技能声明')+note('纯文本模板支持 {{task}}、{{goal}}、{{input}} 和 {{acceptance}}。声明外部工具后，当前沙箱将拦截启用。')+
        '<div class="co-pair">'+line(c,'version','技能版本',d.skill?.version||'1.0.0',80)+line(c,'license','许可或权利来源',d.skill?.license||'',180)+'</div>'+
        line(c,'models','适用模型 ID · 可选，以逗号分隔',d.skill?.models?.join(', ')||'',800,false)+
        pick('channels','适用执行器',[['mock','模拟演练'],['codex','Codex'],['opencode','OpenCode']],d.skill?.channels||['mock'])+
        pick('rights','除文本处理外还需要的权限',[['read','文件读取'],['write','写文件'],['network','联网'],['browser','浏览器'],['image','图像工具'],['shell','终端'],['agents','子成员']],d.skill?.rights?.filter(x=>x!=='text')||[])+'</div>'+
      line(c,'directory','作用目录 · 相对路径，留空表示全项目',d.directory||'',220,false)+
      pick('tasks','适用任务',q.graph.tasks.map(t=>[t.id,t.title]),d.tasks)+
      pick('roles','适用职责',roles.map(kind=>[kind,AgentRoster.roles[kind]?.[0]||kind]),d.roles)+
      pick('nodes','适用节点',nodes.map(n=>[n.id,n.name]),d.nodes)+
      check('automatic','批准后供匹配的任务和团队模型引用。个人记忆仍需手动选择','yes',d.automatic)+seat,
      {load:async(_,form)=>{
        const f=form.elements.md.files[0],v=await readFile(f);
        if(form.elements.content.value&&!confirm('将用所选文件替换当前编辑框的内容，继续吗？'))return;
        form.elements.content.value=v;form.elements.source.value=f.name;
        if(!form.elements.title.value)form.elements.title.value=f.name.replace(/\.(md|markdown)$/i,'').slice(0,160);
        form.querySelector('#kb-reader').hidden=true;
      },previewMD:(_,form)=>{
        const box=form.querySelector('#kb-reader');box.innerHTML=markdown(form.elements.content.value);box.hidden=false;
        box.scrollIntoView({block:'nearest'});
      }},'保存草稿',async(fd,form)=>{
        const layer=d.layer||fd.get('layer'),category=d.category||fd.get('category');
        const doc={title:fd.get('title'),source:fd.get('source'),category,content:fd.get('content'),tasks:fd.getAll('tasks'),
          roles:fd.getAll('roles'),nodes:fd.getAll('nodes'),directory:fd.get('directory').trim(),automatic:fd.has('automatic')};
        if(category==='experiment')doc.experiment={parameters:fd.get('parameters'),baseline:fd.get('baseline'),outcome:fd.get('outcome'),failed:fd.has('failed')};
        if(category==='skill')doc.skill={version:fd.get('version'),license:fd.get('license'),channels:fd.getAll('channels'),
          models:fd.get('models').split(/[,，]/).map(x=>x.trim()).filter(Boolean),rights:['text',...fd.getAll('rights')]};
        const args=editing?{id:d.id,expected:d.epoch}:{layer,...layer==='personal'?{member:fd.get('member')}:{}};
        const saved=await post('/knowledge',{...args,doc},signed(fd,form));return route('doc',saved.id);
      });
    if(!form)return;
    const update=()=>{
      const layer=d.layer||form.elements.layer.value,category=d.category||form.elements.category.value;
      for(const box of form.querySelectorAll('[data-if]')){
        box.hidden=![layer,category].includes(box.dataset.if);
        for(const input of box.querySelectorAll('input,select,textarea'))input.disabled=box.hidden;
      }
    };
    form.onchange=update;update();
  }

  async function detail(c,d){
    const {show,route,btn,member,note,when,task,title,raw,field,post}=c;
    const current=d.head===d.revision,n=d.history.findIndex(x=>x.revision===d.revision);
    const top=btn('back','目录')+btn('download','导出 Markdown')+(d.editable&&current?btn('edit','修订'):'');
    const actionsBar=[];
    if(d.home&&current){
      if(d.category==='skill')actionsBar.push(btn('trial','受限测试'),btn('endorse','总设计师审核'));
      if(d.category==='standard'&&d.layer==='project')actionsBar.push(btn('sync','核对 AGENTS.md'));
      if(d.active!==d.head)actionsBar.push(btn('approve',d.layer==='global'?'批准全局复用':'批准启用','','ag-primary'));
      if(d.active)actionsBar.push(btn('disable','停用 r'+d.active,'','ag-danger'));
    }
    if(!current&&d.editable)actionsBar.push(btn('restore','恢复为新草稿'));
    const key={id:d.id,expected:d.epoch};
    function audience(){
      return [d.tasks.map(task).join('、'),d.roles.map(x=>AgentRoster.roles[x]?.[0]||x).join('、'),d.member?member(d.member):'',d.nodes.length?d.nodes.length+' 个节点':'']
        .filter(Boolean).join(' · ')||'适用范围内的全部任务和成员';
    }
    const log=d.events.map(e=>'<li>'+esc([when(e.at),actions[e.action]||e.action,'r'+e.revision,member(e.author),e.detail.reason,
      e.action==='trial'?(e.detail.passed?'通过':'未通过'):''].filter(Boolean).join(' · '))+'</li>').join('');
    const history=d.history.length>1?title('版本对比',btn('diff','查看差异'))+
      '<div class="co-pair">'+field('rev','与以下版本比较',d.history.filter(x=>x.revision!==d.revision).map(x=>[String(x.revision),'r'+x.revision+' · '+x.title]),
        String(d.history[n+1]?.revision||d.head))+field('openRev','阅读版本',d.history.map(x=>[String(x.revision),'r'+x.revision+' · '+when(x.at)]),String(d.revision))+'</div>'+
      '<div class="co-line">'+btn('version','打开所选版本')+'</div>':'';
    return show('文档详情',title(d.title,top)+note(desc(d)+'　·　r'+d.revision+' '+badge(d)+(d.active&&d.active!==d.revision?'　生效版 r'+d.active:''))+
      note(audience()+'　·　'+(d.automatic&&d.layer!=='personal'?'按范围加载':'手动选用'))+
      '<div class="co-line">'+actionsBar.join('')+'</div>'+markdown(d.content)+
      (d.experiment?note('参数 '+d.experiment.parameters+'　基线 '+d.experiment.baseline+'　结论 '+d.experiment.outcome):'')+
      (d.skill?raw('技能版本、许可与权限',d.skill,true):'')+history+(d.sync?raw('AGENTS.md 同步锚点',d.sync):'')+
      (log?title('变更记录')+'<ol class="kb-log">'+log+'</ol>':'')+raw('来源和审核凭据',{id:d.id,digest:d.digest,author:member(d.author),events:d.events}),
      {back:()=>route('knowledge'),download:()=>downloadLocalFile(d.content,'jiepai-'+d.id.slice(0,8)+'-r'+d.revision+'.md','text/markdown;charset=utf-8'),
        edit:()=>route('writeDoc',d.id),version:(_,form)=>route('doc',{id:d.id,revision:form.elements.openRev.value}),
        diff:(_,form)=>route('compareDoc',{id:d.id,revision:d.revision,base:form.elements.rev.value}),
        trial:()=>route('skillTest',d.id),sync:()=>route('syncDoc',d.id),
        restore:async()=>{
          if(!confirm('将 r'+d.revision+' 复制为新草稿并保留当前生效版本？'))return;
          await post('/knowledge/restore',{...key,revision:d.revision});return route('doc',d.id);
        },...Object.fromEntries(['approve','disable','endorse'].map(action=>[action,()=>route('signDoc',{id:d.id,action,expected:d.epoch})]))});
  }
  async function decide(c,d,ref){
    const {show,route,note,text,post,check,title}=c;
    const action=ref.action,global=d.layer==='global';
    if(ref.expected!==d.epoch)throw Error('文档已变化，请刷新后重新核对。');
    if(action==='disable'&&d.active!==d.revision){
      d=await c.get('/knowledge',{id:d.id,revision:d.active});
      if(ref.expected!==d.epoch)throw Error('生效版本已变化，请刷新后重新核对。');
    }
    return show(actions[action],title(d.title+' · r'+(action==='disable'?d.active:d.revision))+
      note(action==='endorse'?'请使用在任总设计师席位签署，作者不能自签。':'此操作可能使已依赖该规则的运行进入待复核。')+
      markdown(d.content)+text('reason','处理理由','',true,1200)+
      (global&&action==='approve'?check('global','我已去除项目私人信息，允许当前用户在其他项目使用','yes'):'')+
      (action==='endorse'||!global&&d.category!=='charter'?seat:''),
      {},'确认'+actions[action],async(fd,form)=>{
        if(action==='endorse'&&!fd.get('seat')?.trim())throw Error('请输入总设计师席位凭单。');
        const result=await post('/knowledge/'+action,{id:d.id,expected:d.epoch,confirmGlobal:fd.has('global'),reason:fd.get('reason')},signed(fd,form));
        if(result.affected?.length||result.other)c.m.notice='已标记待复核任务 '+(result.affected.length+result.other)+' 项';
        return route('doc',d.id);
      });
  }
  function trial(c,d){
    const {show,route,btn,title,text,note,post,raw}=c;
    return show('受限文本测试',title(d.title+' · r'+d.revision,btn('back','查看文档'))+
      note('只在内存里展开文本并比对预期片段。无模型调用、脚本或网络。修改样例后请重新测试。')+
      '<div class="co-pair">'+line(c,'task','示例任务','核对断线重试')+line(c,'goal','目标','列出未验证条件',500,false)+'</div>'+
      text('input','合成输入','待复核的交付版本',true,1500)+line(c,'acceptance','验收条件','有证据可追溯',500,false)+line(c,'expected','预期出现的文字','',500)+
      seat+'<section id="kb-test" aria-live="polite"></section>',{back:()=>route('doc',d.id)},'运行测试',async(fd,form)=>{
        const {seat:unused,...sample}=Object.fromEntries(fd);
        const result=await post('/knowledge/test',{id:d.id,expected:d.epoch,sample},signed(fd,form));
        const box=form.querySelector('#kb-test');
        box.innerHTML=title(result.passed?'测试通过':'测试未通过',btn('back','回到审批'))+note(result.issues.join('，'))+raw('实际输出',result.result,true);
        box.scrollIntoView({block:'nearest'});
      });
  }
  function sync(c,d,previous){
    const {show,route,btn,title,text,note,post,check,raw}=c;
    const args={id:d.id,directory:d.directory,expected:d.epoch};
    if(!previous){
      return show('同步工程规范',title((d.directory?d.directory+'/':'')+'AGENTS.md',btn('back','文档'))+
        note('仅核对本次手工选择的文件，不自动读写仓库。请核对相对目录，下载到本机后重新选择最终文件确认。')+
        (d.sync?note('上次同步 r'+d.sync.revision+' · '+c.when(d.sync.at)):'')+mdFile+check('none','该目录还没有规则文件','yes'),
        {back:()=>route('doc',d.id)},'比较文件与条目',async(fd,form)=>{
          if(fd.has('none')&&form.elements.md.files.length)throw Error('已选择文件，请取消“还没有规则文件”。');
          const file=fd.has('none')?null:await readFile(form.elements.md.files[0],true);
          return route('syncDiff',{id:d.id,file,expected:d.epoch});
        });
    }
    return (async()=>{
      if(d.epoch!==previous.expected)throw Error('条目已经修订，请重新选择。');
      const file=previous.file;
      const state=await post('/knowledge/sync',{...args,file,direction:'compare'});
      const submit=(direction,merged)=>post('/knowledge/sync',{...args,file,direction,proof:state.proof,merged});
      const back=()=>route('doc',d.id);
      const tools=state.identical?d.active===d.head?btn('verify','确认文件一致'):'':(state.conflict?'':(file!==null?btn('importMD','导入为新草稿'):'')+
        (d.active===d.revision?btn('exportMD','下载批准版'):''));
      return show('文件与条目差异',title(state.path,tools+btn('back','返回文档'))+
        note(state.conflict?'双方均有改动，常规导入和导出已阻止。请核对三份内容后提交合并草稿。':'减号为文件内容，加号为条目内容。下载后仍需重新选择并确认。')+
        diff(file??'',d.content)+raw('仓库文件',file??'尚无文件')+raw('当前条目',d.content)+
        (state.base?raw('同步基线 r'+state.base,state.previous):'')+(file!==null&&!state.identical?text('merged','手工合并结果',d.content,true,96000):''),
        {back,verify:async()=>{await submit('verify');return back();},
          importMD:async()=>{if(!confirm('将文件内容存为新草稿，旧版保持可读。继续吗？'))return;await submit('import');return back();},
          exportMD:async()=>{const result=await submit('export');downloadLocalFile(result.content,'AGENTS.md','text/markdown;charset=utf-8');}},
        file!==null&&!state.identical?'保存合并草稿':'',async fd=>{await submit('merge',fd.get('merged'));return back();});
    })();
  }
  async function render(c,name,key){
    if(name==='knowledge')return list(c);
    if(name==='writeDoc'&&!key)return write(c,{});
    if(name==='minutesDoc'){
      const mt=await c.get('/meetings',{id:key});
      if(mt.state!=='approved'||!mt.summary)throw Error('仅可整理已批准纪要。');
      const x=mt.summary;
      const content=['# '+mt.topic,'## 共识',x.consensus,'## 分歧',x.differences,...mt.statements.filter(s=>s.kind==='objection').map(s=>'- '+s.text),
        '## 决定',x.decision,mt.decision,'## 交付条件',x.deadline].join('\n\n');
      return write(c,{title:mt.topic.slice(0,160),category:'standard',layer:'shared',source:'会议 '+mt.id+' · r'+mt.version,content});
    }
    const params=typeof key==='string'?{id:key}:{id:key.id,...key.revision?{revision:key.revision}:{}};
    const d=await c.get('/knowledge',params);
    if(name==='writeDoc')return write(c,d);
    if(name==='signDoc')return decide(c,d,key);
    if(name==='skillTest')return trial(c,d);
    if(name==='syncDoc'||name==='syncDiff')return sync(c,d,name==='syncDiff'?key:null);
    if(name==='compareDoc'){
      const prior=await c.get('/knowledge',{id:d.id,revision:key.base});
      const strip=({category,source,tasks,directory,roles,nodes,automatic,experiment,skill})=>({category,source,tasks,directory,roles,nodes,automatic,experiment,skill});
      return c.show('修订对比',c.title('r'+prior.revision+' → r'+d.revision,c.btn('back','返回文档'))+
        c.note('减号代表旧版，加号代表新版。')+diff(prior.title+'\n'+prior.content,d.title+'\n'+d.content)+
        c.title('来源、范围和设置')+diff(JSON.stringify(strip(prior),null,2),JSON.stringify(strip(d),null,2)),{back:()=>c.route('doc',params)});
    }
    return detail(c,d);
  }
  return Object.freeze({render,diff,markdown,desc});
})();
