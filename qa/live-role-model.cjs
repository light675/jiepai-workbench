'use strict';
// Opt-in integration. Real OpenCode CLI, a throwaway TLS hub/device and a loopback-only model.
// Pass paths to OpenCode, Ollama and one already installed model name. Never download weights.
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto'),{spawn}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');
require('./isolated.cjs');
const {port}=require('./hub.cjs'),{tmp,clean}=require('./lab.cjs'),{project}=require('./node-tasks.cjs');
const R=require('../dist/agent-roster.js'),permit=require('../agent/permit.cjs');
const {modelNames,profile}=require('../ops/local/execution.cjs');
async function main(){
  const [opt,exe,ollama,model]=process.argv.slice(2);
  assert.equal(opt,'--authorized-local-only');
  assert.ok(path.isAbsolute(ollama)&&/^ollama(\.exe)?$/i.test(path.basename(ollama)));
  assert.ok(path.isAbsolute(process.env.OLLAMA_MODELS)&&path.isAbsolute(exe));
  permit.executable(exe,'opencode');
  const selected='localbench/'+model;
  require('../agent/role-models.cjs').identifier(selected);
  const address='127.0.0.1:'+await port(),url='http://'+address;
  const dir=tmp(),teardown=[],t={after:fn=>teardown.push(fn)};
  const {SystemRoot,WINDIR,PATH,Path,ProgramFiles,ProgramData,OLLAMA_MODELS}=process.env;
  const env={SystemRoot,WINDIR,PATH:PATH||Path,ProgramFiles,ProgramData,USERPROFILE:dir,HOME:dir,LOCALAPPDATA:dir,APPDATA:dir,TEMP:dir,TMP:dir,
    CUDA_CACHE_DISABLE:'1',OLLAMA_MODELS,OLLAMA_HOST:address,OLLAMA_NO_CLOUD:'1',OLLAMA_NOPRUNE:'1',
    OLLAMA_KEEP_ALIVE:'1m',OLLAMA_NUM_PARALLEL:'1',NO_PROXY:'localhost,127.0.0.1'};
  const server=spawn(ollama,['serve'],{cwd:dir,stdio:'ignore',windowsHide:true,shell:false,env});
  const stopped=new Promise(resolve=>{server.once('error',()=>resolve(false));server.once('close',()=>resolve(true));});
  const stop=()=>{if(server.exitCode===null&&server.signalCode===null)server.kill();};
  const timeout=setTimeout(stop,300000).unref();process.once('exit',stop);
  const tags=async p=>fetch(url+p,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(1400)}).then(r=>r.json());
  let success;
  try{
    let names=[];
    for(let i=0;i<70&&server.exitCode===null;i++){
      try{names=modelNames(await tags('/api/tags'));break;}catch{}
      await delay(200);
    }
    assert.ok(names.includes(model)&&server.exitCode===null,'未就绪或未安装所选本机模型');
    process.env.JIEPAI_OPENCODE_PROFILE=path.join(dir,'providers.json');
    fs.writeFileSync(process.env.JIEPAI_OPENCODE_PROFILE,JSON.stringify(profile(names,Number(new URL(url).port))),{mode:0o600,flag:'wx'});
    const a=await project(t);
    const account={provider:'OpenCode',alias:'本机验收',id:randomUUID()};
    const resource={id:'choose',model:'@role',terms:'role',mode:'read',channel:'opencode',exe,endpoint:'',
      binaryHash:permit.binaryHash(exe),timeoutSec:150,provider:account.provider,alias:account.alias};
    const d=await a.device('隔离选模设备',{adapters:[{id:'choose',name:'OpenCode',type:'opencode',grade:'B',timeout:150,resource}]});
    const adapter=d.current.capabilities.adapters.find(x=>x.id==='choose');
    console.log('OpenCode',adapter.version,adapter.status,adapter.catalog.length);
    assert.deepEqual(adapter.catalog,names.map(name=>'localbench/'+name));
    assert.ok(adapter.catalog.includes(selected));
    const config=R.preset('lite'),member=config.members.find(x=>x.kind==='engineer'),grants=['read','network'];
    const item={id:randomUUID(),channel:'opencode',account:account.id,node:d.id,name:selected,enabled:true,endpoint:'',parallel:1,billing:{kind:'included'}};
    config.accounts.push(account);config.nodes.push({...R.node('隔离验收'),id:d.id,type:'remote',grants});config.models.push(item);
    Object.assign(member,{nodes:[d.id],models:[item.id],grants});
    const team=await a.post('/teams',{expectedRevision:0,action:'save',config});
    const body=await a.draft(d,{member:member.id,teamRevision:team.revision,adapter:'choose',deadline:Date.now()+230000},'b',
      '只读核对 sum.js 中的 sum 函数。请说明函数返回的数字。必须使用文件名 sum.js 和逐字原文 return 1; 作为 evidence，edits 为空数组。');
    const preview=await a.preview(body);
    assert.equal(preview.plan.options[0].model,selected);
    assert.ok(preview.selection.entry,preview.selection.reason);
    const run=await a.submit(body,preview.proof);
    const done=await a.wait(run,['succeeded','failed','cancelled','interrupted'],175000);
    console.log('Result',done.status,done.remote?.outcome||'unknown');
    assert.equal(done.status,'succeeded',done.reason);
    assert.equal(done.simulated,false);
    const {receipt:r}=await a.get('/nodes/jobs/receipt',{id:run.id});
    assert.equal(r.roleModel,selected);
    assert.deepEqual(r.after,r.reads);
    assert.ok(r.output.evidence.includes('return 1;'));
    assert.ok((await tags('/api/ps')).models.some(x=>x.name===model||x.model===model));
    success={passed:true,opencode:adapter.version,selected,catalogSize:adapter.catalog.length,
      observedBy:'Ollama /api/ps',evidence:r.output.evidence,receipt:r.proof,
      reportedByCli:r.reportedModel,usage:r.stats,originalUnchanged:true,elapsedMs:r.elapsed};
  }finally{
    try{for(const fn of teardown.reverse())await fn();}
    finally{
      stop();await stopped;clearTimeout(timeout);process.removeListener('exit',stop);
      delete process.env.JIEPAI_OPENCODE_PROFILE;
      await delay(1500);
      try{clean(dir);}catch(e){console.error('Cleanup',e.code);if(success)success.cleanupPending=true;}
    }
    await assert.rejects(tags('/api/tags'));
  }
  console.log(JSON.stringify({...success,closed:true}));
}
main().catch(e=>{console.error(String(e.message).slice(0,260),e.stack.split('\n').find(x=>x.includes('live-role-model.cjs'))||'');process.exitCode=1;});
