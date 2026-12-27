'use strict';
const AgentDiscussion=(()=>{
  const types={topic:'主题',group:'群聊',discussion:'临时讨论组',pair:'双人会话'};
  const label=(m,id)=>m.roster.find(i=>i.id===id)?.name||m.topics?.find(i=>i.id===id)?.label||(id==='team'?'项目讨论组':'归档会话');
  const audience=(m,id)=>m.topics?.find(i=>i.id===id)?.audience||(id==='team'?m.roster.map(i=>i.id):[id]);
  function extras(m){
    if(m.sample)return '';
    const d=m.linked?.[m.channel]||{},hints=[...(d.mentions||[]).map(i=>'@'+(i==='all'?'全体':label(m,i))),
      ...(d.attachments||[]).map(i=>i.name),...(d.files||[])];
    if(d.ref)hints.unshift('引用 · '+(m.messages.find(x=>x.id===d.ref)?.text||'原消息').slice(0,45));
    const act=AgentViews.act;
    return '<div class="co-tools">'+act('coop','点名与附件','plus','ag-quiet','data-id="compose"')+
      (hints.length?'<span title="'+esc(hints.join(' · '))+'">'+esc(hints.join(' · '))+'</span>'+AgentViews.mini('clear-links','移除附件与引用','close'):'')+
      (m.retry?.[m.channel]?act('resend','核对后重发','swap','ag-quiet'):'')+'</div>';
  }
  function message(m,x){
    if(!x||m.sample)return '';
    const act=(op,name,id=x.id)=>AgentViews.act(op,name,'','ag-quiet','data-id="'+esc(id)+'"');
    const own=x.channel===m.channel;
    const marks=(x.mentions||[]).map(i=>'@'+(i==='all'?'全体':label(m,i)));
    const links=(x.attachments||[]).map(f=>act('attachment',f.name,f.id));
    const files=(x.files||[]).map(f=>'文件 · '+f.name+' r'+f.sha256.slice(0,8));
    const tags=[...marks,...files,x.revision?'指令 r'+x.revision:'',x.purpose==='model'?'模型回应':x.purpose==='fixture'?'测试替身':''].filter(Boolean);
    return (x.quote?'<blockquote>'+esc(x.quote.text)+'</blockquote>':'')+(tags.length?'<small>'+esc(tags.join(' · '))+'</small>':'')+
      '<div class="co-post">'+links.join('')+(own?act('quote','引用')+act('draft-msg','转任务')+
      (!window.Crew&&m.health?.configured.real&&x.speaker==='user'?act('ask','指定模型回答'):'')+
      (x.speaker==='user'&&x.channel===m.lead&&!window.Crew?(m.health?.configured.real?act('breakdownAsk','请总设计师拆解'):act('breakdownNew','拆成任务组')):''):
        act('talk','查看原会话',x.channel))+'</div>';
  }
  async function send(m,payload,resend=false){
    const channel=payload.channel;
    const link=m.linked[channel]||{};
    const confirmed={...payload,ref:link.ref||null,mentions:link.mentions||[],attachments:(link.attachments||[]).map(f=>f.id),files:link.files||[]};
    const pending=m.retry[channel];
    const same=pending&&ProjectAccess.stable({...pending,id:''})===ProjectAccess.stable({...confirmed,id:''});
    if(pending&&!same&&!resend)throw Error('上次发送的回执不确定，请先核对重发，避免重复写入。');
    const body=resend||same?pending:confirmed;
    if(!body)return;
    m.retry[channel]=body;
    try{
      if(window.Crew)await window.Crew.send(m,body);
      else await AgentClient.request('/messages',{...m.scope,...body});
    }
    catch(e){if(e.status&&e.status<500)delete m.retry[channel];throw e;}
    delete m.retry[channel];delete m.linked[channel];
    if(m.drafts[channel]?.trim()===body.text)delete m.drafts[channel];
    m.impact=false;m.toBottom=true;
  }
  function bytes64(buffer){
    let text='';const data=new Uint8Array(buffer);
    for(let i=0;i<data.length;i+=8192)text+=String.fromCharCode(...data.subarray(i,i+8192));
    return btoa(text);
  }
  async function render(c,screen,key){
    const {m,member,task,tasks,people,get,post,show,close,route,title,note,btn,check,text,field,raw,empty,when}=c;
    if(screen==='pastPeers'){
      const {items}=await get('/messages',{archive:'direct'});
      m.pastPeers=items.filter(p=>p.count>0);
      return show('历史私聊',note('这里保留已离开团队的成员与你的私聊，只能查阅。')+
        (m.pastPeers.map(p=>'<section class="co-entry">'+title(p.name+' · '+StudioUI.role(p),btn('readDirect','查看记录',p.id))+
          note(p.count+' 条消息 · '+when(p.at))+'</section>').join('')||empty('暂无已离开成员的私聊。')),
        {readDirect:id=>route('pastConversation',id)});
    }
    if(screen==='pastConversation'){
      const former=m.pastPeers?.find(p=>p.id===key);
      if(!former)return route('pastPeers');
      const offsets=[0];
      const read=async()=>{
        const batch=await get('/messages',{archive:'direct',channel:key,limit:100,after:offsets.at(-1)});
        const pager=(offsets.length>1?btn('previous','上一页'):'')+(batch.more?btn('next','下一页'):'');
        const rows=batch.items.map(item=>'<article class="co-entry"><div class="co-line"><strong>'+
          esc(item.speaker==='user'?'我':former.name)+'</strong><time>'+esc(when(item.at))+'</time></div><p>'+esc(item.text)+'</p></article>');
        return show(former.name+' · 历史私聊',title('只读 · 第 '+offsets.length+' 页',btn('allPeers','返回成员'))+
          (rows.join('')||empty('暂无可查阅的消息。'))+'<div class="co-line">'+pager+'</div>',{
          allPeers:()=>route('pastPeers'),
          previous:()=>{if(offsets.length>1)offsets.pop();return read();},
          next:()=>{if(batch.more)offsets.push(batch.after);return read();}
        });
      };
      return read();
    }
    if(screen==='topics'){
      const {items}=await get('/topics');m.topics=items;
      const archive=async(id,action)=>{await post('/topics',{id,action});if(action==='archive'&&id===m.channel){m.channel=m.lead;m.messages=[];}return route('topics');};
      return show('管理群聊',title('项目会话 · '+items.length,btn('new','新建群聊','','ag-primary'))+
        note('你可以加入项目内的所有群聊。归档后仍能查看和恢复消息。')+
        (items.map(t=>'<section class="co-entry">'+title(t.label,btn('talk',t.archived?'查看':'进入会话',t.id)+
          btn(t.archived?'restore':'archive',t.archived?'恢复':'归档',t.id,'ag-quiet'))+note((t.archived?'已归档 · ':'')+
            types[t.kind]+' · '+t.audience.map(member).join('、'))+'</section>').join('')||empty('还没有自定义会话。')),
        {new:()=>route('newTopic'),archive:id=>archive(id,'archive'),restore:id=>archive(id,'restore')});
    }
    if(screen==='newTopic'){
      return show('新建群聊','<label>会话名称<input name="label" required maxlength="100" autocomplete="off" placeholder="例如 界面设计评审" autofocus></label>'+
        field('kind','会话类型',Object.entries(types),'group')+note('群聊至少选 2 位成员，双人会话选 2 位，主题选 1 位。你可以随时参与。')+
        '<div class="co-picker">'+people.map(([id,n])=>check('audience',n,id,id===m.channel)).join('')+'</div>',
        {},'新建并进入',async fd=>{
          const t=await post('/topics',{kind:fd.get('kind'),label:fd.get('label'),audience:fd.getAll('audience')});
          m.topics=[t,...m.topics||[]];c.exit('talk',t.id);
        });
    }
    if(screen==='compose'){
      const channel=m.channel,d=m.linked[channel]||{},ids=audience(m,channel);
      const permit=m.health?.configured.real?await get('/execution'):null;
      const files=permit?.authorized?permit.files:[];
      const form=show('点名与附件',title(label(m,channel))+note('接收范围 · 用户及 '+ids.map(member).join('、')+'。影响计划时只转发指令正文，引用与附件保留在原会话。')+
        '<div class="co-picker">'+(ids.length>1?check('mentions','@全体','all',d.mentions?.includes('all')):'')+
          ids.map(id=>check('mentions','@'+member(id),id,d.mentions?.includes(id))).join('')+'</div>'+
        (d.ref?check('quote','保留已选引用',d.ref,true):'')+title('附件 · 单个最多 256 KiB')+
        note('支持 PNG、JPEG、UTF-8 文本、Markdown、JSON 和 CSV。附件保存在本机运行库。图片仅供会话查看，文本需另行预览授权才能发送给模型。请先去除敏感信息。')+
        (d.attachments||[]).map(f=>check('keep',f.name,f.id,true)).join('')+
        '<label>选取附件<input type="file" name="files" accept=".png,.jpg,.jpeg,.txt,.md,.json,.csv" multiple></label>'+
        (files.length?title('引用授权文件')+'<div class="co-picker">'+files.map(x=>check('paths',x,x,d.files?.includes(x))).join('')+'</div>':
          note('如需引用工程文件，先在本机 CLI 绑定项目授权。'))+
        '<div class="co-previews"></div>',{},'确认添加到草稿',async fd=>{
          const attachments=(d.attachments||[]).filter(f=>fd.getAll('keep').includes(f.id));
          const selected=fd.getAll('files').filter(f=>f.size);
          if(selected.length+attachments.length>6)throw Error('一条消息最多 6 个附件。');
          if(selected.some(f=>f.size>262144))throw Error('附件超过 256 KiB。');
          for(const f of selected){
            const mime=({txt:'text/plain',md:'text/markdown',csv:'text/csv',png:'image/png',jpeg:'image/jpeg',jpg:'image/jpeg',json:'application/json'})[f.name.split('.').at(-1).toLowerCase()];
            const data=bytes64(await f.arrayBuffer());
            attachments.push(await post('/attachments',{channel,name:f.name,mime,data,confirmed:true}));
          }
          m.linked[channel]={attachments,ref:fd.get('quote'),files:fd.getAll('paths'),mentions:fd.getAll('mentions')};close();c.paint();
        });
      if(form)form.elements.files.onchange=()=>{
        const box=form.querySelector('.co-previews');
        box.textContent=Array.from(form.elements.files.files).map(f=>f.name+' · '+f.size+' 字节').join('、');
      };
      return;
    }
    if(screen==='attachment'){
      const f=await get('/attachments',{id:key});
      const bytes=Uint8Array.from(atob(f.data),c=>c.charCodeAt(0));
      const image=f.mime.startsWith('image/');
      return show('本机附件',title(f.name)+note('仅当前会话 · '+label(m,f.channel)+' · '+f.size+' 字节')+
        (image?'<img class="co-image" alt="'+esc(f.name)+'" src="data:'+esc(f.mime)+';base64,'+f.data+'">':
          raw('预览',new TextDecoder().decode(bytes),true))+note('SHA-256 · '+f.digest)+btn('download','另存附件'),{
        download:()=>{const a=document.createElement('a');a.download=f.name;a.href=URL.createObjectURL(new Blob([bytes],{type:f.mime}));
          a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);}
      });
    }
    if(screen==='bulletins'||screen==='notice'){
      const {items}=await get('/bulletins');
      if(screen==='notice'){
        const prev=items.find(x=>x.id===key);
        return show('发布已确认公告','<label>约定名称<input required name="code" maxlength="60" value="'+esc(prev?.code||'')+'" '+(prev?'readonly':'')+'></label>'+
          text('body','内容',prev?.body||'',true,4000)+'<label>来源<input name="source" required maxlength="240"></label>'+
          title('生效范围 · 不勾选表示整个项目')+'<div class="co-picker">'+tasks.map(([id,n])=>check('affected',n,id,prev?.affected.includes(id))).join('')+'</div>'+
          note('发布会将受影响任务和下游结果标为待复核。'+(prev?'将替代 r'+prev.revision+'。':''),'ag-warning'),{},'确认发布',async fd=>{
            await post('/bulletins',{code:fd.get('code'),body:fd.get('body'),source:fd.get('source'),affected:fd.getAll('affected'),supersedes:prev?.id||null});
            return route('bulletins');
          });
      }
      const old=new Set(items.map(x=>x.supersedes));
      return show('公告板',title('已确认的接口、约定和决策',btn('edit','发布公告','','ag-primary'))+
        (items.map(x=>'<section class="co-entry">'+title(x.code+' · r'+x.revision,old.has(x.id)?'<small>已替代</small>':btn('edit','修订',x.id))+
          '<p>'+esc(x.body)+'</p>'+note(x.source+' · '+member(x.published_by)+' · '+when(x.at))+
          note(x.affected.length?'范围 · '+x.affected.map(task).join('、'):'整个项目')+'</section>').join('')||empty('暂无公告。')),
        {edit:id=>route('notice',id)});
    }
    if(screen==='ask')return ask(c,{message:m.messages.find(x=>x.id===key)});
    if(screen==='calls'){
      const {items}=await get('/calls');
      const states={running:'调用中',stopping:'停止中',interrupted:'中断待核对',succeeded:'已回应',failed:'失败',cancelled:'已取消'};
      return show('模型调用',note('消息默认只记录。点击消息的「指定模型回答」，再核对实际上下文和接收资源。每次确认只发起一个调用。')+
        (items.map(x=>'<section class="co-entry">'+title(member(x.member)+' · '+states[x.state],
          (x.draftId?btn('draft','核对任务组',x.draftId,'ag-primary'):'')+
          (x.origin==='meeting'?btn('meeting','专题会',x.channel):btn('talk','会话',x.channel))+
          (x.state==='running'?btn('stop','停止',x.id):x.state==='interrupted'?btn('verify','核对进程',x.id):''))+
          note((x.fixture?'隔离替身 · ':'')+x.model+' · '+when(x.at))+'<p>'+esc(x.reason||'等待服务回执')+'</p>'+
          raw('输入来源、版本与用量',{manifest:x.manifest,input:x.inputDigest,version:x.version,usage:x.usage})+'</section>').join('')||empty('暂无模型调用记录。')),
        {draft:id=>route('breakdownView',id),meeting:id=>route('meeting',id),stop:async id=>{await post('/calls/stop',{id});return route('calls');},
          verify:async id=>{if(confirm('已在节点确认原进程完全停止？')){await post('/calls/stop',{id,confirmedStopped:true});return route('calls');}}});
    }
  }
  async function ask(c,{message,meeting,breakdown=false}){
    const {m,member,post,get,show,route,field,note,title,check,raw,btn}=c;
    if(!meeting&&!message)throw Error('未找到原始问题。');
    const data=await get('/execution');
    const allowed=meeting?meeting.members.filter(id=>meeting.state!=='independent'||!meeting.submitted.includes(id)):
      audience(m,message.channel).filter(i=>audience(m,message.channel).length===1||message.mentions.includes(i)||message.mentions.includes('all'));
    const choices=[];
    for(const r of data.resources||[])for(const match of r.matches){
      if(match.reason||!allowed.includes(match.member)||!r.check||r.check.stage==='failed'||Date.now()-r.check.at>=600000)continue;
      if(breakdown&&match.member!==m.lead)continue;
      choices.push({resource:r.id,model:match.model,member:match.member,teamRevision:data.teamRevision,checkId:r.check.id,label:member(match.member)+' · '+(match.name||r.model)+' · '+r.id});
    }
    if(!choices.length)return show(breakdown?'请总设计师拆解':'指定模型回答',note(!allowed.length?'这条消息没有点名可回应的成员。':'请为该成员配置资源，完成本机授权和模型核对。')+
      btn('probe','本机资源与预检')+btn('team','团队与资源')+(breakdown?btn('write','手工拆解'):''),
      {probe:()=>route('breakdownResources'),write:()=>route('breakdownNew',message.id)});
    const forms=choices.map((x,i)=>[String(i),x.label]);
    return show(breakdown?'请总设计师拆解':'指定模型回答',title(meeting?.topic||'核对提问')+note(meeting?'本次只安排一位成员发言，预留 1 次会议预算。':message.text)+
      (breakdown?note('生成包含阶段、前置和验收依据的任务组。调用后在「目标拆解」核对，未经确认不会创建或派发任务。'):'')+
      field('target','成员与资源',forms,'0')+
      (meeting?.state==='discussion'?field('kind','发言类型',[['comment','讨论'],['review','复核'],['objection','提出异议']],'comment'):'')+
      (message?.files.length?check('includeFiles','包括已引用授权文件的完整正文','yes'):'')+
      (message?.attachments.some(x=>!x.mime.startsWith('image/'))?check('includeText','包括文本附件','yes'):'')+
      (message?.taskId?check('linkTask','附上任务标题、日期和阶段','yes'):'')+
      note('不会发送图片、调用工具或自动向其他成员提问。'),{},'核对实际输入',async fd=>{
        const {label,...target}=choices[Number(fd.get('target'))];
        const body=meeting?{...target,meetingId:meeting.id,channel:meeting.id,kind:fd.get('kind')||'opinion'}:
          {...target,messageId:message.id,channel:message.channel,includeText:fd.has('includeText'),includeFiles:fd.has('includeFiles'),
            taskId:fd.has('linkTask')?message.taskId:'',...(breakdown?{kind:'breakdown'}:{})};
        const p=await post('/calls/preview',body),requestId=crypto.randomUUID();
        show('核对实际输入',title(label)+note((p.plan.fixture?'隔离替身 · ':'')+p.bytes+' 字节 · '+
          (p.terms==='local'?'本机模型服务':'将提交给指定的外部模型服务')+(p.plan.upperCents?' · 按量计费，单次封顶 '+p.plan.upperCents+' 美分':''),'ag-warning')+
          (p.plan.fallback?note('首选 '+p.plan.fallback.from+' 额度不足，本次将使用 '+p.plan.model):'')+
          raw('全文',p.input,true)+raw('授权来源与清单',p.plan)+check('approve','已核对本次调用和内容范围','yes'),
          {},'确认调用一次',async data=>{
            if(!data.has('approve'))throw Error('请先核对输入。');
            await post('/calls',{...body,requestId,proof:p.proof,confirmed:true});return route('calls');
          });
      });
  }
  return Object.freeze({render,extras,message,send,label,ask,audience});
})();
