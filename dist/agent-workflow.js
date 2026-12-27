'use strict';
const AgentWorkflow=(()=>{
  const access=ProjectAccess,api=AgentClient.request;
  const changedNames={task:'任务内容或进度',project:'项目名称或日期',predecessor:'直接前置',parent:'母任务',
    children:'任务拆分',requirements:'关联需求',defects:'关联缺陷'};
  function selected(projectId) {
    if (storageWarning || protectedExample) throw Error('工作区读取异常，请先在数据管理中核对原件。');
    if (state.selected!==projectId) throw Error('当前项目已切换，请返回原项目核对。');
    if (storedValue===null) throw Error('当前仅为未保存的示例，请先在个人项目中保存。');
  }
  function scope(projectId=state.selected,source=access.identity()) {
    if(!source)return null;
    return {instance:source.instance,generation:source.generation,projectId};
  }
  async function ensure(projectId){
    return access.exclusive(async()=>{
      selected(projectId);
      return scope(projectId,await access.ensureSource(storedValue));
    });
  }
  if(AgentClient.enabled)window.JiepaiProjectCreated=async({projectId,location,scope:created})=>{
    if(!created||!projectId||created.projectId!==projectId||location!==(AgentClient.hub?'server':'local'))return;
    const latest=scope(projectId);
    if(!latest||latest.instance!==created.instance||latest.generation!==created.generation)return;
    if(AgentClient.hub&&!AgentHosting.here(projectId))return;
    return api('/teams/defaults',{...created,action:'initialize'});
  };
  function preview(taskId){
    const projectId=state.selected;
    const context=access.context(state,projectId,taskId);
    const source=access.identity();
    return {taskId,projectId,context,source:source?.generation||null,blocks:access.blocks(context)};
  }
  const diff=(a,b)=>access.diff(a,b).map(key=>changedNames[key]||key);
  async function freezeInput(preview,options) {
    const waiting=options.awaitPrerequisite===true&&preview.context.predecessor?.status==='todo'&&
      preview.context.task.status==='todo'&&!preview.context.children.length;
    if(preview.blocks.length&&!waiting)throw Error(preview.blocks.join('。'));
    const {projectId,taskId,context}=preview;
    const {goal,acceptance}=options;
    const source=await access.exclusive(async()=>{
      selected(projectId);
      const id=await access.ensureSource(storedValue);
      if(preview.source && id.generation!==preview.source)throw Error('工作区已经换代，请重新预览。');
      const raw=access.read();
      if(!raw.workspace || raw.raw!==storedValue)throw Error('项目已被其他窗口改动。请刷新后核对。');
      const live=access.context(raw.workspace,projectId,taskId);
      const changes=diff(context,live);
      if(changes.length)throw Error('预览已过期，发生变化的内容包括'+changes.join('、')+'。');
      return id;
    });
    const b=await api('/bindings',{...scope(projectId,source),source:source.source,taskId,context,goal,acceptance,confirmed:true});
    if(b.blocks.length&&!waiting)throw Error(b.blocks.join('。'));
    if(state.selected!==projectId || access.identity()?.generation!==source.generation ||
       localStorage.getItem(STORAGE_KEY)!==storedValue || diff(context,access.context(state,projectId,taskId)).length)
      throw Error('派发前内容已变化，请重新预览。');
    return {bindingId:b.bindingId,expectedRevision:b.revision};
  }
  async function dispatch(preview,options,requestId){
    const {mode='stage',scenario='success',member='gamma'}=options;
    const frozen=await freezeInput(preview,options);
    return api('/runs',{requestId,...frozen,executor:'mock',mode,scenario,member});
  }
  function sourceProblem(row){
    let id;
    try {id=access.identity();} catch {return '绑定信息异常，请重新确认。';}
    if(row.retired || !id || id.instance!==row.instance || id.generation!==row.generation)return '原工作区已被替换，旧绑定失效。';
    if(state.selected!==row.projectId)return '已切换项目，请回到原项目核对。';
    if(storageWarning || protectedExample)return '个人工作区读取异常。';
    return '';
  }
  function changes(row){
    const issue=sourceProblem(row);
    if(issue)return [issue];
    try{return diff(row.input.context,access.context(state,row.projectId,row.taskId));}
    catch {return ['原项目或任务已删除'];}
  }
  async function apply(runId) {
    return access.exclusive(async()=>{
      if (!access.coordinated())throw Error('浏览器无法协调跨页保存，请保留结果，手动核对。');
      const row=await api('/runs/'+runId),app=row.application;
      if(row.decision!=='accepted'||!app)throw Error('请先验收产物。');
      if(['applied','conflict'].includes(app.status))return row;
      const path='/applications/'+app.id;
      const ack=(status,reason='',params={})=>api(path+'/ack',{status,reason,version:row.version,...params});
      const conflict=reason=>ack('conflict',reason);
      const issue=sourceProblem(row);
      if(AgentHosting.here(row.projectId)){
        if(issue)throw Error(issue);
        await access.checkRevision(storedValue);
        await AgentHosting.check();
        return (await AgentHosting.operation(row.projectId,'apply',{runId})).run;
      }
      if(issue)return conflict(issue);
      const latest=access.read();
      if(!latest.workspace || latest.workspace.selected!==row.projectId || latest.raw!==storedValue)
        return conflict('工作区已变化，请先核对最新内容。');
      try {await access.checkRevision(latest.raw);}
      catch {return conflict('本机修订未能核对，已保留原结果。');}
      let task;
      try {task=access.locate(latest.workspace,row.projectId,'tasks',row.taskId).record;}
      catch {return conflict('原项目或任务已删除。');}
      const evidence=app.payload;
      if(evidence.digest!==row.artifact?.digest || evidence.version!==row.version || evidence.applyId!==app.id)
        return conflict('验收记录与产物不匹配。');
      const found=task.progressLog.filter(p=>p.applyId===app.id);
      if(found.length){
        if(!app.attemptedAt || found.length!==1 || found[0].recordedAt!==evidence.recordedAt || found[0].note!==evidence.note)
          return conflict('进度点标识重复或数据已改动，请人工核对。');
        return ack('applied','',{marker:app.id,undone:app.action==='complete'&&task.status!=='done'});
      }
      if(app.attemptedAt)return conflict('上次写入没有回执，并且找不到唯一进度点。请保留结果，人工核对。');
      const live=access.context(latest.workspace,row.projectId,row.taskId);
      const fields=diff(row.input.context,live);
      if(fields.length)return conflict('委派后已变化：'+fields.join('、')+'。');
      const blocks=access.blocks(live);
      if(blocks.length)return conflict(blocks.join('。'));
      let prepared;
      try {prepared=await api(path+'/prepare',{version:row.version,digest:row.digest,generation:row.generation});}
      catch(error){
        if(error.status===409 && error.code!=='RECHECK')return conflict(error.message);
        throw error;
      }
      if(prepared.application.status!=='pending')return prepared;
      task.progressLog.push({applyId:app.id,note:evidence.note,recordedAt:evidence.recordedAt});
      if(app.action==='complete'){
        task.status='done';task.completedOn=task.completedOn||today();
      }
      let committed=false;
      try {
        if(sourceProblem(row) || state.selected!==row.projectId || latest.raw!==storedValue)return conflict('保存前工作区已切换。');
        committed=await access.guarded(latest.workspace,latest.raw,()=>{
          if(sourceProblem(row) || storedValue!==latest.raw)return false;
          return save(latest.workspace,false,latest.raw);
        },{required:true});
      } catch(error){
        if(error.code==='STALE_WORKSPACE')return conflict('保存时发生并发修改。');
        return ack('failed','本机事务未能完成，核对后可重试。');
      }
      if(!committed)return ack('failed','浏览器拒绝保存，请检查空间和写入权限后重试。');
      try {return await ack('applied','',{marker:app.id});}
      catch {throw Error('个人项目已保存，回执未确认。请点「核对回执」，不会再次写入。');}
    });
  }
  async function decide(row,decision,{reason='',note=''}={}){
    const result=await api('/runs/'+row.id+'/reviews',{version:row.version,decision,reason,note});
    if(decision==='reject')return result;
    return apply(row.id);
  }
  async function restore(item,fields,reason,keep=false){
    return access.exclusive(async()=>{
      if(!access.coordinated())throw Error('需要跨页保存锁。请保留记录，手动核对。');
      selected(fields.projectId);
      const row=await api('/runs/'+item.runId),app=row.application;
      const problem=sourceProblem(row);
      if(problem||access.stable(fields)!==access.stable(scope()))throw Error(problem||'工作区已更换。');
      const pending=(await api('/restorations?'+new URLSearchParams(fields))).items.find(x=>x.id===item.id);
      if(!pending||pending.applyId!==app?.id||pending.runId!==row.id||app.status!=='applied'||pending.task!==row.taskId||
        pending.action!==app.action||pending.stable!==item.stable)throw Error('找不到匹配的原始业务回执。');
      if(!['pending','conflict'].includes(pending.status))return pending;
      if(AgentHosting.here(row.projectId)){
        await access.checkRevision(storedValue);
        await AgentHosting.check();
        return AgentHosting.operation(row.projectId,'recover',{id:item.id,applyId:app.id,reason,kept:keep});
      }
      const ack=(decision,detail=reason)=>api('/restorations/ack',{...fields,id:item.id,applyId:app.id,decision,reason:detail});
      const latest=access.read();
      if(!latest.workspace||latest.workspace.selected!==row.projectId||latest.raw!==storedValue)
        throw Error('当前工作区已更新，请刷新并核对。');
      await access.checkRevision(latest.raw);
      let task;
      try{task=access.locate(latest.workspace,row.projectId,'tasks',row.taskId).record;}
      catch{return keep?ack('kept'):ack('conflict','任务已移除，无法同步变更。');}
      const marker='工程回退 · '+pending.stable.slice(0,8)+' · ',prior=task.progressLog.filter(x=>x.applyId===pending.id);
      if(prior.length===1&&prior[0].note.startsWith(marker))return ack('reopened',prior[0].note.slice(marker.length));
      if(keep)return ack('kept');
      if(prior.length)return ack('conflict','检测到重复或已修改的恢复记录，请手工核对。');
      const found=task.progressLog.filter(x=>x.applyId===app.id),last=task.progressLog.at(-1);
      if(found.length!==1||found[0]!==last||last.note!==app.payload.note||last.recordedAt!==app.payload.recordedAt)
        return ack('conflict','原进度点已变动或存在后续进度，请手动核对。');
      const live=access.context(latest.workspace,row.projectId,row.taskId),original=row.input.context.task;
      const before={...live.task,status:original.status,completedOn:original.completedOn,progressLog:live.task.progressLog.slice(0,-1)};
      if(access.stable(before)!==access.stable(original)||live.children.length||(pending.action==='progress'&&task.status!==original.status))
        return ack('conflict','任务在交付后被修改或拆分，现有内容已保留。');
      if(pending.action==='complete'){task.status='todo';task.completedOn='';}
      task.progressLog.push({applyId:pending.id,note:marker+reason,recordedAt:new Date().toISOString()});
      const ok=await access.guarded(latest.workspace,latest.raw,()=>{
        if(sourceProblem(row)||storedValue!==latest.raw)return false;
        return save(latest.workspace,false,latest.raw);
      },{required:true});
      if(!ok)throw Error('未能保存个人任务。请核对最新版本。');
      try{return await ack('reopened');}
      catch{throw Error('任务已保存，回执未确认。请重新核对该条记录，已有进度不会再次写入。');}
    });
  }
  return Object.freeze({preview,dispatch,ensure,scope,apply,decide,changes,sourceProblem,freezeInput,restore});
})();
