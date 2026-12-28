'use strict';
// Worker-side only. Never import plugins, project settings, arbitrary headers or CLI arguments.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {ensure}=require('./contracts.cts');
const Roles=require('./role-models.cjs');
const Network=require('./cli-network.cjs');
const maxBytes=2*1024*1024;
const safeId=id=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.+-]{0,79}$/.test(id)&&!['__proto__','constructor','prototype'].includes(id);
const loopback=h=>['localhost','[::1]','127.0.0.1'].includes(h);
const warning=code=>Object.assign(Error('OpenCode model discovery failed'),{catalogWarning:code,reason:'NO_MODEL'});
function endpoint(value){
  ensure(typeof value==='string'&&value.length<=512&&!/[{}\s\\]/.test(value));
  const u=new URL(value);
  ensure(!u.username&&!u.password&&!u.search&&!u.hash&&
    (u.protocol==='https:'||u.protocol==='http:'&&loopback(u.hostname)));
  return u.href.replace(/\/+$/,'');
}
function key(value){
  ensure(typeof value==='string'&&/^[\x21-\x7e]{1,8192}$/.test(value)&&!/[{}]/.test(value));
  return value;
}
function parse(text){
  // JSONC support without evaluating the file. Keep comment-like text in strings intact.
  return JSON.parse(text.replace(/^\uFEFF/,'')
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,s=>s[0]==='"'?s:' ')
    .replace(/"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g,s=>s[0]==='"'?s:''));
}
// OpenCode 2 stores /connect separately. Never import another provider's
// credential or reuse the user's CLI database as the agent's working database.
function accountKeys(){
  const root=process.env.XDG_DATA_HOME||path.join(os.homedir(),'.local','share');
  const file=path.join(root,'opencode','opencode.db');
  if(!fs.existsSync(file))return null;
  const stat=fs.lstatSync(file);
  ensure(path.isAbsolute(file)&&stat.isFile()&&stat.nlink===1);
  if(process.platform!=='win32')ensure(stat.uid===process.getuid()&&!(stat.mode&0o022));
  const db=new (require('node:sqlite').DatabaseSync)(file,{readOnly:true});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA busy_timeout=750');
    if(!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='credential'").get()){
      db.close();return null;
    }
    const stmt=db.prepare('SELECT value FROM credential WHERE integration_id=? AND active=1 LIMIT 2');
    return {close:()=>db.close(),get(id){
      const rows=stmt.all(id);
      if(!rows.length)return;
      ensure(rows.length===1);
      const item=JSON.parse(rows[0].value);
      ensure(item.type==='key'||item.type==='api');
      return key(item.key);
    }};
  }catch(e){db.close();throw e;}
}
function configFile(file){
  const stat=fs.lstatSync(file);
  ensure(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<=maxBytes&&path.isAbsolute(file));
  if(process.platform!=='win32')ensure(stat.uid===process.getuid()&&!(stat.mode&0o022));
  return parse(fs.readFileSync(file,'utf8'));
}
function sourceFile(file,allow){
  return resolve([configFile(file)],allow);
}
function resolve(configs,allow){
  const providers=Object.create(null);
  const entries=Object.create(null),disabled=new Set();
  let enabled;
  for(const data of configs){
    Object.assign(entries,data.provider,data.providers);
    for(const id of data.disabled_providers||[])if(safeId(id))disabled.add(id);
    if(data.enabled_providers)enabled=new Set(data.enabled_providers);
  }
  const replaced=[...new Set([...Object.keys(entries),...disabled])].filter(id=>safeId(id)&&(!allow||allow.includes(id)));
  let issue=false;
  let accounts;
  try{for(const id of replaced){
    const p=entries[id];
    if(disabled.has(id)||enabled&&!enabled.has(id))continue;
    if(!safeId(id)||!p||!['@ai-sdk/openai-compatible','@opencode/ai/providers/openai-compatible',
       '@ai-sdk/openai','@opencode/ai/providers/openai'].includes(p.npm||p.package))continue;
    try{
      const settings=p.options||p.settings;
      const url=endpoint(settings.baseURL);
      const ref=typeof settings.apiKey==='string'&&/^\{env:([A-Z][A-Z0-9_]{0,65}_(?:API_KEY|TOKEN))\}$/.exec(settings.apiKey);
      if(accounts===undefined)accounts=accountKeys();
      const token=accounts?.get(id)??(ref?process.env[ref[1]]:settings.apiKey);
      if(!token&&!loopback(new URL(url).hostname)){issue=true;continue;}
      const item={endpoint:url};
      if(token)item.key=key(token);
      if(p.whitelist)ensure(Array.isArray(p.whitelist));
      if(p.blacklist)ensure(Array.isArray(p.blacklist));
      if(p.whitelist)item.only=p.whitelist.filter(n=>typeof n==='string');
      if(p.blacklist)item.except=p.blacklist.filter(n=>typeof n==='string');
      if(p.npm==='@ai-sdk/openai'||p.package==='@opencode/ai/providers/openai')item.openai=true;
      providers[id]=item;
    }catch{issue=true;}
  }}finally{accounts?.close();}
  return {providers,issue,replaced};
}
function personal(){
  const home=os.homedir();
  const base=process.env.XDG_CONFIG_HOME||path.join(home,'.config');
  const files=['config.json','opencode.json','opencode.jsonc'].map(n=>path.join(base,'opencode',n));
  if(process.env.OPENCODE_CONFIG&&path.isAbsolute(process.env.OPENCODE_CONFIG))files.push(process.env.OPENCODE_CONFIG);
  const configs=[];
  for(const f of new Set(files)){
    if(!fs.existsSync(f))continue;
    try{
      configs.push(configFile(f));
    }catch{return {providers:{},issue:true,invalid:true};}
  }
  return resolve(configs);
}
// The optional service is visible only to the execution account. Both ends
// know the fixed socket path. No user-supplied path or project data goes over it.
const socketPath='/run/jiepai-opencode.sock';
function fromSocket(){
  const stat=fs.lstatSync(socketPath);
  ensure(stat.isSocket()&&stat.uid===process.getuid()&&!(stat.mode&0o077));
  const bytes=require('node:child_process').execFileSync(process.execPath,[__filename,'--receive'],{
    env:{NODE_DISABLE_COMPILE_CACHE:'1'},stdio:['ignore','pipe','ignore'],maxBuffer:262144,timeout:3500});
  try{
    const result=JSON.parse(bytes.toString('utf8'));
    ensure(result.providers&&Object.keys(result.providers).length<=32);
    for(const [id,item] of Object.entries(result.providers)){
      ensure(safeId(id));endpoint(item.endpoint);if(item.key!==undefined)key(item.key);
    }
    return result;
  }finally{bytes.fill(0);}
}
function read(resource,profile){
  if(profile.freeOnly||profile.localOnly||profile.loginData)return null;
  if(!resource.profileFile&&process.platform==='linux'&&process.env.JIEPAI_OPENCODE_BRIDGE==='1'){
    const selected=fromSocket();
    ensure(!selected.issue&&Object.keys(selected.providers).length>0);
    return selected;
  }
  if(resource.id==='opencode-catalog'&&resource.profileFile)return personal();
  return null;
}
function validateModel(id,name){
  if(typeof name!=='string'||name.includes('#')||['constructor','prototype','__proto__'].includes(name))return false;
  try{Roles.identifier(id+'/'+name);return true;}catch{return false;}
}
async function list(id,p,signal){
  const url=endpoint(p.endpoint)+'/models';
  const headers={Accept:'application/json'};
  if(p.key!==undefined)headers.Authorization='Bearer '+key(p.key);
  return Network.probe(signal,()=>readList(id,p,url,headers,signal));
}
async function readList(id,p,url,headers,signal){
  const timeout=AbortSignal.timeout(8500);
  let res;
  try{
    res=await fetch(url,{headers,method:'GET',redirect:'manual',credentials:'omit',
      signal:signal?AbortSignal.any([signal,timeout]):timeout});
    if(!res.ok){
      await res.body?.cancel();
      const issue=warning([401,403].includes(res.status)?'UPSTREAM_AUTH':'UPSTREAM_UNAVAILABLE');
      issue.retryProbe=[408,502,503,504].includes(res.status);
      throw issue;
    }
    const bytes=[];let size=0;
    for await(const chunk of res.body){
      size+=chunk.length;
      if(size>maxBytes)throw warning('UPSTREAM_FORMAT');
      bytes.push(chunk);
    }
    let body;
    try{body=JSON.parse(Buffer.concat(bytes).toString('utf8'));}catch{throw warning('UPSTREAM_FORMAT');}
    const rows=Array.isArray(body)?body:body?.data??body?.models;
    if(!Array.isArray(rows)||rows.length>32768||body?.has_more===true)throw warning('UPSTREAM_FORMAT');
    const names=new Set();
    for(const row of rows){
      const n=typeof row==='string'?row:row?.id;
      if(!validateModel(id,n)||p.only&&!p.only.includes(n)||p.except?.includes(n)||
        p.key&&(n===p.key||p.key.length>=6&&n.includes(p.key)))continue;
      names.add(id+'/'+n);
    }
    if(!names.size)throw warning('UPSTREAM_EMPTY');
    return [...names];
  }catch(e){
    if(signal?.aborted)throw Object.assign(Error('Cancelled'),{reason:'CANCELLED'});
    if(e.catalogWarning)throw e;
    const issue=warning('UPSTREAM_UNAVAILABLE');
    issue.retryProbe=timeout.aborted||e.name==='TimeoutError'||Network.offline.test(e.cause?.code||e.code||e.message);
    throw issue;
  }
}
async function discover(source,base,signal){
  const items=Object.entries(source.providers);
  const custom=new Set([...items.map(([id])=>id),...source.replaced||[]]);
  const names=base.filter(name=>!custom.has(name.split('/')[0]));
  const issues=new Set(source.issue?['UPSTREAM_FORMAT']:[]);
  if(items.length>32)throw warning('UPSTREAM_FORMAT');
  let next=0;
  async function worker(){
    while(next<items.length){
      const [id,p]=items[next++];
      try{names.push(...await list(id,p,signal));}
      catch(e){if(signal?.aborted)throw e;issues.add(e.catalogWarning||'UPSTREAM_UNAVAILABLE');}
    }
  }
  await Promise.all(Array.from({length:Math.min(4,items.length)},worker));
  const catalog=Roles.parse(names.join('\n'));
  const catalogWarning=issues.has('UPSTREAM_AUTH')?'UPSTREAM_AUTH':issues.size>1?'UPSTREAM_PARTIAL':[...issues][0];
  if(!catalog.length)throw warning(catalogWarning||'UPSTREAM_EMPTY');
  return {catalog,...catalogWarning?{catalogWarning}:{}};
}
module.exports={sourceFile,personal,read,endpoint,key,discover,list,safeId,validateModel};
if(require.main===module){
  try{
    if(process.platform!=='linux')throw Error();
    if(process.argv[2]==='--provide'){
      ensure(process.env.INVOCATION_ID&&fs.fstatSync(1).isSocket());
      const allowed=process.argv.slice(4);
      ensure(allowed.length&&allowed.every(safeId));
      const result=sourceFile(process.argv[3],allowed);
      if(!result.issue)process.stdout.write(JSON.stringify(result));
    }else if(process.argv[2]==='--receive'){
      ensure(fs.fstatSync(1).isSocket()||fs.fstatSync(1).isFIFO());
      const sock=require('node:net').connect(socketPath);
      sock.setTimeout(2600,()=>sock.destroy());
      sock.on('error',()=>{process.exitCode=1;});
      sock.pipe(process.stdout);
    }else throw Error();
  }catch{process.exitCode=1;}
}
