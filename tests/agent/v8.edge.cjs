'use strict';
const {legacyProject}=require('../../qa/ui-agent.cjs');
const test=require('node:test');
const assert=require('node:assert/strict');
const {lab,closed,read,nav}=require('../../qa/ui-agent.cjs');
const {transfer}=require('../../qa/coop.cjs');
const {until}=require('../../qa/lab.cjs');
const {co,apply,screen,confirm,panel,host,prep,active,file,selectFile,mixed}=require('../../qa/host-ui.cjs');
const raw=p=>p.evaluate(()=>localStorage.getItem(STORAGE_KEY));
const rename=(p,name)=>p.evaluate(name=>changeProject(d=>{d.name=name;}),name);
const stage=(p,revision)=>until(p,n=>document.querySelector('#save-status').textContent.includes('托管主本 · r'+n),revision);
const err=(p,text)=>p.locator('#ag-coop .form-error:visible').filter({hasText:text}).waitFor();
async function switchBack(p){
  await panel(p);
  await co(p,'return');await screen(p,'hostExport');
  const out=await file(p,'export');
  await selectFile(p,out);return out;
}
test('V8-01 · 个人界面真实编辑仅写主本，另一个个人项目仍可独立保存；导出核对后完整退回',async t=>{
  const {tab}=await lab(t),w=mixed(),p=await tab('agent',w);
  const bytes=await raw(p),bodies=[];
  p.on('request',r=>{if(r.url().includes('/api/agent/hosting/'))bodies.push(r.postData());});
  await active(p);
  await nav(p,'tasks');
  await p.keyboard.press('n');
  await p.fill('#record-form [name=title]','只写入托管主本的新任务');
  await p.locator('#record-form [type=submit]').click();await closed(p);
  await stage(p,2);
  const h=await host(p);
  assert.equal(h.project.tasks.at(-1).title,'只写入托管主本的新任务');
  assert.equal(await raw(p),bytes);
  await p.reload();await stage(p,2);
  assert.deepEqual(await p.evaluate(()=>currentProject()),h.project);
  assert.equal(await p.evaluate(()=>selectProject('second')),true);
  assert.equal(await rename(p,'个人资料单独保存'),true);
  const copy=await read(p);
  assert.equal(copy.projects[1].name,'个人资料单独保存');
  assert.deepEqual(copy.projects[0],w.projects[0]);
  assert.equal(await p.evaluate(()=>selectProject('p')),true);
  assert.equal(await p.evaluate(()=>persist(state,true)),false);
  assert.equal(await p.evaluate(async()=>{try{await ProjectAccess.reconcile(storedValue);return false;}catch{return true;}}),true);
  await p.goto(p.url().split('#')[0]+'#agent');
  await panel(p);
  const backup=JSON.parse(await file(p,'original'));
  assert.deepEqual(backup.projects,[w.projects[0]]);
  await co(p,'return');await screen(p,'hostExport');
  const out=await file(p,'export');
  assert.deepEqual(JSON.parse(out).projects,[h.project]);
  await selectFile(p,Buffer.from(JSON.stringify(w)));await confirm(p);
  await err(p,'文件未通过核对');
  assert.equal((await host(p)).status,'active');
  await selectFile(p,out);await apply(p);await closed(p);
  const restored=await read(p);
  assert.deepEqual(restored.projects,[h.project,copy.projects[1]]);
  assert.equal((await host(p)).status,'personal');
  assert.equal(await rename(p,'退回后本地保存'),true);
  assert.equal((await read(p)).projects[0].name,'退回后本地保存');
  assert.ok(!JSON.stringify(bodies).includes('X0403')&&!JSON.stringify(bodies).includes('个人资料单独保存'));
});
test('V8-01 · 两个标签竞争同一主本，修订过期的草稿保持可见；断线不可覆盖旧原件',async t=>{
  const {tab}=await lab(t),w=transfer(),p=await tab('agent',w);await active(p);
  const other=await tab('tasks');await stage(other,1);
  await other.keyboard.press('n');await other.fill('#record-form [name=title]','暂存跨页草稿');
  assert.equal(await rename(p,'来自第一页'),true);
  await other.locator('.sync-warning').waitFor();
  assert.equal(await other.inputValue('#record-form [name=title]'),'暂存跨页草稿');
  assert.equal(await rename(other,'第二页覆盖'),false);
  assert.equal((await host(other)).project.name,'来自第一页');
  await other.reload();await stage(other,2);
  await other.route('**/api/agent/hosting/**',r=>r.abort());
  assert.equal(await rename(other,'离线编辑'),false);
  assert.deepEqual(await read(other),w);
  assert.equal((await host(p)).revision,2);
  await other.unroute('**/api/agent/hosting/**');
  await other.evaluate(()=>localStorage.removeItem('jiepai-hosts-v1'));
  await until(other,()=>AgentHosting.has());
  assert.equal(await rename(other,'由另一页修复来源'),true);
  assert.equal((await host(other)).revision,3);
  assert.deepEqual(await read(other),w);
  await p.close();
  await other.evaluate(()=>localStorage.removeItem('jiepai-hosts-v1'));
  assert.equal(await rename(other,'试图回到旧副本'),false);
  assert.deepEqual(await read(other),w);
  assert.equal((await host(other)).revision,3);
  await other.reload();await stage(other,3);
});
test('V8-01 · 预备后关闭页面，不确定的启用回执和退回回执可恢复；主本只提交一次',async t=>{
  const {tab}=await lab(t),w=transfer(),p=await tab('agent',w);
  await prep(p);await p.close();
  const other=await tab('agent');
  await panel(other);await other.locator('[data-co=abort]').waitFor();
  await other.route('**/hosting/activate',async r=>{await r.fetch();await r.abort();},{times:1});
  await confirm(other);await err(other,'连接已中断');
  assert.equal((await host(other)).status,'active');
  await other.reload();await stage(other,1);
  assert.equal(await rename(other,'确认退回最新修订'),true);
  const out=await switchBack(other);
  await other.route('**/hosting/finish',async r=>{await r.fetch();await r.abort();},{times:1});
  await confirm(other);await err(other,'连接已中断');
  assert.equal(await rename(other,'中断时写入'),false);
  await other.reload();await panel(other);
  await other.locator('[data-co=inspect]').waitFor();
  assert.equal((await host(other)).status,'personal');
  assert.deepEqual((await read(other)).projects,JSON.parse(out).projects);
});
test('V8-01 · 仅服务端落库的托管采纳，重开后进度唯一，用户撤回后不会重做',async t=>{
  const {tab,server}=await lab(t,{manualClock:true}),w=transfer(),p=await legacyProject(tab,w);await active(p);
  const run=await p.evaluate(()=>AgentWorkflow.dispatch(AgentWorkflow.preview('b'),{goal:'核对客户端',acceptance:['完成交付']},crypto.randomUUID()));
  server.runtime.advance(Date.now()+500);server.runtime.advance(Date.now()+2600);
  const result=await p.evaluate(async id=>AgentWorkflow.decide(await AgentClient.request('/runs/'+id),'complete',{note:'托管验收'}),run.id);
  assert.equal(result.application.status,'applied');
  assert.deepEqual(await read(p),w);
  await p.reload();await stage(p,2);
  const task=x=>x.project.tasks.find(a=>a.id==='b');
  assert.equal(task(await host(p)).progressLog.length,1);
  assert.equal(await p.evaluate(()=>changeProject(project=>{Object.assign(project.tasks.find(a=>a.id==='b'),{status:'todo',completedOn:''});})),true);
  assert.equal((await p.evaluate(id=>AgentWorkflow.apply(id),run.id)).application.status,'applied');
  const latest=await host(p);
  assert.equal(latest.revision,3);
  assert.equal(task(latest).status,'todo');
  assert.equal(task(latest).progressLog.length,1);
  assert.deepEqual(await read(p),w);
});


