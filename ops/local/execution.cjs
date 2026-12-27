'use strict';
// Invoked by Initialize-Execution.ps1 after the Windows account and directory ACL checks.
// Only a fixed loopback endpoint, generated files and operator-selected programs are used.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {execFileSync}=require('node:child_process');
const {isDeepStrictEqual:equal}=require('node:util');
const permit=require('../../agent/permit.cjs'),box=require('../../agent/workbox.cjs');
const Roles=require('../../agent/role-models.cjs'),cli=require('../../agent/cli.cjs');
const desktop=require('../../agent/desktop.cjs');
const readme='本机只读样例。仅允许检查本文件和 sum.js。\n';
const sample='function sum() { return 1; }\n';
const label='节拍本机只读授权';
function need(ok,msg='本机执行配置与白名单不一致。'){
  if(!ok)throw Object.assign(Error(msg),{safe:true});
}
function port(n){
  need(Number.isInteger(n)&&n>=1024&&n<=65535,'请指定有效的本机 Ollama 端口。');
  return n;
}
function endpoint(n){return 'http://127.0.0.1:'+port(n)+'/v1';}
function modelNames(tags){
  need(Array.isArray(tags?.models),'本机服务没有返回 Ollama 模型目录。');
  const ids=new Set();
  for(const item of tags.models){
    const name=item?.name;
    if(item?.remote_model||item?.remote_host||typeof name!=='string'||/(?:-|:)cloud$/i.test(name))continue;
    need(!name.includes('#')&&!['__proto__','constructor','prototype'].includes(name),'Ollama 模型标识不可用。');
    Roles.identifier('localbench/'+name);
    ids.add(name);
  }
  need(ids.size&&ids.size<=8192,'未找到已安装的本机模型。请先检查 Ollama 回环服务和本地模型目录。');
  return [...ids].sort();
}
async function discover(n){
  const tags=await new Promise((resolve,reject)=>{
    const req=http.get({host:'127.0.0.1',port:port(n),path:'/api/tags',agent:false,signal:AbortSignal.timeout(6500)},res=>{
      if(res.statusCode!==200){res.destroy();reject(Error());return;}
      const data=[];
      let size=0;
      res.on('error',reject);
      res.on('data',part=>{
        if((size+=part.length)>4*1024*1024)res.destroy(Error());
        else data.push(part);
      });
      res.on('end',()=>{try{resolve(JSON.parse(Buffer.concat(data)));}catch(e){reject(e);}});
    });
    req.on('error',reject);
  }).catch(()=>need(false,'无法读取本机 Ollama /api/tags，请核对回环端口。'));
  return modelNames(tags);
}
function profile(models,n){
  const value={localOnly:true,providers:{localbench:{endpoint:endpoint(n),models,key:'local-only'}}};
  // Windows limits each environment variable supplied to OpenCode.
  const env={};
  require('../../agent/opencode-profile.cjs').materialize(value,'@role',env,{permissions:[{action:'*',resource:'*',effect:'deny'}]});
  need(env.OPENCODE_CONFIG_CONTENT.length<32767,'本机目录太大，超出 Windows 单个环境变量上限。');
  return value;
}
const freeProfile={freeOnly:true,providers:{}};
// Independently selectable, credential-free upstream channel. The existing
// free-only profile remains restricted. Never inherit a user's OpenCode home.
const catalogProfile={providers:{}};
function catalogResource(base,dir){
  return {...base,id:'opencode-catalog',alias:'上游全目录',profileFile:path.join(dir,'catalog.json')};
}
function catalogOnly(o,inspect=inspectProgram){
  const dir=box.folder(o.dir),grant=path.join(dir,'execution.json'),storage=path.join(dir,'service-check');
  const original=read(dir,'execution.json');
  const cfg=permit.config(grant,storage);
  need(o.checkCatalog!==o.upgradeCatalog&&cfg.spaces&&cfg.resources.every(r=>r.mode==='read')&&
    !cfg.write.length,'只能向现有只读项目工作区追加模型目录。');
  const source=cfg.resources.find(x=>x.id==='opencode-free')||cfg.resources.find(x=>x.id==='local-ollama');
  need(source?.channel==='opencode'&&Roles.dynamic(source)&&source.provider==='OpenCode'&&
    source.endpoint===''&&source.binaryHash,'需要既有的只读 OpenCode 通道。');
  permit.executable(source.exe,source.channel,source.binaryHash);
  const candidate=catalogResource(source,dir);
  const installed=cfg.resources.find(x=>x.id===candidate.id);
  if(installed)need(equal(installed,candidate),'已有的上游通道与当前程序不符。');
  const exists=fs.existsSync(candidate.profileFile);
  if(installed||exists)need(equal(read(dir,'catalog.json'),catalogProfile),'请核对独立目录配置，拒绝覆盖已有文件。');
  const verify={...candidate};
  if(!exists)delete verify.profileFile;
  const probe=inspect(verify,dir,[]);
  const summary={ok:true,enabled:!!installed,action:'checked',models:probe.catalog.length,expiresAt:cfg.expiresAt};
  if(o.checkCatalog||installed)return summary;
  const backup='execution.before-catalog.json',tmp='execution-'+require('node:crypto').randomUUID()+'.tmp';
  const backupFile=path.join(dir,backup),staged=path.join(dir,tmp);
  need(equal(read(dir,'execution.json'),original),'核验期间配置已变化，请重新检查。');
  // Only these two names can be introduced. The previous settings, expiry,
  // paths, grants and original byte-for-byte file stay in the private folder.
  if(!exists)save(dir,'catalog.json',catalogProfile);
  const next={...original,resources:[...original.resources,candidate]};
  permit.validate(next,storage);
  if(fs.existsSync(backupFile))need(equal(read(dir,backup),original),'已有其他版本的备份，请先核对。');
  else fs.copyFileSync(grant,backupFile,fs.constants.COPYFILE_EXCL);
  need(equal(read(dir,backup),original));
  save(dir,tmp,next);
  try{
    permit.config(staged,storage);
    need(equal(read(dir,'execution.json'),original),'配置刚刚变更，升级已中止。');
    fs.renameSync(staged,grant);
  }finally{
    if(fs.existsSync(staged)&&fs.lstatSync(staged).isFile())fs.unlinkSync(staged);
  }
  return {...summary,enabled:true,action:'upgraded',backup};
}
function plan(o){
  const base={channel:'opencode',provider:'OpenCode',model:'@role',terms:'role',exe:o.opencode,mode:'read',endpoint:'',timeoutSec:240};
  const resources=[{...base,id:'local-ollama',alias:'本机 Ollama',profileFile:path.join(o.dir,'local.json')}];
  if(o.free)resources.push({...base,id:'opencode-free',alias:'公共免费',profileFile:path.join(o.dir,'free.json')});
  if(o.model){
    const byRole=o.spaces&&o.model==='@role';
    need(o.codex&&(byRole||/^[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$/.test(o.model)&&!o.model.includes('..')),
      '请选择已安装的 Codex 和固定模型 ID。独立项目工作区还支持 @role。');
    resources.push({id:'codex-read',channel:'codex',provider:'OpenAI',alias:'本机 ChatGPT',mode:'read',
      model:o.model,terms:'subscription',endpoint:'',exe:o.codex,timeoutSec:240});
  }
  if(o.catalog){
    need(o.spaces,'完整目录需要独立项目工作区。');
    resources.push(catalogResource(base,o.dir));
  }
  return {label,root:path.join(o.dir,o.spaces?'workspaces':'project'),files:o.spaces?['README.md']:['README.md','sum.js'],
    write:[],resources,...(o.spaces?{spaces:true}:{})};
}
function runtime(o){
  need(path.isAbsolute(o.ollama)&&path.basename(o.ollama).toLowerCase()==='ollama.exe');
  box.folder(path.dirname(o.ollama));
  need(fs.lstatSync(o.ollama).isFile()&&!box.inside(o.dir,o.ollama)&&!box.inside(box.folder(o.models),o.dir)&&!box.inside(o.dir,o.models));
  return {exe:o.ollama,binaryHash:permit.binaryHash(o.ollama),models:o.models,port:port(o.port)};
}
function write(dir,name,text){
  fs.writeFileSync(path.join(dir,name),text,{mode:0o600,flag:'wx'});
}
function save(dir,name,obj){write(dir,name,JSON.stringify(obj,null,2)+'\n');}
function read(dir,name){
  const file=path.join(dir,name);
  need(box.regular(file).size<=512*1024);
  return JSON.parse(fs.readFileSync(file,'utf8'));
}
function inspectProgram(r,base,models){
  // Codex receives a fresh home. Never ask for login status, open a session or call a model here.
  const tmp=fs.mkdtempSync(path.join(base,'inspect-'));
  try{
    const codex=r.channel==='codex';
    const env=cli.minimal(r,tmp);
    if(codex){
      for(const k of ['HOME','USERPROFILE','APPDATA','LOCALAPPDATA','CODEX_HOME'])env[k]=tmp;
    }else env.OPENCODE_DISABLE_MODELS_FETCH='1';
    const run=args=>execFileSync(r.exe,args,{cwd:tmp,env,windowsHide:true,shell:false,encoding:'utf8',
      stdio:['ignore','pipe','pipe'],timeout:30000,maxBuffer:12*1024*1024});
    const version=(codex?/codex-cli\s+(\d+\.\d+\.\d+)/i:/opencode\s+v?(\d+\.\d+\.\d+)/i).exec(run(['--version']))?.[1];
    const help=run([codex?'exec':'run','--help']);
    const required=codex?['--sandbox','read-only','--ephemeral','--ignore-user-config','--ignore-rules','--no-read-memories',
      '--no-subagents','--web-search','--reasoning-summary','--disable','--model','--json','--skip-git-repo-check']:
      ['--standalone','--archived','--format','--model'];
    need(version&&required.every(flag=>help.includes(flag)),'当前 CLI 版本未提供所需的隔离参数。');
    const result={id:r.id,provider:r.provider,alias:r.alias,version,binaryHash:r.binaryHash};
    if(codex)return {...result,model:r.model,login:'pending'};
    const available=Roles.parse(run(['models','--standalone']));
    const free=env.JIEPAI_FREE_CATALOG==='1';
    const names=r.id==='opencode-catalog'?available:free?available.filter(Roles.free):models.map(x=>'localbench/'+x);
    need(free===(r.id==='opencode-free')&&names.length&&names.every(id=>available.includes(id)),'OpenCode 未列出已授权的模型。');
    return {...result,catalog:names};
  }finally{
    if(path.dirname(tmp)===base&&/^inspect-[\w-]{6}$/.test(path.basename(tmp))&&!fs.lstatSync(tmp).isSymbolicLink())
      fs.rmSync(tmp,{recursive:true,maxRetries:3,retryDelay:200});
  }
}
async function initialize(input){
  const o={...input};
  const dir=box.folder(o.dir),repo=fs.realpathSync.native(path.resolve(__dirname,'../..'));
  need(dir===o.dir&&!box.inside(repo,dir)&&!box.inside(dir,repo));
  if(o.checkCatalog||o.upgradeCatalog)return catalogOnly(o);
  const grant=path.join(dir,'execution.json'),storage=path.join(dir,'service-check');
  if(o.check){
    const previous=read(dir,'execution.json');
    o.spaces=previous.spaces===true;
    o.free=previous.resources.some(x=>x.id==='opencode-free');
    o.catalog=previous.resources.some(x=>x.id==='opencode-catalog');
    o.model=previous.resources.find(x=>x.id==='codex-read')?.model||'';
    if(!o.port){
      const value=read(dir,'local.json').providers.localbench.endpoint;
      o.port=Number(/^http:\/\/127\.0\.0\.1:(\d+)\/v1$/.exec(value)?.[1]);
    }
  }else need(!fs.readdirSync(dir).length,'签发目录必须是新建的空目录。');
  if(o.model){
    need(o.codex&&path.isAbsolute(o.codex)&&!o.codex.startsWith('\\\\'),'请指定已安装的本机 Codex 程序。');
    o.codex=permit.executable(fs.realpathSync.native(o.codex),'codex');
  }
  const models=await discover(o.discovery||o.port);
  const local=profile(models,o.port),scope=plan(o),server=o.spaces?runtime(o):null;
  if(!o.check){
    fs.mkdirSync(scope.root,{mode:0o700});
    if(!o.spaces){
      write(scope.root,'README.md',readme);
      write(scope.root,'sum.js',sample);
    }
    save(dir,'local.json',local);
    if(o.free)save(dir,'free.json',freeProfile);
    if(o.catalog)save(dir,'catalog.json',catalogProfile);
    if(server)save(dir,'ollama-runtime.json',server);
  }
  need(equal(read(dir,'local.json'),local),'本机模型目录或端口发生变化，请使用新目录重新签发。');
  if(o.free)need(equal(read(dir,'free.json'),freeProfile));
  if(o.catalog)need(equal(read(dir,'catalog.json'),catalogProfile));
  if(server)need(equal(read(dir,'ollama-runtime.json'),server),'Ollama 安装、路径或指纹发生变化。');
  const issued=o.check?null:permit.issue(scope,o.minutes);
  const policy=issued?.permit||read(dir,'execution.json');
  const {expiresAt,codeHash,resources,...fields}=policy;
  need(equal({...fields,resources:resources.map(({binaryHash,...r})=>r)},scope),'授权资源、程序路径或目录范围已发生变化。');
  permit.validate(policy,storage);
  const checks=resources.map(r=>{
    need(/^[0-9a-f]{64}$/.test(r.binaryHash));
    permit.executable(r.exe,r.channel,r.binaryHash);
    return inspectProgram(r,dir,models);
  });
  if(issued){
    if(!o.spaces)write(dir,'activation.txt',issued.code+'\n');
    save(dir,'execution.json',policy);
  }
  const env=desktop.environment(desktop.parse(['--execution',grant,'--data-dir',storage]));
  need(env.JIEPAI_REAL==='1'&&env.JIEPAI_EXEC_CONFIG===grant);
  return {ok:true,action:o.check?'checked':'issued',execution:grant,expiresAt,spaces:o.spaces,
    files:scope.files,write:[],port:o.port,discoveryPort:o.discovery||o.port,resources:checks,
    ...(o.spaces?{}:issued?{activationFile:path.join(dir,'activation.txt')}:{})};
}
if(require.main===module){
  Promise.resolve().then(()=>{
    need(process.platform==='win32'&&process.argv.length===3);
    const input=JSON.parse(process.argv[2]);
    need(input.dir===process.cwd());
    return initialize(input);
  }).then(result=>console.log(JSON.stringify(result))).catch(e=>{
    console.error(e.safe||e.expose?e.message:'无法完成本机只读校验，请检查程序、配置目录与模型列表。');
    process.exitCode=1;
  });
}
module.exports={modelNames,discover,profile,plan,initialize,catalogOnly};
