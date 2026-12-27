'use strict';
// Metadata only. Read an existing operator policy in place and discard all probe
// scratch files. No database, project, account export or inference is involved.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {setup}=require('../agent/local-policy.cjs'),{cli}=require('../agent/cli.cjs');
const Tools=require('../agent/global-tools.cjs');
async function main(){
  const [mode,file]=process.argv.slice(2);
  if(mode!=='--catalog-only'||!path.isAbsolute(file)||path.basename(file)!=='execution.json')throw Error();
  const scratch=fs.mkdtempSync(path.join(os.tmpdir(),'jiepai-catalog-'));
  const store={folder:scratch},driver=cli(),policy=setup(store,{real:true},file,driver);
  try{
    const inventory=policy.inventory();
    if(!inventory.spaces||inventory.resources.some(r=>r.mode!=='read'||r.model!=='@role'||!r.binaryHash))throw Error();
    const req={store,local:{policy,driver}};
    const sources=Tools.tools(req).filter(x=>x.ready);
    const rows=await Tools.scan(req,{scans:[]},sources.map(s=>s.id));
    const statuses=Object.entries(require('../agent/cli.cjs').messages);
    const summary=rows.map(x=>({tool:x.localOnly?'ollama':x.channel==='opencode'?x.adapter:x.channel,models:x.catalog.length,
      ...(x.channel==='opencode'?{providerCount:new Set(x.catalog.map(id=>id.split('/')[0])).size}:{}),ok:!!x.at&&!x.reason,
      ...(x.reason?{failure:statuses.find(([,v])=>v===x.reason)?.[0]||'CHECK'}:{})}));
    console.log(JSON.stringify(summary));
    if(!summary.length||summary.some(r=>!r.ok))process.exitCode=1;
  }finally{
    policy.close();
    await new Promise(done=>setTimeout(done,1200));
    if(/^jiepai-catalog-[a-zA-Z0-9]{6}$/.test(path.basename(scratch))&&!fs.lstatSync(scratch).isSymbolicLink())
      fs.rmSync(scratch,{force:true,recursive:true,maxRetries:8,retryDelay:150});
  }
}
main().catch(()=>{console.error('无法完成本机目录核对，未发起推理。');process.exitCode=1;});
