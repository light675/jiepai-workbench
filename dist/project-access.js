'use strict';
// A single personal data source. This script is shared by browser adapters and server-side checks.
const ProjectAccess = (() => {
  const sourceKey = 'jiepai-agent-source-v1';
  const fenceKey = 'jiepai-workspace-fence-v1';
  const fields = {
    tasks: ['id','title','description','priority','status','start','due','completedOn','phase','parent','dependency','milestone',
      'subject','studyType','drawing','revision','review','moduleName','branch'],
    requirements: ['id','title','description','task','version','status','priority','due'],
    defects: ['id','title','description','task','status','severity','due']
  };
  const pick = (object,keys) => Object.fromEntries(keys.filter(k=>Object.hasOwn(object,k)).map(k=>[k,object[k]]));
  function freeze(value) {
    if (value && typeof value==='object') {
      for (const item of Object.values(value)) freeze(item);
      Object.freeze(value);
    }
    return value;
  }
  const ordered = items => items.sort((a,b)=>a.id===b.id?0:a.id<b.id?-1:1);
  function stable(value) {
    if (value===null || typeof value!=='object') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    return '{' + Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+stable(value[k])).join(',') + '}';
  }
  function locate(workspace, projectId, kind, recordId) {
    if (!Object.hasOwn(fields,kind)) throw Error('记录类型不受支持。');
    const project=workspace.projects.find(p=>p.id===projectId);
    const record=project?.[kind].find(item=>item.id===recordId);
    if (!project || !record) throw Error('原项目或记录已删除，请核对对应的工作区与任务。');
    return {project,record};
  }
  function context(workspace,projectId,taskId) {
    const {project,record}=locate(workspace,projectId,'tasks',taskId);
    const link = id => {
      if (!id) return null;
      const item=project.tasks.find(t=>t.id===id);
      if (!item) throw Error('任务关联已失效。');
      return pick(item,['id','title','status','completedOn','description']);
    };
    const linked = kind => ordered(project[kind].filter(r=>r.task===record.id).map(r=>pick(r,fields[kind])));
    // Preserve original IDs, direct dependencies and the parent's confirmation. Never use visual tree projections.
    return freeze({
      project:pick(project,['id','name','start','due']),
      kind:'tasks',
      task:{...pick(record,fields.tasks),progressLog:record.progressLog.map(p=>pick(p,['note','recordedAt','applyId']))},
      children:ordered(project.tasks.filter(t=>t.parent===record.id).map(t=>pick(t,['id','title','status']))),
      parent:link(record.parent), predecessor:link(record.dependency),
      requirements:linked('requirements'), defects:linked('defects')
    });
  }
  function diff(a,b) {
    return [...new Set([...Object.keys(a),...Object.keys(b)])].filter(k=>stable(a[k])!==stable(b[k]));
  }
  function blocks(ctx) {
    const reasons=[];
    if (ctx.task.status!=='todo') reasons.push('原任务已完成');
    if (ctx.children.length) reasons.push('请选择末级任务，母任务需单独确认');
    if (ctx.predecessor && ctx.predecessor.status!=='done') reasons.push('等待前置任务「'+ctx.predecessor.title+'」确认完成');
    return reasons;
  }
  function read(storage=localStorage) {
    const raw=storage.getItem(STORAGE_KEY);
    if (raw===null) return {raw,workspace:null};
    try {
      const workspace=validateWorkspace(JSON.parse(raw));
      return {raw,workspace:typeof AgentHosting==='undefined'?workspace:AgentHosting.project(workspace)};
    }
    catch { return {raw,workspace:null,invalid:true}; }
  }
  function identity(create=false) {
    const raw=localStorage.getItem(sourceKey);
    if (raw!==null) {
      const obj=JSON.parse(raw);
      if (!obj || !['instance','generation','owner'].every(k=>typeof obj[k]==='string' && /^[a-f0-9-]{36}$/.test(obj[k]))) throw Error('工作区绑定信息损坏，请先核对数据来源。');
      return {...obj,source:location.origin};
    }
    if (!create) return null;
    const obj={instance:crypto.randomUUID(),generation:crypto.randomUUID(),owner:crypto.randomUUID()};
    localStorage.setItem(sourceKey,JSON.stringify(obj));
    return {...obj,source:location.origin};
  }
  function invalidateSource() {
    if (localStorage.getItem(sourceKey)===null) return;
    let source;
    try { source=identity(); } catch { localStorage.removeItem(sourceKey); return; }
    const {instance,owner}=source;
    localStorage.setItem(sourceKey,JSON.stringify({instance,owner,generation:crypto.randomUUID()}));
  }
  function commit(next,expected,{restore=false,promote=false,background=false}={}) {
    if (localStorage.getItem(STORAGE_KEY)!==expected) {
      throw Object.assign(Error('数据已在其他窗口改动，请刷新后重试。'),{code:'STALE_WORKSPACE'});
    }
    const value=promote||typeof AgentHosting==='undefined'?next:AgentHosting.personal(next,expected,restore);
    const workspace=validateWorkspace(value);
    const raw=JSON.stringify(workspace);
    // Invalidate first. A failed import can require reconfirmation, but never accepts an old result for a new source.
    if (restore || expected===null) invalidateSource();
    localStorage.setItem(STORAGE_KEY,raw);
    return {raw,workspace:typeof AgentHosting==='undefined'?workspace:AgentHosting.project(workspace,!background,background?raw:'')};
  }
  function exclusive(fn,required=true) {
    const locks=globalThis.navigator?.locks;
    if (locks?.request) return locks.request('jiepai-workspace-v1:write',{mode:'exclusive'},fn);
    if (required) throw Error('浏览器无法协调多个窗口，请手动核对，未自动回写。');
    return fn();
  }
  // A Web Lock can pass to another renderer before Edge has delivered its storage event.
  // Keep only a revision digest and an in-flight intent in IndexedDB. No editable project or user text lives there.
  const stale=()=>Object.assign(Error('另一窗口已写入或上次保存待核对。请先保留草稿，刷新后在数据管理中核对。'),{code:'STALE_WORKSPACE'});
  async function fingerprint(raw) {
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw===null?'absent':'raw:'+raw));
    return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  }
  function revision(value) {
    return new Promise((resolve,reject)=>{
      const req=indexedDB.open('jiepai-workspace-revision',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('lock');
      req.onerror=()=>reject(req.error);
      req.onblocked=()=>reject(stale());
      req.onsuccess=()=>{
        const db=req.result;
        try {
          const tx=db.transaction('lock',value===undefined?'readonly':'readwrite',{durability:'strict'});
          const store=tx.objectStore('lock');
          const op=value===undefined?store.get('latest'):value===null?store.delete('latest'):store.put(value,'latest');
          tx.oncomplete=()=>resolve(op.result);
          tx.onabort=()=>reject(tx.error||stale());
        } catch(error) {reject(error);}
        finally {db.close();}
      };
    });
  }
  function coordinated() {return !!(navigator.locks?.request && globalThis.indexedDB && crypto.subtle);}
  function needsLock() {return AgentClient.enabled || localStorage.getItem(fenceKey)!==null || localStorage.getItem(sourceKey)!==null ||
    typeof AgentHosting!=='undefined'&&AgentHosting.has();}
  async function checkRevision(expected,allowRecovery=false) {
    const [prev,digest]=await Promise.all([revision(),fingerprint(expected)]);
    if(localStorage.getItem(STORAGE_KEY)!==expected)throw stale();
    if(prev && !allowRecovery && (prev.digest!==digest || (prev.generation && prev.generation!==identity()?.generation))) throw stale();
    return {prev,digest};
  }
  async function ensureSource(expected) {
    if (!coordinated()) throw Error('此环境不支持安全写入，请在本机 Edge 中打开。');
    const {digest}=await checkRevision(expected);
    const source=identity(true);
    localStorage.setItem(fenceKey,'1');
    await revision({digest,generation:source.generation,pending:false});
    if(localStorage.getItem(STORAGE_KEY)!==expected)throw stale();
    return source;
  }
  async function guarded(next,expected,commitFn,{recover=false,required=false,promote=false}={}) {
    if (!coordinated()) {
      if (required || localStorage.getItem(fenceKey)!==null) throw stale();
      return commitFn();
    }
    const {prev}=await checkRevision(expected,recover);
    if(typeof AgentHosting!=='undefined')await AgentHosting.check(expected);
    const value=promote||typeof AgentHosting==='undefined'?next:AgentHosting.personal(next,expected,recover);
    const digest=await fingerprint(JSON.stringify(validateWorkspace(value)));
    localStorage.setItem(fenceKey,'1');
    await revision({digest,pending:true});
    let result=false;
    try {
      if(localStorage.getItem(STORAGE_KEY)!==expected)throw stale();
      result=commitFn();
      if(result && typeof result.then==='function')throw Error('工作区提交必须同步完成。');
      return result;
    } finally {
      if(!result) await revision(prev??null);
      else {
        // If closing the renderer interrupts finalization, the prepared digest still protects future writers.
        try {await revision({digest,generation:identity()?.generation||null,pending:false});}
        catch { /* The personal write already succeeded. Keep the pending marker for explicit reconciliation. */ }
      }
    }
  }
  async function reconcile(expected) {
    return exclusive(async()=>{
      if(typeof AgentHosting!=='undefined')await AgentHosting.preventRestore();
      const raw=localStorage.getItem(STORAGE_KEY);
      if(raw!==expected || raw===null)throw stale();
      validateWorkspace(JSON.parse(raw));
      const digest=await fingerprint(raw);
      if(localStorage.getItem(STORAGE_KEY)!==expected)throw stale();
      invalidateSource();
      await revision({digest,generation:identity()?.generation||null,pending:false});
      localStorage.setItem(fenceKey,'1');
    });
  }
  function exportJSON(workspace) { return JSON.stringify(validateWorkspace(workspace),null,2); }
  return Object.freeze({locate,context,blocks,stable,diff,read,identity,exclusive,commit,exportJSON,sourceKey,
    coordinated,needsLock,checkRevision,ensureSource,guarded,reconcile,fenceKey});
})();
if (typeof module!=='undefined' && module.exports) module.exports=ProjectAccess;
