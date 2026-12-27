'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {labHub,pause,until}=require('../../qa/hub.cjs');
const tasks=require('../../qa/node-tasks.cjs'),{ui,co,screen,sign,submit,field,form}=require('../../qa/node-ui.cjs');
const {read}=require('../../qa/ui-agent.cjs');
test('V9-01 · Edge 登录、独立会话、人工配对、授权、主体撤回，配对码只显示一次',async t=>{
  const a=await labHub(t,{dispatch:true});await a.login();
  const {p}=await ui(t,a),before=await read(p);
  await co(p,'invite');await screen(p,'nodeInvite');await sign(p);
  await p.locator('#nd-code').waitFor();
  const code=await p.locator('#nd-code').inputValue();
  assert.match(code,/^[a-f0-9-]{36}\.[0-9a-f]{24}$/);
  const x=tasks.launch(tasks.configure(a.prepare('示例待确认')));a.hold(x.driver);
  a.attach(x,code,{driver:x.driver});await until(()=>a.node(x.id));
  await co(p,'back');await screen(p,'nodes');await co(p,'device',x.id);await screen(p,'nodeDetail');
  assert.ok((await form(p).innerText()).includes(x.fingerprint));
  p.once('dialog',d=>d.accept());await co(p,'approve');
  await until(async()=> (await a.node(x.id)).live);
  await co(p,'reload');await form(p).getByText('授权项目',{exact:true}).waitFor();
  await co(p,'grant');await screen(p,'nodeGrant');
  await field(p,'roots').check();await field(p,'adapters').first().check();await sign(p);
  await screen(p,'nodeDetail');await co(p,'terminal');await screen(p,'nodeTerminal');
  assert.equal(await form(p).locator('[data-co=enable]').count(),0);
  await co(p,'detail');await screen(p,'nodeDetail');
  p.once('dialog',d=>d.accept());await co(p,'unlink');
  await until(async()=>!(await a.node(x.id)).access.active);
  await co(p,'back');await screen(p,'nodes');
  await co(p,'sessions');await screen(p,'nodeSessions');await form(p).getByText(/当前登录/).waitFor();
  assert.deepEqual(await read(p),before);
  assert.equal(await p.evaluate(code=>Object.values(localStorage).some(v=>v.includes(code)),code),false);
  p.once('dialog',d=>d.accept());await co(p,'out');await p.locator('[name=secret]').waitFor();
});
test('V9-03 · Edge 派工预览、真实进程、下载回执与任务入口，确认前个人任务保持不变',async t=>{
  const a=await tasks.project(t),d=await a.device();
  const {p}=await ui(t,a),before=await read(p);
  await co(p,'new',d.id);await screen(p,'nodeOrder');
  await field(p,'task').selectOption('b');await field(p,'who').selectOption('delta');
  await field(p,'mode').selectOption('fixed');
  await field(p,'previewOk').check();await submit(p);
  await screen(p,'nodePreview');await sign(p);await screen(p,'nodeJob');
  const [r]=await a.jobs();
  const done=await a.wait(r);assert.equal(done.decision,'pending');
  await co(p,'reload');const out=p.waitForEvent('download');await co(p,'proof');
  const file=await out;
  const data=JSON.parse(fs.readFileSync(await file.path(),'utf8'));
  assert.equal(data.digest,done.remote.receipt);
  await co(p,'run');await p.locator('[data-ag=nodeJob]').waitFor();
  assert.equal(await p.locator('[data-ag=pause-run]').count(),0);
  await p.locator('[data-ag=nodeJob]').first().click();await screen(p,'nodeJob');
  assert.deepEqual(await read(p),before);
});


test('V9-06 · 设备、登录、授权、任务与回执的两种外观五组视口不溢出，均可查看说明',async t=>{
  const a=await tasks.project(t),d=await a.device('示例终端-'+('测'.repeat(48)));
  const {p}=await ui(t,a);
  let seen=0;
  async function layout(name){
    await screen(p,name);
    for(const mode of ['light','dark']){
      await p.evaluate(mode=>{appearance.mode=mode;applyAppearance();},mode);
      for(const [width,height] of [[360,740],[390,850],[720,490],[1024,710],[1520,896]]){
        await p.setViewportSize({width,height});
        const result=await form(p).evaluate(async el=>{
          await document.fonts.ready;await new Promise(requestAnimationFrame);
          const targets=[el,...el.querySelectorAll('.co-main,.co-body,.co-line,.nd-row,.nd-grid,.dialog-actions')];
          return {overflow:targets.filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>n.className),width:el.offsetWidth,screen:el.dataset.screen,
            bottom:el.getBoundingClientRect().bottom,help:!!el.querySelector('.help-button')};
        });
        assert.ok(result.width<=width&&result.bottom<=height+1&&result.help&&!result.overflow.length,JSON.stringify({width,height,...result}));
        seen++;
      }
    }
  }
  await layout('nodes');await co(p,'sessions');await layout('nodeSessions');await co(p,'back');
  await co(p,'invite');await layout('nodeInvite');await form(p).locator('[data-tab=nodes]').first().click();
  await co(p,'device');await layout('nodeDetail');await co(p,'grant');await layout('nodeGrant');await co(p,'device');
  await co(p,'terminal');await layout('nodeTerminal');await co(p,'detail');await co(p,'new');await layout('nodeOrder');
  await field(p,'task').selectOption('b');await field(p,'who').selectOption('delta');
  await field(p,'mode').selectOption('fixed');await field(p,'previewOk').check();await submit(p);
  await layout('nodePreview');await sign(p);await layout('nodeJob');
  await co(p,'back');await co(p,'all');await layout('nodeJobs');
  assert.equal(seen,100);
});