for(const version of [1,2]){
  test('V8-01 · 个人 v'+version+' 原文留底，旧状态按个人转换，关闭服务界面不可写入托管项目',async t=>{
    const w=transfer(),p0=w.projects[0];w.version=version;
    if(version===1)for(const task of p0.tasks)delete task.progressLog;
    const {tab}=await lab(t),p=await tab('agent',w);
    await active(p);assert.equal(await rename(p,'新主本 '+version),true);
    await panel(p);
    const original=JSON.parse(await file(p,'original'));assert.deepEqual(original.projects,[p0]);
    assert.equal(original.version,version);
    await p.keyboard.press('Escape');
    const view=await tab('tasks');
    await view.route('**/',async route=>{
      const response=await route.fetch();
      await route.fulfill({response,body:(await response.text()).replace(/<meta name="jiepai-runtime"[^>]+>/,'')});
    });
    await view.reload();
    assert.equal(await view.evaluate(()=>AgentClient.enabled),false);
    assert.equal(await rename(view,'服务关闭时不得改写'),false);
    assert.deepEqual(await read(view),w);
    await view.close();
    const out=await switchBack(p);
    await confirm(p);await closed(p);
    assert.deepEqual((await read(p)).projects,JSON.parse(out).projects);
    assert.equal((await read(p)).version,3);
  });
}
test('V8-01 · 冻结后浏览器拒绝写入，保持只读直至从已核对文件恢复',async t=>{
  const {tab}=await lab(t),w=transfer(),p=await tab('agent',w);await active(p);
  assert.equal(await rename(p,'冻结中'),true);
  const out=await switchBack(p);
  await p.evaluate(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      if(k===STORAGE_KEY)throw new DOMException('空间不足','QuotaExceededError');
      return set.call(this,k,v);
    };
  });
  await confirm(p);await err(p,'空间不足');
  assert.deepEqual(await read(p),w);
  assert.equal((await host(p)).status,'draining');
  await p.reload();await panel(p);
  await selectFile(p,out);await confirm(p);await closed(p);
  assert.deepEqual((await read(p)).projects,JSON.parse(out).projects);
  assert.equal((await host(p)).status,'personal');
});
test('V8-01 · 预备回执中断可以重新关联并撤销，保留原件和个人写入能力',async t=>{
  const {tab}=await lab(t),w=transfer(),p=await tab('agent',w);
  await p.route('**/hosting/prepare',async r=>{await r.fetch();await r.abort();},{times:1});
  await panel(p);await co(p,'inspect');await screen(p,'hostInspect');await confirm(p);
  await err(p,'连接已中断');
  await p.reload();await panel(p);await co(p,'abort');await closed(p);
  assert.equal((await host(p)).status,'personal');
  assert.deepEqual(await read(p),w);
  assert.equal(await rename(p,'取消后仍可编辑'),true);
  assert.equal((await read(p)).projects[0].name,'取消后仍可编辑');
});


