'use strict';
// A handoff is a new assessment by the director, never a replay of an earlier
// process. The originating work grant and instruction revision remain in force.
const {ensure,object}=require('./contracts.cts');
const T=require('./teams.cjs'),Work=require('./direct-work.cjs');
const {safeText}=require('./workbox.cjs');
const active=new Set(['queued','running','waiting','stopping','paused']);
const routeTypes=['continue','next','finish','blocked'];
const shorten=(value,n=800)=>safeText(String(value||'')).trim().replace(/\s+/g,' ').slice(0,n);
function create({db,now,projectFor,mode,memberMode,allowed,find,schedule,touch,dirty}){
  const tag=id=>'coord/'+id+'/';
  function info(key,id){
    const start=tag(id);
    const row=db.prepare('SELECT id,at FROM crew_receipts WHERE scope=? AND id>=? AND id<?').get(key,start,start+'\uffff');
    if(!row)return;
    const [kind,streak,...parts]=row.id.slice(start.length).split('/');
    return {kind,streak:Number(streak)||0,note:parts.join('/'),at:row.at};
  }
  function mark(key,id,kind,note='',at=now(),streak=0){
    const start=tag(id);
    db.prepare('DELETE FROM crew_receipts WHERE scope=? AND id>=? AND id<?').run(key,start,start+'\uffff');
    db.prepare('INSERT INTO crew_receipts(scope,id,at) VALUES(?,?,?)')
      .run(key,start+kind+'/'+streak+'/'+shorten(note,2000),at);
    touch(key,id,kind);
  }
  function decorate(key,jobs){
    for(const j of jobs){
      const data=info(key,j.id);
      if(!data)continue;
      if(data.kind==='handled'){j.handled=true;continue;}
      if(j.historical||['failed','interrupted','stopped'].includes(j.state))continue;
      if(data.kind==='dispatch'){
        if(active.has(j.state))j.coordination=j.state==='running'?'continued':data.at>now()?'waiting':'scheduled';
      }else j.coordination=data.kind;
    }
  }
  function live(req,j){
    const key=j.scope,p=projectFor(key);
    return j.directive==='continuous'&&p?.directive==='continuous'&&p.revision===j.revision&&
      T.roster(db,key).lead===j.member&&mode(key)!=='stopped'&&memberMode(key,j.member)!=='stopped'&&
      allowed(req,key,j.member)&&!dirty(j)&&!!Work.forJob(req,j);
  }
  function resumeFrom(req,key){
    const p=projectFor(key);
    if(p?.directive!=='continuous'||mode(key)!=='open')return '';
    const last=db.prepare("SELECT * FROM crew_jobs WHERE scope=? AND revision=? AND directive IN ('continuous','step','failure-review') ORDER BY rowid DESC LIMIT 1").get(key,p.revision);
    if(!last||!['done','failed'].includes(last.state)||info(key,last.id)?.kind==='complete')return '';
    if(db.prepare("SELECT 1 FROM crew_jobs WHERE scope=? AND state IN ('queued','running','waiting','stopping','paused')").get(key))return '';
    const original=last.directive==='failure-review'?find(last.parent):last;
    if(!original||original.scope!==key||last.member!==original.member||memberMode(key,original.member)!=='open')return '';
    if(db.prepare("SELECT 1 FROM crew_jobs WHERE scope=? AND revision=? AND state IN ('interrupted','stopped') AND directive IN ('continuous','step')").get(key,p.revision))return '';
    try{return live(req,original)?last.id:'';}catch{return '';}
  }
  function members(j){
    return db.prepare("SELECT * FROM crew_jobs WHERE scope=? AND parent=? AND member<>? ORDER BY rowid").all(j.scope,j.id,j.member);
  }
  function next(req,j,note,{slow=false,children=[],resume=''}={}){
    if(!live(req,j))return;
    const key=j.scope,prior=info(key,j.id);
    const streak=slow?Math.min(6,(prior?.streak||0)+1):0;
    const delay=slow?Math.min(300000,15000*2**(streak-1)):0;
    // The root identifies a single decision round. A new round is not a new
    // grant. Its root and fingerprint deterministically deduplicate handoffs.
    const id=schedule(key,{root:resume||j.id,parent:j.id,member:j.member,channel:j.channel,message:j.message,
      taskId:j.task_id,identity:'coordinate/'+(resume||j.id),directive:'continuous',depth:0});
    if(!id)return;
    const prev=j.result&&db.prepare('SELECT body FROM messages WHERE scope=? AND id=? AND channel=? AND speaker=?')
      .get(key,j.result,j.channel,j.member)?.body;
    const context=[note,'延续原有授权目标，先核对工作树、已有成果和失败原因，按现状调整分工，勿重复执行已经完成的工作。',
      prior?.note?'上轮安排：'+shorten(prior.note,320):'',prev?'上轮结论：'+shorten(prev,850):''].filter(Boolean).join(' ');
    mark(key,id,'dispatch',context,now()+delay,streak);
    const reason=delay?'总设计师将在 '+Math.round(delay/1000)+' 秒后核对现场并调整方案。':
      '已安排总设计师核对已有成果并继续调度。';
    db.prepare('UPDATE crew_jobs SET reason=? WHERE scope=? AND id=?').run(reason,key,id);
    for(const child of children)if(child.state==='failed')mark(key,child.id,'handled');
    if(resume&&resume!==j.id)mark(key,resume,'handled');
    if(j.state==='failed')mark(key,j.id,'handled');
    else if(prior?.kind==='waiting')mark(key,j.id,'handled');
    return reason;
  }
  function resume(req,key){
    const id=resumeFrom(req,key);
    ensure(id&&req.body.job===id&&typeof req.body.workChallenge==='string','任务已经变化或有其他工作在运行，请刷新。');
    ensure(Work.authorize(req,key,req.body.workChallenge),'工程授权已变化。');
    const last=find(id),original=last.directive==='failure-review'?find(last.parent):last;
    const children=members(original);
    ensure(children.every(x=>['done','failed'].includes(x.state))&&live(req,original));
    ensure(next(req,original,'用户要求从当前现场继续。上次停止原因：'+shorten(last.reason,450),
      {children,resume:id}),'已提交调度，请勿重复操作。');
  }
  function collect(req,parent,children){
    if(!live(req,parent))return false;
    if(children.some(x=>x.state==='interrupted'||x.state==='stopped')){
      mark(parent.scope,parent.id,'blocked');
      db.prepare('UPDATE crew_jobs SET reason=? WHERE id=?').run('成员被手动停止或旧进程退出情况不明，请先核实现场。',parent.id);
      return true;
    }
    if(children.some(x=>active.has(x.state)))return true;
    const failed=children.filter(x=>x.state==='failed');
    const note=failed.length?'成员遇阻，请依据 delegatedResults 查明原因，检查产物、主动修正、接手或改派可用成员。未核实前不得宣称通过。':
      '成员已交回结果。请核实产物，完成尚未完成的事项，并继续调度已约定的后续工作。';
    next(req,parent,note,{children});
    return true;
  }
  function decision(req,j,out){
    if(!live(req,j))return '';
    const children=members(j);
    if(children.some(x=>active.has(x.state))){
      mark(j.scope,j.id,'waiting',info(j.scope,j.id)?.note);
      return '等待成员回报后由总设计师继续调度。';
    }
    const route=(out.actions||[]).filter(x=>routeTypes.includes(x?.type));
    let choice;
    if(route.length===1){
      const a=route[0];
      object(a,['type','text']);
      if(typeof a.text==='string'&&a.text.trim())choice={type:a.type,text:shorten(a.text,1000)};
    }
    if(choice?.type==='finish'||choice?.type==='blocked'){
      mark(j.scope,j.id,choice.type==='finish'?'complete':'blocked');
      return (choice.type==='finish'?'总设计师确认已完成。':'等待你决定。')+choice.text;
    }
    const reason=choice?(choice.type==='next'?'已约定的下一阶段目标：':'下一步：')+choice.text:
      '上轮没有明确收尾或给出有效分工。核对实际成果后，继续执行或给出 finish / blocked 及具体依据。';
    return next(req,j,reason,{slow:!choice})||'请核对当前授权与工程状态。';
  }
  function recover(req,j,h,error,reason){
    if(!h.directory||!live(req,j))return;
    const code=error.reason||error.code;
    if(!h.sent&&!['OFFLINE','ETIMEDOUT','ECONNRESET','EAI_AGAIN'].includes(code))return;
    // Only confirmed exits with recoverable execution / result failures.
    // Revoked permissions, invalid accounts or unknown side effects need attention.
    if(!['BAD_ANSWER','BAD_STREAM','NO_ANSWER','TOOL_ERROR','TOOL_DENIED','OUTPUT_LIMIT','EXIT','OFFLINE','TIMEOUT','INVALID_OUTPUT','PIPE','ETIMEDOUT','ECONNRESET','EAI_AGAIN'].includes(code)&&
       !(h.phase==='校验操作和登记结果'&&error.expose))return;
    const remediation=code==='TOOL_DENIED'?'保持现有授权，不再尝试受阻的工具。改用已有工程能力核实现场，必要时改派。':'';
    return next(req,j,remediation+'上次总设计师调用已结束，未得到可用调度回执：'+shorten(reason,450)+
      '。先检查现有工作，再走不同的解决路径或修正回执。',{slow:true});
  }
  return {resumeFrom,resume,collect,decision,recover,decorate,info,live};
}
module.exports={create};
