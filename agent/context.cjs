'use strict';
const {hash}=require('./database.cjs');
const {object,ensure,choice,string,uuid,integer,reject}=require('./contracts.cts');
const {names}=require('./records.cjs');
const {graph,bindingsOf,where}=require('./dependencies.cjs');
const {owner,role}=require('./actors.cjs');
const {roster}=require('./teams.cjs');
const {published}=require('./knowledge.cjs');
const {safeText,pathName}=require('./workbox.cjs');
const skills=require('./skill.cjs');
const handover=require('./checkpoints.cjs');
const {stable}=require('../dist/project-access.js');
const {push}=require('./stream.cjs');

const defaults=()=>({mode:'auto',limit:16384,include:[],exclude:[],reason:'',retryOn:[],checkpoint:null});
function settings(db,key,task){
  const row=db.prepare('SELECT * FROM input_settings WHERE scope=? AND task=?').get(key,task);
  return row?{version:row.version,config:JSON.parse(row.config),at:row.at}:{version:0,config:defaults()};
}
function matches(db,key,d,info){
  if(d.layer==='personal'&&d.member!==info.member||d.tasks.length&&!d.tasks.includes(info.task))return false;
  if(d.nodes.length&&!d.nodes.includes(info.node))return false;
  if(d.roles.length){
    const team=roster(db,key);
    if(!team.ids.includes(info.member)||!d.roles.includes(role(db,key,info.member).kind))return false;
  }
  if(d.directory&&!(info.files||[]).some(f=>f.startsWith(d.directory+'/')))return false;
  return true;
}
function catalog(db,actor,key,task){
  return published(db,actor,key).filter(d=>!d.tasks.length||d.tasks.includes(task));
}
const ref=d=>({id:d.id,revision:d.revision});
const metadata=d=>({...ref(d),title:d.title,layer:d.layer,category:d.category,member:d.member,directory:d.directory,
  roles:d.roles,nodes:d.nodes,source:d.source,digest:d.digest,automatic:d.automatic,bytes:Buffer.byteLength(d.content),experiment:d.experiment,skill:d.skill});
