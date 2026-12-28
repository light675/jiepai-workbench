'use strict';
// A UI can select only a workstation picker result, a server-issued cursor, or a GitHub repository.
// The source path never leaves this service. No workspace permissions are granted to a model.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const net=require('node:net');
const child=require('node:child_process'),{randomUUID}=require('node:crypto');
const {owner,project}=require('./actors.cjs'),{names}=require('./records.cjs');
const {reject,ensure,object,string,uuid,noCredentials,integer}=require('./contracts.cts');
const {folder,inside,safeText}=require('./workbox.cjs');
const {hash}=require('./database.cjs'),{stable}=require('../dist/project-access.js');
const Hosted=require('./hosted.cjs'),Teams=require('./teams.cjs');
const states=new WeakMap(),ttl=20*60*1000;
const expired=()=>reject(409,'IMPORT_EXPIRED','选择已过期或不属于当前工作区，请重新选择。');
const blocked=()=>reject(403,'IMPORT_PATH','目录不可用、已更换或超出允许的工程范围。请重新核对。');
const deny=/^(?:\.|node_modules$|__pycache__$|vendor$|credentials?$|backups?$|private$|secrets?$|certs?$|keys?$|windows$|system32$|appdata$|ssh$|tokens?$|passwords?$|accounts?$|密钥$|密码$|凭据$)/i;
function label(s){
  if(!s||s.length>128||deny.test(s)||/[\\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(s))return false;
  try{noCredentials(s);return true;}catch{return false;}
}
function roots(){
  // Only explicitly mounted, read-only project trees are visible on a deployed server.
  const base='/run/jiepai-projects';
  if(process.platform!=='linux'||!fs.existsSync(base))return [];
  folder(base);
  return fs.readdirSync(base,{withFileTypes:true}).filter(i=>i.isDirectory()&&label(i.name))
    .map(i=>({name:i.name,dir:path.join(base,i.name)}));
}
function exec(file,args,options){
  return new Promise((resolve,reject)=>child.execFile(file,args,{windowsHide:true,shell:false,encoding:'utf8',maxBuffer:32768,...options},
    (err,out)=>err?reject(err):resolve(out.trim())));
}
async function pick(){
  if(process.platform!=='win32')reject(409,'PICKER','请在 Windows 桌面版选择本机目录。');
  const bin=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const code=[
    "$ErrorActionPreference='Stop'","Add-Type -AssemblyName System.Windows.Forms",
    "$picker=New-Object System.Windows.Forms.FolderBrowserDialog","$picker.Description='选择已有工程（仅只读分析）'",
    "$picker.ShowNewFolderButton=$false","$owner=New-Object System.Windows.Forms.Form",
    "$owner.ShowInTaskbar=$false","$owner.TopMost=$true","$owner.Opacity=0","$owner.Show()",
    "try { if($picker.ShowDialog($owner) -eq [Windows.Forms.DialogResult]::OK){[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($picker.SelectedPath))} } finally { $picker.Dispose(); $owner.Dispose() }"
  ].join(';');
  const s=await exec(bin,['-NoProfile','-NonInteractive','-STA','-EncodedCommand',Buffer.from(code,'utf16le').toString('base64')],{timeout:150000});
  if(!s)reject(409,'CANCELLED','已取消选择。');
  return Buffer.from(s,'base64').toString('utf8');
}
function github(value){
  const m=/^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,99})\/?$/i.exec(string(value,200));
  ensure(m&&!m[2].includes('..'),'请输入不含凭据的 GitHub 仓库 HTTPS 地址。');
  const repo=m[2].replace(/\.git$/i,'');
  ensure(repo&&!repo.endsWith('.')&&!/\.git$/i.test(repo),'仓库名称无效。');noCredentials(value);
  return 'https://github.com/'+m[1]+'/'+repo+'.git';
}
async function clone(url,read,{publicArea}={}){
  url=github(url);
  const win=process.platform==='win32',program=win?'git.exe':'/usr/bin/git';
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|SystemRoot|windir|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMPDIR|TMP|https?_proxy|no_proxy)$/i.test(k)));
  const nil=win?'NUL':'/dev/null';
  Object.assign(env,{GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:nil,GIT_TERMINAL_PROMPT:'0',
    GIT_ALLOW_PROTOCOL:'https',GIT_LFS_SKIP_SMUDGE:'1',GCM_INTERACTIVE:'Never',GIT_OPTIONAL_LOCKS:'0'});
  // Writable copies are staged on the destination filesystem. A public fetch
  // never inherits the user's credential helpers, home directory or netrc.
  const parent=publicArea===undefined?path.resolve(os.tmpdir()):folder(publicArea);
  const tmp=fs.mkdtempSync(path.join(parent,'jiepai-intake-'));
  if(publicArea!==undefined){
    for(const key of Object.keys(env)){
      if(/^(HOME|USERPROFILE|APPDATA|LOCALAPPDATA)$/i.test(key)||/^https?_proxy$/i.test(key)&&env[key].includes('@'))delete env[key];
    }
    Object.assign(env,{HOME:tmp,USERPROFILE:tmp,GIT_NO_REPLACE_OBJECTS:'1'});
  }
  const dest=path.join(tmp,'checkout'),empty=path.join(tmp,'disabled');
  fs.mkdirSync(empty,{mode:0o700});
  try{
    const settings=['-c','credential.helper=','-c','http.followRedirects=false','-c','core.hooksPath='+empty,
      '-c','core.symlinks=false','-c','core.protectNTFS=true','-c','protocol.file.allow=never'];
    const gh=win&&path.join(process.env.ProgramFiles||'C:\\Program Files','GitHub CLI','gh.exe');
    if(publicArea===undefined&&gh&&fs.existsSync(gh)&&!fs.lstatSync(gh).isSymbolicLink()){
      settings.push('-c','credential.https://github.com.helper=!"'+gh.replaceAll('\\','/')+'" auth git-credential');
    }
    try{
      await exec(program,[...settings,'clone','--quiet','--no-recurse-submodules','--no-tags','--single-branch','--depth=64',
        '--template='+empty,'--',url,dest],{env,cwd:tmp,timeout:90000});
    }catch{reject(409,'GIT_FETCH','无法读取 GitHub 仓库。请检查当前工作端的 Git、网络和访问权限，或选择已克隆的工程目录。');}
    if(publicArea!==undefined){
      const head=await exec(program,[...settings,'rev-parse','--verify','HEAD^{commit}'],{env,cwd:dest,timeout:10000});
      return await read(dest,path.basename(url,'.git'),head);
    }
    return await read(dest,path.basename(url,'.git'));
  }finally{
    if(path.dirname(tmp)===parent&&/^jiepai-intake-[a-zA-Z0-9]{6}$/.test(path.basename(tmp))&&!fs.lstatSync(tmp).isSymbolicLink())
      await fs.promises.rm(tmp,{force:true,recursive:true,maxRetries:5,retryDelay:150});
  }
}
// A single bounded JSON line in each direction. Closing before a reply is an error.
// The controller never opens a network connection or supplies a filesystem path.
function receive(socket,limit,ms){
  return new Promise((resolve,fail)=>{
    const chunks=[];
    let size=0;
    const timer=setTimeout(()=>socket.destroy(Error('timeout')),ms);
    socket.once('error',fail);
    socket.once('close',()=>{clearTimeout(timer);fail(Error('closed'));});
    socket.on('data',chunk=>{
      size+=chunk.length;
      if(size>limit)return socket.destroy(Error('size'));
      chunks.push(chunk);
      if(!chunk.includes(10))return;
      socket.pause();
      clearTimeout(timer);
      try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch(e){fail(e);}
    });
    socket.once('end',()=>{clearTimeout(timer);fail(Error('closed'));});
  });
}
function publicReport(url,report){
  const counts=['files','texts','tests','docs','done','pending','todos','skipped'];
  const lists=['stack','modules','components','evidence','checks','entrypoints','outstanding'];
  object(report,['name','git','summary','truncated','structures',...counts,...lists]);
  ensure(report.name===path.basename(url,'.git')&&typeof report.truncated==='boolean');
  ensure(Buffer.byteLength(JSON.stringify(report))<=60000);
  noCredentials(report);safeText(string(report.summary,6000));
  for(const key of counts)integer(report[key]);
  for(const key of lists){
    ensure(Array.isArray(report[key])&&report[key].length<=48);
    for(const item of report[key])safeText(string(item,1024));
  }
  const structure=['functions','types','routes'];
  object(report.structures,structure);
  for(const key of structure)integer(report.structures[key]);
  const g=report.git,oid=/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
  object(g,['branch','head','dirty','commits','incomplete']);
  ensure(oid.test(string(g.head,64))&&Array.isArray(g.commits)&&g.commits.length<=6);
  safeText(string(g.branch,256,true));
  if(g.dirty!==null)integer(g.dirty);
  if('incomplete' in g)ensure(typeof g.incomplete==='boolean');
  for(const c of g.commits){
    object(c,['sha','title']);ensure(oid.test(string(c.sha,64)));safeText(string(c.title,256));
  }
  if(g.commits.length)ensure(g.commits[0].sha===g.head);
  return report;
}
async function servePublic(socket,checkout=clone){
  try{
    const request=await receive(socket,512,5000);
    // Legacy controllers cannot use the repository intake socket to enumerate
    // providers. Models are discovered on their authenticated execution node.
    if(request?.kind==='public-models-v1'){
      object(request,['kind']);
      socket.end('{"error":"CATALOG_RETIRED"}\n',()=>socket.destroy());
      return;
    }
    object(request,['url']);
    const url=github(request.url);
    ensure(request.url===url);
    const report=await checkout(url,async(dir,name)=>{
      const result=await require('./import-reader.cjs').inspect(dir,{signal:AbortSignal.timeout(20000)});
      result.name=name;
      return result;
    });
    socket.end(JSON.stringify({url,report:publicReport(url,report)})+'\n',()=>socket.destroy());
  }catch{socket.end('{}\n',()=>socket.destroy());}
}
async function publicCheckout(url,address){
  url=github(url);
  try{
    const socket=net.createConnection({path:address});
    const reply=receive(socket,62000,125000);
    socket.write(JSON.stringify({url})+'\n');
    const body=await reply.finally(()=>socket.destroy());
    object(body,['url','report']);ensure(body.url===url);
    return publicReport(url,body.report);
  }catch{
    reject(409,'GIT_FETCH','服务端未能读取公开 GitHub 仓库。请确认仓库可访问且大小适中，私有仓库请选择服务器已克隆的工程目录。');
  }
}
function state(store){
  if(!states.has(store))states.set(store,{pending:new Map(),busy:new Set()});
  const s=states.get(store);
  for(const [key,t] of s.pending)if(t.until<=Date.now())s.pending.delete(key);
  return s;
}
function directory(req,loc,allowed,verify=true){
  let dir;
  try{
    if(loc.kind==='local'){
      if(req.store.network||!path.isAbsolute(loc.path)||loc.path.split(path.sep).some(x=>deny.test(x)))blocked();
      dir=folder(loc.path);
      if(dir===os.homedir()||inside(dir,os.homedir())||inside(dir,req.store.folder)||inside(req.store.folder,dir))blocked();
    }else{
      if(!req.store.network||loc.kind!=='server'||!Array.isArray(loc.parts)||!loc.parts.every(label)||loc.parts.length>36)blocked();
      const root=allowed().find(r=>r.name===loc.base);
      if(!root||!label(root.name))blocked();
      dir=folder(root.dir);
      for(const part of loc.parts)dir=folder(path.join(dir,part));
      if(!inside(root.dir,dir))blocked();
    }
    if(!label(path.basename(dir)))blocked();
    const stat=fs.statSync(dir,{bigint:true}),id=String(stat.dev)+'/'+String(stat.ino);
    if(verify&&loc.identity!==id)blocked();
    loc.identity=id;
    return dir;
  }catch{blocked();}
}
function fetchRow(db,key){return db.prepare('SELECT * FROM project_imports WHERE scope=?').get(key);}
const exposed=r=>r?{kind:r.kind,report:JSON.parse(r.report),at:r.updated,revision:r.revision}:{absent:true};
function create({allowed=roots,picker=pick,checkout=clone,reader=require('./import-reader.cjs').inspect}={}){
  return async function route(req,endpoint){
    const {store,actor,body:b,method}=req,{db}=store;
    owner(actor);
    const s=state(store),principal=hash(stable([actor.owner,actor.source,!!store.network]));
    const token=(type,data)=>{
      while(s.pending.size>=1500)s.pending.delete(s.pending.keys().next().value);
      const key=randomUUID();
      s.pending.set(key,{type,principal,data,until:Date.now()+ttl});return key;
    };
    const lookup=(type,key)=>{
      const info=s.pending.get(uuid(key));
      if(info?.type!==type||info.principal!==principal)expired();
      return info.data;
    };
    function browse(){
      object(b,['cursor']);if(!store.network)blocked();
      const {loc,offset}=b.cursor?lookup('cursor',b.cursor):{loc:null,offset:0};
      const cursor=(l,offset=0)=>token('cursor',{loc:l,offset});
      const dir=loc?directory(req,loc,allowed):null;
      let list;
      try{
        list=loc?fs.readdirSync(dir,{withFileTypes:true}).filter(d=>d.isDirectory()&&label(d.name))
          .map(d=>({kind:'server',base:loc.base,parts:loc.parts.concat(d.name)})):
          allowed().filter(r=>label(r.name)).map(r=>({kind:'server',base:r.name,parts:[]}));
      }catch{blocked();}
      const name=l=>l.parts.at(-1)||l.base;
      list.sort((a,b)=>name(a).localeCompare(name(b),'zh-CN'));
      const dirs=[];
      for(const l of list.slice(offset,offset+80)){
        try{directory(req,l,allowed,false);}catch{continue;}
        dirs.push({name:name(l),cursor:cursor(l)});
      }
      let parent=null;
      if(loc){
        const up=loc.parts.length?{kind:'server',base:loc.base,parts:loc.parts.slice(0,-1)}:null;
        if(up)directory(req,up,allowed,false);
        parent=cursor(up);
      }
      return {name:loc?[loc.base,...loc.parts].join(' / '):'甲骨文工程目录',dirs,parent,
        cursor:loc?cursor(loc):'',selectable:!!loc,...(list.length>offset+80?{more:cursor(loc,offset+80)}:{})};
    }
    async function scan(loc,first){
      if(s.busy.has(principal)||s.busy.size>3)reject(409,'IMPORT_BUSY','正在读取工程，请稍后再试。');
      s.busy.add(principal);
      try{
        const read=async(dir,alias)=>{
          const report=await reader(dir,{signal:AbortSignal.timeout(40000)});
          if(alias)report.name=alias;
          if(loc.gitOnly&&!report.git?.head&&!report.git?.branch)reject(409,'NOT_GIT','未确认 Git 仓库，请选中仓库根目录或改用已有目录。');
          ensure(typeof report.summary==='string'&&report.summary.length<=6000&&Buffer.byteLength(JSON.stringify(report))<=60000,'工程摘要过长。');
          noCredentials(report);safeText(report.summary);
          return report;
        };
        if(loc.kind==='github'){
          if(process.env.JIEPAI_INTAKE_SOCKET){
            ensure(process.platform==='linux'&&process.env.JIEPAI_INTAKE_SOCKET==='/run/jiepai-intake.sock','工程读取服务配置错误。');
            return await publicCheckout(loc.url,process.env.JIEPAI_INTAKE_SOCKET);
          }
          return await checkout(loc.url,read);
        }
        if(first&&loc.kind==='local')loc.path=await picker();
        const dir=directory(req,loc,allowed,!(first&&loc.kind==='local'));
        const report=await read(dir);
        if(directory(req,loc,allowed)!==dir)blocked();
        return report;
      }catch(e){
        if(e.expose)throw e;
        reject(409,'IMPORT_READ','无法安全读取工程。请检查目录权限、项目规模或敏感信息。');
      }finally{s.busy.delete(principal);}
    }
    if(method==='POST'&&endpoint==='/project-import/browse')return browse();
    if(method==='POST'&&endpoint==='/project-import/preview'){
      const kind=b.kind;
      let loc;
      if(kind==='github'){
        object(b,['kind','url']);loc={kind,url:github(b.url),gitOnly:true};
      }else{
        ensure(kind===(store.network?'server':'local')&&typeof b.gitOnly==='boolean','请在目录所在的工作区选择工程。');
        object(b,kind==='server'?['kind','gitOnly','cursor']:['kind','gitOnly']);
        const selected=kind==='server'?lookup('cursor',b.cursor).loc:{kind};
        if(!selected)blocked();
        loc={...selected,gitOnly:b.gitOnly};
      }
      const report=await scan(loc,true);
      return {ticket:token('ticket',{loc,report}),kind,report};
    }
    const {fields:f,key}=project(req);
    function active(){
      const p=db.prepare('SELECT * FROM studio_projects WHERE scope=?').get(key);
      if(!p||!Teams.studio(db,key)||store.network&&Hosted.current(db,key)?.status!=='active')
        reject(409,'STUDIO_FIRST','请先初始化项目并应用团队。');
      return p;
    }
    active();
    const row=fetchRow(db,key);
    if(method==='GET'&&endpoint==='/project-import/state')return exposed(row);
    if(method==='POST'&&endpoint==='/project-import/bind'){
      object(f,[...names,'ticket']);
      if(row&&row.ticket===f.ticket)return exposed(row);
      if(row)reject(409,'IMPORT_EXISTS','项目已有工程来源，请刷新当前来源。');
      ensure(!db.prepare("SELECT 1 FROM crew_receipts WHERE scope=? AND id GLOB 'work/grant/*'").get(key),'请先撤销原工程授权再更改来源。');
      const {loc,report}=lookup('ticket',f.ticket);
      if(loc.kind!=='github')directory(req,loc,allowed);
      store.write(()=>db.prepare('INSERT INTO project_imports(scope,kind,locator,report,ticket,revision,updated) VALUES(?,?,?,?,?,1,?)')
        .run(key,loc.kind,stable(loc),stable(report),f.ticket,Date.now()));
      s.pending.delete(f.ticket);return exposed(fetchRow(db,key));
    }
    if(method==='POST'&&endpoint==='/project-import/refresh'){
      object(f,names);
      if(!row)expired();
      const report=await scan(JSON.parse(row.locator),false);
      store.write(()=>{
        active();
        ensure(!db.prepare("SELECT 1 FROM crew_jobs WHERE scope=? AND state IN ('queued','running','waiting','stopping','paused')").get(key),'请等团队处理完本轮工作再刷新。');
        ensure(db.prepare('UPDATE project_imports SET report=?,revision=revision+1,updated=?,approved=0 WHERE scope=? AND revision=?')
          .run(stable(report),Date.now(),key,row.revision).changes===1,'工程记录已更新，请重新核对。');
      });
      return exposed(fetchRow(db,key));
    }
    reject(404,'IMPORT_ROUTE','没有此工程操作。');
  };
}
module.exports={create,route:create(),github,fetchRow,clone,receive,servePublic,publicCheckout,directory,roots,label};
if(require.main===module&&process.platform==='linux'&&process.argv[2]==='--public-github'){
  servePublic(new net.Socket({fd:0,readable:true,writable:true,allowHalfOpen:true}));
}
