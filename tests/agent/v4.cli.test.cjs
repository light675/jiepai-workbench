'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {tmp}=require('../../qa/lab.cjs');
const {driver,fixture,seed,codeText,file}=require('../../qa/real-lab.cjs');
const {argsFor,cli,prompt,minimal,messages}=require('../../agent/cli.cjs');
const {inspect,makeCopy,unchanged,collect,safeText}=require('../../agent/workbox.cjs');
const {validate,issue,binaryHash,executable}=require('../../agent/permit.cjs');
function setup(t,scenario,channel){
  const storage=tmp(t),repo=tmp(t),probe=tmp(t);
  seed(repo);
  const snapshot=inspect(repo,[file]);
  const box=makeCopy(storage,randomUUID(),snapshot),resource=fixture(channel);
  const controller=new AbortController();
  const input=prompt({context:{},goal:'将重试上限调整为三',acceptance:[]},snapshot,resource.mode==='patch'?[file]:[]);
  const d=driver(scenario);
  const events=[],pids=[];
  async function run(timeoutMs=3000){
    const version=await d.probe(resource,probe,controller.signal);
    const handle=d.start({resource,version,dir:box.privateDir,signal:controller.signal,input,timeoutMs,
      onPid:pid=>pids.push(pid),emit:e=>events.push(e)});
    return {version,handle};
  }
  return {storage,repo,snapshot,box,resource,probe,events,pids,controller,d,run};
}
test('V4-01 · CLI 参数固定，任务内容经 stdin，禁用工具、搜索、子任务、插件和持久会话',t=>{
  const a=fixture(),b=fixture('opencode');
  const args=argsFor(a);
  for(const k of ['exec','--json','--ephemeral','--no-subagents','--ignore-user-config','--ignore-rules','--no-read-memories','read-only','shell_tool','plugins','hooks'])assert.ok(args.includes(k));
  for(const k of ['--trust','workspace-write','danger-full-access'])assert.ok(!args.includes(k));
  assert.equal(args.at(-1),'-');
  const env=minimal(b,tmp(t));
  assert.equal(env.JIEPAI_DATA_DIR,undefined);assert.equal(env.OPENAI_API_KEY,undefined);
  const rules=JSON.parse(fs.readFileSync(env.OPENCODE_CONFIG,'utf8'));
  assert.deepEqual(rules.permissions,[{action:'*',resource:'*',effect:'deny'}]);
  assert.ok(!argsFor(b).includes('--auto'));
});
test('V4-01 · 缺 CLI、缺登录、无模型、版本能力不足分别拒绝',async t=>{
  const missing=setup(t);
  await assert.rejects(cli().probe({...missing.resource,exe:path.join(tmp(t),'codex.exe')},tmp(t),missing.controller.signal),e=>e.reason==='NO_CLI');
  for(const [scenario,code] of [['login','LOGIN'],['missing','NO_MODEL'],['old','CAPABILITY']]){
    const a=setup(t,scenario);
    await assert.rejects(a.run(),e=>e.reason===code);
  }
});
test('V4-01 · 安装文件硬链接按指纹检查，修改任一链接后拒绝旧授权，测试不启动该文件',t=>{
  const dir=tmp(t),exe=path.join(dir,process.platform==='win32'?'opencode.exe':'opencode');
  fs.writeFileSync(exe,'fixture-only',{mode:0o700});
  const pin=binaryHash(exe);
  const linked=path.join(dir,'store-link');
  fs.linkSync(exe,linked);assert.equal(executable(exe,'opencode',pin),exe);
  fs.writeFileSync(linked,'replacement-test-only');
  assert.throws(()=>executable(exe,'opencode',pin),e=>e.code==='CHANGE');
});
test('V4-01 · 用进程替身覆盖异常退出、配额、无效或部分输出、工具事件与真实超时',async t=>{
  for(const [scenario,code] of [['exit','EXIT'],['bad','INVALID_OUTPUT'],['quota','QUOTA'],['partial','INVALID_OUTPUT'],['tool','INVALID_OUTPUT'],['slow','TIMEOUT']]){
    const f=setup(t,scenario);
    const {handle}=await f.run(scenario==='slow'?280:3000),result=await handle.done;
    assert.equal(result.error,code,scenario);assert.equal(result.output,undefined);assert.ok(messages[code]);
    assert.equal(f.d.reconcile(handle.pid),true);
  }
});
test('V4-01 · 确认收到增量事件之后再取消，等待实际进程退出，不记录原始输出',async t=>{
  const f=setup(t,'slow'),{handle}=await f.run(10000);
  for(let i=0;i<100&&!f.events.length;i++)await new Promise(ok=>setTimeout(ok,25));
  assert.equal(f.events[0].name,'start');assert.equal(f.d.reconcile(handle.pid),false);
  handle.cancel();handle.cancel();
  assert.equal((await handle.done).error,'CANCELLED');assert.ok(f.d.reconcile(handle.pid));
});
test('V4-02 · 只读进程替身需可核对原文才交付，输出证据与文件摘要逐项匹配',async t=>{
  for(const scenario of ['success','proof','sensitive','stderr']){
    const f=setup(t,scenario),{handle}=await f.run();
    const result=await handle.done;
    assert.equal(result.error,undefined);
    if(scenario==='proof'||scenario==='sensitive')assert.throws(()=>collect(f.box,f.snapshot,result.output,[]));
    else{
      const diff=collect(f.box,f.snapshot,result.output,[]);
      assert.deepEqual(diff.before,diff.after);assert.equal(diff.evidence.line,2);
      assert.equal(result.stats.input,13);assert.doesNotMatch(JSON.stringify([f.events,result]),/test-credential/);
    }
    assert.equal(fs.readFileSync(path.join(f.repo,file),'utf8'),codeText);
  }
});
test('V4-03 · 真实文件隔离，进程替身仅能经白名单补丁更改指定副本，外部文件原样保留',async t=>{
  const f=setup(t,'success','opencode'),{handle}=await f.run(),result=await handle.done;
  assert.equal(result.error,undefined);
  assert.throws(()=>collect(f.box,f.snapshot,result.output,[]),e=>e.code==='READ_ONLY');
  const diff=collect(f.box,f.snapshot,result.output,[file]);
  assert.notEqual(diff.digest,f.snapshot.digest);assert.equal(diff.patches[0].line,2);
  assert.equal(fs.readFileSync(path.join(f.box.work,file),'utf8'),codeText.replace('1','3'));
  assert.equal(fs.readFileSync(path.join(f.repo,file),'utf8'),codeText);
  fs.appendFileSync(path.join(f.repo,file),'// changed');
  assert.throws(()=>unchanged(f.repo,[file],f.snapshot.digest),e=>e.code==='BASE_CHANGED');
});
test('V4-03 · 目录边界拒绝链接、重名、敏感、非 UTF-8 与越权修改，授权不允许隐式付费',t=>{
  const f=setup(t,'success','opencode');
  const input={label:'授权',root:f.repo,files:[file],write:[file],resources:[f.resource],codeHash:'0'.repeat(64),expiresAt:Date.now()+30000};
  for(const s of ['.git/config','../goal','src/../private.md','foo.dll','src/auth.json','src/.env','a:b','src/credentials.txt','C:\\tmp','opencode.json','AGENTS.md']){
    assert.throws(()=>inspect(f.repo,[s]));
  }
  assert.throws(()=>inspect(f.repo,[file,file.toUpperCase()]));
  const other=tmp(t);fs.writeFileSync(path.join(other,'public.txt'),'outside');
  fs.symlinkSync(other,path.join(f.repo,'redirect'),process.platform==='win32'?'junction':'dir');
  assert.throws(()=>inspect(f.repo,['redirect/public.txt']),e=>e.code==='PATH_BOUNDARY');
  fs.linkSync(path.join(other,'public.txt'),path.join(f.repo,'hardlink.txt'));
  assert.throws(()=>inspect(f.repo,['hardlink.txt']),e=>e.code==='PATH_BOUNDARY');
  fs.writeFileSync(path.join(f.repo,'payload.bin'),Buffer.from([0,255]));
  assert.throws(()=>inspect(f.repo,['payload.bin']),e=>e.code==='ENCODING');
  assert.throws(()=>safeText('token = "test-fixture-001"'),e=>e.code==='SENSITIVE');
  const attack={file,summary:'测试',evidence:'return 1;',edits:[{file:'src/other.cjs',before:'return 1;',after:'return 2;'}]};
  assert.throws(()=>collect(f.box,f.snapshot,attack,[file]),e=>e.code==='WRITE_DENIED');
  assert.throws(()=>validate({...input,expiresAt:Date.now()-100},f.storage),e=>e.code==='GRANT_EXPIRED');
  assert.throws(()=>validate({...input,resources:[{...f.resource,model:'paid/any'}]},f.storage));
  assert.throws(()=>issue({...input,command:'test'}));
});
