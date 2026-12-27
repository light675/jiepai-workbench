'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {legacyProject}=require('../../qa/ui-agent.cjs');
const {lab,click,closed,read,approve,task}=require('../../qa/ui-agent.cjs');
const {fixture,asset,drawing,codeName,makeCode,git}=require('../../qa/engineering.cjs');
const {transfer}=require('../../qa/coop.cjs');
const {until}=require('../../qa/lab.cjs');
const form=p=>p.locator('#ag-coop');
const field=(p,k)=>form(p).locator('[name="'+k+'"]');
const co=(p,k)=>form(p).locator('[data-co="'+k+'"]').first().click();
async function screen(p,name){
  try{await p.locator('#ag-coop[data-screen="'+name+'"]').waitFor();}
  catch{
    const txt=await p.locator('#dialog').innerText();
    throw Error('页面未打开 '+name+' '+txt.slice(-430).replace(/[a-f0-9]{40,}/g,'[摘要]'));
  }
}
const open=require('../../qa/ui-agent.cjs').openPanel;
const submit=async(p,name)=>{await form(p).locator('[type=submit]').click();if(name)await screen(p,name);};
async function ready(t,kind='snapshot',config){
  const f=fixture(t,{kind}),app=await lab(t,{manualClock:true,env:f.env},config),p=await legacyProject(app.tab,transfer());
  p.setDefaultTimeout(12000);
  const before=await read(p);
  await click(p,'coop','queue');await screen(p,'queue');await co(p,'plan');await screen(p,'plan');
  await submit(p,'queue');await open(p,'sources');
  await field(p,'code').fill(f.pin);
  await submit(p);await co(p,'source');await screen(p,'source');
  await field(p,'confirm').check();await submit(p,'sources');
  return {...app,p,before,f};
}
const post=(p,url,body={})=>p.evaluate(({url,body})=>AgentClient.request(url,{...AgentWorkflow.scope(),...body}),{url,body});
async function begin(p){
  await co(p,'begin');await screen(p,'propose');
  await field(p,'task').selectOption('b');await field(p,'member').selectOption('gamma');
  await field(p,'goal').fill('示例 · 恢复传输');await field(p,'checks').fill('检查全量内容');
  await field(p,'paths').first().check();await field(p,'confirm').check();
  await submit(p,'change');
}
async function upload(p,revision=3,code=false){
  await co(p,'upload');await screen(p,'upload');
  await field(p,'content').setInputFiles({name:code?'retry.cjs':'样板.bin',mimeType:'application/octet-stream',buffer:code?Buffer.from(makeCode(revision)):drawing(revision)});
  await field(p,'confirm').check();await submit(p,'change');
}
async function seal(p){
  await co(p,'seal');await screen(p,'seal');await field(p,'summary').fill('示例 · 校验文件内容');
  await field(p,'confirm').check();await submit(p,'change');
}
async function sign(p,kind,member,cb){
  const grant=await post(p,'/seats',{member,minutes:5,confirmed:true});
  await co(p,kind);await screen(p,kind);
  await field(p,'seat').fill(grant.secret);
  await cb();
  await field(p,'reason').fill('复核原始需求和结果');
  await submit(p,'change');
}
async function pass(p,code=false){
  await sign(p,'test','delta',async()=>{
    await field(p,'method').selectOption(code?'script':'hash');
    await field(p,'expected').fill(code?'example maxAttempts=3':require('../../agent/database.cjs').hash(drawing(3)));
  });
  await sign(p,'audit','sigma',async()=>{
    await field(p,'decision').selectOption('clear');await field(p,'coverage').fill('检查所有文件、权限与试验记录');
  });
  await sign(p,'director','alpha',async()=>{
    await field(p,'decision').selectOption('approve');
    await field(p,'impact').fill('仅调整本次重试');
    await field(p,'confirmed').check();
  });
  await co(p,'merge');await screen(p,'merge');
  await field(p,'reason').fill('确认示例交付');await field(p,'confirm').check();
  await submit(p,'stable');
}
async function undo(p){
  await open(p,'versions');await co(p,'stable');await screen(p,'stable');
  await co(p,'base');await p.locator('#dialog-title',{hasText:'核对恢复范围'}).waitFor();
  await field(p,'reason').fill('示例回退');await field(p,'confirm').check();await submit(p);
  await co(p,'business');await screen(p,'business');
}
async function apply(p){
  await co(p,'run');await closed(p);
  await p.locator('[data-ag-note]').waitFor();await approve(p,'complete','示例已交付');
  await until(p,()=>JSON.parse(localStorage.getItem(STORAGE_KEY)).projects[0].tasks.find(t=>t.id==='b').status==='done');
}
test('V7-05 · Edge 在真实页面绑定来源、人工交付、独立核验、验收、恢复原文件和原任务',async t=>{
  const {p,before,f}=await ready(t);
  await begin(p);await upload(p);await seal(p);
  await pass(p);
  assert.deepEqual(await read(p),before);
  assert.deepEqual(fs.readFileSync(path.join(f.root,asset)),drawing(3));
  await apply(p);
  const done=await task(p);assert.equal(done.status,'done');assert.equal(done.progressLog.length,1);
  await click(p,'coop','engineering');await screen(p,'engineering');
  await undo(p);assert.deepEqual(fs.readFileSync(path.join(f.root,asset)),drawing(1));
  assert.equal((await task(p)).status,'done');
  await field(p,'reason').fill('恢复后重新测试');await field(p,'confirm').check();await submit(p,'versions');
  const result=await task(p);
  assert.equal(result.status,'todo');assert.equal(result.completedOn,'');
  assert.equal(result.progressLog.length,2);assert.equal(result.progressLog[0].applyId,done.progressLog[0].applyId);
  assert.match(result.progressLog.at(-1).note,/恢复后重新测试/);
  await p.reload();await click(p,'coop','engineering');await open(p,'versions');
  assert.equal(await form(p).locator('[data-co=business]').count(),0);
  assert.deepEqual(await task(p),result);
});
test('V7-05 · Edge Git 作业退回、接续和真实固定测试，审批前不更改原件',async t=>{
  const {p,before,f}=await ready(t,'git');
  await begin(p);await upload(p,0,true);await seal(p);
  await sign(p,'test','delta',async()=>field(p,'expected').fill('example maxAttempts=3'));
  assert.match(await form(p).innerText(),/失败/);
  await co(p,'rejectChange');await screen(p,'rejectChange');
  await field(p,'reason').fill('重试次数不符合要求');await field(p,'confirm').check();await submit(p,'change');
  await co(p,'workspace');await screen(p,'workspace');
  assert.equal(await field(p,'checks').inputValue(),'检查全量内容');
  await field(p,'confirm').check();await submit(p,'change');
  await upload(p,3,true);await seal(p);
  assert.equal(fs.readFileSync(path.join(f.root,codeName),'utf8'),makeCode(1));
  await pass(p,true);assert.equal(git(f.root,'show','HEAD:'+codeName),makeCode(3).trim());
  assert.deepEqual(await read(p),before);
});


