'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {lab,click,ready,closed}=require('../../qa/ui-agent.cjs');
const {screen}=require('../../qa/host-ui.cjs');
const active=p=>p.evaluate(()=>document.activeElement?.dataset?.id);
test('导航 · 会话列表用方向键、Home、End 定位，Enter 才切换，资料面板没有多层菜单',async t=>{
  const {tab}=await lab(t,{manualClock:true}),p=await tab('agent',ready());
  const selected=()=>p.locator('.ag-peers [aria-pressed=true]').getAttribute('data-id');
  await p.locator('[data-connection=live]').waitFor();
  const peers=p.locator('.ag-peers [data-ag=talk]');
  const alpha=peers.first(),first=await alpha.getAttribute('data-id'),second=await peers.nth(1).getAttribute('data-id');
  const requests=[];p.on('request',r=>{if(r.method()!=='GET')requests.push(new URL(r.url()).pathname);});
  await alpha.focus();await p.keyboard.press('ArrowUp');assert.equal(await active(p),'team');
  await p.keyboard.press('ArrowDown');assert.equal(await active(p),first);
  await p.keyboard.press('End');assert.equal(await active(p),'team');
  await p.keyboard.press('Home');assert.equal(await active(p),first);
  await p.keyboard.press('ArrowDown');assert.equal(await active(p),second);
  assert.equal(await selected(),first);assert.deepEqual(requests,[]);
  await p.keyboard.press('Enter');
  assert.equal(await selected(),second);
  for(const name of ['bulletins','knowledge','progressNotice']){
    await click(p,'coop',name);await screen(p,name);
    assert.equal(await p.locator('#ag-coop .co-nav').count(),0);
    assert.ok(await p.locator('#ag-coop .co-heading .help-button').isVisible());
    await p.keyboard.press('Escape');await closed(p);
    assert.equal(await selected(),second);
  }
});
test('导航 · 抽屉随窗口收起，Esc 回到切换按钮，展开时保持选中群聊',async t=>{
  const {tab}=await lab(t),p=await tab('agent',ready());
  await click(p,'talk','team');
  const rail=p.locator('.ag-people'),switcher=p.locator('.ag-chat [data-ag=members]');
  const selected=rail.locator('[aria-pressed=true]');
  for(const [width,height] of [[768,530],[375,710],[320,568]]){
    await p.setViewportSize({width,height});
    await rail.waitFor({state:'hidden'});await switcher.click();
    await selected.waitFor();assert.equal(await selected.getAttribute('data-id'),'team');
    await selected.focus();
    assert.ok(await selected.evaluate(el=>{
      const a=el.getBoundingClientRect(),b=el.parentElement.getBoundingClientRect();
      return a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1;
    }));
    await p.keyboard.press('Escape');await rail.waitFor({state:'hidden'});
    assert.ok(await switcher.evaluate(el=>el===document.activeElement));
  }
  await p.setViewportSize({width:1280,height:720});
  await selected.waitFor();
  assert.equal(await selected.getAttribute('data-id'),'team');
  assert.equal(await rail.locator('[data-ag=talk]').count(),8);
});
