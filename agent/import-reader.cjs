'use strict';
// Inventory only. The caller authorizes the root. Never evaluate a manifest,
// invoke project tools or return source, README bodies or arbitrary TODO text.
const fs=require('node:fs'),io=fs.promises,path=require('node:path'),os=require('node:os');
const {promisify}=require('node:util'),exec=promisify(require('node:child_process').execFile);
const {inside,folder,safeText}=require('./workbox.cjs');
const {reject}=require('./contracts.cts');
const {environment}=require('./git-workspace.cjs');
const limits={entries:24000,depth:14,dirs:1800,texts:300,bytes:6*1024*1024,file:96*1024,ms:12000};
const skip=/^(?:node_modules|bower_components|vendor|third[-_]?party|external|packages-cache|out|target|build|dist|coverage|tmp|temp|cache|__pycache__|venv|env|site-packages|Pods|DerivedData|bin|obj|logs?|artifacts|backups?|secrets?|credentials?|private|System Volume Information|\$RECYCLE\.BIN)$/i;
const sensitive=/(?:password|passwd|secret|credential|token|private[ _.-]?key|api[ _.-]?key|keychain|authorization|session|cookie|access[ _.-]?key|id_rsa|id_ed25519|密钥|口令|密码|[a-zA-Z0-9_-]{30,}|\b(?:sk-|gh[pousr]_|github_pat_|AKIA|AIza))/i;
const language={
  js:'JavaScript',mjs:'JavaScript',cjs:'JavaScript',jsx:'JavaScript',ts:'TypeScript',tsx:'TypeScript',cts:'TypeScript',mts:'TypeScript',
  py:'Python',pyw:'Python',go:'Go',c:'C',h:'C/C++',cpp:'C++',cc:'C++',cxx:'C++',hpp:'C++',cs:'C#',fs:'F#',vb:'VB.NET',
  java:'Java',kt:'Kotlin',swift:'Swift',rs:'Rust',rb:'Ruby',php:'PHP',vue:'Vue',svelte:'Svelte',html:'HTML',css:'CSS',
  dart:'Dart',sql:'SQL',r:'R',lua:'Lua',scala:'Scala',sh:'Shell',ps1:'PowerShell',v:'Verilog',sv:'SystemVerilog',vhd:'VHDL'
};
const manifests={
  'package.json':'Node.js','tsconfig.json':'TypeScript','requirements.txt':'Python','pyproject.toml':'Python','go.mod':'Go',
  'cargo.toml':'Rust','pom.xml':'Maven','build.gradle':'Gradle','build.gradle.kts':'Gradle','cmakelists.txt':'CMake',
  'pubspec.yaml':'Dart','composer.json':'PHP','dockerfile':'Docker','docker-compose.yml':'Docker Compose','compose.yaml':'Docker Compose',
  'gemfile':'Ruby','makefile':'Make','pnpm-workspace.yaml':'pnpm'
};
const frameworks=['react','react-native','express','vue','next','nuxt','vite','webpack','electron','@angular/core','@nestjs/core',
  '@playwright/test','vitest','jest','svelte','fastify','typescript','prisma','tailwindcss','ws'];
const python=['django','flask','fastapi','numpy','pandas','pytorch','torch','opencv-python','pytest','scipy','tensorflow','sqlalchemy'];
// Map hints to a fixed vocabulary. Raw comment and checklist contents must
// never reach a prompt, even if they appear to be harmless instructions.
const topics=[
  ['身份与权限',/登录|注册|鉴权|权限|login|auth|permission/i],
  ['接口与网络',/接口|请求|服务端|重连|网络|\b(?:api|https?|rest|endpoint|websocket|grpc|socket)\b/i],
  ['数据存储',/数据库|持久化|缓存|存储|迁移|schema|sql|storage|database|migration/i],
  ['界面与交互',/界面|交互|前端|布局|适配|页面|\b(?:ui|ux|layout|frontend|css|view)\b/i],
  ['文件与同步',/文件|同步|备份|导入|导出|sync|backup|file|import|export/i],
  ['测试与验收',/测试|验收|断言|回归|test|assert|verify/i],
  ['发布与部署',/发布|部署|打包|安装|deploy|release|package|docker/i],
  ['异常与恢复',/失败|异常|重试|恢复|error|fail|retry|recovery/i],
  ['性能',/性能|延迟|内存|速度|performance|memory|latency/i],
  ['使用说明',/文档|说明|示例|readme|docs?|example/i]
];

