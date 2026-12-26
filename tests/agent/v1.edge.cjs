'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {sample,edge,service,read,until}=require('../../qa/lab.cjs');
const {failure}=require('../../agent/database.cjs');
const click=(p,selector)=>p.locator(selector+':visible').first().click();
const closed=p=>p.locator('#dialog').waitFor({state:'hidden'});
async function nav(p,view){
  if(await p.locator('#ag-root [data-ag=back]').count())await click(p,'#ag-root [data-ag=back]');
  return click(p,'#navigation a[href="#'+view+'"]');
}
async function restore(p,workspace){
  await click(p,'#sidebar [data-action=settings]');
  await p.locator('#import-file').setInputFiles({name:'legacy.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(workspace))});
  await click(p,'#dialog [data-action=apply-import]');
  await closed(p);
}
test('AT-01 · Edge 在无外网、无模型、缺少 SQLite 下仍可编辑、完成、备份并删除',async t=>{
  const app=await service(t,{open:()=>{throw failure('NO_SQLITE');}});
  const {tab}=await edge(t,app),p=await tab('agent',sample());
  await p.getByText(/缺少 SQLite/).waitFor();
  assert.equal(await p.evaluate(()=>localStorage.getItem(ProjectAccess.sourceKey)),null);
  await nav(p,'tasks');
  await click(p,'#role-control [data-action=roles]');
  await click(p,'#dialog [data-role=student]');await closed(p);
  assert.equal((await read(p)).projects[0].role,'student');
  await nav(p,'tasks');
  await p.keyboard.press('n');
  const date=await p.evaluate(()=>today());
  assert.equal(await p.locator('#record-form [name=start]').inputValue(),date);
  await p.fill('#record-form [name=title]','离线验证');
  await p.fill('#record-form [name=remaining]','2');
  await click(p,'#record-form [type=submit]');await closed(p);
  const task=(await read(p)).projects[0].tasks.at(-1);
  assert.equal(task.due,await p.evaluate(()=>relative(2)));
  const key='[data-id="'+task.id+'"]';
  await click(p,'#content [data-action=progress]'+key);
  await p.fill('#progress-form [name=note]','一次原生记录');
  await click(p,'#progress-form [type=submit]');await closed(p);
  await click(p,'#content [data-change=completion]'+key);
  await p.waitForFunction(()=>currentProject().tasks.at(-1).status==='done');
  await click(p,'[data-action=appearance]');
  await click(p,'[data-action=set-theme][data-theme=dark]');
  await click(p,'[data-action=set-accent][data-accent=purple]');
  await p.keyboard.press('Escape');await p.reload();
  assert.equal(await p.getAttribute('html','data-theme'),'dark');assert.equal(await p.getAttribute('html','data-accent'),'purple');
  await click(p,'#sidebar [data-action=settings]');
  const [file]=await Promise.all([p.waitForEvent('download'),click(p,'#dialog [data-action=export]')]);
  const out=JSON.parse(require('node:fs').readFileSync(await file.path(),'utf8'));
  assert.deepEqual(out,await read(p));assert.equal(out.projects[0].tasks.at(-1).progressLog[0].note,'一次原生记录');
  assert.ok(!JSON.stringify(out).includes('jiepai-agent'));
  await p.keyboard.press('Escape');
  await click(p,'#content [data-action=record]'+key);
  await click(p,'#dialog [data-action=delete-record]');await click(p,'#dialog [data-action=confirm-record]');await closed(p);
  assert.equal((await read(p)).projects[0].tasks.length,4);
});
test('AT-02 · Edge 真实导入 v1/v2/v3，恢复同 ID 仍换代，异常原件不会被示例污染',async t=>{
  const app=await service(t);
  const {tab}=await edge(t,app),p=await tab('overview','{"broken":');
  await p.locator('.storage-banner').waitFor();
  assert.equal(await p.evaluate(()=>persist(state)),false);
  assert.equal(await p.evaluate(()=>localStorage.getItem(STORAGE_KEY)),'{"broken":');
  const source=()=>p.evaluate(()=>ProjectAccess.exclusive(()=>ProjectAccess.identity(true)));
  let previous=await source();
  for(const version of [1,2,3,3]){
    const w=sample(),b=w.projects[0].tasks[3];
    w.version=version;
    if(version<3) {b.status='active'; b.owner='历史字段';b.progress=78;}
    if(version===1) for(const task of w.projects[0].tasks)delete task.progressLog;
    else b.progressLog=[{recordedAt:'2026-01-01T00:00:00.000Z',note:'已检查'}];
    await restore(p,w);
    const after=await read(p),r=after.projects[0].tasks[3];
    assert.equal(after.version,3);assert.equal(r.status,'todo');assert.ok(!('owner' in r));
    assert.equal(r.progressLog.length,version===1?0:1);
    const next=await source();
    assert.equal(next.instance,previous.instance);assert.notEqual(next.generation,previous.generation);
    previous=next;assert.ok(!JSON.stringify(after).includes(next.owner));
  }
  await nav(p,'tree');await nav(p,'agent');
  await until(p,async()=>(await AgentClient.request('/health')).ready);
  assert.equal((await read(p)).projects[0].role,'code');
});
test('V1-03 · Web Locks 阻塞真实 UI 提交，锁内重读，另一窗口的编辑不会覆盖已提交的内容',async t=>{
  const app=await service(t),{tab}=await edge(t,app);
  const a=await tab('tasks',sample()), b=await tab('tasks');
  await a.evaluate(()=>{window.hold=navigator.locks.request('jiepai-workspace-v1:write',()=>new Promise(done=>window.releaseLock=done));});
  await a.waitForFunction(()=>!!window.releaseLock);
  await b.keyboard.press('n');
  await b.fill('#record-form [name=title]','第二窗口未提交的任务');
  await click(b,'#record-form [type=submit]');
  await until(a,async()=>(await navigator.locks.query()).pending.some(l=>l.name==='jiepai-workspace-v1:write'));
  assert.equal((await read(b)).projects[0].tasks.length,4);
  await a.evaluate(()=>{
    const next=structuredClone(state);next.projects[0].tasks[0].title='第一窗口已保存';
    if(!save(next))throw Error('提交失败');releaseLock();
  });
  await b.bringToFront();
  await b.locator('#dialog .sync-warning').waitFor();
  assert.equal(await b.locator('#record-form [type=submit]').isDisabled(),true);
  await until(b,async()=>!(await navigator.locks.query()).held.some(l=>l.name==='jiepai-workspace-v1:write'));
  assert.match(await b.locator('#record-form .form-error').textContent(),/另一个窗口|保存失败/);
  assert.equal(await b.inputValue('#record-form [name=title]'),'第二窗口未提交的任务');
  const stored=await read(b);
  assert.equal(stored.projects[0].tasks.length,4);
  assert.equal(stored.projects[0].tasks[0].title,'第一窗口已保存');
});
test('V1-03 · 浏览器建立绑定和不可变快照不写旧数据库，服务异常不影响原路由',async t=>{
  const app=await service(t),{tab}=await edge(t,app);
  const page=await tab('agent',sample());
  const before=await read(page);
  const bound=await page.evaluate(async()=>{
    const {source,instance,generation}=await ProjectAccess.exclusive(()=>ProjectAccess.identity(true));
    return AgentClient.request('/bindings',{source,instance,generation,confirmed:true,projectId:'p',taskId:'b',
      goal:'恢复上传',acceptance:['记录进度'],context:ProjectAccess.context(state,'p','b')});
  });
  assert.equal(bound.revision,1);assert.match(bound.blocks[0],/协议确认/);
  assert.deepEqual(await read(page),before);
  await app.stop();await nav(page,'overview');await nav(page,'agent');
  await page.getByText(/连接已中断/).waitFor();
  await nav(page,'tasks');await click(page,'#content [data-change=completion][data-id=b]');
  await page.waitForFunction(()=>currentProject().tasks.at(-1).status==='done');
});
test('V1-03 · 双窗口 32 轮同时保存，只有一个成功，无丢失更新',async t=>{
  const app=await service(t),{tab}=await edge(t,app);
  const a=await tab('tasks',sample()),b=await tab('tasks');
  for(let i=0;i<32;i++){
    await Promise.all([a,b].map(p=>p.waitForFunction(i=>currentProject().tasks[3].progressLog.length===i,i)));
    await a.evaluate(()=>{
      delete window.unlock;
      window.waiting=navigator.locks.request('jiepai-workspace-v1:write',()=>new Promise(resolve=>{window.unlock=resolve;}));
    });
    await a.waitForFunction(()=>!!window.unlock);
    await Promise.all([a,b].map((p,n)=>p.evaluate(note=>{
      const next=structuredClone(state);
      next.projects[0].tasks[3].progressLog.push({note,recordedAt:new Date().toISOString()});
      window.savedNow=persist(next);
    },i+'-'+n)));
    await until(a,async()=>(await navigator.locks.query()).pending.filter(l=>l.name==='jiepai-workspace-v1:write').length===2);
    await a.evaluate(()=>unlock());
    const ok=await Promise.all([a,b].map(p=>p.evaluate(()=>savedNow)));
    assert.equal(ok.filter(Boolean).length,1,'round '+i);
    const data=await read(ok[0]?a:b),log=data.projects[0].tasks[3].progressLog;
    assert.equal(log.length,i+1);assert.equal(log.at(-1).note,i+'-'+ok.indexOf(true));
  }
});
test('V1-03 · 锁内发现未登记的外部变更，手工核对只换代、不覆盖工作区',async t=>{
  const app=await service(t),{tab}=await edge(t,app);
  const page=await tab('overview',sample());
  const first=await page.evaluate(async()=>{
    const identity=await ProjectAccess.exclusive(()=>ProjectAccess.identity(true));
    if(!await persist(state))throw Error('写入失败');
    const copy=structuredClone(state);
    copy.projects[0].tasks[0].title='其他程序的改动';
    localStorage.setItem(STORAGE_KEY,JSON.stringify(copy));
    return identity.generation;
  });
  await page.reload();
  const before=await read(page);
  assert.equal(await page.evaluate(()=>persist(state)),false);
  await click(page,'#sidebar [data-action=settings]');
  await click(page,'#dialog [data-action=reconcile-revision]');
  await closed(page);
  assert.deepEqual(await read(page),before);
  assert.notEqual(await page.evaluate(()=>ProjectAccess.identity().generation),first);
  assert.equal(await page.evaluate(()=>persist(state)),true);
});
