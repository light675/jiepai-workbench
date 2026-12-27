'use strict';
const {hash}=require('./database.cjs');
const {object,string,choice,reject,ensure}=require('./contracts.cts');
const {owner}=require('./actors.cjs');
const {names}=require('./records.cjs');
const {safeText}=require('./workbox.cjs');
const {entry,unchanged,directory,doc,find,add,trace,sections}=require('./knowledge.cjs');
const {stable}=require('../dist/project-access.js');

// Only compare text explicitly supplied by the user. No server path is ever opened.
function sync(req,key){
  const {actor,store:{db},body}=req;owner(actor);
  object(body,[...names,'id','directory','expected','file','direction','proof','merged']);
  const k=entry(db,actor,key,body.id,true);unchanged(k,body.expected);
  const current=doc(find(db,k.id,k.head)),dir=directory(body.directory);
  ensure(k.layer==='project'&&current.category==='standard'&&current.directory===dir,'仅同目录的项目工程规范可以同步。');
  const action=choice(body.direction,['compare','import','export','verify','merge']);
  const link=db.prepare('SELECT * FROM knowledge_sync WHERE scope=? AND (id=? OR directory=?)').get(key,k.id,dir);
  if(link&&(link.id!==k.id||link.directory!==dir))reject(409,'DIRECTORY_BOUND','该目录已有另一份规范，请打开原绑定。');
  const file=body.file===null?null:safeText(string(body.file,96000,true));
  const digest=file===null?null:hash(file),target=hash(current.content);
  const base=link&&doc(find(db,link.id,link.revision));
  const fileChanged=link?digest!==link.file_digest:file!==null;
  const docChanged=link?k.head!==link.revision:true;
  const conflict=!!(link&&fileChanged&&docChanged&&target!==digest);
  const proof=hash(stable([key,k.id,k.epoch,dir,digest,link?.file_digest||'',link?.revision||0]));
  const state={directory:dir,path:(dir?dir+'/':'')+'AGENTS.md',revision:k.head,base:base?.revision||0,previous:base?.content||'',
    fileChanged,docChanged,conflict,identical:target===digest,proof,digest,target,active:k.active};
  if(action==='compare')return state;
  if(body.proof!==proof)reject(409,'SYNC_UPDATED','文件或同步锚点发生变化，请重新比较。');
  if(conflict&&action!=='merge')reject(409,'BOTH_CHANGED','文件和知识条目都已修改，请先逐行合并。',state);
  let revision=k.head;
  if(action==='export'){
    ensure(k.active===k.head,'只能导出已批准的当前版本。');
    if(link&&fileChanged&&target!==digest)reject(409,'FILE_NEWER','仓库规则已修改，请先导入或合并。');
    trace(db,k,revision,'export-request',actor,{dir,digest:target});
    return {...state,content:current.content,pending:true};
  }
  if(action==='verify')ensure(k.active===k.head&&digest===target,'请重新选取写入后的文件，确认与已批准的正文相同。');
  else{
    ensure(file!==null,'请选择原始 AGENTS.md。');
    if(action==='import'&&link&&docChanged&&target!==digest)reject(409,'DOC_NEWER','条目已有新修订，请合并后再同步。');
    const content=action==='merge'?safeText(string(body.merged,96000)):file;
    if(current.content!==content){
      const data=Object.fromEntries(sections.map(s=>[s,current[s]]));
      data.content=content;data.source=state.path+' · '+digest;
      revision=add(db,actor,key,{id:k.id,expected:k.epoch,doc:data}).revision;
    }
  }
  db.prepare(`INSERT INTO knowledge_sync(scope,directory,id,revision,file_digest,direction,at) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(scope,directory) DO UPDATE SET revision=excluded.revision,file_digest=excluded.file_digest,
    direction=excluded.direction,at=excluded.at`).run(key,dir,k.id,revision,digest,action,Date.now());
  trace(db,k,revision,'sync',actor,{dir,digest,direction:action,previous:state.base});
  return {id:k.id,revision,digest,direction:action,active:k.active};
}
module.exports={sync};
