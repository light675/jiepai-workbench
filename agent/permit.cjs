'use strict';
// A permit is made on the execution host. Browser input can select a configured resource, never a program or directory.
const fs=require('node:fs'),path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const {reject,ensure,object,choice,string,integer,noCredentials}=require('./contracts.cts');
const {hash}=require('./database.cjs');
const {folder,regular,inside,inspect,pathName}=require('./workbox.cjs');
const {stable}=require('../dist/project-access.js');
const {normalize}=require('./resource-policy.cjs');
const root=fs.realpathSync(path.resolve(__dirname,'..'));
const Roles=require('./role-models.cjs');
const channels=['codex','opencode'];
function binaryHash(file){
  const data=Buffer.alloc(1024*1024),sha=createHash('sha256');
  const fd=fs.openSync(file,'r');
  try{
    let count;
    while((count=fs.readSync(fd,data,0,data.length,null))>0)sha.update(data.subarray(0,count));
    return sha.digest('hex');
  }finally{fs.closeSync(fd);}
}
function executable(file,channel,pin){
  if(!path.isAbsolute(string(file,1024))||/^\\\\/.test(file)||path.basename(file).toLowerCase()!==channel+(process.platform==='win32'?'.exe':''))
    reject(422,'PROGRAM','请使用工作端已核对的 Codex、OpenCode 或 agy 可执行文件。');
  const abs=path.resolve(file);
  if(inside(root,abs)||!fs.existsSync(abs))reject(422,'NO_CLI','找不到批准的本机命令行程序。');
  const st=fs.lstatSync(abs);
  ensure(st.isFile()&&!st.isSymbolicLink(),'执行程序必须是普通可执行文件。');
  ensure(path.relative(abs,fs.realpathSync.native(abs))==='','程序路径不得经过映射链接。');
  fs.accessSync(abs,fs.constants.X_OK);
  if(pin&&binaryHash(abs)!==pin)reject(403,'CHANGE','CLI 文件已变化，请重新签发授权。');
  return abs;
}
function resource(x,spaces=false,worker=false){
  object(x,['id','channel','model','provider','alias','mode','exe','endpoint','timeoutSec','terms','binaryHash','profileFile']);
  if(x.profileFile!==undefined){
    ensure(Roles.dynamic(x)&&path.isAbsolute(string(x.profileFile,1024)),'专用账号文件只允许在工作端指定绝对路径。');
    folder(path.dirname(x.profileFile));regular(x.profileFile);
  }
  if(x.binaryHash!==undefined)ensure(/^[0-9a-f]{64}$/.test(x.binaryHash));
  ensure(/^[a-z][a-z0-9-]{0,50}$/.test(string(x.id,51)));
  const remoteSubscription=worker===true&&Roles.subscription(x);
  choice(x.channel,remoteSubscription?['codex','agy']:channels);choice(x.mode,['read','patch']);integer(x.timeoutSec,5,1800);
  if(!remoteSubscription&&!Roles.dynamic(x)&&!(spaces===true&&Roles.codexRole(x)))ensure(/^[A-Za-z0-9][a-zA-Z0-9_./:+#-]{0,158}$/.test(string(x.model,160))&&!x.model.includes('..'),'模型标识无效。');
  string(x.alias,60);string(x.provider,60);string(x.exe,1024);string(x.endpoint,300,true);
  noCredentials([x.alias,x.provider,x.endpoint,x.model]);
  if(remoteSubscription){
    ensure(x.mode==='read'&&x.endpoint===''&&!x.profileFile,'按角色选模的订阅工具只接受执行端登录的文本对话。');
  }else if(x.channel==='codex'){
    // patch authorizes checked edits in the service's copy. The CLI itself always runs read-only.
    ensure(!x.endpoint&&x.terms==='subscription','Codex 仅允许现有 ChatGPT 登录，不可覆盖接口地址。');
  }else if(Roles.dynamic(x)){
    ensure(!x.endpoint,'按角色选模使用节点 OpenCode 的服务配置，不能从工作区覆盖地址。');
  }else if(x.model.startsWith('ollama/')){
    ensure(x.terms==='local','本地模型需标注为 local。');
    let url;
    try{url=new URL(x.endpoint);}catch{reject(422,'ENDPOINT','请指定本机 Ollama /v1 地址。');}
    ensure(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port&&url.pathname==='/v1'&&!url.search&&!url.hash&&!url.username&&!url.password,
      '本地 OpenCode 只连接显式指定的回环 Ollama 服务。');
  }else {
    ensure(Roles.free(x.model)&&!x.endpoint&&x.terms==='free','旧式免费许可仅接受指定免费模型。其他模型请使用按角色选模的 OpenCode 许可。');
  }
  return {...x,exe:path.resolve(x.exe)};
}
function validate(input,storage){
  object(input,['label','root','files','write','resources','expiresAt','codeHash','spaces']);
  noCredentials(input.label);
  const label=string(input.label,80),base=folder(input.root);
  ensure(!inside(root,base)&&!inside(base,root),'授权目录与工作台源码必须分开。');
  if(storage)ensure(!inside(storage,base)&&!inside(base,storage),'工作目录不得与运行库重叠。');
  ensure(Array.isArray(input.files)&&input.files.length>0&&input.files.length<=48);
  const files=input.files.map(pathName);
  ensure(Array.isArray(input.write)&&input.write.every(n=>files.includes(n)));
  ensure(Array.isArray(input.resources)&&input.resources.length>0&&input.resources.length<=32);
  const resources=input.resources.map(x=>resource(x,input.spaces===true));
  if(input.spaces!==undefined){
    ensure(input.spaces===true&&path.basename(base)==='workspaces'&&input.files.length===1&&
      input.files[0]==='README.md'&&!input.write.length&&resources.every(x=>x.mode==='read'&&
        (x.channel==='codex'||Roles.dynamic(x)&&x.profileFile)),
      '独立工作区只允许按项目分隔的只读资源。');
  }
  for(const r of resources)if(r.profileFile)ensure(!inside(root,r.profileFile)&&!inside(base,r.profileFile)&&(!storage||!inside(storage,r.profileFile)),
    '专用账号文件不得在源代码、运行数据或已授权的工程目录内。');
  ensure(resources.every(r=>path.isAbsolute(input.resources.find(i=>i.id===r.id).exe)&&!inside(base,r.exe)&&(!storage||!inside(storage,r.exe))));
  ensure(new Set(resources.map(x=>x.id)).size===resources.length);
  ensure(!resources.some(x=>x.mode==='patch')||input.write.length,'写入资源必须指定允许修改的文件。');
  const expiresAt=integer(input.expiresAt,1);
  if(expiresAt<=Date.now())reject(403,'GRANT_EXPIRED','本机授权已过期。');
  ensure(/^[0-9a-f]{64}$/.test(string(input.codeHash,64)),'请先在执行端生成一次性授权码。');
  return {label,root:base,files,write:input.write,resources,expiresAt,codeHash:input.codeHash,policyHash:hash(stable(input)),...(input.spaces?{spaces:true}:{})};
}
function issue(input,minutes=60){
  object(input,['label','root','files','write','resources','spaces']);
  const code=randomBytes(24).toString('hex');
  const permit={...input,expiresAt:Date.now()+integer(minutes,1,input.spaces?129600:10080)*60000,codeHash:hash(code)};
  const cfg=validate(permit);
  if(!cfg.spaces)inspect(cfg.root,cfg.files);
  permit.resources=cfg.resources.map(r=>{
    const exe=executable(r.exe,r.channel,r.binaryHash);
    return {...r,exe,binaryHash:binaryHash(exe)};
  });
  return {permit,code};
}
function config(file,storage){
  try{
    if(!file||!path.isAbsolute(file)||inside(root,file)||inside(storage,file)||regular(file).size>65536)
      reject(403,'NO_PERMIT','尚未配置独立的本机授权文件。');
    folder(path.dirname(file));
    const policy=validate(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),storage);
    ensure(!inside(policy.root,file),'授权文件请保存在工程目录之外。');
    if(policy.spaces)ensure(path.dirname(file)===path.dirname(policy.root)&&
      policy.resources.every(x=>x.binaryHash),'独立工作区需要同目录的已签发程序许可。');
    return policy;
  }catch(error){
    if(error.expose)throw error;
    reject(403,'BAD_PERMIT','本机授权文件无法读取，请核对后再启用。');
  }
}
// The optional Antigravity companion is consumed only by V11 text chat.
// Never append it to config(), which also authorizes project workspaces.
function agyCompanion(file,cfg,storage){
  const pin=path.join(path.dirname(file),'agy.json');
  if(!cfg.spaces||!fs.existsSync(pin))return null;
  ensure(!cfg.resources.some(r=>r.id==='agy-read')&&regular(pin).size<=8192);
  const value=JSON.parse(fs.readFileSync(pin,'utf8').replace(/^\uFEFF/,''));
  object(value,['version','exe','binaryHash']);
  ensure(value.version===1&&typeof value.binaryHash==='string'&&/^[0-9a-f]{64}$/.test(value.binaryHash));
  const exe=executable(value.exe,'agy');
  ensure(!inside(cfg.root,exe)&&!inside(storage,exe));
  return {id:'agy-read',channel:'agy',provider:'Antigravity',alias:'本机 Antigravity',mode:'read',
    terms:'subscription',model:'@role',timeoutSec:240,endpoint:'',exe,binaryHash:value.binaryHash};
}
function match(x,model,node,account){
  return node.type==='local'&&node.enabled&&model.enabled&&model.channel===x.channel&&(Roles.dynamic(x)||Roles.codexRole(x)||Roles.agyRole(x)||model.name===x.model)&&
    model.endpoint===x.endpoint&&normalize(account.provider)===normalize(x.provider)&&normalize(account.alias)===normalize(x.alias);
}
if(require.main===module){
  try{
    const [source,destination,ttl]=process.argv.slice(2);
    if(!source||!destination)throw Error();
    const input=JSON.parse(fs.readFileSync(source,'utf8').replace(/^\uFEFF/,''));
    const {permit,code}=issue(input,Number(ttl||60));
    const dest=path.resolve(destination);
    ensure(!inside(root,dest)&&!inside(input.root,dest),'请在工程与工作台之外另存授权文件。');
    folder(path.dirname(dest));
    fs.writeFileSync(dest,JSON.stringify(permit,null,2),{flag:'wx',mode:0o600});
    console.log('授权截止 '+new Date(permit.expiresAt).toLocaleString('zh-CN')+'。请仅在当前本机工作台中输入以下一次性授权码，不要保存到日志。');
    console.log(code);
  }catch(e){
    console.error(e.expose?e.message:'生成失败。请检查路径、程序以及输出文件是否已存在。用法 node agent/permit.cjs 输入配置 新授权文件 分钟数');
    process.exitCode=1;
  }
}
module.exports={executable,resource,validate,issue,config,match,binaryHash,agyCompanion};
