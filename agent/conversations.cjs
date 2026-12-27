'use strict';
const {randomUUID}=require('node:crypto');
const {object,choice,uuid,integer,ensure,string,noCredentials,reject}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {names,page}=require('./records.cjs');
const {owner,requireLead,project}=require('./actors.cjs');
const {roster,fixedMembers}=require('./teams.cjs');
const {graph,addDirective,invalidate}=require('./dependencies.cjs');
const {push}=require('./stream.cjs');
const {stable}=require('../dist/project-access.js');
const {safeText,pathName,inspect}=require('./workbox.cjs');
const arr=(value,max=20)=>{
  ensure(Array.isArray(value)&&value.length<=max&&new Set(value).size===value.length);
  for(const v of value)string(v);
  return value;
};
function topic(row){return {id:row.id,kind:row.kind,label:row.label,audience:JSON.parse(row.audience),archived:row.archived_at,at:row.created_at};}
function room(db,key,id,actor,write=false){
  const {ids,lead}=roster(db,key);
  const title=id==='team'?'项目群':id===lead?'总设计师':'专属对话';
  const data=db.prepare('SELECT * FROM conversation_topics WHERE id=? AND scope=?').get(string(id),key);
  if(!data)choice(id,[...ids,'team']);
  const result=data?topic(data):{id,label:title,kind:id==='team'?'group':'direct',audience:id==='team'?ids:[id]};
  if(actor.member&&!result.audience.includes(actor.member))reject(403,'PRIVATE','此会话仅对参与人开放。');
  if(write&&result.archived)reject(409,'ARCHIVED','请先恢复该主题会话。');
  if(write&&result.audience.some(m=>!ids.includes(m)))reject(409,'RETIRED_MEMBER','成员已归档，请新建会话。');
  return result;
}
function topics(req,key){
  const {body,actor,store}=req,{db}=store;
  if(req.method==='GET')return {items:db.prepare('SELECT * FROM conversation_topics WHERE scope=? ORDER BY rowid DESC')
    .all(key).map(topic).filter(x=>!actor.member||x.audience.includes(actor.member))};
  return store.write(()=>{
    if(body.action){
      owner(actor);object(body,[...names,'id','action']);
      const id=uuid(body.id),action=choice(body.action,['archive','restore']);
      ensure(db.prepare('UPDATE conversation_topics SET archived_at=? WHERE id=? AND scope=?')
        .run(action==='archive'?Date.now():null,id,key).changes===1);
      push(db,key,'topic',id,{action});return room(db,key,id,actor);
    }
    object(body,[...names,'label','kind','audience']);
    const audience=arr(body.audience,64),kind=choice(body.kind,['topic','group','discussion','pair']),id=randomUUID();
    const ids=roster(db,key).ids;
    ensure(audience.length>0&&audience.every(i=>ids.includes(i)),'成员无效。');
    ensure(kind==='topic'?audience.length===1:kind==='pair'?audience.length===2:audience.length>=2,'会话成员数不合要求。');
    if(actor.member)ensure(audience.includes(actor.member));
    const label=safeText(string(body.label,100).trim());
    db.prepare('INSERT INTO conversation_topics(id,scope,label,kind,audience,created_at) VALUES(?,?,?,?,?,?)')
      .run(id,key,label,kind,stable(audience),Date.now());
    push(db,key,'topic',id,{kind});return room(db,key,id,actor);
  });
}
function describe(f){
  return {id:f.id,name:f.name,mime:f.mime,size:f.size,digest:f.digest,channel:f.channel};
}
function attachment(req,key,fields){
  const {actor,store,body}=req,{db}=store;
  if(req.method==='GET'){
    const file=db.prepare('SELECT * FROM attachments WHERE scope=? AND id=?').get(key,uuid(fields.id));
    if(!file)reject(404,'FILE','附件不存在。');
    room(db,key,file.channel,actor);
    const bytes=Buffer.from(file.payload);
    if(hash(bytes)!==file.digest)reject(409,'FILE_CHANGED','附件校验未通过。');
    return {...describe(file),data:bytes.toString('base64')};
  }
  object(body,[...names,'channel','name','mime','data','confirmed']);
  const channel=room(db,key,body.channel,actor,true).id;
  const name=pathName(body.name),mime=choice(body.mime,['image/png','image/jpeg','text/plain','text/markdown','application/json','text/csv']);
  ensure(body.confirmed===true&&!name.includes('/')&&/\.(png|jpe?g|txt|md|json|csv)$/i.test(name),'请确认附件接收范围或更换扩展名。');
  const bytes=Buffer.from(string(body.data,360000),'base64');
  ensure(bytes.length>0&&bytes.length<=262144&&bytes.toString('base64')===body.data,'单个附件最多 256 KiB。');
  if(mime==='image/png')ensure(/\.png$/i.test(name)&&bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&bytes.length>33&&
    bytes.readUInt32BE(16)*bytes.readUInt32BE(20)<=16777216,'请使用有效的 PNG。');
  else if(mime==='image/jpeg')ensure(/\.jpe?g$/i.test(name)&&bytes.subarray(0,3).toString('hex')==='ffd8ff'&&bytes.subarray(-2).toString('hex')==='ffd9','请使用有效的 JPEG。');
  else{
    ensure(/\.(txt|md|json|csv)$/i.test(name));let text;
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{reject(400,'UTF8','附件需使用 UTF-8 文本。');}
    safeText(text);
  }
  const file={name,mime,id:randomUUID(),size:bytes.length,digest:hash(bytes),channel};
  return store.write(()=>{
    db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?,?,?,?,?)').run(file.id,key,channel,name,mime,bytes.length,file.digest,bytes,Date.now());
    return file;
  });
}
function authorizedFiles(req,key,names){
  if(!names.length)return [];
  owner(req.actor);
  const p=req.local.policy,cfg=p.policy(key);p.grant(key,cfg);
  for(const name of names)if(!cfg.files.includes(pathName(name)))reject(403,'FILE_DENIED','文件未在当前授权清单内。');
  return inspect(cfg.root,names).manifest;
}
const selectMessages=`SELECT m.seq,m.id,m.channel,m.speaker,m.body AS text,m.task_id AS taskId,m.impact,m.created_at AS at,
  l.ref,l.mentions,l.attachments,l.files,l.purpose,l.revision,l.visibility
  FROM messages m LEFT JOIN message_links l ON l.message_id=m.id WHERE m.scope=? `;
