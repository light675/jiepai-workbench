'use strict';
// Immutable snapshots share the scoped note store. They are private to the
// project, not knowledge attachments or deliveries queued for GitHub.
const {randomUUID}=require('node:crypto');
const {stable}=require('../dist/project-access.js');
const {hash}=require('./database.cjs');
const {ensure,object,choice,string,integer,noCredentials,reject}=require('./contracts.cts');
const H=require('./hosted.cjs'),deps=require('./dependencies.cjs');
const kind='plan-v1';
const titleKey=s=>s.trim().replace(/\s+/gu,' ');
function read(db,key,id,optional=false){
  const row=db.prepare('SELECT content,digest FROM studio_notes WHERE scope=? AND kind=? AND id=?').get(key,kind,string(id,256));
  if(!row&&optional)return;
  if(!row)reject(404,'PLAN_NOT_FOUND','没有找到该历史方案。');
  ensure(hash(row.content)===row.digest,'历史方案完整性校验失败。');
  return JSON.parse(row.content);
}
function list(db,key){
  return db.prepare("SELECT id,name AS title,at,json_extract(content,'$.reason') AS reason,json_extract(content,'$.revision') AS revision,"+
    "json_extract(content,'$.archived') AS archived,json_extract(content,'$.retained') AS retained,json_extract(content,'$.added') AS added "+
    "FROM studio_notes WHERE scope=? AND kind=? ORDER BY rowid DESC").all(key,kind);
}
function archivedTitles(db,key){
  const result=new Set();
  for(const {content} of db.prepare('SELECT content FROM studio_notes WHERE scope=? AND kind=?').iterate(key,kind)){
    const {project,archivedIds}=JSON.parse(content),ids=new Set(archivedIds);
    for(const t of project.tasks)if(ids.has(t.id))result.add(titleKey(t.title));
  }
  return result;
}
function highWater(db,key){
  return db.prepare("SELECT coalesce(max(json_extract(content,'$.maxNumber')),0) AS n FROM studio_notes WHERE scope=? AND kind=?").get(key,kind).n;
}
function snapshot(db,row,next,{id,title,reason,at,request}){
  const project=JSON.parse(row.project),ids=new Set(next.tasks.map(t=>t.id));
  const archivedIds=project.tasks.filter(t=>!ids.has(t.id)).map(t=>t.id);
  const retained=project.tasks.length-archivedIds.length;
  const counts={archived:archivedIds.length,retained,added:next.tasks.length-retained};
  const maxNumber=project.tasks.reduce((max,t)=>Math.max(max,t.number),0);
  const extra=deps.graph(db,row.scope).tasks.filter(t=>t.extra.length).map(t=>[t.id,t.extra]);
  const content=stable({id,title,reason,at,revision:row.revision,request,project,extra,archivedIds,maxNumber,...counts});
  db.prepare('INSERT INTO studio_notes(scope,id,name,content,digest,kind,at) VALUES(?,?,?,?,?,?,?)')
    .run(row.scope,id,title,content,hash(content),kind,at);
  return counts;
}
// Preserve hand-edited plan changes too. A checkmark or a progress note
// alone is not a replacement plan.
function manual(db,row,p){
  const before=JSON.parse(row.project),next=new Map(p.tasks.map(t=>[t.id,t]));
  if(!before.tasks.some(t=>{
    const other=next.get(t.id);
    return !other||['phase','title','parent','dependency'].some(k=>other[k]!==t[k]);
  }))return;
  snapshot(db,row,p,{id:randomUUID(),title:'项目面板修订',reason:'用户调整任务或阶段，保留修改前的计划。',at:Date.now(),request:''});
}
function build(db,row,items,day){
  const project=JSON.parse(row.project),original=new Map(project.tasks.map(t=>[t.id,t])),keep=new Set();
  let n=project.tasks.reduce((v,t)=>Math.max(v,t.number),highWater(db,row.scope));
  const field=(s,max)=>string(s,max).trim().replace(/[\r\n]+/g,' ');
  ensure(Array.isArray(items)&&items.length,'请提交已确定的完整任务清单，不可清空计划。');
  const tasks=items.map(item=>{
    object(item,['taskId','title','phase','text','due','priority','parent','dependency']);
    let t;
    if(item.taskId!==undefined){
      t=original.get(string(item.taskId,240));
      ensure(t&&!keep.has(t.id),'任务编号已变化或重复，请获取最新任务清单。');
      keep.add(t.id);
    }else{
      t={id:randomUUID(),number:++n,title:field(item.title,120),phase:field(item.phase,80),priority:'P2',start:day,due:'',
        status:'todo',completedOn:'',milestone:false,parent:'',dependency:'',description:'',progressLog:[]};
    }
    if(item.title!==undefined)t.title=field(item.title,120);
    if(item.phase!==undefined)t.phase=field(item.phase,80);
    if(item.text!==undefined)t.description=string(item.text,3000,true).trim();
    if(item.priority!==undefined)t.priority=choice(item.priority,['P1','P2','P3']);
    if(item.due!==undefined)t.due=string(item.due,10,true);
    for(const k of ['parent','dependency'])if(item[k]!==undefined)t[k]=string(item[k],240,true);
    return t;
  });
  const removed=new Set([...original.keys()].filter(id=>!keep.has(id)));
  // Only detach references to archived records. Unknown IDs and cycles are
  // rejected by normalize. The old links are preserved in the snapshot.
  for(const t of tasks)for(const k of ['parent','dependency'])if(removed.has(t[k]))t[k]='';
  for(const r of [...project.requirements,...project.defects])if(removed.has(r.task))r.task='';
  if(removed.size){
    const busy=db.prepare("SELECT task_id FROM crew_jobs WHERE scope=? AND state IN ('running','queued','waiting','stopping','paused') "+
      "UNION SELECT task_id FROM studio_windows WHERE scope=? AND state IN ('running','waiting')").all(row.scope,row.scope);
    if(busy.some(t=>removed.has(t.task_id)))reject(409,'PLAN_IN_USE','仍有在途任务或测试，请保留对应任务编号或在结束后再同步。');
  }
  return H.normalize({...project,tasks},project.id);
}
function replacePlan(store,row,e,day,save,note){
  const {db}=store,key=row.scope,at=Date.now();
  const id=string(e.id,256),title=string(e.title,120).trim().replace(/[\r\n]+/g,' '),reason=string(e.text,1800).trim();
  const base=integer(e.baseRevision,1);
  noCredentials({title,reason,tasks:e.tasks});
  const request=hash(stable([string(e.member,160),base,title,reason,e.tasks]));
  const prior=read(db,key,id,true);
  if(prior){
    ensure(prior.request===request,'同一编号不能用于不同方案。');
    return {revision:prior.revision+1,archived:prior.archived,retained:prior.retained,added:prior.added};
  }
  if(base!==row.revision)reject(409,'PLAN_CHANGED','项目已更新，请重新获取当前版本及完整任务清单后同步。');
  const next=build(db,row,e.tasks,day);
  if(H.checksum(next)===row.digest)return {revision:row.revision,archived:0,retained:next.tasks.length,added:0};
  const counts=snapshot(db,row,next,{id,title,reason,at,request});
  const h=H.current(db,key);
  if(store.network&&!h)reject(409,'WORKSPACE','请先选择服务器工作区内的项目。');
  if(h){
    ensure(h.status==='active'&&H.revision(db,h).digest===row.digest,'请先读取最新托管项目。');
    H.write({store,actor:{owner:row.owner,source:row.source},body:JSON.parse(row.identity)},h,next,
      {reason:'项目秘书同步方案 · '+title,by:'secretary',source:'secretary',drop:counts.archived>0});
  }
  const updated=save(store,row,next,false);
  note(db,key,id,'plan','',e.member,'项目秘书已同步「'+title+'」，归档 '+counts.archived+' 项，沿用 '+counts.retained+' 项，新增 '+counts.added+' 项。'+reason,at);
  return {revision:updated.revision,...counts};
}
module.exports={kind,list,read,archivedTitles,highWater,manual,replacePlan};