test('V8-04 · Edge 登记预算读取和时段，拦截超限派工，解除后执行并按类型查流水',async t=>{
  const {tab,server}=await lab(t,{manualClock:true}),p=await legacyProject(tab,transfer());
  const data=()=>p.evaluate(()=>AgentClient.request('/capacity?'+new URLSearchParams(AgentWorkflow.scope())));
  await panel(p,'capacity');await co(p,'read');await screen(p,'capRead');
  await p.selectOption('#ag-coop [name=kind]','reported');
  await p.fill('#ag-coop [name=remaining]','5');await p.fill('#ag-coop [name=used]','0');
  await p.fill('#ag-coop [name=origin]','仅为自动验收合成样例');
  await p.fill('#ag-coop [name=until]',new Date(Date.now()+9*3600000).toISOString().slice(0,16));
  await confirm(p);await screen(p,'capacity');
  assert.equal((await data()).pools[0].remaining,5);
  async function edit(value){
    await p.locator('[data-co=rules][data-key=project]').click();
    await screen(p,'capRules');
    await p.fill('[name=daily-calls]',value);
    await confirm(p);await screen(p,'capacity');
  }
  await edit('0');assert.equal((await data()).project.rules.daily.calls,0);
  const dispatch=()=>p.evaluate(async()=>{
    const b=await AgentWorkflow.freezeInput(AgentWorkflow.preview('b'),{goal:'合成验证',acceptance:['验证约束']});
    try{return await AgentClient.request('/runs',{...b,executor:'mock',member:'gamma',mode:'stage',scenario:'success',requestId:crypto.randomUUID()});}
    catch(e){return e.code;}
  });
  assert.equal(await dispatch(),'BUDGET');
  await edit('1');
  const r=await dispatch();assert.equal(r.status,'queued');
  server.runtime.advance(Date.now()+500);server.runtime.advance(Date.now()+2600);
  await co(p,'reload');await p.locator('#ag-coop summary').filter({hasText:'已结算'}).waitFor();
  await co(p,'stats');await screen(p,'capStats');
  await p.selectOption('#ag-coop [name=group]','role');
  await p.selectOption('#ag-coop [name=kind]','execution');
  await apply(p);await p.locator('#ag-coop .co-entry').filter({hasText:'执行工程师'}).waitFor();
  assert.match(await p.locator('#ag-coop').innerText(),/成功率 100.0%/);
  assert.equal((await data()).pools[0].remaining,4);
});
