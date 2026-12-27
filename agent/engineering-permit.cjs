'use strict';
const fs=require('node:fs'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const {object,ensure,choice,integer,reject,string}=require('./contracts.cts');
const {folder,inside,pathName,safeText,regular}=require('./workbox.cjs');
const {hash}=require('./database.cjs');
const {binaryHash}=require('./permit.cjs');
const {stable}=require('../dist/project-access.js');
const app=path.resolve(__dirname,'..');
const label=x=>safeText(string(x,96)).trim();
const key=x=>{ensure(/^[a-z][a-z0-9-]{0,47}$/.test(string(x,48)));return x;};
const cross=(a,b)=>inside(a,b)||inside(b,a);
const actions=['propose','merge','restore','reclaim','review','test'];
function identity(root){
  const absolute=path.resolve(root);
  return hash(process.platform==='win32'?absolute.toLowerCase():absolute);
}
function absolute(value){
  ensure(path.isAbsolute(string(value,1000))&&!/^\\\\|^\/\//.test(value),'请选择本机绝对目录。');
  return path.resolve(value);
}
function allowed(value){
  const name=pathName(value);
  ensure(!/(?:^|\/)(?:vendor|dist-credentials|secrets?|backups?|vault|passwords?)(?:\/|$)|(?:^|[._-])(?:pem|pfx|cert|p12|env|kdbx|ssh|private|credentials?|auth|secrets?|tokens?|keystore|wallet|settings)(?:[._-]|$)/i.test(name),
    '授权清单不能含敏感路径。');
  return name;
}
function source(raw,storage,file){
  object(raw,['key','label','root','kind','code','assets','allow','create']);
  const root=absolute(raw.root),kind=choice(raw.kind,['git','snapshot','hybrid']);
  ensure(!cross(app,root)&&(!storage||!cross(storage,root))&&(!file||!inside(root,file)),'工程、运行库、授权文件和工作台必须分开。');
  folder(path.dirname(root));
  ensure(path.basename(root)&&!/[. ]$/.test(root));
  if(fs.existsSync(root))folder(root);
  else ensure(raw.create===true,'来源目录不存在，且未授权创建。');
  ensure(Array.isArray(raw.code)&&Array.isArray(raw.assets)&&Array.isArray(raw.allow));
  const code=raw.code.map(allowed),assets=raw.assets.map(allowed),files=code.concat(assets);
  ensure(files.length&&files.length<=500&&new Set(files.map(f=>f.toLowerCase())).size===files.length,'请指定 1 至 500 个不重复文件。');
  ensure((kind==='snapshot')===!code.length&&(kind==='git')===!assets.length,'Git 管理代码，文件夹快照管理资料，混合模式两者都需要。');
  const allow=[...new Set(raw.allow.map(a=>choice(a,actions)))];
  return {key:key(raw.key),label:label(raw.label),root,identity:identity(root),kind,code,assets,files,allow,create:raw.create===true};
}
function program(value,pattern,roots,seal){
  if(!value)return null;
  object(value,['path','digest']);
  const exe=absolute(value.path);
  ensure(pattern.test(path.basename(exe))&&!roots.some(dir=>inside(dir,exe)),'程序须独立放在工程与运行目录外。');
  folder(path.dirname(exe));
  if(/^git(?:\.exe)?$/i.test(path.basename(exe))){
    // Git for Windows may use several hard links to one signed installation image.
    const st=fs.lstatSync(exe);
    ensure(st.isFile()&&!st.isSymbolicLink()&&path.relative(fs.realpathSync.native(exe),exe)==='');
  }else regular(exe);
  const digest=binaryHash(exe);
  if(!seal&&digest!==value.digest)reject(403,'PROGRAM_CHANGED','节点工具已更改，请重新签发授权。');
  return {path:exe,digest};
}
function validate(raw,storage,file,seal=false){
  object(raw,['sources','git','ocr','reviewer','tests','expiresAt','codeHash']);
  const expiresAt=integer(raw.expiresAt,1);
  if(expiresAt<=Date.now())reject(403,'GRANT_EXPIRED','工程授权已经到期。');
  ensure(/^[a-f0-9]{64}$/.test(raw.codeHash));
  ensure(Array.isArray(raw.sources)&&raw.sources.length>0&&raw.sources.length<=20);
  const sources=raw.sources.map(x=>source(x,storage,file));
  for(const [i,s] of sources.entries())for(const t of sources.slice(i+1))ensure(t.key!==s.key&&!cross(t.root,s.root),'来源标识或目录重叠。');
  const roots=sources.map(s=>s.root).concat(storage?[storage,app]:[app]);
  const git=program(raw.git,/^git(?:\.exe)?$/i,roots,seal);
  const ocr=program(raw.ocr,/^(?:ocr|opencodereview)(?:\.exe)?$/i,roots,seal);
  let reviewer=null;
  if(raw.reviewer){
    object(raw.reviewer,['model','digest']);
    const {model,digest}=raw.reviewer;
    ensure(ocr&&/^[A-Za-z0-9][\w./-]*(?::[\w.-]+)?$/.test(string(model,128))&&!/cloud|\.\./i.test(model)&&/^[a-f0-9]{64}$/.test(digest),
      '独立审查必须固定本机模型标识及已安装的权重清单摘要。');
    reviewer={model,digest};
  }
  ensure(git||!ocr&&sources.every(s=>s.kind==='snapshot'),'代码工程或独立审查需要指定 Git。');
  const tests=(raw.tests||[]).map(x=>{
    object(x,['key','label','path','digest']);
    const entry=program({path:x.path,digest:x.digest},/^[\p{L}\p{N}._ -]+\.cjs$/u,roots,seal);
    ensure(entry&&regular(entry.path).size<=256*1024);
    return {...entry,key:key(x.key),label:label(x.label)};
  });
  ensure(tests.length<=50&&new Set(tests.map(x=>x.key)).size===tests.length);
  return {sources,git,ocr,reviewer,tests,expiresAt,codeHash:raw.codeHash,digest:hash(stable(raw))};
}
function issue(input,minutes=60){
  object(input,['sources','git','ocr','reviewer','tests']);
  const code=randomBytes(24).toString('hex');
  const value=validate({...input,expiresAt:Date.now()+integer(minutes,1,10080)*60000,codeHash:hash(code)},null,null,true);
  return {permit:{...input,git:value.git,ocr:value.ocr,tests:value.tests,expiresAt:value.expiresAt,codeHash:value.codeHash},code};
}
function read(file,storage){
  try{
    if(!file||!path.isAbsolute(file)||inside(app,file)||inside(storage,file)||regular(file).size>256*1024)
      reject(403,'ENGINE_OFF','需要在工程节点指定独立的授权文件。');
    folder(path.dirname(file));
    return validate(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),storage,file);
  }catch(e){if(e.expose)throw e;reject(403,'ENGINE_BAD','工程许可不可用，请核对路径、工具和文件。');}
}
function required(s,operation){
  if(!s.allow.includes(operation))reject(403,'RIGHTS','本机未授权该操作。');
}
if(require.main===module){
  try{
    const [src,out,minutes]=process.argv.slice(2);
    const data=JSON.parse(fs.readFileSync(src,'utf8').replace(/^\uFEFF/,''));
    const {permit,code}=issue(data,Number(minutes||60));
    const destination=path.resolve(out);
    folder(path.dirname(destination));
    ensure(!inside(app,destination)&&!permit.sources.some(s=>inside(s.root,destination)),'请把授权保存在工作台和工程以外。');
    fs.writeFileSync(destination,JSON.stringify(permit,null,2),{flag:'wx',mode:0o600});
    console.log('仅供本机输入的一次性授权码，请勿保存到日志。有效至 '+new Date(permit.expiresAt).toLocaleString('zh-CN'));
    console.log(code);
  }catch(e){console.error(e.expose?e.message:'签发失败，请使用 node agent/engineering-permit.cjs 输入配置 新授权文件 分钟数');process.exitCode=1;}
}
module.exports={issue,validate,read,required,allowed,identity};
