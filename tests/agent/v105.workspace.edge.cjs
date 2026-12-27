'use strict';
// Only disposable local services and isolated Edge processes. Capture the browser's
// native link activation in the test, where the paired WebView would cancel it.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {labHub}=require('../../qa/hub.cjs'),{browser}=require('../../qa/node-ui.cjs');
const {lab,ready}=require('../../qa/ui-agent.cjs');
const trigger=p=>p.locator('#workspace-switch'),menu=p=>p.locator('#workspace-menu');
const item=(p,id)=>menu(p).locator('[data-workspace="'+id+'"]');
const status=(p,phase,message='')=>p.evaluate(([s,m])=>window.JiepaiWorkspace.status(s,m),[phase,message]);
const snapshot=p=>p.evaluate(()=>[location.href,localStorage.getItem(STORAGE_KEY),localStorage.getItem(ProjectAccess.sourceKey)]);
const focus=p=>p.evaluate(()=>document.activeElement.dataset.workspace||document.activeElement.id||document.activeElement.className);
async function enable(p,cloud=false){
  assert.equal(await p.evaluate(cloud=>{
    window.captured=[];
    document.addEventListener('click',event=>{
      const target=event.target.closest('a[data-workspace]');
      if(!target)return;
      window.captured.push({href:target.getAttribute('href'),target:target.getAttribute('target'),
        trusted:event.isTrusted,connected:target.isConnected,alreadyHandled:event.defaultPrevented});
      event.preventDefault();
    });
    return window.JiepaiWorkspace.enable(cloud);
  },cloud),true);
  await trigger(p).waitFor({state:'attached'});
}
async function assertCommands(p,ids){
  assert.deepEqual(await p.evaluate(()=>window.captured.splice(0)),
    ids.map(id=>({href:'/?jp-workspace='+id,target:null,trusted:true,connected:true,alreadyHandled:false})));
  assert.equal(p.context().pages().length,1);
}
async function fits(p){
  const invalid=await p.evaluate(()=>[...document.querySelectorAll('#workspace-switch,#workspace-menu,#workspace-menu a')]
    .filter(el=>el.getClientRects().length).filter(el=>{
      const {left,right,top,bottom}=el.getBoundingClientRect();
      return left<-.5||right>innerWidth+.5||top<-.5||bottom>innerHeight+.5||el.scrollWidth>el.clientWidth+1;
    }).map(el=>el.id||el.dataset.workspace));
  assert.deepEqual(invalid,[]);
}

test('10.5 工作区 · 浏览器保持原保存状态，配对后键盘只激活精确同源链接',async t=>{
  const {tab}=await lab(t),p=await tab('overview',ready()),before=await snapshot(p);
  assert.equal(await trigger(p).count(),0);
  assert.equal(await p.locator('a[data-workspace]').count(),0);
  assert.equal(await p.locator('#save-status').isVisible(),true);
  assert.equal(await status(p,'offline'),false);
  await enable(p);
  assert.equal(await p.evaluate(()=>window.JiepaiWorkspace.enable(false)),true);
  assert.equal(await trigger(p).count(),1);
  assert.equal(await trigger(p).getAttribute('aria-label'),'本地工作区');
  assert.match(await trigger(p).innerText(),/已保存到本机/);
  for(const [state,caption] of [['connecting','连接中…'],['ready','已连接'],['offline','未连接']]){
    assert.equal(await p.evaluate(s=>window.JiepaiWorkspace.remote(s),state),true);
    assert.equal(await menu(p).getAttribute('data-remote'),state);
    assert.equal(await item(p,'cloud').locator('.ws-remote').textContent(),caption);
    assert.equal(await menu(p).getAttribute('data-state'),'ready');
    assert.match(await trigger(p).innerText(),/已保存到本机/);
  }
  assert.equal(await p.evaluate(()=>window.JiepaiWorkspace.remote('unknown')),false);
  assert.equal(await menu(p).locator('.ws-details').evaluate(el=>el.hidden),true);
  await trigger(p).focus();await p.keyboard.press('ArrowDown');
  assert.equal(await focus(p),'local');
  assert.equal(await item(p,'local').getAttribute('aria-checked'),'true');
  assert.equal(await item(p,'windows').isVisible(),false);
  await p.keyboard.press('ArrowUp');assert.equal(await focus(p),'cloud');
  await p.keyboard.press('Escape');
  assert.equal(await focus(p),'workspace-switch');
  assert.equal(await trigger(p).getAttribute('aria-expanded'),'false');
  await assertCommands(p,[]);
  await p.keyboard.press('Enter');await p.keyboard.press('End');await p.keyboard.press('Enter');
  await menu(p).waitFor({state:'hidden'});
  await assertCommands(p,['cloud']);
  assert.equal(await trigger(p).getAttribute('aria-label'),'本地工作区');
  assert.deepEqual(await snapshot(p),before);
});

