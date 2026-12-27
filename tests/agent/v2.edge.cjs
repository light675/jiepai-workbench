'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sample,start,until}=require('../../qa/lab.cjs');
const {legacyProject,pick,click,nav,ready,lab,preview,submit,closed,dispatch,history,approve,complete,restore,task,read}=require('../../qa/ui-agent.cjs');

test('AT-03 · 项目 2/3，与母任务子树 100% 独立，工程师看板确认后放行并保留返回路径',async t=>{
  const {tab}=await lab(t);
  const p=await tab('role',sample());
  const progress=()=>p.evaluate(()=>({project:progressTotals(leafTasks(currentProject())),a:taskStatsById(currentProject()).get('a')}));
  const initial=await progress();
  assert.equal(initial.project.done,2);assert.equal(initial.project.total,3);assert.equal(initial.a.percent,100);
  await p.locator('#code-search').fill('断线');
  const blocked=await preview(p);
  assert.match(await blocked.innerText(),/等待前置任务「协议确认」/);
  assert.equal(await blocked.locator('[type=submit]').isDisabled(),true);
  await p.keyboard.press('Escape');await click(p,'back');
  assert.equal(new URL(p.url()).hash,'#role');
  assert.equal(await p.inputValue('#code-search'),'断线');
  await nav(p,'tasks');
  await p.locator('#content [data-change=completion][data-id=a]:visible').first().click();
  await p.waitForFunction(()=>currentProject().tasks[0].status==='done');
  assert.equal((await progress()).project.done,2);
  const r=await dispatch(p);
  assert.ok(r.simulated);assert.equal(r.taskId,'b');
  await approve(p,'progress');
  const b=await task(p);
  assert.equal(b.status,'todo');assert.equal(b.completedOn,'');assert.equal(b.progressLog.length,1);
  assert.match(b.progressLog[0].note,/【模拟】前置已核对/);
  assert.equal((await progress()).project.done,2);
  await click(p,'back');assert.equal(new URL(p.url()).hash,'#tasks');
  assert.equal((await read(p)).projects[0].role,'code');
});
test('V2-02 · ZTransfer 会话与运行图定位、草稿、成员私聊与独立样例不调用执行接口',async t=>{
  const {tab}=await lab(t);
  const p=await tab('tasks',sample()),before=await read(p),invocations=[];
  await nav(p,'agent');
  await p.locator('.ag-link-status').getByText('本机已连接',{exact:true}).or(p.locator('.ag-link-status:text("本机已连接")')).first().waitFor();
  const identity=await p.evaluate(()=>ProjectAccess.identity());
  await click(p,'sample');
  p.on('request',req=>{if(req.url().includes('/api/')&&req.method()==='POST')invocations.push(req.url());});
  assert.equal(await p.locator('.ag-peers .ag-person').count(),7);
  assert.equal(await p.locator('.ag-task-list .ag-task').count(),6);
  assert.equal(await p.locator('.ag-task-list .ag-tag[data-state=done]').count(),2);
  assert.equal(await p.locator('.ag-task-list .ag-tag[data-state=busy]').count(),2);
  await p.locator('.ag-log [data-id=reconnect]').click();
  const details=p.locator('.ag-detail-title');
  assert.equal(await details.textContent(),'修复断线重连');
  await p.fill('#ag-compose textarea','保留这个未发出的草稿');
  await click(p,'layout','org');
  assert.equal(await p.locator('.studio-wires path').count(),6);
  assert.equal(await p.locator('.studio-node[data-tone=busy]').count(),2);
  assert.equal(await p.locator('.ag-node').count(),7);
  assert.equal(await details.textContent(),'修复断线重连');
  await p.locator('.ag-node[data-member=delta] [data-ag=talk]').click();
  assert.match(await p.locator('.ag-chat .ag-subhead').innerText(),/Delta/);
  assert.match(await p.locator('.ag-context').innerText(),/修复断线重连/);
  await p.fill('#ag-compose textarea','另测断网');
  await p.keyboard.press('Control+Enter');
  await p.locator('.ag-post').getByText('另测断网').waitFor();
  await click(p,'talk','alpha');
  assert.equal(await p.inputValue('#ag-compose textarea'),'保留这个未发出的草稿');
  await click(p,'layout','org');await p.reload();
  await p.locator('.studio-tree').waitFor();
  assert.equal(await details.textContent(),'修复断线重连');
  await click(p,'layout','chat');
  assert.equal(await p.inputValue('#ag-compose textarea'),'保留这个未发出的草稿');
  assert.deepEqual(invocations,[]);assert.deepEqual(await read(p),before);
  assert.deepEqual(await p.evaluate(()=>ProjectAccess.identity()),identity);
  await click(p,'reset-replay');await p.locator('#reset-replay-now').click();
  assert.equal(await p.inputValue('#ag-compose textarea'),'');
  assert.deepEqual(await read(p),before);
  await click(p,'sample');await click(p,'back');assert.equal(new URL(p.url()).hash,'#tasks');
});
test('AT-04 · 个人项目会话与运行图、刷新保留真实身份、阶段、选中任务、私聊和未发草稿',async t=>{
  const {tab}=await lab(t);
  const p=await legacyProject(tab,ready()),before=await read(p);
  await click(p,'task','b');await click(p,'talk','delta');
  await p.fill('#ag-compose textarea','请把断网复测纳入方案');
  await p.check('#ag-compose [name=impact]');
  await p.keyboard.press('Control+Enter');
  await p.locator('.ag-post').getByText('请把断网复测纳入方案').waitFor();
  const id=await p.evaluate(()=>ProjectAccess.identity().instance);
  await p.fill('#ag-compose textarea','草稿，不应派工');
  await click(p,'layout','org');await p.reload();
  await p.locator('.studio-tree').waitFor();
  assert.equal(await p.locator('.ag-detail-title').textContent(),before.projects[0].tasks.find(t=>t.id==='b').title);
  await click(p,'layout','chat');
  assert.match(await p.locator('.ag-chat .ag-subhead').innerText(),/Delta/);
  assert.equal(await p.inputValue('#ag-compose textarea'),'草稿，不应派工');
  await click(p,'talk','alpha');
  await p.locator('.ag-post').getByText('请把断网复测纳入方案').waitFor();
  assert.match(await p.locator('.ag-post').first().innerText(),/同步自 Delta/);
  assert.deepEqual(await read(p),before);assert.equal((await history(p)).records.length,0);
  assert.equal(await p.evaluate(()=>ProjectAccess.identity().instance),id);
});
test('AT-05 · 两个 Edge 标签页同时确认同一任务只有一个活动委派，关窗和重开保留待验收',async t=>{
  const {tab,server}=await lab(t,{manualClock:true});
  const a=await tab('tasks',ready()),b=await tab('tasks');
  await Promise.all([preview(a),preview(b)]);
  await Promise.all([submit(a),submit(b)]);
  await Promise.all([a,b].map(p=>p.waitForFunction(()=>!dialog.open || !!dialog.querySelector('.form-error:not([hidden])'))));
  const data=await history(a);
  assert.equal(data.active.length,1);assert.equal(data.records.length,1);assert.equal((await history(b)).records[0].id,data.records[0].id);
  assert.equal(await a.locator('#dialog[open]').count()+await b.locator('#dialog[open]').count(),1);
  await a.close();await b.close();
  server.runtime.advance(Date.now()+500);server.runtime.advance(Date.now()+6500);
  const c=await tab('agent');
  await click(c,'task','b');await pick(c,'complete').waitFor();
  assert.equal((await history(c)).latest[0].decision,'pending');assert.equal((await task(c)).progressLog.length,0);
  await click(c,'reject');await c.getByText(/填写退回原因/).first().waitFor();
  await c.fill('[data-ag-note]','没有实际的工具证据');await click(c,'reject');await pick(c,'retry').waitFor();
  const tester=await c.evaluate(async()=>{const team=await AgentClient.request('/teams/roster?'+new URLSearchParams(AgentWorkflow.scope()));return team.members.find(x=>x.kind==='tester').id;});
  await click(c,'retry');await c.locator('#ag-retry [name=member]').selectOption(tester);
  await c.locator('#ag-retry [type=submit]').click();await closed(c);
  const jobs=await history(c);
  assert.equal(jobs.records[0].previousId,jobs.records[1].id);assert.equal(jobs.records[0].member,tester);
});
test('V2-04 · 真实浏览器与服务端重开，原 nonce 失效，重新核对后恢复模拟运行',async t=>{
  const {tab,stop,server,dir}=await lab(t,{manualClock:true});
  const p=await tab('tasks',ready()),r=await dispatch(p,'delay');
  const port=server.address().port;
  server.runtime.advance(Date.now()+500);
  await stop();
  const second=await start({dir,manualClock:true},port);
  try{
    await until(p,async()=>{
      try{await AgentClient.request('/health');return false;}catch(error){return error.code==='RELOAD';}
    });
    await p.reload();await pick(p,'reconcile').waitFor();
    assert.equal((await complete(p,r.id)).status,'interrupted');
    await click(p,'reconcile');
    await until(p,async id=>(await AgentClient.request('/runs/'+id)).status==='queued',r.id);
    second.server.runtime.advance(Date.now()+500);
    await click(p,'stop');
    await until(p,async id=>(await AgentClient.request('/runs/'+id)).status==='cancelled',r.id);
    assert.equal((await history(p)).control,'stopped');
  } finally{await second.stop();}
});
for(const [name,change] of [
  ['任务修改',async p=>p.evaluate(()=>changeProject(pr=>{pr.tasks[3].title='新目标';}))],
  ['关联需求变化',async p=>p.evaluate(()=>changeProject(pr=>{pr.requirements[0].title='新要求';}))],
  ['删除任务',async p=>p.evaluate(()=>changeProject(pr=>{pr.tasks.pop();pr.requirements=[];pr.defects=[];}))],
  ['同 ID 备份覆盖',async p=>restore(p,ready())],
  ['切换项目',async p=>p.evaluate(()=>persist(appendProjectCopy(state,currentProject())))]
]){
  test('AT-06 · '+name+'后禁止旧交付误写，结果保留',async t=>{
    const {tab,server}=await lab(t,{manualClock:true});
    const p=await tab('tasks',ready()),r=await dispatch(p);
    const other=await tab('tasks');
    await change(other);
    await p.waitForFunction(()=>localStorage.getItem(STORAGE_KEY)===storedValue);
    server.runtime.advance(Date.now()+300);server.runtime.advance(Date.now()+5300);
    const before=await read(other);
    const outcome=await p.evaluate(async id=>{
      const old=await AgentClient.request('/runs/'+id);
      return AgentWorkflow.decide(old,'complete');
    },r.id);
    assert.equal(outcome.application.status,'conflict');
    assert.equal(outcome.decision,'accepted');
    assert.equal(outcome.artifact.checks.length,1);assert.deepEqual(await read(other),before);
    assert.deepEqual(await read(p),before);
  });
}
test('AT-07 · 成功保存后截断回执，用户手工撤销，再次核对不补写、不重复追加',async t=>{
  const {tab}=await lab(t);
  const p=await tab('tasks',ready()),r=await dispatch(p);
  let lost=0;
  const matcher=/\/api\/agent\/applications\/[^/]+\/ack$/;
  await p.route(matcher,route=>{lost++;return route.abort('connectionreset');});
  await p.fill('[data-ag-note]','只写一次');await click(p,'complete');
  await p.locator('.ag-banner').getByText(/回执未确认/).waitFor();
  assert.equal(lost,1);
  const b=await task(p);
  assert.equal(b.status,'done');assert.equal(b.progressLog.length,1);
  assert.ok(b.progressLog[0].applyId);
  assert.equal((await complete(p,r.id)).application.status,'pending');
  await p.unroute(matcher);
  await click(p,'back');
  await p.locator('#content [data-change=completion][data-id=b]:visible').first().click();
  await p.waitForFunction(()=>currentProject().tasks.at(-1).status==='todo');
  await nav(p,'agent');await p.reload();
  await click(p,'task','b');await pick(p,'apply').waitFor();
  assert.equal((await task(p)).status,'todo');
  await click(p,'apply');await p.locator('.ag-receipt').getByText(/完成状态已被用户撤销/).or(p.locator('.ag-receipt:text("完成状态已被用户撤销")')).first().waitFor();
  const again=await p.evaluate(id=>AgentWorkflow.apply(id),r.id);
  assert.equal(again.application.status,'applied');
  const after=await task(p);
  assert.equal(after.status,'todo');assert.equal(after.completedOn,'');assert.deepEqual(after.progressLog,b.progressLog);
  await p.reload();assert.deepEqual(await task(p),after);
});
test('AT-07 · 持久化失败保留待处理结果，重试只采纳一个进度点',async t=>{
  const {tab}=await lab(t);
  const p=await tab('tasks',ready()),r=await dispatch(p);
  await pick(p,'progress').waitFor();
  await p.evaluate(()=>{
    const fn=Storage.prototype.setItem;
    window.restoreQuota=()=>Storage.prototype.setItem=fn;
    Storage.prototype.setItem=function(k,v){if(k===STORAGE_KEY)throw new DOMException('quota','QuotaExceededError');return fn.call(this,k,v);};
  });
  await click(p,'progress');await pick(p,'apply').waitFor();
  assert.equal((await task(p)).progressLog.length,0);
  assert.equal((await complete(p,r.id)).application.status,'failed');
  await p.evaluate(()=>{restoreQuota();});await click(p,'apply');
  await until(p,async id=>(await AgentClient.request('/runs/'+id)).application.status==='applied',r.id);
  const saved=await task(p);
  assert.equal(saved.progressLog.length,1);assert.equal(saved.status,'todo');
});
test('AT-07 · 准备写入后缺少记录标识时必须冲突，不臆测补写',async t=>{
  const {tab,server}=await lab(t,{manualClock:true});
  const p=await tab('tasks',ready()),r=await dispatch(p);
  server.runtime.advance(Date.now()+400);server.runtime.advance(Date.now()+8400);
  const result=await p.evaluate(async id=>{
    const row=await AgentClient.request('/runs/'+id);
    const reviewed=await AgentClient.request('/runs/'+id+'/reviews',{version:row.version,decision:'complete'});
    await AgentClient.request('/applications/'+reviewed.application.id+'/prepare',{generation:row.generation,version:row.version,digest:row.digest});
    return AgentWorkflow.apply(id);
  },r.id);
  assert.equal(result.application.status,'conflict');assert.match(result.application.reason,/找不到唯一进度点/);
  assert.equal((await task(p)).progressLog.length,0);
});
test('V2-05 · 两个窗口竞争验收同一产物，最终只存在同一份回执和一个进度点',async t=>{
  const {tab,server}=await lab(t,{manualClock:true});
  const a=await tab('tasks',ready()),r=await dispatch(a);
  const b=await tab('agent');
  server.runtime.advance(Date.now()+500);server.runtime.advance(Date.now()+3500);
  const [left,right]=await Promise.all([a,b].map(p=>p.evaluate(async id=>{
    const record=await AgentClient.request('/runs/'+id);
    return AgentWorkflow.decide(record,'complete',{note:'同一个验收说明'});
  },r.id)));
  assert.equal(left.application.status,'applied');assert.equal(right.application.status,'applied');
  assert.equal(left.application.id,right.application.id);
  await a.waitForFunction(()=>currentProject().tasks.at(-1).progressLog.length===1);
  await b.waitForFunction(()=>currentProject().tasks.at(-1).progressLog.length===1);
  assert.equal((await task(a)).progressLog[0].applyId,left.application.id);
  assert.deepEqual(await task(a),await task(b));
});
