'use strict';
const {randomUUID}=require('node:crypto');
const {hash}=require('./database.cjs');
const {object,string,uuid,integer,choice,ensure,reject}=require('./contracts.cts');
const {stable}=require('../dist/project-access.js');
const {names,scope,scopeOf}=require('./records.cjs');
const {project,role,owner,canLead,requireLead}=require('./actors.cjs');
const {graph,where,invalidate,bindingsOf}=require('./dependencies.cjs');
const {roster}=require('./teams.cjs');
const {safeText,pathName}=require('./workbox.cjs');
const {push}=require('./stream.cjs');
const skills=require('./skill.cjs');
const layers=['global','project','shared','personal','task'];
const categories=['charter','standard','architecture','interface','decision','experiment','issue','release','meeting','handover','skill'];
const sections=['title','content','category','source','tasks','directory','roles','nodes','automatic','experiment','skill'];
const actorId=a=>a.member||'user';
const account=a=>hash(stable([a.owner,a.source]));
const directory=s=>!s||s==='.'?'':pathName(s);
const latest="SELECT k.*,d.revision,d.title,d.content,d.author,d.meta,d.at,d.digest FROM knowledge k JOIN documents d ON d.id=k.id AND d.revision=";
const find=(db,id,rev)=>db.prepare('SELECT * FROM documents WHERE id=? AND revision=?').get(id,rev);
function doc(row){
  if(!row)return null;
  const meta=JSON.parse(row.meta);
  return {id:row.id,revision:row.revision,title:row.title,content:row.content,author:row.author,at:row.at,digest:row.digest,...meta};
}
function describe(db,key,input,layer){
  object(input,sections);
  const {title,content,source}=input;
  string(title,160);string(content,96000);string(source,520);
  const category=choice(input.category,categories);
  const ids=graph(db,key).tasks.map(t=>t.id);
  function set(values,available){
    ensure(Array.isArray(values)&&values.length<=300);
    return [...new Set(values.map(v=>choice(v,available)))];
  }
  const tasks=set(input.tasks??[],ids),dir=directory(input.directory);
  const team=roster(db,key),kinds=team.ids.map(m=>role(db,key,m).kind);
  const roles=set(input.roles??[],kinds),nodes=set(input.nodes??[],team.team.config?.nodes?.map(n=>n.id)||[]);
  if(layer==='task')ensure(tasks.length===1,'任务上下文需要绑定一个已同步的任务。');
  if(layer==='global')ensure(!tasks.length&&!dir&&!nodes.length,'全局条目不得保留项目、目录或节点绑定。');
  if(category==='charter')ensure(layer==='project','目标只能作为项目层条目。');
  if(category==='skill')ensure(['project','global'].includes(layer),'技能应建在项目库或全局库。');
  let experiment=null;
  if(category==='experiment'){
    const x=input.experiment;
    object(x,['parameters','baseline','outcome','failed']);
    experiment={parameters:string(x.parameters,800),baseline:string(x.baseline,300),outcome:string(x.outcome,1200),failed:x.failed};
    ensure(typeof experiment.failed==='boolean');
  }
  const skill=category==='skill'?skills.metadata(input.skill):null;
  const automatic=input.automatic===true;
  const meta={category,source,tasks,directory:dir,roles,nodes,automatic,experiment,skill};
  for(const value of [title,content,source,stable(meta)])safeText(value);
  return {title:title.trim(),content,meta};
}
function mayRead(actor,item,key){
  return (item.scope===key&&(!actor.member||item.layer!=='personal'||item.member===actor.member))||
    (item.layer==='global'&&item.account===account(actor)&&item.active>0);
}
function entry(db,actor,key,id,edit=false){
  const item=db.prepare('SELECT * FROM knowledge WHERE id=?').get(uuid(id));
  if(!item||!mayRead(actor,item,key)||edit&&item.scope!==key)reject(404,'KNOWLEDGE','本项目中没有这份条目或当前身份无权访问。');
  return item;
}
function canDraft(db,actor,key,item){
  if(item.scope!==key)return false;
  if(!actor.member)return true;
  if(item.layer==='personal')return item.member===actor.member;
  return item.layer!=='global'&&(canLead(db,key,actor)||role(db,key,actor.member).kind==='secretary'||
    !!db.prepare('SELECT 1 FROM documents WHERE id=? AND revision=? AND author=?').get(item.id,item.head,actor.member));
}
function canSeeDraft(db,actor,key,item){
  return canDraft(db,actor,key,item)||item.scope===key&&item.layer==='global'&&canLead(db,key,actor)&&
    JSON.parse(find(db,item.id,item.head).meta).category==='skill';
}
function summary(db,actor,key,item,d){
  const full=canSeeDraft(db,actor,key,item);
  const {content,...metadata}=d;
  return {...metadata,layer:item.layer,member:item.member,active:item.active,head:full?item.head:item.active,
    epoch:full?item.epoch:null,home:item.scope===key,bytes:Buffer.byteLength(content),editable:canDraft(db,actor,key,item)};
}
function trace(db,item,rev,action,actor,detail={}){
  const now=Date.now();
  db.prepare('INSERT INTO knowledge_log(id,revision,action,author,detail,at) VALUES(?,?,?,?,?,?)')
    .run(item.id,rev,action,actorId(actor),stable(detail),now);
  // Member-only and draft text never appears on the project activity bus.
  if(item.layer!=='personal')push(db,item.scope,'knowledge',item.id,{action,revision:rev});
}
function unchanged(item,epoch){
  if(item.epoch!==integer(epoch))reject(409,'DOCUMENT_UPDATED','条目或审批状态已更新，请重新比对。');
}
function add(db,actor,key,body,restoring=false){
  let item,data;
  const id=body.id?uuid(body.id):randomUUID();
  if(body.id){
    item=entry(db,actor,key,id,true);
    unchanged(item,body.expected);
    if(!canDraft(db,actor,key,item))reject(403,'AUTHOR','请将修订建议交给秘书或原作者。');
    if(restoring){
      const prev=doc(find(db,id,integer(body.revision,1)));
      ensure(prev);
      data=Object.fromEntries(sections.map(k=>[k,prev[k]]));
    }
  }else{
    const layer=choice(body.layer,layers);
    if(layer==='global')owner(actor);
    const member=layer==='personal'?choice(body.member,roster(db,key).ids):'';
    if(actor.member&&member&&member!==actor.member)reject(403,'MEMBER','只能写入自己的个人记忆。');
    item={id,scope:key,account:account(actor),layer,member,head:0,active:0,epoch:0};
  }
  const {title,content,meta}=describe(db,key,data||body.doc,item.layer);
  if(item.head){
    const prev=doc(find(db,item.id,item.head));
    ensure(prev.category===meta.category,'条目类别不可改变，请新建独立条目。');
    const link=db.prepare('SELECT directory FROM knowledge_sync WHERE scope=? AND id=?').get(key,id);
    if(link)ensure(link.directory===meta.directory,'已同步的规则目录不可改变。');
  }
  const now=Date.now(),next=item.head+1,digest=hash(stable({title,content,meta}));
  if(!item.head)db.prepare('INSERT INTO knowledge(id,scope,account,layer,member,head,epoch,updated_at) VALUES(?,?,?,?,?,?,1,?)')
    .run(id,key,item.account,item.layer,item.member,next,now);
  else db.prepare('UPDATE knowledge SET head=?,epoch=epoch+1,updated_at=? WHERE id=?').run(next,now,id);
  db.prepare('INSERT INTO documents(id,revision,author,title,content,meta,digest,at) VALUES(?,?,?,?,?,?,?,?)')
    .run(id,next,actorId(actor),title,content,stable(meta),digest,now);
  trace(db,item,next,restoring?'restore':'draft',actor,restoring?{from:body.revision}:{});
  return {id,revision:next,epoch:item.epoch+1,active:item.active,digest};
}
function list(db,actor,key,fields){
  const term=string(fields.q||'',140,true).trim(),args=[key,account(actor)];
  let filter=' WHERE (k.scope=? OR (k.layer=\'global\' AND k.account=? AND k.active>0))';
  if(actor.member){filter+=" AND (k.layer<>'personal' OR k.member=?)";args.push(actor.member);}
  if(term){
    if([...term].length>=3){
      filter+=' AND d.seq IN (SELECT rowid FROM document_search WHERE document_search MATCH ?)';
      args.push('"'+term.replaceAll('"','""')+'"');
    }else{
      filter+=' AND (instr(lower(d.title),lower(?)) OR instr(lower(d.content),lower(?)))';args.push(term,term);
    }
  }
  // Even authors must be able to locate the published revision while a different draft is pending.
  const rows=db.prepare(latest+'k.head'+filter+' UNION ALL '+latest+'k.active'+filter+
    ' AND k.head<>k.active ORDER BY updated_at DESC').all(...args,...args);
  const visible=[],seen=new Set();
  for(const row of rows){
    if(seen.has(row.id)||row.revision!==row.active&&!canSeeDraft(db,actor,key,row))continue;
    const x=doc(row);
    if(fields.category&&x.category!==fields.category||fields.layer&&row.layer!==fields.layer)continue;
    visible.push(summary(db,actor,key,row,x));seen.add(row.id);
  }
  const start=integer(Number(fields.offset||0));
  return {items:visible.slice(start,start+80),total:visible.length,offset:start,layers,categories,search:[...term].length>=3?'fts5':'literal'};
}
function inspect(db,actor,key,fields){
  const k=entry(db,actor,key,fields.id),all=canSeeDraft(db,actor,key,k);
  if(!all&&!k.active)reject(404,'KNOWLEDGE','本项目中没有这份条目或当前身份无权访问。');
  const rev=integer(Number(fields.revision||(all?k.head:k.active)),1);
  if(!all&&rev!==k.active)reject(404,'KNOWLEDGE','该版本尚未获准公开。');
  const current=doc(find(db,k.id,rev));ensure(current);
  const history=all?db.prepare('SELECT revision,at,author,title,digest FROM documents WHERE id=? ORDER BY revision DESC').all(k.id):[];
  const events=all?db.prepare('SELECT seq,revision,action,author,at,detail FROM knowledge_log WHERE id=? ORDER BY seq DESC').all(k.id).map(x=>({...x,detail:JSON.parse(x.detail)})):[];
  const sync=all?db.prepare('SELECT directory,revision,direction,file_digest AS fileDigest,at FROM knowledge_sync WHERE scope=? AND id=?').get(key,k.id):null;
  return {...summary(db,actor,key,k,current),content:current.content,history,events,sync};
}
function published(db,actor,key){
  return db.prepare(latest+"k.active WHERE k.scope=? OR (k.layer='global' AND k.account=?) ORDER BY k.updated_at DESC,k.id")
    .all(key,account(actor)).map(row=>({...doc(row),layer:row.layer,member:row.member}));
}

