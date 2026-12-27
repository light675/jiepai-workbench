'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs');
const {legacyProject}=require('../../qa/ui-agent.cjs');
const {lab,click,closed,read}=require('../../qa/ui-agent.cjs');
const {transfer}=require('../../qa/coop.cjs');
const {until}=require('../../qa/lab.cjs');
const form=p=>p.locator('#ag-coop');
const field=(p,k)=>form(p).locator('[name="'+k+'"]');
const co=(p,k)=>form(p).locator('[data-co="'+k+'"]').first().click();
async function screen(p,name){
  try{await p.locator('#ag-coop[data-screen="'+name+'"]').waitFor();}
  catch{throw Error(name+' 页面未打开 '+(await p.locator('#dialog').innerText()).slice(-600));}
}
const open=require('../../qa/ui-agent.cjs').openPanel;
const submit=async(p,name)=>{await form(p).locator('[type=submit]').click();if(name)await screen(p,name);};
const sign=async(p,action='approve',seat='')=>{
  await co(p,action);await screen(p,'signDoc');
  if(seat)await field(p,'seat').fill(seat);
  await field(p,'reason').fill('已核对适用范围和来源');await submit(p,'doc');
};
const upload=(p,content,name='示例手册.md')=>field(p,'md').setInputFiles({name,mimeType:'text/markdown',buffer:Buffer.from(content)});
async function ready(t,config){
  const app=await lab(t,{manualClock:true},config),p=await legacyProject(app.tab,transfer()),before=await read(p);
  await click(p,'coop','queue');await screen(p,'queue');await co(p,'plan');await screen(p,'plan');
  await submit(p,'queue');await open(p,'knowledge');return {...app,p,before};
}
const getMemory=(p,task='b')=>p.evaluate(task=>AgentClient.request('/context?'+new URLSearchParams({...AgentWorkflow.scope(),task})),task);
async function write(p,value){
  await co(p,'newDoc');await screen(p,'writeDoc');
  await field(p,'title').fill('上传重试规范');await field(p,'content').fill(value);await field(p,'automatic').check();
  await submit(p,'doc');
}
test('V6-02 · Edge Markdown 导入阅读导出、无活动内容、逐行对比、旧版恢复和目录检索',async t=>{
  const {p,before}=await ready(t);
  const content='# 示例规则\n\n- 保持编号\n- **不重复写入**\n<img src="https://example.invalid/img" onerror="alert(1)">';
  await co(p,'newDoc');await screen(p,'writeDoc');await upload(p,content);await co(p,'load');
  await until(p,()=>document.querySelector('#ag-coop [name=source]')?.value==='示例手册.md');
  assert.equal(await field(p,'content').inputValue(),content);await co(p,'previewMD');
  await form(p).locator('.kb-markdown h4').waitFor();assert.equal(await form(p).locator('.kb-markdown img').count(),0);
  await submit(p,'doc');const dl=p.waitForEvent('download');await co(p,'download');
  const download=await dl;assert.equal(fs.readFileSync(await download.path(),'utf8'),content);
  await sign(p);
  await co(p,'edit');await screen(p,'writeDoc');await field(p,'content').fill(content.replace('保持编号','更新规则'));
  await submit(p,'doc');await co(p,'diff');await screen(p,'compareDoc');
  assert.match(await form(p).locator('.kb-plus').innerText(),/更新规则/);
  assert.match(await form(p).locator('.kb-minus').innerText(),/保持编号/);
  await co(p,'back');await screen(p,'doc');
  await field(p,'openRev').selectOption('1');await co(p,'version');
  await form(p).locator('[data-co=restore]').waitFor();
  p.once('dialog',x=>x.accept());await co(p,'restore');
  await form(p).getByText(/r3 未生效/).first().waitFor();
  await co(p,'back');await screen(p,'knowledge');await field(p,'q').fill('不重复写入');await co(p,'find');
  await form(p).locator('.kb-entry').waitFor();await co(p,'read');
  assert.equal(await form(p).locator('.kb-markdown strong').textContent(),'不重复写入');
  assert.deepEqual(await read(p),before);
});
test('V6-02 · Edge AGENTS.md 初始对齐、下载确认、双端变更合并及已批准版本保留',async t=>{
  const {p,before}=await ready(t);await write(p,'基线');await sign(p);
  await co(p,'sync');await screen(p,'syncDoc');await field(p,'none').check();await submit(p,'syncDiff');
  const dl=p.waitForEvent('download');await co(p,'exportMD');
  const out=await dl;assert.equal(out.suggestedFilename(),'AGENTS.md');
  assert.equal(fs.readFileSync(await out.path(),'utf8'),'基线');
  await co(p,'back');await co(p,'sync');await upload(p,'基线','AGENTS.md');await submit(p,'syncDiff');await co(p,'verify');
  await screen(p,'doc');await co(p,'edit');await field(p,'content').fill('规范新版');await submit(p,'doc');
  await co(p,'sync');await upload(p,'文件新版','AGENTS.md');await submit(p,'syncDiff');
  assert.equal(await form(p).locator('[data-co=importMD],[data-co=exportMD]').count(),0);
  assert.match(await form(p).innerText(),/双方均有改动/);
  await field(p,'merged').fill('合并版本');await submit(p,'doc');
  assert.match(await form(p).innerText(),/r3 未生效.*生效版 r1/);
  assert.equal(await form(p).locator('.kb-markdown').innerText(),'合并版本');
  assert.deepEqual(await read(p),before);
});
test('V6-03/04 · Edge 手选、模拟派工、实际来源、检查点、核对后加入下一次输入',async t=>{
  const {server,p,before}=await ready(t);
  await write(p,'首次重试复用编号');await sign(p);
  await open(p,'context');
  await field(p,'task').selectOption('b');
  await until(p,()=>document.querySelector('#ag-coop')?.dataset.loadedTask==='b');
  await field(p,'mode').selectOption('manual');await form(p).locator('select[name^=pick-]').selectOption('pin');
  await co(p,'try');await form(p).locator('#kb-preview .kb-manifest').waitFor();
  await submit(p);
  await until(p,async()=>{const d=await AgentClient.request('/context?'+new URLSearchParams({...AgentWorkflow.scope(),task:'b'}));return d.version===1;});
  const m=await getMemory(p);assert.equal(m.config.include.length,1);assert.equal(m.config.mode,'manual');
  await open(p,'queue');await co(p,'new');await screen(p,'order');await field(p,'taskId').selectOption('b');
  await until(p,()=>document.querySelector('#ag-coop [name=goal]')?.value==='客户端');
  await submit(p,'queue');await form(p).locator('[data-order=b]').first().waitFor();
  server.runtime.advance(Date.now()+500);server.runtime.advance(Date.now()+3000);
  await open(p,'handover');await co(p,'make');await screen(p,'makePoint');
  await field(p,'todo').fill('核对重试上限');await field(p,'next').fill('复现断线');await submit(p,'checkpoint');
  await co(p,'verify');await form(p).locator('[data-co=use]').waitFor();
  await co(p,'use');await screen(p,'context');assert.equal(await field(p,'carry').isChecked(),true);
  await submit(p);await until(p,async()=>{const d=await AgentClient.request('/context?'+new URLSearchParams({...AgentWorkflow.scope(),task:'b'}));return !!d.config.checkpoint;});
  assert.ok((await getMemory(p)).config.checkpoint);
  await open(p,'handover');await co(p,'run');await closed(p);
  await p.locator('.ag-details .kb-manifest').waitFor();assert.match(await p.locator('.ag-details .kb-manifest').innerText(),/上传重试规范/);
  assert.deepEqual(await read(p),before);
});
test('V6-05 · Edge 项目技能文本沙箱、独立席位审核、启用和停用',async t=>{
  const {p}=await ready(t);
  await co(p,'newDoc');await field(p,'title').fill('证据复核');await field(p,'category').selectOption('skill');
  await field(p,'license').fill('本项目自编');await field(p,'content').fill('请复核 {{task}}，附上 {{input}}');
  await submit(p,'doc');await co(p,'trial');await screen(p,'skillTest');
  await field(p,'expected').fill('请复核 核对断线重试');await submit(p);await form(p).getByText('测试通过').waitFor();
  await co(p,'back');await screen(p,'doc');
  const seat=await p.evaluate(()=>AgentClient.request('/seats',{...AgentWorkflow.scope(),member:'alpha',minutes:5,confirmed:true}));
  await sign(p,'endorse',seat.secret);await sign(p);
  assert.equal((await getMemory(p)).items[0].category,'skill');
  assert.equal((await form(p).innerText()).includes(seat.secret),false);
  await sign(p,'disable');assert.equal((await getMemory(p)).items.length,0);
});
test('V6-06 · Edge 明暗两色、四档宽度核对目录、修订、对比、上下文、同步和交接',async t=>{
  const {p}=await ready(t);
  await write(p,'# 工程规范\n\n'+('长正文'.repeat(400)));
  await co(p,'edit');await field(p,'content').fill('另一版'.repeat(300));await submit(p,'doc');
  const checks=async()=>{
    for(const mode of ['light','dark']){
      await p.evaluate(mode=>{appearance.mode=mode;applyAppearance();},mode);
      for(const [width,height] of [[375,760],[690,460],[1024,700],[1536,900]]){
        await p.setViewportSize({width,height});
        const result=await form(p).evaluate(async el=>{
          await document.fonts.ready;await new Promise(requestAnimationFrame);
          const els=[el,...el.querySelectorAll('.co-main,.co-body,.kb-markdown,.kb-source,.kb-diff,.kb-entry,.dialog-actions')];
          return {overflow:els.filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>n.className),width:el.offsetWidth,screen:el.dataset.screen,
            bottom:el.getBoundingClientRect().bottom,help:!!el.querySelector('.help-button')};
        });
        assert.ok(result.width<=width&&result.bottom<=height+1&&result.help&&!result.overflow.length,JSON.stringify(result));
      }
    }
  };
  await checks();await co(p,'diff');await screen(p,'compareDoc');await checks();await co(p,'back');await co(p,'sync');
  await screen(p,'syncDoc');await checks();await co(p,'back');await co(p,'edit');await screen(p,'writeDoc');await checks();
  for(const page of ['knowledge','context','handover']){await open(p,page);await checks();}
});
