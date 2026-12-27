'use strict';
// Pin an existing local CLI without changing execution.json or any project grant.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {randomUUID}=require('node:crypto');
const P=require('../../agent/permit.cjs'),box=require('../../agent/workbox.cjs');
function register(file,exe,mode){
  if(!['--check','--enable','--renew'].includes(mode)||!path.isAbsolute(file)||path.basename(file)!=='execution.json')throw Error();
  const root=box.folder(path.dirname(file)),storage=path.join(root,'service-check');
  const cfg=P.config(file,storage);
  if(!cfg.spaces||cfg.resources.some(r=>r.id==='agy-read')||box.inside(cfg.root,exe)||box.inside(storage,exe))throw Error();
  const source=P.executable(exe,'agy'),binaryHash=P.binaryHash(source);
  const pin=path.join(root,'agy.json'),original=fs.existsSync(pin)?P.agyCompanion(file,cfg,storage):null;
  const matched=original?.exe===source&&original.binaryHash===binaryHash;
  if(mode!=='--check'&&!matched){
    if(original&&mode!=='--renew')throw Error();
    const data=JSON.stringify({version:1,exe:source,binaryHash},null,2)+'\n';
    const tmp=path.join(root,'agy-'+randomUUID()+'.tmp');
    fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600});
    try{
      if(P.config(file,storage).policyHash!==cfg.policyHash||P.binaryHash(source)!==binaryHash)throw Error();
      if(original){
        const current=P.agyCompanion(file,cfg,storage);
        if(current?.exe!==original.exe||current.binaryHash!==original.binaryHash)throw Error();
        fs.renameSync(tmp,pin);
      }else fs.copyFileSync(tmp,pin,fs.constants.COPYFILE_EXCL);
    }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
  }
  const active=P.agyCompanion(file,cfg,storage);
  return {registered:active?.exe===source&&active.binaryHash===binaryHash,existingTools:cfg.resources.length,
    unchanged:P.config(file,storage).policyHash===cfg.policyHash};
}
if(require.main===module){
  try{
    const [mode,file,exe=path.join(process.env.LOCALAPPDATA||path.join(os.homedir(),'.local'),'agy','bin',process.platform==='win32'?'agy.exe':'agy')]=process.argv.slice(2);
    console.log(JSON.stringify(register(file,exe,mode)));
  }catch{console.error('请检查本机许可、agy 程序和已登记文件。核对升级来源后可用 --renew 更新程序指纹。');process.exitCode=1;}
}
module.exports={register};
