'use strict';
// Fresh Windows x64 directory. Test code stays outside the package, which sees no installed Node or npm on PATH.
require('./isolated.cjs');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {spawn,execFileSync}=require('node:child_process'),{once}=require('node:events');
const {setTimeout:pause}=require('node:timers/promises');
const {tmp,clean,edge,until,read}=require('./lab.cjs');
const {nav,restore,closed}=require('./ui-agent.cjs');
const {active,host,panel,co,confirm,screen,file,selectFile}=require('./host-ui.cjs');
const {workspace}=require('./ztransfer.cjs');
const {check}=require('../agent/integrity.cjs');
const {hash,migrations}=require('../agent/database.cjs');
async function run(source){
  assert.equal(process.platform,'win32');
  const initial=check(source);
  const base=tmp(),install=path.join(base,'解压验证 Jiepai'),home=path.join(base,'全新账户');
  const runtime=path.join(install,'runtime','node.exe'),osdir=process.env.SystemRoot;
  const env={LOCALAPPDATA:home,USERPROFILE:home,SystemRoot:osdir,WINDIR:osdir,ComSpec:path.join(osdir,'System32','cmd.exe'),
    PATH:path.join(osdir,'System32'),TEMP:base,TMP:base,JIEPAI_AGENT:'0',JIEPAI_REAL:'1',JIEPAI_SIMULATE:'1',
    JIEPAI_DATA_DIR:path.join(base,'must-not-be-used'),JIEPAI_EXEC_CONFIG:path.join(base,'not-authorized')};
  const origin='http://127.0.0.1:17642';
  const data=path.join(home,'Jiepai','Agent-17642'),dest=path.join(home,'恢复验证');
  const report={time:new Date(),initial,packagedNode:true,external:[],events:[],launches:[]};
  let child,phase='init';
  const nodes=(...args)=>JSON.parse(execFileSync(runtime,args,{cwd:install,env,encoding:'utf8',windowsHide:true}));
  async function launch(dir){
    const proc=dir?spawn(runtime,['agent/desktop.cjs','--web','--data-dir',dir],{cwd:install,env,windowsHide:true}):
      spawn(env.ComSpec,['/d','/c','Start-Jiepai-Web.cmd'],{cwd:install,env,windowsHide:true});
    child=proc;proc.stdin.on('error',()=>{});
    let log='',err='';
    proc.stdout.setEncoding('utf8');proc.stderr.setEncoding('utf8');
    proc.stdout.on('data',x=>log+=x);proc.stderr.on('data',x=>err+=x);
    const end=Date.now()+20000;
    while(!log.includes(origin+'/#agent')&&proc.exitCode===null&&Date.now()<end)await pause(50);
    if(!log.includes(origin+'/#agent'))throw Error('启动失败。'+log.slice(0,220)+err.slice(0,220));
    const html=await (await fetch(origin,{headers:{connection:'close'}})).text();
    const marker=html.match(/name="jiepai-runtime" content="([a-f0-9]{64})"/)?.[1];
    assert.ok(marker);
    const health=await (await fetch(origin+'/api/agent/health',{headers:{'x-jiepai-client':marker,connection:'close'}})).json();
    assert.equal(health.ready,true);assert.equal(health.version,migrations.length);
    assert.deepEqual(health.configured,{enabled:true,simulate:false,real:false});
    report.launches.push({version:health.version,port:17642,entry:dir?'recovered':'cmd',grants:health.configured});
    assert.ok(fs.existsSync(path.join(dir||data,'runtime.sqlite')));assert.ok(!fs.existsSync(env.JIEPAI_DATA_DIR));
  }
  async function stop(){
    if(!child||child.exitCode!==null)return;
    const done=once(child,'exit'),timer=setTimeout(()=>child.kill(),12000);
    try{child.stdin.end('q\r\n');assert.equal((await done)[0],0);child=null;}
    finally{clearTimeout(timer);}
  }
  const closing=[],t={after(fn){closing.unshift(fn);}};
  try{
    fs.mkdirSync(home);fs.cpSync(source,install,{recursive:true,errorOnExist:true,force:false});
    report.events.push('解压副本，无预装 Node 或 npm 路径');
    assert.deepEqual(nodes('agent/integrity.cjs'),initial);
    phase='example';
    const example=nodes('docs/ZTransfer/断线测试.cjs','--replay');
    assert.equal(example.before.pass,false);assert.ok(example.server.pass);
    assert.equal(example.failure.duplicates,1);assert.ok(example.fixed.pass);
    assert.equal(example.fixed.transport,'tcp');assert.deepEqual(example.fixed.sent,[0,1,2]);
    report.example=example;
    report.events.push('用包内 Node 只读复验示例，回环 TCP 断线、重复和修复结果一致');
    phase='cmd';
    await launch();
    phase='import';
    const {tab}=await edge(t,{origin}),p=await tab();
    const w=JSON.parse(fs.readFileSync(path.join(install,'docs','ZTransfer-示例.json'),'utf8'));
    assert.deepEqual(w,workspace());
    await restore(p,w);
    const loaded=await read(p);
    assert.equal(loaded.projects[0].name,w.projects[0].name);
    report.events.push('隔离 Edge 导入 v3 示例并核对');
    phase='hosting';
    await nav(p,'agent');await active(p);
    await nav(p,'tasks');await p.keyboard.press('n');
    await p.fill('#record-form [name=title]','示例 · 托管后新增的验收记录');
    await p.locator('#record-form [type=submit]').click();await closed(p);
    await until(p,()=>document.querySelector('#save-status').textContent.includes('托管主本 · r2'));
    const before=await host(p);
    assert.equal(before.revision,2);assert.equal(before.project.tasks.at(-1).title,'示例 · 托管后新增的验收记录');
    assert.deepEqual(await read(p),loaded);
    report.events.push('托管后编辑，个人副本未被双写');
    phase='backup';
    await p.close();await stop();
    const command=(...args)=>nodes('agent/maintenance.cjs',...args);
    const backup=command('backup',data);
    const verified=command('verify',backup.file);
    assert.ok(verified.checked);assert.equal(verified.version,migrations.length);
    const restored=command('restore',backup.file,dest);
    assert.equal(restored.version,migrations.length);
    assert.equal(hash(fs.readFileSync(restored.file)),backup.sha256);
    report.backup={hash:backup.sha256,verified,version:restored.version,host:before.digest};
    report.events.push('退出服务，在全新目录校验恢复');
    phase='restore';
    await launch(dest);
    const page=await tab('agent');
    await until(page,()=>document.querySelector('#save-status').textContent.includes('托管主本 · r2'));
    const after=await host(page);
    assert.equal(after.digest,before.digest);assert.deepEqual(after.project,before.project);
    phase='rollback';
    await panel(page);
    await co(page,'return');await screen(page,'hostExport');
    const out=await file(page,'export');
    assert.deepEqual(JSON.parse(out).projects,[before.project]);
    await selectFile(page,out);await confirm(page);await closed(page);
    const local=await read(page);assert.deepEqual(local.projects,[before.project]);assert.equal((await host(page)).status,'personal');
    report.restored={revision:after.revision,hash:after.digest,tasks:local.projects[0].tasks.length,export:hash(out)};
    report.events.push('同一浏览器来源核对新记录，导出校验并退回个人主本');
    await page.close();await stop();
    assert.deepEqual(check(install),initial);
    phase='modified';
    const target=path.join(install,'dist','agent.js');
    assert.ok(!fs.existsSync(target));
    fs.writeFileSync(target,'// synthetic unlisted file\n',{flag:'wx'});
    const result=require('node:child_process').spawnSync(runtime,['agent/desktop.cjs','--web'],{
      cwd:install,env,encoding:'utf8',windowsHide:true,timeout:10000});
    assert.equal(result.status,1);assert.match(result.stderr,/目录缺少文件/);
    report.events.push('包无运行时写入，额外程序文件触发启动检查');
  }catch(e){console.error('验收步骤',phase);throw e;}
  finally{
    await stop();
    for(const fn of closing)await fn();
    assert.deepEqual(check(source),initial);
    clean(base);
    report.uninstalled=!fs.existsSync(base);
  }
  assert.equal(report.uninstalled,true);report.passed=true;
  console.log(JSON.stringify(report));
}
if(require.main===module)run(path.resolve(process.argv[2])).catch(e=>{console.error(e);process.exitCode=1;});