function invalidateSources(db,actor,key,fields,k,before,after){
  const groups=new Map();
  const group=(key,x)=>{
    if(!groups.has(key))groups.set(key,{x,roots:new Set()});
    return groups.get(key);
  };
  const previous=db.prepare(`SELECT DISTINCT b.instance,b.generation,b.project_id,b.task_id FROM input_documents u
    JOIN runs r ON r.id=u.run_id JOIN bindings b ON b.id=r.binding_id
    WHERE u.id=? AND u.revision=? AND b.owner=? AND b.source=? AND b.retired_at IS NULL`).all(k.id,k.active,actor.owner,actor.source);
  for(const b of previous){
    const x=scopeOf(b);group(scope(actor,x),x).roots.add(b.task_id);
  }
  // A newly adopted or broadened public contract also applies to pre-memory runs.
  if(after&&k.layer!=='global'&&k.layer!=='personal'&&['charter','standard','architecture','interface','decision'].includes(after.category)){
    const target=group(key,fields),rows=db.prepare(`SELECT b.task_id,coalesce(s.member,t.member) AS member,e.plan FROM runs r
      JOIN bindings b ON b.id=r.binding_id LEFT JOIN simulation s ON s.run_id=r.id
      LEFT JOIN team_assignments t ON t.run_id=r.id LEFT JOIN local_executions e ON e.run_id=r.id`+where+' AND b.retired_at IS NULL')
      .all(...bindingsOf(actor,fields));
    for(const r of rows){
      const plan=r.plan?JSON.parse(r.plan):{};
      const info={member:r.member,task:r.task_id,files:(plan.files||[]).map(f=>f.name),node:plan.node};
      if(require('./context.cjs').matches(db,key,after,info))target.roots.add(r.task_id);
    }
    if(!after.directory&&!after.roles.length&&!after.nodes.length){
      for(const t of graph(db,key).tasks)if(!after.tasks.length||after.tasks.includes(t.id))target.roots.add(t.id);
    }
  }
  let affected=[],other=0;
  for(const [id,{x,roots}] of groups){
    if(!roots.size)continue;
    const result=invalidate(db,id,actor,x,roots,k.id,'依据的规范、技能或记忆已修订或停用，请按当前资料复核。');
    if(id===key)affected=result;
    else{other+=result.length;push(db,id,'knowledge',k.id,{action:'recheck'});}
  }
  return {affected,other};
}
function decide(req,key,action){
  const {body,actor,store:{db}}=req;
  object(body,[...names,'id','expected','reason','confirmGlobal','sample']);
  const k=entry(db,actor,key,body.id,true);unchanged(k,body.expected);
  const d=doc(find(db,k.id,k.head)),skill=d.category==='skill';
  if(action==='test'){
    ensure(skill);
    if(!canSeeDraft(db,actor,key,k))reject(403,'DRAFT','尚未分配该技能。');
    const result=skills.trial(d,body.sample);
    trace(db,k,k.head,'trial',actor,{passed:result.passed,issues:result.issues,...result.evidence});
    return result;
  }
  const reason=safeText(string(body.reason,1200)),by=actorId(actor);
  const last=kind=>db.prepare('SELECT * FROM knowledge_log WHERE id=? AND revision=? AND action=? ORDER BY seq DESC LIMIT 1').get(k.id,k.head,kind);
  if(action==='endorse'){
    ensure(skill);requireLead(db,key,actor);
    if(!actor.member||actor.member===d.author)reject(403,'LEAD_SIGN','技能需要非作者的现任总设计师席位审核。');
    const trial=last('trial');
    if(!trial||!JSON.parse(trial.detail).passed)reject(409,'TEST_SKILL','请先通过当前版本的受限测试。');
    trace(db,k,k.head,'endorse',actor,{reason,trial:trial.seq,team:roster(db,key).team.revision});
    db.prepare('UPDATE knowledge SET epoch=epoch+1 WHERE id=?').run(k.id);
    return {id:k.id,epoch:k.epoch+1,revision:k.head};
  }
  if(k.layer==='global'||d.category==='charter')owner(actor);
  else if(k.layer==='personal'){
    if(actor.member&&actor.member!==k.member)reject(403,'MEMBER','个人记忆不能代签。');
  }else requireLead(db,key,actor);
  if(action==='approve'){
    if(k.layer==='global')ensure(body.confirmGlobal===true,'请先人工去除私有内容，再确认全局复用。');
    if(k.layer!=='personal'&&actor.member&&by===d.author)reject(403,'INDEPENDENT','提交人不能审批自己的团队草案。');
    if(skill){
      const review=last('endorse'),trial=last('trial'),team=roster(db,key);
      if(!review||!trial||!JSON.parse(trial.detail).passed||JSON.parse(review.detail).trial!==trial.seq||
        JSON.parse(review.detail).team!==team.team.revision||review.author!==team.lead||!canLead(db,key,{member:review.author}))
        reject(409,'REVIEW_SKILL','当前技能版本需通过受限测试并经现任总设计师审核。');
    }
    ensure(k.head!==k.active,'这一版本已经生效。');
    if(k.layer==='personal')choice(k.member,roster(db,key).ids);
  }else ensure(k.active>0,'该条目尚未生效。');
  const next=action==='approve'?k.head:0;
  const {affected,other}=invalidateSources(db,actor,key,body,k,doc(find(db,k.id,k.active)),next?d:null);
  db.prepare('UPDATE knowledge SET active=?,epoch=epoch+1,updated_at=? WHERE id=?').run(next,Date.now(),k.id);
  trace(db,k,next||k.active,action,actor,{reason,previous:k.active,global:k.layer==='global',affected,other});
  return {id:k.id,epoch:k.epoch+1,active:next,affected,other};
}
function knowledge(req,path){
  const {fields,key}=project(req),{actor,store,method}=req;
  if(path.startsWith('/handover'))return require('./checkpoints.cjs').route(req,key,path,fields);
  if(path.startsWith('/context'))return require('./context.cjs').route(req,key,path,fields);
  if(path==='/knowledge'&&method==='GET')
    return fields.id?inspect(store.db,actor,key,fields):list(store.db,actor,key,fields);
  if(method==='POST')return store.write(()=>{
    if(path==='/knowledge'){
      object(fields,[...names,'id','expected','layer','member','doc']);
      return add(store.db,actor,key,fields);
    }
    if(path==='/knowledge/restore'){
      object(fields,[...names,'id','expected','revision']);
      return add(store.db,actor,key,fields,true);
    }
    if(path==='/knowledge/sync')return require('./sync-rules.cjs').sync(req,key);
    const op=path.match(/^\/knowledge\/(approve|disable|test|endorse)$/);
    if(op)return decide(req,key,op[1]);
    reject(404,'KNOWLEDGE','找不到该知识操作。');
  });
  reject(404,'KNOWLEDGE','找不到该知识操作。');
}
module.exports={knowledge,published,entry,unchanged,directory,inspect,add,trace,sections,doc,find,describe};
