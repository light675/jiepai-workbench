'use strict';
// Offline only. A moved backup must continue to hit recovery-fence. Only the
// retired original of this user's desktop can continue under its new path.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const {hash,checkedPath,inspect}=require('../../agent/database.cjs');
const {activity}=require('../../windows/host.cjs');
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const real=p=>check(path.isAbsolute(p)&&path.resolve(p)===p&&fs.realpathSync.native(p)===p&&
  fs.lstatSync(p).isDirectory()&&p!==path.parse(p).root,'数据目录必须是本机实际目录。');
function regular(p){
  const s=fs.lstatSync(p);
  check(s.isFile()&&!s.isSymbolicLink()&&s.nlink===1,'发现链接或特殊文件，已拒绝迁移。');
}
function digest(file){
  regular(file);
  const fd=fs.openSync(file,'r'),buf=Buffer.alloc(1024*1024),h=crypto.createHash('sha256');
  try{let n;while((n=fs.readSync(fd,buf,0,buf.length))>0)h.update(buf.subarray(0,n));}
  finally{fs.closeSync(fd)}
  return h.digest('hex');
}
function inventory(root){
  const files=new Map(),dirs=[],stores=[];
  function visit(name){
    const file=path.join(root,name),st=fs.lstatSync(file);
    check(!st.isSymbolicLink()&&fs.realpathSync.native(file)===file,'目录中包含重定向，未执行迁移。');
    if(st.isDirectory()){
      if(name)dirs.push(name);
      for(const f of fs.readdirSync(file).sort())visit(path.join(name,f));
    }else{
      if(path.basename(name)==='runtime.sqlite'){
        const rel=path.dirname(name);
        check(/^(Desktop\/(Main|Demo)\/Service|Agent-17642|Demo-17643)$/.test(rel.split(path.sep).join('/')),'发现额外服务库，需单独核对。');
        stores.push(rel);
      }
      files.set(name,digest(file));
    }
  }
  visit('');
  return {dirs,files,stores};
}
function inspectOwner(folder,original){
  const file=path.join(folder,'runtime.sqlite'),key=path.join(folder,'service.identity');
  regular(file);regular(key);
  const raw=fs.readFileSync(key,'utf8');
  check(/^[a-f0-9-]{36}$/.test(raw),'主控身份不可用。');
  const version=inspect(file);
  check(version>=10,'先用原版本正常升级旧库。');
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    const one=q=>db.prepare(q).get();
    const fp=hash(original+'\n'+raw);
    check(one('SELECT fingerprint FROM service_identity WHERE single=1')?.fingerprint===fp,'原始主控身份不匹配，不可通过迁盘恢复副本。');
    const server={runtime:{health:()=>({ready:true}),monitor:()=>({pending:0})}};
    check(activity(server,{db,version},new Set())==='IDLE'&&
      !(version>=11&&one("SELECT 1 FROM crew_jobs WHERE state IN ('running','stopping')"))&&
      !one("SELECT 1 FROM conversation_calls WHERE state='queued'")&&!one("SELECT 1 FROM capacity_holds WHERE state='held'"),
      '仍有在途或排队工作，请等待完成或先在工作台暂停。');
    check(!one("SELECT 1 FROM changesets WHERE reclaimed_at IS NULL")&&!one("SELECT 1 FROM terminal_tunnels WHERE ended IS NULL"),
      '存在未释放的工作树或隧道，请先处理。');
    return {fp,raw};
  }finally{db.close()}
}
function moveOffline({home,retired,target}){
  const source=path.join(home,'Jiepai');
  for(const p of [home,retired,target])real(p);
  const id=hash(home.toUpperCase()).slice(0,24).toUpperCase();
  check(!fs.existsSync(source)&&path.dirname(retired)===home&&/^Jiepai\.retired-[a-f0-9]{32}$/.test(path.basename(retired)),
    '尚未退役原数据目录。');
  check(!fs.existsSync(path.join(retired,'.jiepai-relocated')),'原目录已迁出，请使用当前目录。');
  check(fs.readdirSync(retired).every(n=>['Desktop','Agent-17642','Demo-17643'].includes(n)),
    '数据根还存有连接配置或其他外部文件，请先单独安排这些路径。');
  check(!fs.readdirSync(target).length&&checkedPath(target)===target&&!target.toLowerCase().startsWith(retired.toLowerCase()+path.sep),
    '目标必须为空且不在原位置之下。');
  const guards=[];
  try{
    const pre=inventory(retired);
    check(pre.stores.includes(path.join('Desktop','Main','Service')),'未发现桌面正式库。');
    const records=pre.stores.map(rel=>{
      const folder=path.join(retired,rel),lock=path.join(folder,'owner.sqlite');
      regular(lock);
      const guard=new DatabaseSync(lock);guards.push(guard);guard.exec('BEGIN IMMEDIATE');
      return {rel,...inspectOwner(folder,path.join(source,rel))};
    });
    const start=inventory(retired);
    for(const name of start.dirs)fs.mkdirSync(path.join(target,name),{mode:0o700});
    for(const name of start.files.keys())
      fs.copyFileSync(path.join(retired,name),path.join(target,name),fs.constants.COPYFILE_EXCL);
    const same=other=>start.files.size===other.files.size&&start.dirs.join('\n')===other.dirs.join('\n')&&
      [...start.files].every(([n,h])=>other.files.get(n)===h);
    check(same(inventory(target))&&same(inventory(retired))&&!fs.existsSync(source),'文件清单校验失败。');
    for(const {rel,fp,raw} of records){
      const dest=path.join(target,rel),file=path.join(dest,'runtime.sqlite');
      check(fs.readFileSync(path.join(dest,'service.identity'),'utf8')===raw,'主控文件发生变化。');
      const db=new DatabaseSync(file);
      try{
        db.exec('PRAGMA trusted_schema=OFF; PRAGMA synchronous=FULL; BEGIN IMMEDIATE');
        const result=db.prepare('UPDATE service_identity SET fingerprint=?,changed=? WHERE single=1 AND fingerprint=?')
          .run(hash(dest+'\n'+raw),Date.now(),fp);
        check(result.changes===1,'主控迁移失败。');
        db.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE)');
      }finally{db.close()}
      inspectOwner(dest,dest);
    }
    check(!fs.existsSync(source),'原目录已被另一进程重建。');
    fs.writeFileSync(path.join(target,'.jiepai-root'),id,{flag:'wx',mode:0o600});
    fs.writeFileSync(path.join(retired,'.jiepai-relocated'),id,{flag:'wx',mode:0o600});
    return {files:start.files.size,stores:records.length,integrity:true};
  }finally{for(const guard of guards)guard.close()}
}
module.exports={moveOffline};
if(require.main===module){
  try{
    check(process.platform==='win32'&&process.argv.length===4,'请从 Windows 迁移工具启动。');
    console.log(JSON.stringify(moveOffline({home:process.env.LOCALAPPDATA,retired:process.argv[2],target:process.argv[3]})));
  }catch(e){console.error(e.code||e.message);process.exitCode=1}
}
