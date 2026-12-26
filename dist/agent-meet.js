'use strict';
const AgentMeet=(()=>{
  const stateNames={proposed:'待召集',independent:'独立首轮',discussion:'讨论中',minutes:'整理纪要',decision:'等待裁决',
    terminated:'用户或主持方终止',approved:'已批准',declined:'未批准'};
  const kinds={opinion:'独立意见',comment:'讨论',objection:'异议',review:'复核',minutes:'纪要'};
  const origins={recorded:'用户代录',seat:'授权席位',model:'模型',fixture:'隔离替身',user:'用户发言',revision:'退回复核'};
  const closed=['terminated','approved','declined'];
  const lockReason='内容已封存。全部参会者提交后锁定首轮，才会向其他人展示。';
  async function render(c,screen,key){
    const {get,post,show,route,people,m,tasks,task,member,field,text,check,title,empty,note,btn,when,raw}=c;
    if(screen==='meetings'){
      const {items}=await get('/meetings');
      return show('专题会',title('项目会议',btn('new','发起专题会','','ag-primary'))+
        note('参会者独立提交首轮意见，再共同讨论。预算按成员发言次数计算，用户旁听和发言不消耗模型额度。')+
        (items.map(x=>'<div class="co-entry">'+title(x.topic,btn('open','打开',x.id))+
          note(stateNames[x.state]+' · '+x.members.length+' 位成员 · 第 '+x.turn+' / '+x.rounds+' 轮 · 剩余 '+x.remaining+' 次 · '+when(x.updatedAt))+
          (x.taskId?'<small>'+esc(task(x.taskId))+'</small>':'')+'</div>').join('')||empty('还没有专题会。')),
        {new:()=>route('createMeeting'),open:id=>route('meeting',id)});
    }
    if(screen==='createMeeting'){
      const sec=m.roster.find(r=>r.kind==='secretary'||r.id==='echo')||m.roster.find(r=>r.id!==m.lead);
      const preferred=[m.lead,sec?.id,m.roster.find(r=>r.kind==='auditor'||r.id==='sigma')?.id];
      return show('发起专题会',text('topic','议题与希望解决的问题','',true,1000)+
        field('taskId','决议影响 · 可选',[['','仅讨论，不直接修改任务要求'],...tasks],'')+
        '<div class="co-pair">'+field('chair','主持人',people,m.lead)+field('secretary','记录人',people,sec?.id)+'</div>'+
        title('参会成员')+'<div class="co-picker">'+people.map(([id,n])=>check('members',n,id,preferred.includes(id))).join('')+'</div>'+
        '<div class="co-pair"><label>最多轮数<input type="number" name="rounds" min="1" max="20" required value="2"></label>'+
        '<label>最多成员发言次数<input type="number" name="budget" min="1" max="500" required value="8"></label></div>'+
        note('上限先到者生效。每一笔模型调用在启动前占用一次预算，调用失败也保留记录。会后只允许在任总设计师的有效席位裁决。'),
        {},'召开专题会',async fd=>{
          const r=await post('/meetings',{...Object.fromEntries(fd),members:fd.getAll('members'),rounds:Number(fd.get('rounds')),budget:Number(fd.get('budget'))});
          return route('meeting',r.id);
        });
    }
    const r=await get('/meetings',{id:key});
    function submit(action,data={},seat=''){
      return post('/meetings/'+r.id,{action,version:r.version,...data},seat?{seat}:{});
    }
    const change=async(action,args={},seat='')=>{await submit(action,args,seat);return route('meeting',r.id);};
    const dissent=r.statements.filter(x=>x.kind==='objection');
    const objection=dissent.length?'<section class="co-entry">'+title('保留的反对意见 · '+dissent.length)+
      dissent.map(x=>'<p>'+esc(member(x.speaker)+' · '+x.text)+'</p>').join('')+'</section>':'';
    const minutes=r.summary?'<section class="co-entry">'+title('纪要 · '+(r.summary.recorded?'用户代录':member(r.summary.by)))+
      [['一致意见',r.summary.consensus],['分歧',r.summary.differences],['建议决定',r.summary.decision],['承担人',member(r.summary.responsible)],
        ['截止条件',r.summary.deadline],['建议任务',r.summary.newTitle]].filter(([,v])=>v).map(([k,v])=>'<p><b>'+k+'</b>　'+esc(v)+'</p>').join('')+'</section>':'';
    if(screen==='minutes'){
      return show('提交纪要',title(r.topic)+objection+text('consensus','一致意见','',true,1000)+text('differences','保留分歧','',true,1000)+
        text('decision','建议决定','',true,1800)+field('responsible','承担人',people,r.chair)+
        '<label>截止日期或验收条件<input name="deadline" maxlength="1000" required></label>'+
        '<label>批准后拟新建的任务 · 可选<input name="newTitle" maxlength="120"></label>'+
        '<label>记录人席位凭单 · 留空表示用户代录<input type="password" name="seat" autocomplete="off" maxlength="64"></label>'+
        note('纪要会自动附上异议原文，需要总设计师裁决后才生效。'),{},'提交裁决',async(fd,form)=>{
          const {seat,...data}=Object.fromEntries(fd);form.elements.seat.value='';
          return change('summarize',{minutes:data,recorded:!seat},seat);
        });
    }
    if(screen==='decision'){
      return show('总设计师裁决',title(r.topic)+objection+minutes+
        note('由用户在「控制与席位」为总设计师颁发有时限的本机凭单。持有该席位的操作者可签署裁决，签署会保留记录。')+
        field('action','裁决',[['decline','不同意'],['approve','批准纪要与建议决定']],'decline')+text('text','处理理由与异议回复')+
        '<label>在任总设计师席位凭单<input type="password" name="seat" required autocomplete="off" maxlength="64"></label>',
        {},'提交裁决',async(fd,form)=>{
          const seat=fd.get('seat');form.elements.seat.value='';return change(fd.get('action'),{text:fd.get('text')},seat);
        });
    }
    const independent=r.state==='independent',discussion=r.state==='discussion';
    const speaking=r.members.filter(id=>!independent||!r.submitted.includes(id));
    const allowed=speaking.length&&r.remaining>0&&(independent||discussion);
    const toolbar=[];
    if(r.state==='proposed')toolbar.push(btn('convene','确认召集'));
    if(independent)toolbar.push(btn('lock','锁定首轮','','ag-primary'));
    if(discussion){
      if(r.turn<r.rounds&&r.remaining)toolbar.push(btn('next','下一轮'));
      toolbar.push(btn('finish','结束讨论','','ag-primary'));
    }
    if(r.state==='minutes')toolbar.push(btn('summarize','填写纪要','','ag-primary'));
    if(r.state==='approved'&&r.summary)toolbar.push(btn('toDoc','整理为规范草案'));
    if(r.state==='decision')toolbar.push(btn('reopen','退回复核'),btn('decision','提交裁决','','ag-primary'));
    if(allowed&&m.health?.configured.real)toolbar.push(btn('model','安排模型发言'));
    if(!closed.includes(r.state))toolbar.push(btn('end','终止会议','','ag-danger'));
    if(r.draftId&&r.summary.newTitle)toolbar.push(btn('draft','核对并新建任务','','ag-primary'));
    const lines=r.statements.filter(x=>x.kind!=='minutes');
    const speak=['independent','discussion','minutes'].includes(r.state);
    const form=show(r.topic,'<div class="co-line">'+btn('back','全部会议')+'<small>'+esc(member(r.chair)+' 主持 · '+member(r.secretary)+' 记录')+'</small></div>'+
      '<div class="co-summary"><span>进度<b>'+esc(stateNames[r.state])+'</b></span><span>轮次<b>'+r.turn+' / '+r.rounds+'</b></span>'+
      '<span>剩余发言<b>'+r.remaining+' / '+r.budget+'</b></span></div>'+
      (r.taskId?note('决定生效范围 · '+task(r.taskId)):'')+
      '<div class="co-line">'+toolbar.join('')+'</div>'+
      (independent?note(lockReason):'')+'<div class="co-line">'+r.members.map(id=>'<span class="co-member" data-ready="'+r.submitted.includes(id)+'">'+
        esc(member(id)+(r.submitted.includes(id)?' · 已提交':' · 未提交'))+'</span>').join('')+'</div>'+
      (!r.remaining&&!closed.includes(r.state)?note('已达到发言预算上限。请锁定首轮或结束讨论。首轮不完整时不能批准。','ag-warning'):'')+
      (lines.length?'<div class="co-thread">'+lines.map(x=>'<div><small>'+esc('第 '+x.turn+' 轮 · '+member(x.speaker)+' · '+kinds[x.kind]+' · '+origins[x.origin])+'</small>'+
        '<p>'+esc(x.text)+'</p></div>').join('')+'</div>':'')+
      objection+minutes+(r.decision?note('处理结果 · '+r.decision):'')+
      (speak?'<div class="co-pair">'+field('speaker','发言人',[['user','用户发言'],...(allowed?speaking.map(id=>[id,member(id)+' · 用户代录']):[])],'user')+
        field('kind','类型',[['comment','讨论'],['objection','反对意见'],['review','要求复核']],'comment')+'</div>'+
        text('text','内容','',true,4000):'')+
      (r.summary?raw('纪要原文与全部异议',r.summary):''),
      {back:()=>route('meetings'),convene:()=>change('convene'),lock:()=>change('lock'),next:()=>change('next'),finish:()=>change('minutes'),
        summarize:()=>route('minutes',r.id),decision:()=>route('decision',r.id),toDoc:()=>route('minutesDoc',r.id),
        reopen:()=>{const text=prompt('需要复核哪些事项？');if(text)return change('reopen',{text});},
        end:()=>{const text=prompt('填写终止原因。未获批准的结论不会生效。');if(text)return change('terminate',{text});},
        model:()=>AgentDiscussion.ask(c,{meeting:r}),
        draft:()=>{
          const mark='专题会 '+r.id;
          if(m.project.tasks.some(t=>t.description?.includes(mark)))throw Error('已有来自本场会议的任务，请先核对。');
          showRecord('tasks',null,{title:r.summary.newTitle,description:r.summary.decision+'\n'+member(r.summary.responsible)+' · '+r.summary.deadline+'\n'+mark});
        }},speak?'提交发言':'',fd=>{
          const speaker=fd.get('speaker'),recorded=speaker!=='user';
          return change('speak',{speaker,kind:recorded&&independent?'opinion':fd.get('kind'),text:fd.get('text'),recorded});
        });
    if(form&&speak&&independent)form.elements.speaker.onchange=()=>{form.elements.kind.closest('label').hidden=form.elements.speaker.value!=='user';};
  }
  return Object.freeze({render});
})();