test('V7-05 · 回退业务回执丢失时重新读取标记，不写入两条进度',async t=>{
  const {p}=await ready(t);
  await begin(p);await upload(p);await seal(p);await pass(p);await apply(p);
  await click(p,'coop','engineering');await screen(p,'engineering');await undo(p);
  await p.route('**/api/agent/restorations/ack',r=>r.abort(),{times:1});
  await field(p,'reason').fill('第一次同步');await field(p,'confirm').check();await submit(p);
  await form(p).locator('.form-error:visible').waitFor();
  const original=await task(p);
  assert.equal(original.status,'todo');assert.equal(original.progressLog.length,2);
  await submit(p,'versions');
  assert.deepEqual(await task(p),original);
  assert.equal(await form(p).locator('[data-co=business]').count(),0);
});
test('V7-05 · 新增个人进度后文件恢复不能覆盖进度和手工完成状态',async t=>{
  const {p}=await ready(t);
  await begin(p);await upload(p);await seal(p);await pass(p);await apply(p);
  const updated=await p.evaluate(async()=>{
    const copy=structuredClone(state);
    copy.projects[0].tasks.find(t=>t.id==='b').progressLog.push({note:'本人追加的真实内容',recordedAt:new Date().toISOString()});
    return await persist(copy);
  });
  assert.ok(updated);
  const latest=await task(p);
  await p.reload();await click(p,'coop','engineering');await screen(p,'engineering');
  await undo(p);
  await field(p,'reason').fill('尝试恢复');await field(p,'confirm').check();await submit(p);
  await form(p).locator('.form-error:visible').waitFor();
  assert.deepEqual(await task(p),latest);
  await field(p,'decision').selectOption('keep');await field(p,'reason').fill('保留用户决定');
  await submit(p,'versions');assert.deepEqual(await task(p),latest);
});
test('V7-06 · 两种外观与四档宽度覆盖来源、交付、差异、验收、稳定版和回退复核',async t=>{
  const {p}=await ready(t);
  const inspect=async()=>{
    for(const mode of ['light','dark']){
      await p.evaluate(mode=>{appearance.mode=mode;applyAppearance();},mode);
      for(const [width,height] of [[360,760],[680,460],[1024,710],[1536,930]]){
        await p.setViewportSize({width,height});
        const out=await form(p).evaluate(async el=>{
          await document.fonts.ready;await new Promise(requestAnimationFrame);
          const items=[el,...el.querySelectorAll('.co-main,.co-body,.en-checklist,.en-item,.en-file,.en-stats,.en-diff,.dialog-actions')];
          const overflow=items.filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>n.className);
          return {overflow,screen:el.dataset.screen,width:el.offsetWidth,bottom:el.getBoundingClientRect().bottom,help:!!el.querySelector('.help-button')};
        });
        assert.ok(!out.overflow.length&&out.width<=width&&out.bottom<=height+1&&out.help,JSON.stringify({width,height,...out}));
      }
    }
  };
  await inspect();await open(p,'engineering');await inspect();await open(p,'sources');
  await begin(p);await inspect();await upload(p);await seal(p);await inspect();
  for(const screenName of ['test','audit','director']){
    await co(p,screenName);await screen(p,screenName);await inspect();
    await open(p,'engineering');await co(p,'open');await screen(p,'change');
  }
  await pass(p);await inspect();await apply(p);
  await click(p,'coop','engineering');await screen(p,'engineering');await undo(p);await inspect();
});