test('10.5 工作区 · 临时 TLS 主控的连接、测试、取消和离线重试只由原生状态驱动',async t=>{
  const a=await labHub(t),{p}=a.hold(await browser(a.origin,a.tls.ca));
  await p.goto(a.origin+'/');
  await p.locator('[name=secret]').fill(a.secret);
  await p.getByRole('button',{name:'登录'}).click();
  await p.locator('[data-hub-location]').waitFor();
  const before=await snapshot(p);
  await enable(p,true);
  assert.equal(await trigger(p).getAttribute('aria-label'),'甲骨文');
  assert.equal(await status(p,'starting'),true);
  await trigger(p).click();
  assert.equal(await item(p,'cloud').getAttribute('aria-checked'),'true');
  assert.equal(await item(p,'windows').isVisible(),false);
  assert.equal(await status(p,'ready','甲骨文已连接'),true);
  assert.equal(await item(p,'windows').isVisible(),true);
  await item(p,'windows').click();await menu(p).waitFor({state:'hidden'});
  await status(p,'testing','正在运行隔离样例');
  await trigger(p).click();
  assert.match(await item(p,'windows').innerText(),/取消/);
  await item(p,'windows').click();await menu(p).waitFor({state:'hidden'});
  await status(p,'cancelling');
  await trigger(p).click();
  assert.equal(await item(p,'windows').getAttribute('aria-disabled'),'true');
  await p.keyboard.press('End');
  assert.equal(await focus(p),'cloud');
  await status(p,'offline','<img onerror=alert(1)> 服务已离线');
  assert.equal(await menu(p).locator('img').count(),0);
  assert.match(await menu(p).innerText(),/服务已离线/);
  assert.equal(await item(p,'windows').isVisible(),false);
  await item(p,'retry').click();await menu(p).waitFor({state:'hidden'});
  await trigger(p).click();await item(p,'local').click();await menu(p).waitFor({state:'hidden'});
  await assertCommands(p,['windows','windows','retry','local']);
  assert.deepEqual(await snapshot(p),before);
});

test('10.5 工作区 · 夜间窄屏有保存异常时保留提示，Esc 依次收起菜单和侧栏',async t=>{
  const {tab}=await lab(t,{}, {viewport:{width:320,height:560}});
  const p=await tab('overview','{bad'),before=await snapshot(p);
  await enable(p);
  if(await p.locator('html').getAttribute('data-theme')!=='dark')
    await p.locator('[data-action=toggle-theme]').click();
  await p.locator('.menu-toggle').click();
  await trigger(p).click();
  await fits(p);
  assert.equal(await p.locator('html').getAttribute('data-theme'),'dark');
  assert.match(await menu(p).innerText(),/数据异常/);
  assert.equal(await trigger(p).getAttribute('data-tone'),'error');
  await p.keyboard.press('Escape');
  assert.equal(await focus(p),'workspace-switch');
  assert.equal(await p.locator('#sidebar').isVisible(),true);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('#sidebar').isVisible(),false);
  assert.deepEqual(await snapshot(p),before);
  await assertCommands(p,[]);
});

test('10.5 工作区 · Agent 侧栏重绘和布局切换不会丢失入口，窄屏退出菜单不误关会话',async t=>{
  const {tab}=await lab(t),p=await tab('agent',ready());
  await p.locator('.ag-people').waitFor();
  await enable(p);
  await p.locator('.ag-rail-foot #workspace-switch').waitFor();
  await trigger(p).click();await fits(p);
  await p.keyboard.press('Escape');
  await p.locator('[data-ag=layout][data-id=org]').click();
  await p.locator('.ag-project #workspace-switch').waitFor();
  await trigger(p).click();await fits(p);
  await p.keyboard.press('Escape');
  await p.locator('[data-ag=layout][data-id=chat]').click();
  await p.setViewportSize({width:320,height:620});
  await p.locator('.ag-project #workspace-switch').waitFor();
  await trigger(p).click();await fits(p);
  await p.keyboard.press('Escape');
  await p.locator('.ag-chat [data-ag=members]').click();
  await p.locator('.ag-rail-foot #workspace-switch').waitFor();
  await trigger(p).click();await fits(p);
  await p.keyboard.press('Escape');
  assert.equal(await p.locator('.ag-people').isVisible(),true);
  assert.equal(await focus(p),'workspace-switch');
  await assertCommands(p,[]);
});