function view(db,key,r,reader){
  const result={...r,mentions:JSON.parse(r.mentions||'[]'),files:JSON.parse(r.files||'[]'),attachments:[]};
  const copied=reader&&r.channel!==reader;
  if(copied){result.files=[];result.ref=null;result.mentions=[];}
  else for(const id of JSON.parse(r.attachments||'[]')){
    const f=db.prepare('SELECT id,name,mime,size,digest,channel FROM attachments WHERE scope=? AND id=? AND channel=?').get(key,id,r.channel);
    if(f)result.attachments.push(describe(f));
  }
  if(result.ref){
    const original=db.prepare('SELECT channel,speaker,body FROM messages WHERE scope=? AND id=?').get(key,result.ref);
    if(original&&original.channel===r.channel)result.quote={id:r.ref,speaker:original.speaker,text:original.body.slice(0,280)};
  }
  return result;
}
function send(req,key,override={}){
  const {body,actor,store}=req,db=store.db;
  object(body,[...names,'id','channel','text','taskId','impact','ref','mentions','attachments','files','purpose']);
  const to=room(db,key,body.channel,actor,true);
  const id=uuid(body.id),text=safeText(string(body.text,4000).trim()),taskId=string(body.taskId,240,true);
  const mentions=arr(body.mentions||[],64),attachments=arr(body.attachments||[],6),files=arr(body.files||[],6);
  const purpose=override.purpose||choice(body.purpose||'chat',['chat','proposal','delegate']);
  const speaker=override.member||actor.member||'user',impact=body.impact===true;
  ensure(typeof body.impact==='boolean'&&mentions.every(i=>i==='all'||to.audience.includes(i)),'点名范围超出会话成员。');
  if(impact){owner(actor);ensure(purpose==='chat'&&taskId,'追加指令需要明确的任务。');}
  if(purpose==='delegate'){requireLead(db,key,actor);ensure(actor.member&&taskId,'请使用总设计师席位委派。');}
  if(purpose==='proposal')ensure(taskId);
  if(body.ref){
    const quoted=db.prepare('SELECT 1 FROM messages WHERE scope=? AND channel=? AND id=?').get(key,to.id,uuid(body.ref));
    if(!quoted)reject(403,'QUOTE','不能跨会话直接引用未确认的私聊。');
  }
  for(const ref of attachments)if(!db.prepare('SELECT 1 FROM attachments WHERE scope=? AND channel=? AND id=?').get(key,to.id,uuid(ref)))
    reject(403,'ATTACHMENT','附件不属于此会话。');
  const existing=db.prepare(selectMessages+' AND m.id=?').get(key,id);
  if(existing){
    if(existing.speaker!==speaker||existing.text!==text||existing.channel!==to.id||existing.taskId!==taskId||!!existing.impact!==(impact||purpose==='delegate'||purpose==='proposal')||
      existing.ref!==(body.ref||null)||stable(mentions)!==(existing.mentions||'[]')||stable(attachments)!==(existing.attachments||'[]')||
      stable([...files].sort())!==stable(JSON.parse(existing.files||'[]').map(x=>x.name).sort())||(existing.purpose||'chat')!==purpose)
      reject(409,'DUPLICATE','同一消息编号已对应其他内容。');
    return {id,seq:existing.seq};
  }
  if(db.prepare('SELECT 1 FROM messages WHERE id=?').get(id))reject(409,'DUPLICATE','消息编号已被占用。');
  const manifest=authorizedFiles(req,key,files);
  let revision=null;
  if(impact||purpose==='proposal'||purpose==='delegate'){
    const kind=impact?'user':purpose;
    revision=addDirective(db,key,actor,body,{taskId,kind,from:speaker,source:id,text,status:kind==='user'?'pending':'proposed'}).revision;
  }
  const result=db.prepare('INSERT INTO messages(id,scope,channel,speaker,body,task_id,impact,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(id,key,to.id,speaker,text,taskId,Number(impact||purpose==='delegate'||purpose==='proposal'),Date.now());
  db.prepare('INSERT INTO message_links VALUES(?,?,?,?,?,?,?,?)').run(id,body.ref||null,stable(mentions),stable(attachments),
    stable(manifest),purpose,revision,to.kind);
  push(db,key,'message',id,{seq:result.lastInsertRowid,channel:to.id,revision});
  return {id,seq:result.lastInsertRowid};
}
// Before V3, a direct channel was just the fixed role id and there was no
// message_links row. A V3+ member must also belong to this project's identity
// ledger. Never include another room, copied impact or linked material here.
const directArchiveFrom=(
  " FROM messages m LEFT JOIN message_links l ON l.message_id=m.id WHERE m.scope=? AND m.channel<>'team'"+
  " AND (m.speaker='user' OR m.speaker=m.channel) AND (l.message_id IS NULL OR l.visibility='direct')"+
  ' AND NOT EXISTS(SELECT 1 FROM conversation_topics t WHERE t.scope=m.scope AND t.id=m.channel)'
);
function archivedDirect(req,key,fields){
  owner(req.actor);
  if(req.method!=='GET')reject(405,'READ_ONLY','历史私聊仅供查阅。');
  object(fields,[...names,'archive','channel','after','limit']);
  choice(fields.archive,['direct']);
  const db=req.store.db,live=new Set(roster(db,key).ids);
  const known=db.prepare('SELECT 1 FROM team_identities WHERE scope=? AND id=?');
  const retired=id=>!live.has(id)&&(fixedMembers.includes(id)||!!known.get(key,id));
  if(fields.channel!==undefined){
    const id=string(fields.channel),{limit,after}=page(req.url.searchParams);
    if(!retired(id))reject(404,'ARCHIVE','未找到已归档的成员私聊。');
    const rows=db.prepare('SELECT m.seq,m.id,m.speaker,m.body AS text,m.task_id AS taskId,m.created_at AS at'+
      directArchiveFrom+' AND m.channel=? AND m.seq>? ORDER BY m.seq LIMIT ?').all(key,id,after,limit+1);
    const items=rows.slice(0,limit);
    return {items,after:items.at(-1)?.seq??after,more:rows.length>limit};
  }
  const items=db.prepare('SELECT m.channel AS id,count(*) AS count,max(m.created_at) AS at'+directArchiveFrom+
    ' GROUP BY m.channel ORDER BY max(m.seq) DESC').all(key).filter(r=>retired(r.id));
  const pending=new Map(items.map(r=>[r.id,r]));
  for(const [i,id] of fixedMembers.entries()){
    if(!pending.has(id))continue;
    const kind=['director','architect','engineer','tester','auditor','secretary','researcher'][i];
    const [role,,name]=require('../dist/agent-roster.js').roles[kind];
    Object.assign(pending.get(id),{name,role});pending.delete(id);
  }
  if(pending.size){
    const history=db.prepare('SELECT payload,digest FROM team_versions WHERE scope=? ORDER BY revision DESC');
    for(const v of history.iterate(key)){
      if(hash(v.payload)!==v.digest)reject(409,'TEAM_CORRUPT','历史团队校验失败，请核对备份。');
      for(const m of JSON.parse(v.payload).members||[]){
        if(!pending.has(m.id))continue;
        Object.assign(pending.get(m.id),{name:m.name,role:m.role});pending.delete(m.id);
      }
      if(!pending.size)break;
    }
  }
  return {items:items.filter(r=>!pending.has(r.id))};
}
function messages(req){
  const {actor,store,url}=req,db=store.db;
  const {fields,key}=project(req);
  if(url?.searchParams?.has('archive')||fields.archive!==undefined)return archivedDirect(req,key,fields);
  if(req.method==='POST')return store.write(()=>send(req,key));
  const channel=room(db,key,fields.channel,actor).id,{after,limit}=page(url.searchParams);
  const lead=roster(db,key).lead;
  const rows=db.prepare(selectMessages+' AND (m.channel=? OR (?=1 AND m.impact=1)) AND m.seq>? ORDER BY m.seq LIMIT ?')
    .all(key,channel,Number(channel===lead),after,limit+1);
  return {items:rows.slice(0,limit).map(row=>view(db,key,row,channel)),after:rows.slice(0,limit).at(-1)?.seq??after,more:rows.length>limit};
}
function resolve(req,key){
  const {body,store,actor}=req,{db}=store;
  requireLead(db,key,actor);object(body,[...names,'id','revision','action','reason']);
  const reason=safeText(string(body.reason,2000).trim()),action=choice(body.action,['accept','dismiss']);
  return store.write(()=>{
    const d=db.prepare('SELECT * FROM task_directives WHERE scope=? AND id=?').get(key,uuid(body.id));
    if(!d||d.revision!==integer(body.revision,1)||!['pending','proposed'].includes(d.status))
      reject(409,'STALE_DIRECTIVE','要求已处理或版本不同，请重新核对。');
    if(actor.member&&d.kind==='user'&&action==='dismiss')reject(403,'USER_FIRST','用户有效指令只能由用户撤销。');
    if(d.kind!=='user'&&action==='accept'&&db.prepare("SELECT 1 FROM task_directives WHERE scope=? AND task_id=? AND kind='user' AND status IN ('pending','active')").get(key,d.task_id))
      reject(409,'USER_FIRST','该任务存在用户指令，请用户核对并重新发出整合要求。');
    const by=actor.member||'user',state=action==='accept'?'active':'dismissed';
    if(d.kind==='user'&&action==='accept'){
      if(db.prepare("SELECT 1 FROM task_directives WHERE scope=? AND task_id=? AND kind='user' AND revision>? AND status IN ('pending','active')").get(key,d.task_id,d.revision))
        reject(409,'STALE_DIRECTIVE','有更新的用户指令，请先处理最新一条。');
      db.prepare("UPDATE task_directives SET status='superseded' WHERE scope=? AND task_id=? AND revision<? AND status IN ('pending','active')")
        .run(key,d.task_id,d.revision);
    }
    db.prepare('UPDATE task_directives SET status=?,resolved_by=?,reason=? WHERE id=?').run(state,by,reason,d.id);
    if(d.status==='proposed'&&state==='active')invalidate(db,key,actor,body,[d.task_id],d.id,'已批准新的要求，旧交付需复核。');
    push(db,key,'directive',d.id,{state,by,reason,revision:d.revision});return {id:d.id,status:state};
  });
}
function bulletin(req,key){
  const {body,actor,store}=req,{db}=store;
  if(req.method==='GET')return {items:db.prepare('SELECT * FROM bulletins WHERE scope=? ORDER BY rowid DESC').all(key)
    .map(({scope,...r})=>({...r,affected:JSON.parse(r.affected)}))};
  object(body,[...names,'code','body','source','affected','supersedes']);
  requireLead(db,key,actor);
  const code=string(body.code,60).trim(),source=string(body.source,240).trim(),text=string(body.body,4000).trim(),affected=arr(body.affected,1000);
  noCredentials([code,source,text]);
  return store.write(()=>{
    const current=db.prepare('SELECT * FROM bulletins WHERE scope=? AND code=? ORDER BY revision DESC LIMIT 1').get(key,code);
    if((current?.id||null)!==(body.supersedes||null))reject(409,'NOTICE_CHANGED','请明确选择要替代的当前公告。');
    const id=randomUUID(),revision=(current?.revision||0)+1;
    const all=graph(db,key).tasks.map(t=>t.id);
    ensure(affected.every(i=>all.includes(i)),'范围必须来自本项目。');
    db.prepare('INSERT INTO bulletins VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(id,key,code,revision,text,source,stable(affected),current?.id||null,actor.member||'user',Date.now());
    const prev=current?JSON.parse(current.affected):null;
    const targets=!affected.length||prev&&!prev.length?all:[...new Set([...affected,...prev||[]])];
    const impacted=invalidate(db,key,actor,body,targets,id,'公告「'+code+'」修订至 r'+revision+'，请重新核对。');
    push(db,key,'bulletin',id,{revision,affected:impacted});return {id,revision,affected:impacted};
  });
}
module.exports={room,topics,attachment,messages,send,resolve,bulletin,authorizedFiles,view,selectMessages};
