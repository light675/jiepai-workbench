'use strict';
// Real loopback service and browser, disposable permits and a CLI process double.
// The configuration never points at a user's executable, login, model or working directory.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {tmp,env}=require('../../qa/lab.cjs');
const {lab,click,closed,ready,read,legacyProject}=require('../../qa/ui-agent.cjs');
const {configFixture}=require('../../qa/real-lab.cjs');
const {issue}=require('../../agent/permit.cjs'),{cli}=require('../../agent/cli.cjs');
function isolated(t){
  const root=tmp(t),folder=path.join(root,'workspaces');
  const script=path.resolve(__dirname,'../../qa/cli-fixture.cjs');
  const exe=path.join(root,process.platform==='win32'?'opencode.exe':'opencode');
  fs.mkdirSync(folder,{mode:0o700});fs.copyFileSync(script,exe);fs.chmodSync(exe,0o700);
  const write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value),{mode:0o600});
  function resource(id,provider,profile){
    const profileFile=path.join(root,id+'.json');write(profileFile,profile);
    return {channel:'opencode',id,provider,alias:'测试账号',terms:'role',model:'@role',mode:'read',
      endpoint:'',timeoutSec:15,profileFile,exe};
  }
  const local=resource('loopback','本机 Ollama',{localOnly:true,
    providers:{ollama:{endpoint:'http://127.0.0.1:1/v1',models:['sample:1','offline:2']}}});
  const external=resource('external','OpenCode',{freeOnly:true});
  const {permit}=issue({spaces:true,root:folder,label:'隔离测试工作区',files:['README.md'],write:[],resources:[local,external]},120);
  const file=path.join(root,'permit.json');write(file,permit);
  const driver=cli({fixture:(r,args)=>[script,r.channel,r.id==='loopback'?'success':'exit',r.id==='loopback'?'ollama/sample:1':'opencode/catalog-free',...args]});
  return {folder,driver,env:{...env,JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:file},expire:()=>write(file,{...permit,expiresAt:Date.now()-10})};
}
async function setup(t,f=isolated(t)){
  const {tab}=await lab(t,{env:f.env,driver:f.driver},{viewport:{width:400,height:760}});
  const p=await legacyProject(tab,ready());
  const local=p.locator('#ag-local'),tools=p.locator('#ag-coop');
  const task=async()=>{await click(p,'task','b');await click(p,'local','b');await local.waitFor();};
  const execution=()=>p.evaluate(()=>AgentClient.request('/execution?'+new URLSearchParams(AgentWorkflow.scope())));
  const team=()=>p.evaluate(()=>AgentClient.request('/teams?'+new URLSearchParams(AgentWorkflow.scope())));
  const submit=()=>local.locator('[type=submit]').click(),action=op=>local.locator('[data-exec='+op+']').click();
  const paths=[];p.on('request',req=>{
    if(req.method()==='POST')paths.push(new URL(req.url()).pathname);
  });
  const fits=async form=>{
    const overflowing=await form.evaluate(el=>[el.closest('dialog'),el,el.querySelector('.dialog-body')]
      .filter(n=>n&&n.scrollWidth>n.clientWidth+1).map(n=>[n.id||n.className,n.scrollWidth,n.clientWidth]));
    assert.deepEqual(overflowing,[]);
  };
  return {f,p,local,tools,execution,team,task,submit,action,paths,fits};
}
test('独立项目 UI · 任务页启用、自动发现本机模型、成员同步、目录刷新、外发范围和撤销',async t=>{
  const {f,p,local,execution,team,task,submit,action,paths,fits}=await setup(t);
  const before=await read(p);await task();
  const pending=await execution();
  assert.equal(pending.authorized,false);assert.equal(pending.spaces,true);
  assert.equal(path.dirname(pending.location),f.folder);assert.equal(fs.existsSync(pending.location),false);
  assert.equal(await local.locator('[name=code]').count(),0);
  assert.match(await local.innerText(),/本机 Ollama/);await fits(local);
  await submit();assert.equal(paths.includes('/api/agent/execution/activate'),false);
  await local.locator('[name=space]').check();await submit();
  const resource=local.locator('[name=resource]');
  await resource.waitFor({timeout:25000});await fits(local);
  const active=await execution(),roster=await team();
  assert.equal(active.authorized,true);assert.equal(active.resources[0].localOnly,true);
  assert.deepEqual(active.resources[0].check.catalog,['ollama/sample:1']);
  assert.equal(paths.filter(p=>p==='/api/agent/execution/probe').length,2);
  assert.ok(roster.enabled);assert.deepEqual(await local.locator('[name=member] option').evaluateAll(rows=>rows.map(e=>e.value)),roster.members.map(m=>m.id));
  assert.doesNotMatch(await local.innerText(),/请刷新团队/);
  assert.match(await local.innerText(),/ollama\/sample:1/);
  const checked=()=>local.locator('[name=files]:checked').evaluateAll(rows=>rows.map(e=>e.value));
  assert.deepEqual(await checked(),['README.md']);
  fs.writeFileSync(path.join(active.location,'example.txt'),'仅供工作区预览的测试文本。',{flag:'wx'});
  await local.locator('summary').filter({hasText:'项目目录'}).click();await action('reload');
  await local.locator('[name=files][value="example.txt"]').waitFor({state:'attached'});
  await local.locator('summary').filter({hasText:'本次文件范围'}).click();
  await local.locator('[name=files][value="example.txt"]').check();await fits(local);
  await resource.selectOption('external');assert.deepEqual(await checked(),[]);
  await resource.selectOption('loopback');assert.deepEqual(await checked(),['README.md']);
  await local.locator('summary').filter({hasText:'本次文件范围'}).click();
  await local.locator('[name=files][value="example.txt"]').check();await submit();
  await local.locator('[name=confirm]').waitFor();await fits(local);
  assert.match(await local.innerText(),/仅供工作区预览的测试文本/);
  assert.match(await local.innerText(),/内容将提交给本机模型服务/);
  await action('edit');await action('revoke');await action('keep');assert.ok((await execution()).authorized);
  await action('revoke');await submit();await closed(p);assert.equal((await execution()).authorized,false);
  await click(p,'local','b');await local.locator('[name=space]').waitFor();
  assert.equal(paths.includes('/api/agent/runs'),false);assert.deepEqual(await read(p),before);
});
test('独立项目 UI · 本机工具入口检查、重新读取、撤销与宿主许可到期',async t=>{
  const {f,p,tools,execution,paths,fits}=await setup(t);
  await click(p,'coop','breakdownResources');await tools.locator('[name=space]').waitFor();
  await fits(tools);assert.match(await tools.innerText(),/本机独立工作区/);
  await tools.locator('[name=space]').check();await tools.locator('[type=submit]').click();
  await tools.locator('[data-co=revoke]').waitFor({timeout:25000});await fits(tools);
  const active=await execution();assert.ok(active.authorized);
  assert.match(await tools.innerText(),/总设计师 · ollama\/sample:1/);
  assert.ok((await tools.innerText()).includes(active.location));
  fs.writeFileSync(path.join(active.location,'check.md'),'隔离环境',{flag:'wx'});
  await tools.locator('[data-co=reload]').click();await tools.getByText(/已发现 2 个文本文件/).waitFor();
  p.once('dialog',d=>d.accept());await tools.locator('[data-co=revoke]').click();
  await tools.locator('[name=space]').waitFor();assert.equal((await execution()).authorized,false);
  f.expire();await tools.locator('[data-co=reload]').click();
  await tools.getByText(/已过期/).waitFor();assert.equal(await tools.locator('[type=submit]').count(),0);
  assert.equal(paths.includes('/api/agent/runs'),false);
});
test('本机 CLI · 传统限时授权码保留，错误码不会启用，绑定后可以撤销',async t=>{
  const {f,p,local,tools,task,submit,action,execution}=await setup(t,configFixture(t));
  await click(p,'coop','breakdownResources');
  const toolCode=tools.locator('[name=code]');await toolCode.fill('invalid-fixture');
  await tools.locator('[type=submit]').click();await tools.locator('.form-error').waitFor();
  assert.equal(await toolCode.inputValue(),'');assert.equal((await execution()).authorized,false);
  await p.locator('#dialog .dialog-head [data-action=close]').click();await closed(p);await task();
  const code=local.locator('[name=code]');assert.equal(await local.locator('[name=space]').count(),0);
  await code.fill('invalid-fixture');await submit();await local.locator('.form-error').waitFor();
  assert.equal(await code.inputValue(),'');assert.equal((await execution()).authorized,false);
  await code.fill(f.code);await submit();await local.locator('[name=resource]').waitFor();
  assert.equal((await execution()).authorized,true);
  assert.equal((await p.evaluate(()=>JSON.stringify([localStorage,sessionStorage]))).includes(f.code),false);
  await action('revoke');await submit();await closed(p);assert.equal((await execution()).authorized,false);
});
test('独立项目 UI · 同一工具切换外部账号、预览中变更范围和失败重试均不继承文件',async t=>{
  const {p,local,execution,task,submit,action,paths,fits}=await setup(t);
  await task();await local.locator('[name=space]').check();await submit();
  const resource=local.locator('[name=resource]'),files=local.locator('[name=files]:checked');
  await resource.waitFor({timeout:25000});
  fs.writeFileSync(path.join((await execution()).location,'selected.txt'),'用户明确选择的唯一文件',{flag:'wx'});
  await p.keyboard.press('Escape');await require('../../qa/ui-agent.cjs').openLegacyTeam(p);
  await p.locator('#at-role-source').selectOption('1');
  await p.locator('#at-role-catalog').selectOption('opencode/catalog-free');
  await p.locator('#at-role-consent').check();await p.locator('[data-team=role-model]').click();
  await p.locator('#ag-team [type=submit]').click();await closed(p);
  await click(p,'local','b');await resource.selectOption('external');
  assert.equal(await files.count(),0);await fits(local);
  await submit();await local.locator('.form-error').getByText(/选择要发送的文件/).waitFor();
  assert.equal(paths.includes('/api/agent/execution/preview'),false);
  const selected=local.locator('[name=files][value="selected.txt"]');
  await selected.check();
  let release;
  const wait=new Promise(resolve=>{release=resolve;});
  await p.route('**/api/agent/bindings',async r=>{await wait;await r.continue();},{times:1});
  const binding=p.waitForRequest(r=>r.url().endsWith('/api/agent/bindings'),{timeout:6000});
  try{await submit();await binding;await resource.selectOption('loopback');}finally{release();}
  await local.locator('.form-error').getByText(/输入范围已变化/).waitFor();
  assert.equal(paths.includes('/api/agent/execution/preview'),false);
  await resource.selectOption('external');assert.equal(await files.count(),0);
  await selected.check();
  const preview=p.waitForRequest(r=>r.url().endsWith('/api/agent/execution/preview'),{timeout:6000});
  await submit();assert.deepEqual((await preview).postDataJSON().files,['selected.txt']);
  const confirm=local.locator('[name=confirm]');await confirm.waitFor();
  assert.match(await local.innerText(),/内容会离开本机/);assert.match(await local.innerText(),/用户明确选择的唯一文件/);
  assert.doesNotMatch(await local.innerText(),/请在此处填写本项目的说明/);
  // This run can only reach the local CLI double, configured to return a synthetic process failure.
  await confirm.check();await submit();await closed(p);
  await p.locator('[data-ag=local-retry]').waitFor({timeout:15000});await click(p,'local-retry');
  await resource.waitFor();assert.equal(await resource.inputValue(),'external');assert.equal(await files.count(),0);
});
