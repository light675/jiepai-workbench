'use strict';
// The only publisher is the signed-in user's local gh. No tokens, interactive
// prompts, shell commands, local checkout paths or repository URLs cross the tunnel.
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process');
const {ensure,string,integer,noCredentials}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {pathName}=require('./workbox.cjs');
function folder(root,...parts){
  let dir=fs.realpathSync.native(root);
  for(const part of parts){
    ensure(part&&part!=='.'&&part!=='..'&&!/[\\/:]/.test(part));
    dir=path.join(dir,part);
    try{fs.mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
    const st=fs.lstatSync(dir);
    ensure(st.isDirectory()&&!st.isSymbolicLink()&&fs.realpathSync.native(dir)===dir,'交付目录异常。');
  }
  return dir;
}
function safeName(v){
  const p=pathName(string(v,200));
  ensure(!/(^|\/)(?:\.git|\.github|\.ssh)(?:\/|$)/i.test(p)&&!/(^|\/)(?:desktop\.ini|autorun\.inf)$/i.test(p));
  return p;
}
function validateFiles(files){
  ensure(Array.isArray(files)&&files.length<=80,'单个版本最多包含 80 份文本文件。');
  const seen=new Set();let total=0;
  const result=files.map(f=>{
    const name=safeName(f?.name),text=string(f.text,262144,true);
    const id=name.normalize('NFC').toLowerCase();ensure(!seen.has(id),'文件重名。');seen.add(id);
    noCredentials(text);total+=Buffer.byteLength(text);
    ensure(total<=1024*1024,'版本文本合计需在 1 MiB 以内。');
    return {name,text};
  });
  for(const file of seen){
    const dirs=file.split('/');dirs.pop();
    while(dirs.length){ensure(!seen.has(dirs.join('/')),'文件与目录冲突。');dirs.pop();}
  }
  return result;
}
const repository=k=>'jiepai-'+k.slice(0,20);
const validRepo=(name,key)=>typeof name==='string'&&/^[A-Za-z0-9-]{1,39}$/.test(name.split('/')[0])&&name.split('/').length===2&&name.split('/')[1]===repository(key);
function next(db,actor){
  const filter=actor?' AND p.owner=? AND p.source=?':'';
  const v=db.prepare("SELECT p.scope,p.repo,v.id,(SELECT count(*) FROM studio_versions z WHERE z.scope=p.scope AND z.seq<=v.seq) seq,v.digest,v.title,v.phase,v.payload FROM studio_versions v JOIN studio_projects p ON p.scope=v.scope WHERE p.github=1 AND v.published='' AND p.sync_error=''"+filter+" ORDER BY v.seq LIMIT 1").get(...(actor?[actor.owner,actor.source]:[]));
  if(!v)return null;
  ensure(hash(v.payload)===v.digest,'版本校验失败。');
  return v;
}
function fail(db,item){
  db.prepare("UPDATE studio_projects SET sync_error='未同步，请核对桌面端 GitHub 登录、网络与仓库权限后重试。' WHERE scope=? AND github=1").run(item.scope);
}
function ack(db,item,info){
  ensure(validRepo(info.repo,item.scope)&&/^[a-f0-9]{40}$/.test(info.commit)&&(!item.repo||item.repo===info.repo));
  db.prepare("UPDATE studio_projects SET repo=?,sync_error='' WHERE scope=? AND (repo='' OR repo=?)").run(info.repo,item.scope,info.repo);
  db.prepare("UPDATE studio_versions SET published=? WHERE scope=? AND id=? AND digest=? AND published=''").run(info.commit,item.scope,item.id,item.digest);
}
function queue(req){
  const {store,actor,method,body}=req,db=store.db;
  if(method==='GET')return {item:next(db,actor)};
  ensure(method==='POST');
  return store.write(()=>{
    const item=next(db,actor);
    ensure(item&&item.id===body.id&&item.digest===body.digest&&item.scope===body.scope,'已停止同步或版本有变化。');
    if(body.error===true)fail(db,item);
    else ack(db,item,body);
    return {ok:true};
  });
}
function client(args,body){
  const exe=process.platform==='win32'?path.join(process.env.ProgramFiles||'C:\\Program Files','GitHub CLI','gh.exe'):'/usr/bin/gh';
  const env={...process.env,GH_PROMPT_DISABLED:'1',GH_HOST:'github.com',GH_NO_UPDATE_NOTIFIER:'1',GH_NO_EXTENSION_UPDATE_NOTIFIER:'1'};
  for(const name of ['GH_TOKEN','GITHUB_TOKEN','GH_ENTERPRISE_TOKEN','GITHUB_ENTERPRISE_TOKEN','GH_DEBUG','GH_REPO'])delete env[name];
  return new Promise((resolve,reject)=>{
    const p=execFile(exe,args,{windowsHide:true,shell:false,timeout:45000,cwd:path.dirname(exe),maxBuffer:2457600,env},
      (error,out,stderr)=>{
        if(error)return reject(Object.assign(Error('GitHub 操作失败'),{missing:/HTTP 404\b/.test(stderr||'')}));
        try{resolve(args[0]==='api'?JSON.parse(out):out);}catch{reject(Error('GitHub 返回无效。'));}
      });
    p.stdin.on('error',()=>{});p.stdin.end(body===undefined?'':JSON.stringify(body));
  });
}
async function publish(item,run=client){
  const {scope:key,payload,digest,seq,repo}=item;
  ensure(/^[a-f0-9]{64}$/.test(key)&&hash(string(payload,7*1024*1024))===digest);
  integer(seq,1);
  const data=JSON.parse(payload),files=validateFiles(data.files);
  noCredentials(data);noCredentials([item.phase,item.title]);
  const api=(endpoint,body)=>run(['api',endpoint,...(body?['--method','POST','--input','-']:[])],body);
  const read=async p=>{try{return await api(p);}catch(e){if(e.missing)return null;throw e;}};
  const user=await api('user'),full=user.login+'/'+repository(key);
  ensure(validRepo(full,key)&&(!repo||repo===full),'GitHub 账号已变化。');
  const base='repos/'+full,description='Jiepai private project '+key;
  let info=await read(base);
  if(!info){
    ensure(!repo,'原仓库不可访问。');
    await run(['repo','create',full,'--private','--description',description,'--add-readme']);
    info=await api(base);
  }
  ensure(info.private===true&&info.full_name===full&&info.description===description&&info.owner?.id===user.id,'未确认私有仓库归属。');
  const branch=info.default_branch;ensure(/^[\w.-]+$/.test(branch));
  const tag='v'+seq,marker='Jiepai '+tag+' '+digest;
  const tagRef=await read(base+'/git/ref/tags/'+tag);
  const head=await api(base+'/git/ref/heads/'+branch);
  const ref=tagRef||head;
  ensure(/^[a-f0-9]{40}$/.test(ref.object?.sha));
  const prev=await api(base+'/git/commits/'+ref.object.sha);
  let sha=prev.sha;
  if(prev.message.trim()!==marker){
    ensure(!tagRef,'同名标签已存在。');
    const tree=[{name:'PROJECT.md',text:data.project},{name:'DELIVERY.md',text:'# '+item.title+'\n\n'+item.phase+' · '+tag+'\n\n'+data.text+'\n'},
      {name:'deliveries/'+tag+'/manifest.json',text:JSON.stringify({version:tag,digest,phase:item.phase,title:item.title,files:files.map(f=>f.name)},null,2)+'\n'},
      ...files.map(f=>({name:'deliveries/'+tag+'/artifacts/'+f.name,text:f.text}))].map(f=>({path:f.name,mode:'100644',type:'blob',content:f.text}));
    const content=await api(base+'/git/trees',{tree,base_tree:prev.tree.sha});
    const commit=await api(base+'/git/commits',{message:marker,tree:content.sha,parents:[prev.sha]});
    ensure(/^[a-f0-9]{40}$/.test(commit.sha));sha=commit.sha;
    await run(['api',base+'/git/refs/heads/'+branch,'--method','PATCH','--input','-'],{sha,force:false});
  }
  if(!tagRef)await api(base+'/git/refs',{ref:'refs/tags/'+tag,sha});
  const verified=await api(base+'/git/ref/tags/'+tag);
  ensure(verified.object.sha===sha);
  return {repo:full,commit:sha};
}
// The desktop relay retrieves only owner-approved project versions, one at a time.
// Do not mark a version as published until GitHub confirms its immutable tag.
function relay(c){
  let stop=false,working=false;
  const timer=setInterval(async()=>{
    if(stop||working)return;
    working=true;
    try{
      const {item}=await c.api('/studio/archives');
      if(item&&!stop){
        const {id,digest,scope}=item;
        let result;
        try{result=await publish(item);}catch{result={error:true};}
        if(!stop)await c.api('/studio/archives',{id,digest,scope,...result});
      }
    }catch{ /* the next authenticated connection resumes pending versions */ }
    finally{working=false;}
  },16000);
  timer.unref();
  return ()=>{stop=true;clearInterval(timer);};
}
module.exports={folder,safeName,validateFiles,next,ack,fail,queue,publish,relay};