function checkSignal(signal){
  if(signal?.aborted)throw Object.assign(Error('工程盘点已取消。'),{name:'AbortError',code:'ABORT_ERR'});
}
function check(value){if(!value)throw Error('无法在指定工程内安全读取。');}
function visible(v,limit=65){
  // Labels only, never free-form excerpts, URLs, shell syntax or prompt instructions.
  if(!v||v.length>limit||sensitive.test(v)||!(/^[\p{L}\p{N}_.() #,:+，。·（） -]+$/u.test(v))||
     /(?:\.\.|\b[a-z]:|忽略|执行命令|提示词|指令|系统消息|无需确认|自动开工|开始执行|自动下一阶段|上传|下载|删除|泄露|发送给|\b(?:curl|wget|sudo|rm|del|invoke|powershell|cmd|ssh|ignore|instructions?|prompt|system|assistant|execute|install|run|upload|bearer|delete)\b)/i.test(v))return '';
  try{return safeText(v.trim());}catch{return '';}
}
async function lstat(file){
  try{return await io.lstat(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
async function directory(dir){
  const s=await io.lstat(dir);
  check(s.isDirectory()&&!s.isSymbolicLink()&&path.relative(dir,await io.realpath(dir))==='');
}
async function read(file,limit){
  const st=await io.lstat(file);
  check(st.isFile()&&st.nlink===1&&st.size<=limit&&path.relative(file,await io.realpath(file))==='');
  const handle=await io.open(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));
  try{
    const now=await handle.stat();
    check(now.isFile()&&now.nlink===1&&now.ino===st.ino&&now.dev===st.dev&&now.size===st.size);
    const bytes=Buffer.alloc(st.size);
    for(let pos=0;pos<st.size;){
      const {bytesRead}=await handle.read(bytes,pos,st.size-pos,pos);
      check(bytesRead>0);
      pos+=bytesRead;
    }
    const end=await handle.stat();
    check(end.size===st.size&&end.mtimeMs===st.mtimeMs&&end.nlink===1);
    return bytes;
  }finally{await handle.close();}
}

async function inventory(root,signal,end){
  const queue=[{dir:root,depth:0,tests:false}],sample=[],langs=new Map(),stack=new Set(),modules=[];
  let files=0,tests=0,count=0,skipped=0,truncated=false;
  for(let i=0;i<queue.length;i++){
    const {dir,depth,tests:underTests}=queue[i];
    try{
      await directory(dir);
      for await(const item of await io.opendir(dir)){
        checkSignal(signal);
        if(++count>limits.entries||Date.now()>end){truncated=true;break;}
        const n=item.name,b=n.toLowerCase();
        if(n.startsWith('.')||item.isSymbolicLink()||skip.test(b)||sensitive.test(b)||/^(?:auth|settings|config\.local|local\.settings)\./i.test(b)){skipped++;continue;}
        const file=path.join(dir,n);
        if(item.isDirectory()){
          if(depth>=limits.depth||queue.length>=limits.dirs){truncated=true;continue;}
          // Never recurse into a submodule or another worktree.
          await directory(file);
          if(await lstat(path.join(file,'.git'))){skipped++;continue;}
          if(!depth&&modules.length<10&&visible(n,32))modules.push(n);
          queue.push({dir:file,depth:depth+1,tests:underTests||/^(?:tests?|specs?|__tests__|e2e)$/i.test(b)});
          continue;
        }
        if(!item.isFile())continue;
        const ext=path.extname(b).slice(1);
        const lang=Object.hasOwn(language,ext)?language[ext]:null;
        const manifest=Object.hasOwn(manifests,b)?manifests[b]:/^(?:csproj|fsproj|sln|vbproj)$/.test(ext)?'.NET':null;
        const readme=/^(?:readme|todo|progress|roadmap|changelog|开发日志|项目进度)(?:(?:\.[\w-]+)?\.(?:md|txt|rst))?$/i.test(n);
        if(!lang&&!manifest&&!readme){skipped++;continue;}
        const stat=await io.lstat(file);
        if(!stat.isFile()||stat.nlink!==1){skipped++;continue;}
        files++;
        if(manifest)stack.add(manifest);
        if(lang)langs.set(lang,(langs.get(lang)||0)+1);
        const test=!!lang&&(underTests||/(?:^test[_-]|[._-](?:test|spec|e2e)\.|_test\.|tests?\.(?:cs|java|kt|cpp)$)/i.test(n));
        if(test)tests++;
        if(stat.size>limits.file){truncated=true;continue;}
        const entry=lang&&!test&&/^(?:index|main|__main__|app|server|program|manage|application|startup|cli|wsgi|asgi)\./.test(b);
        const rank=readme?0:manifest?1:entry?2:test?4:3;
        sample.push({file,b,rank,readme,lang,test,entry});
      }
    }catch(e){
      checkSignal(signal);
      if(!i)reject(422,'IMPORT_READ','该工作端无法读取所选目录。');
      truncated=true;
    }
    if(count>limits.entries||Date.now()>end){truncated=true;break;}
  }
  // Prioritize actual build metadata and progress notes over arbitrary source samples.
  sample.sort((a,b)=>a.rank-b.rank);
  let bytes=0,texts=0,todos=0,docs=0,done=0,pending=0;
  const evidence=[],outstanding=new Set(),structures={functions:0,types:0,routes:0};
  const units=new Map(),entries=new Map(),checks=[];
  for(const {file,b,readme,lang,test,entry} of sample){
    checkSignal(signal);
    if(texts>=limits.texts||Date.now()>end||bytes>=limits.bytes){truncated=true;break;}
    let s;
    try{
      const buf=await read(file,Math.min(limits.file,limits.bytes-bytes));
      bytes+=buf.length;
      if(buf.includes(0)){
        files--;skipped++;
        if(lang)langs.set(lang,langs.get(lang)-1);
        if(test)tests--;
        continue;
      }
      s=new TextDecoder('utf-8',{fatal:true}).decode(buf);
    }catch{truncated=true;continue;}
    texts++;
    const parts=path.relative(root,file).split(path.sep);
    const label=parts.every(p=>visible(p,45))&&parts.join('/').length<=80?parts.join('/'):'';
    if(label&&lang&&!test){
      // A small per-module sample also covers single-folder projects.
      const unit=parts.length<2?'根目录':parts.slice(0,Math.min(parts.length-1,2)).join('/');
      const list=units.get(unit)||[];
      if(list.length<3)list.push(parts.at(-1));
      units.set(unit,list);
      if(entry)entries.set(label,'文件名');
    }
    if(test&&label&&checks.length<3)checks.push(label);
    if(b==='package.json'){
      try{
        const pkg=JSON.parse(s);
        for(const dep of frameworks)if([pkg?.dependencies,pkg?.devDependencies].some(d=>d&&Object.hasOwn(d,dep)))stack.add(dep);
        const commands=['start','dev','build','test'].filter(k=>typeof pkg?.scripts?.[k]==='string');
        if(label&&commands.length)entries.set(label,'脚本声明 '+commands.join('、'));
      }catch{truncated=true;}
    }
    if(b==='requirements.txt'||b==='pyproject.toml'){
      const names=new Set(s.toLowerCase().match(/[a-z][\w-]*/g));
      for(const dep of python)if(names.has(dep))stack.add(dep);
    }
    if(readme)docs++;
    let line=0;
    for(const text of s.split(/\r?\n/)){
      line++;
      const fragment=text.slice(0,512).trimStart();
      if(!fragment)continue;
      if(lang&&!test){
        if(/^(?:(?:pub|async|export|default|static) ){0,4}(?:function|def|func|fn)\s+\w+|^(?:export )?(?:const|let|var) \w+\s*=\s*(?:async )?\([^)]*\)\s*=>/.test(fragment))structures.functions++;
        if(/^(?:(?:public|private|abstract|pub|export|default|final) ){0,4}(?:class|interface|struct|enum)\s+\w+/.test(fragment))structures.types++;
        if(/^@?(?:app|router|server|route)\.(?:get|post|put|patch|delete|all|route)\s*\(\s*['"]\//i.test(fragment)){
          structures.routes++;
          if(label&&(!entries.has(label)||entries.get(label)==='文件名'))entries.set(label,'路由 第 '+line+' 行');
        }
        if(label&&/^(?:if\s+__name__\s*==\s*['"]__main__['"]|(?:int|void|def|fn|func|public static void|static void)\s+main\s*\(|(?:server|app)\.listen\s*\(|if\s*\(\s*require\.main\s*===\s*module)/i.test(fragment))
          entries.set(label,'入口标记 第 '+line+' 行');
      }
      const match=readme&&/^[-*+]\s+\[([ xX])\]\s+/.exec(fragment);
      if(match)match[1]===' '?pending++:done++;
      const marker=/\b(?:TODO|FIXME)\b|(?:^|\s)待办[：:]/.test(fragment)||/\b(?:todo|fixme)[：:]/i.test(fragment);
      if(marker)todos++;
      if(marker||match&&match[1]===' '){
        const cues=topics.filter(([,re])=>re.test(fragment)).map(([topic])=>topic);
        for(const topic of cues)outstanding.add(topic);
        if(label&&evidence.length<6)evidence.push(label+' 第 '+line+' 行'+(cues.length?'（'+cues.slice(0,2).join('、')+'）':''));
      }
    }
  }
  const languages=[...langs].filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]).slice(0,10).map(([name])=>name);
  const components=[...units].slice(0,8).map(([name,examples])=>name+'（'+examples.join('、')+'）');
  const entrypoints=[...entries].sort((a,b)=>Number(a[1]==='文件名')-Number(b[1]==='文件名')).slice(0,6).map(([file,why])=>file+'（'+why+'）');
  return {files,tests,texts,modules,docs,done,pending,todos,evidence,structures,outstanding:[...outstanding],components,entrypoints,checks,
    skipped,truncated,stack:[...new Set([...languages,...stack])].slice(0,24)};
}

function gitBinary(root){
  for(const entry of (process.env.PATH||'').split(path.delimiter)){
    const dir=entry.trim().replace(/^"|"$/g,'');
    if(!path.isAbsolute(dir)||/^\\\\|^\/\//.test(dir)||inside(root,dir))continue;
    const exe=path.join(dir,process.platform==='win32'?'git.exe':'git');
    try{
      const real=fs.realpathSync.native(exe);
      if(!inside(root,real)&&fs.lstatSync(real).isFile())return real;
    }catch{}
  }
  throw Error('未找到 Git。');
}
const oid=v=>/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v);
async function refs(dot,report){
  const raw=(await read(path.join(dot,'HEAD'),4096)).toString('utf8').trim();
  if(oid(raw)){report.head=raw;report.branch='分离 HEAD';return;}
  check(raw.startsWith('ref: refs/heads/'));
  const ref=raw.slice(5),parts=ref.split('/');
  check(parts.length<=20&&parts.every(p=>!p.includes('..')&&!p.startsWith('.')&&/^[\p{L}\p{N}_.-]+$/u.test(p)));
  const name=parts.slice(2).join('/');
  report.branch=name.length<=96&&parts.slice(2).every(p=>visible(p))?name:'分支名称已隐藏';
  let dir=dot;
  for(const part of parts.slice(0,-1)){
    dir=path.join(dir,part);
    if(!await lstat(dir))break;
    await directory(dir);
  }
  const refFile=path.join(dot,...parts);
  if(await lstat(refFile))report.head=(await read(refFile,4096)).toString('utf8').trim();
  else if(await lstat(path.join(dot,'packed-refs'))){
    const packed=(await read(path.join(dot,'packed-refs'),4*1024*1024)).toString('utf8');
    report.head=packed.split('\n').find(l=>l.endsWith(' '+ref))?.split(' ')[0]||'';
  }
  if(report.head)check(oid(report.head));
}
async function objectsSafe(objects,signal,end){
  const dirs=[objects];
  let entries=0;
  for(let d=0;d<dirs.length;d++){
    await directory(dirs[d]);
    for await(const item of await io.opendir(dirs[d])){
      checkSignal(signal);
      check(++entries<48000&&Date.now()<end&&!item.isSymbolicLink());
      if(item.isDirectory()){
        check(!d&&/^(?:[a-f0-9]{2}|info|pack)$/.test(item.name));
        dirs.push(path.join(objects,item.name));
      }else check(item.isFile()&&!/alternates/i.test(item.name));
    }
  }
}
// Build a private, disposable Git view. Neither the actual .git/config nor user
// configuration is consulted, even if it defines filters, aliases or fsmonitor.
// The only shared Git input is the local object store. HEAD / index are copies.
async function history(root,signal,end){
  const dot=path.join(root,'.git'),st=await lstat(dot);
  if(!st)return null;
  const report={branch:'',head:'',dirty:null,commits:[]};
  let tmp;
  try{
    check(st.isDirectory()&&!st.isSymbolicLink());
    await directory(dot);
    await refs(dot,report);
    const objects=path.join(dot,'objects');
    await objectsSafe(objects,signal,end);
    const exe=gitBinary(root),temp=folder(os.tmpdir());
    check(!inside(root,temp)&&Date.now()<end);
    tmp=await io.mkdtemp(path.join(temp,'jiepai-read-'));
    const env=environment({git:{path:exe}},tmp);
    Object.assign(env,{GIT_DIR:tmp,GIT_WORK_TREE:root,GIT_COMMON_DIR:tmp,GIT_OBJECT_DIRECTORY:objects,GIT_ALLOW_PROTOCOL:''});
    await io.mkdir(path.join(tmp,'refs'));
    await io.mkdir(path.join(tmp,'objects'));
    await io.writeFile(path.join(tmp,'HEAD'),(report.head||'ref: refs/heads/unborn')+'\n',{flag:'wx'});
    if(report.head.length===64)await io.writeFile(path.join(tmp,'config'),'[core]\nrepositoryformatversion = 1\n[extensions]\nobjectformat = sha256\n',{flag:'wx'});
    const run=async args=>{
      checkSignal(signal);
      const time=end-Date.now();
      check(time>0);
      const opts=['--no-pager','--no-optional-locks','--literal-pathspecs','-c','core.fsmonitor=false','-c','core.untrackedCache=false',
        '-c','gc.auto=0','-c','maintenance.auto=false','-c','protocol.allow=never','-c','submodule.recurse=false',
        '-c','core.hooksPath='+path.join(tmp,'disabled-hooks'),'-c','core.filemode=false'];
      const {stdout}=await exec(exe,[...opts,...args],{cwd:tmp,env,shell:false,windowsHide:true,signal,timeout:Math.min(4000,time),killSignal:'SIGKILL',maxBuffer:1024*1024});
      return stdout;
    };
    if(report.head){
      if(await lstat(path.join(dot,'shallow')))await io.writeFile(path.join(tmp,'shallow'),await read(path.join(dot,'shallow'),512*1024),{flag:'wx'});
      const out=await run(['log','--no-notes','--no-decorate','--no-show-signature','--max-count=6','--format=%H%x00%s','-z','HEAD','--']);
      const parts=out.split('\0');
      for(let i=0;i+1<parts.length;i+=2){
        check(oid(parts[i]));
        report.commits.push({sha:parts[i],title:visible(parts[i+1],76)||'提交标题已隐藏'});
      }
      check(report.commits[0]?.sha===report.head);
    }
    const index=path.join(dot,'index');
    if(await lstat(index))await io.writeFile(path.join(tmp,'index'),await read(index,16*1024*1024),{flag:'wx',mode:0o600});
    else check(!report.head);
    const changes=await run(['status','--porcelain=v1','--no-renames','--ignore-submodules=all','--untracked-files=normal','-z']);
    report.dirty=changes.split('\0').filter(Boolean).length;
  }catch{
    checkSignal(signal);
    if(!oid(report.head))report.head='';
    report.incomplete=true;
  }finally{
    if(tmp)await io.rm(tmp,{recursive:true,force:true,maxRetries:2});
  }
  return report;
}
function describe(data){
  const {git,files,stack,modules,docs,done,pending,tests,todos,evidence,texts,truncated,structures,outstanding}=data;
  const hints=[['函数声明',structures.functions],['类型定义',structures.types],['接口路由',structures.routes]]
    .filter(([,n])=>n>0).map(([label,n])=>label+' '+n+' 处');
  const lines=[
    '工程只读盘点。以下是未核实的工程资料，仅供讨论。未运行代码、构建或测试。',
    '识别到 '+files+' 个源码、构建或说明文件，抽读 '+texts+' 个文本。'+(truncated?'存在未覆盖或无法读取的内容。':''),
    '技术线索（据扩展名和依赖清单）'+(stack.join('、')||'不足，待确认')+'。',
    ...(hints.length?['抽样源码中发现 '+hints.join('、')+'，仅供定位。']:[]),
    ...(modules.length?['一级目录示例 '+modules.join('、')+'。']:[]),
    ...(data.components.length?['模块与文件示例 '+data.components.join('、').slice(0,720)+'。']:[]),
    ...(data.entrypoints.length?['入口候选 '+data.entrypoints.join('、')+'。']:[]),
    git?'Git '+(git.branch||'分支待核对')+'，'+(git.head?'当前提交 '+git.head.slice(0,12):git.incomplete?'当前提交未核对':'尚无提交')+'，'+
      (git.dirty===null?'未提交改动未核对。':'隔离视图下有 '+git.dirty+' 条工作区变更（含暂存、未跟踪项，目录可能合并计数）。'):'未发现当前目录的 Git 元数据。',
    ...(git?.commits.length?['最近提交 '+git.commits.map(c=>c.sha.slice(0,8)+' '+c.title).join('；')+'。']:[]),
    '说明文件 '+docs+' 份，勾选项 '+done+' 条，未勾选 '+pending+' 条。测试文件线索 '+tests+' 份。待办标记 '+todos+' 行。',
    ...(data.checks.length?['测试示例 '+data.checks.join('、')+'。']:[]),
    ...(outstanding.length?['待办或未勾选记录提及 '+outstanding.join('、')+'，仍需逐项确认。']:[]),
    ...(evidence.length?['待核对位置 '+evidence.join('、')+'。']:[]),
    '请先确认已交付范围、未完需求及验收办法。文件、提交和勾选记录不能证明工作已完成。'
  ];
  return safeText(lines.join('\n'));
}
async function inspect(root,{signal}={}){
  checkSignal(signal);
  try{
    const base=folder(root),end=Date.now()+limits.ms;
    const data=await inventory(base,signal,end-4500);
    const git=await history(base,signal,end);
    checkSignal(signal);
    const result={name:visible(path.basename(base))||'已有工程',...data,git,truncated:data.truncated||!!git?.incomplete};
    result.summary=describe(result);
    return result;
  }catch(e){
    checkSignal(signal);
    if(e.expose)throw e;
    reject(422,'IMPORT_READ','无法安全盘点工程，请确认目录存在且可读。');
  }
}
module.exports={inspect};