function validate(req,key,task,body){
  const {actor,store:{db}}=req;
  const x=body.config;
  object(x,['mode','limit','include','exclude','reason','checkpoint']);
  const mode=choice(x.mode,['manual','auto']),limit=integer(x.limit,256,98000);
  const available=catalog(db,actor,key,task),by=new Map(available.map(d=>[d.id,d]));
  const include=x.include||[],exclude=x.exclude||[];
  ensure(Array.isArray(include)&&Array.isArray(exclude)&&include.length<=120&&exclude.length<=300);
  for(const pick of include){
    object(pick,['id','revision']);
    if(by.get(uuid(pick.id))?.revision!==integer(pick.revision,1))reject(409,'DOCUMENT_UPDATED','所选材料已改变或超出范围。');
  }
  for(const id of exclude)ensure(by.has(uuid(id)));
  ensure(new Set([...include.map(d=>d.id),...exclude]).size===include.length+exclude.length,'选择的材料重复。');
  const reason=safeText(string(x.reason||'',1400,true)).trim();
  const retryOn=reason?available.filter(d=>d.experiment?.failed).map(ref):[];
  let checkpoint=null;
  if(x.checkpoint){
    object(x.checkpoint,['id','digest']);
    const report=handover.verify(req,key,x.checkpoint.id);
    if(!report.verified||report.task!==task||report.digest!==x.checkpoint.digest)
      reject(409,'RECHECK_HANDOVER','请先核对检查点来源与现场。',{issues:report.issues});
    checkpoint={id:report.id,digest:report.digest};
  }
  return {mode,limit,include,exclude,reason,retryOn,checkpoint};
}
function roleNote(db,key,member){
  const m=role(db,key,member);
  return {member,kind:m.kind,role:m.role||m.kind,description:m.description||'',persona:m.persona||''};
}
function assemble(req,key,info,options={}){
  const {store:{db},actor}=req,task=info.task||'';
  const {config,version}=options.setting||settings(db,key,task);
  const x=task&&settings(db,key,'').config.mode==='manual'?{...config,mode:'manual'}:config;
  const available=catalog(db,actor,key,task),fixed=new Map(x.include.map(d=>[d.id,d.revision]));
  const manifest=[],omitted=[],documents=[],warnings=[],blocks=[];
  const note=(d,reason)=>omitted.push({...ref(d),title:d.title,reason});
  const priority=d=>fixed.has(d.id)?0:['charter','standard','interface','architecture','decision'].includes(d.category)?1:d.experiment?.failed?2:3;
  const roleData=roleNote(db,key,info.member);
  const history=!options.discussion&&x.checkpoint?handover.resume(req,key,info,x.checkpoint):null;
  let bytes=history?Buffer.byteLength(stable(history)):0;
  if(bytes>x.limit)blocks.push('交接记录超过预算，请增大上限或另选摘要。');
  if(x.include.some(v=>!available.some(d=>d.id===v.id&&d.revision===v.revision)))
    blocks.push('固定版本已更新、停用或移出作用域，需要重新确认所选材料。');
  for(const d of available.sort((a,b)=>priority(a)-priority(b)||a.id.localeCompare(b.id))){
    const chosen=fixed.has(d.id);
    if(d.layer==='personal'&&d.member!==info.member)continue;
    if(!matches(db,key,d,info)){
      note(d,'不适用于当前任务、目录、节点或职责');continue;
    }
    // Private notes may be used by the designated executor only. Never in group discussions.
    if(d.layer==='personal'&&(!chosen||options.discussion)){
      note(d,'个人资料须指定成员单独选择');continue;
    }
    if(d.skill&&!skills.usable(d,info.executor,info.model)){
      if(chosen)blocks.push('技能「'+d.title+'」与本次执行器或模型不相容。');
      note(d,'执行条件不匹配');continue;
    }
    const relevant=chosen||x.mode==='auto'&&d.automatic&&!x.exclude.includes(d.id);
    if(!relevant){note(d,x.mode==='manual'?'手工模式未选中':'未启用自动选择');continue;}
    if(d.experiment?.failed&&!options.discussion){
      warnings.push({...ref(d),title:d.title,...d.experiment});
      if(!x.reason||!x.retryOn.some(r=>r.id===d.id&&r.revision===d.revision))blocks.push('存在相似的失败实验「'+d.title+'」，请记录此次重试的差异。');
    }
    const text=d.skill?skills.expand(d,{task:info.title,input:info.description||info.title,goal:info.goal,
      acceptance:(info.acceptance||[]).map(a=>a.check).join('\n')}):d.content;
    const part={...ref(d),category:d.category,source:d.source,title:d.title,directory:d.directory,content:text};
    if(d.experiment)part.experiment=d.experiment;
    const size=Buffer.byteLength(stable(part));
    if(bytes+size>x.limit){
      note(d,'长度超限，整条未加载');
      if(chosen||priority(d)<=2)blocks.push('「'+d.title+'」超出长度上限，请调整选择或预算。');
      continue;
    }
    documents.push(part);bytes+=size;
    manifest.push({...metadata(d),bytes:size,selected:chosen?'manual':'auto',rendered:hash(text)});
  }
  const retry=warnings.length?x.reason:'';
  const material={role:roleData,documents,...history?{handover:history}:{},...retry?{retry}:{}};
  if(blocks.length&&!options.preview)reject(409,'CONTEXT_REQUIRED',blocks[0],{blocks,warnings});
  const digest=hash(stable(material));
  return {version,mode:x.mode,limit:x.limit,bytes,manifest,omitted,warnings,blocks,retry,digest,material};
}
function bind(req,b,snap,info){
  const body=JSON.parse(snap.input);
  const memory=assemble(req,snap.cooperation.key,{...info,task:b.task_id,title:body.context.task.title,
    description:body.context.task.description,goal:body.goal,acceptance:body.acceptance});
  snap.cooperation.memory=memory;
  return memory;
}
function record(db,id,memory){
  if(!memory)return;
  const ins=db.prepare('INSERT INTO input_documents VALUES(?,?,?)');
  for(const d of memory.manifest)ins.run(id,d.id,d.revision);
}
function report(memory){
  const {material,...metadata}=memory;
  return metadata;
}
function route(req,key,path,f){
  const {actor,store,method}=req,{db}=store;
  owner(actor);
  const task=string(f.task??'',240,true);
  const g=graph(db,key),t=g.tasks.find(x=>x.id===task);
  if(task&&!t&&!db.prepare('SELECT 1 FROM bindings b'+where+' AND b.task_id=? AND b.retired_at IS NULL').get(...bindingsOf(actor,f),task))
    reject(409,'TASK','请先同步任务或确认本项目的任务绑定。');
  const old=settings(db,key,task);
  if(method==='GET'&&path==='/context')return {...old,task,manual:settings(db,key,'').config.mode==='manual',items:catalog(db,actor,key,task).map(metadata)};
  if(method==='POST'&&path==='/context/preview'){
    object(f,[...names,'task','member','executor','model','files','node','config']);
    const info={task,title:t?.title||task,member:choice(f.member,roster(db,key).ids),executor:choice(f.executor||'mock',['mock','codex','opencode']),
      model:string(f.model||'',200,true),files:(f.files||[]),node:string(f.node||'',240,true),simulated:true};
    ensure(Array.isArray(info.files)&&info.files.length<=48);info.files.forEach(pathName);
    const setting=f.config?{config:validate(req,key,task,f),version:old.version+1}:old;
    return assemble(req,key,info,{preview:true,setting});
  }
  if(method==='POST'&&path==='/context'){
    object(f,[...names,'task','config','expected']);
    return store.write(()=>{
      if(old.version!==integer(f.expected))reject(409,'CONTEXT_UPDATED','选择已由另一窗口更新。');
      const config=validate(req,key,task,f),version=old.version+1;
      db.prepare(`INSERT INTO input_settings(scope,task,version,config,at) VALUES(?,?,?,?,?)
        ON CONFLICT(scope,task) DO UPDATE SET version=excluded.version,config=excluded.config,at=excluded.at`)
        .run(key,task,version,stable(config),Date.now());
      push(db,key,'context',task,{version});return {config,version};
    });
  }
  reject(404,'CONTEXT','没有此上下文操作。');
}
module.exports={route,settings,assemble,bind,matches,record,report};
