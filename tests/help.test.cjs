'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {chromium} = require('playwright-core');
const server = require('../edge-server.cjs');

let browser, origin;
test.before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({channel: 'msedge', headless: true});
});
test.after(async () => {
  server.close();
  server.closeAllConnections();
  await browser?.close();
});

async function fixture(t, mobile = false) {
  const page = await browser.newPage({
    viewport: mobile ? {width: 360, height: 680} : {width: 1440, height: 960},
    locale: 'zh-CN', isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce'
  });
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(String(e)));
  t.after(async () => { await page.close(); assert.deepEqual(errors, []); });
  if (mobile) await page.addInitScript(() => {
    localStorage.setItem('jiepai-appearance-v1', JSON.stringify({mode: 'dark', accent: 'purple'}));
  });
  await page.goto(origin + '/#overview');
  const dialog = page.locator('dialog#section-help');
  async function read(trigger, escape = false) {
    const url = page.url();
    await trigger.click();
    await dialog.waitFor();
    const text = (await dialog.innerText()).trim();
    assert.ok(text.length > 10, '应展示板块说明');
    if (escape) await page.keyboard.press('Escape');
    else await dialog.locator('[data-help-close]').first().click();
    await dialog.waitFor({state: 'hidden'});
    assert.equal(page.url(), url);
    return text;
  }
  return {page, dialog, read};
}

test('Edge • 八个侧栏说明不跳转，各页面与概览板块均可打开对应说明', async t => {
  const {page, read} = await fixture(t);
  const views = ['overview', 'tasks', 'tree', 'gantt', 'role', 'requirements', 'defects', 'agent'];
  const buttons = page.locator('#navigation button[data-help]');
  const topics = await buttons.evaluateAll(nodes => nodes.map(n => n.dataset.help.replace(/^role-.+$/, 'role')));
  assert.deepEqual([...topics].sort(), [...views].sort());
  const texts = new Set();
  for (let i = 0; i < views.length; i++) texts.add(await read(buttons.nth(i), i % 2 === 0));
  assert.equal(texts.size, views.length);
  for (const panel of ['project-progress', 'calendar', 'focus-panel', 'breakdown']) {
    await read(page.locator('#content .' + panel + ' [data-help]').first());
  }
  for (const view of views) {
    await page.locator('#navigation a[href="#' + view + '"]').click();
    await read(page.locator('#content .page-head [data-help]').first(), true);
  }
});

test('Edge • 从职业切换进入 Agent 视图，刷新和查看说明均保留原项目职业及存储，不请求接口', async t => {
  const {page, read} = await fixture(t);
  const roles = page.locator('#role-control [data-action="roles"]');
  await roles.click();
  await page.locator('#dialog [data-role="cad"]').click();
  const storage = () => page.evaluate(() => ({...localStorage}));
  const before = await storage();
  const state = JSON.parse(before['jiepai-workspace-v1']);
  assert.equal(state.projects.find(p => p.id === state.selected).role, 'cad');

  const requests = [];
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin || url.pathname.startsWith('/api/') || ['fetch', 'xhr'].includes(request.resourceType())) {
      requests.push(request.method() + ' ' + url.pathname);
      return route.abort();
    }
    return route.continue();
  });
  await roles.click();
  await page.locator('#dialog [data-role="agent"]').click();
  for (const selector of ['#content .page-head', '#navigation']) {
    assert.equal(page.url(), origin + '/#agent');
    assert.equal(await page.innerText('#content h1'), 'Agent 视图');
    assert.match(await page.innerText('#content'), /功能规划中/);
    assert.equal(await page.locator('#dialog').isVisible(), false);
    assert.match(await read(page.locator(selector + ' [data-help="agent"]'), true), /Agent/i);
    assert.deepEqual(await storage(), before);
    if (selector === '#content .page-head') await page.reload();
  }
  await page.locator('#navigation a[href="#role"]').click();
  assert.match(await page.innerText('#content h1'), /图纸台账/);
  assert.deepEqual(await storage(), before);
  assert.deepEqual(requests, []);
});

test('Edge • 职业说明随项目界面更新', async t => {
  const {page, read} = await fixture(t);
  await page.locator('#navigation a[href="#role"]').click();
  const texts = new Set();
  for (const [role, expected] of [['student', /学习|考试|科目/], ['cad', /图纸|图号|出图/], ['code', /迭代|代码|分支|模块/], ['general', /阶段|通用/]]) {
    await page.locator('#role-control [data-action="roles"]').click();
    await page.locator('#dialog [data-action="choose-role"][data-role="' + role + '"]').click();
    const text = await read(page.locator('#navigation button[data-help^="role"]'));
    assert.match(text, expected);
    texts.add(text);
  }
  assert.equal(texts.size, 4);
});

test('Edge • 编辑中打开说明，Esc 只退出说明并恢复表单焦点与草稿', async t => {
  const {page, read} = await fixture(t);
  await page.keyboard.press('n');
  const title = page.locator('#record-form [name="title"]');
  await title.fill('核对图纸标注');
  const trigger = page.locator('#dialog .dialog-head [data-help]');
  await read(trigger, true);
  assert.equal(await title.inputValue(), '核对图纸标注');
  assert.ok(await page.locator('#dialog').evaluate(el => el.open && el.contains(document.activeElement)));
  assert.equal(await page.evaluate(() => localStorage.getItem('jiepai-workspace-v1')), null);
});

test('Edge • 窄屏夜间模式下说明可见，无横向溢出且能触控关闭', async t => {
  const {page, dialog} = await fixture(t, true);
  assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
  await page.locator('.menu-toggle').tap();
  await page.locator('#navigation [data-help="tree"]').tap();
  await dialog.waitFor();
  assert.ok(await dialog.evaluate(el => {
    const box = el.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight
      && el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).colorScheme.includes('dark');
  }));
  await dialog.locator('[data-help-close]').first().tap();
  await dialog.waitFor({state: 'hidden'});
  assert.equal(page.url(), origin + '/#overview');
});

test('Edge • 窄屏导航保持键盘焦点，关闭说明后仍可继续导航，支持触屏关闭',async t=>{
  const {page,read} = await fixture(t,true);
  const trigger = page.locator('.menu-toggle');
  const menu = page.locator('#sidebar');
  const blocked = ()=>page.locator('.workspace').evaluate(el=>el.inert);
  const active = selector=>page.evaluate(css=>document.activeElement.matches(css),selector);
  await trigger.tap();
  assert.equal(await blocked(),true);
  assert.equal(await trigger.getAttribute('aria-expanded'),'true');
  assert.equal(await menu.getAttribute('aria-modal'),'true');
  assert.ok(await active('.menu-dismiss'));
  await page.keyboard.press('Shift+Tab');
  assert.ok(await active('.brand'));
  await page.keyboard.press('Shift+Tab');
  assert.ok(await active('.sidebar-footer button'));
  await page.keyboard.press('Tab');
  assert.ok(await active('.brand'));
  await read(menu.locator('[data-help=overview]'),true);
  assert.equal(await blocked(),true);
  await page.keyboard.press('Escape');
  assert.equal(await blocked(),false);
  assert.ok(await active('.menu-toggle'));
  await trigger.tap();
  await menu.locator('.menu-dismiss').tap();
  assert.equal(await trigger.getAttribute('aria-expanded'),'false');
  await trigger.tap();
  await menu.locator('[href="#tree"]').tap();
  assert.equal(await blocked(),false);
  assert.equal(page.url(),origin+'/#tree');
  assert.ok(await active('.menu-toggle'));
});

test('Edge • 导航中按快捷键和跨越屏幕断点不会留下遮罩或禁用工作区',async t=>{
  const {page} = await fixture(t);
  const menu = page.locator('#sidebar');
  const trigger = page.locator('.menu-toggle');
  const unblocked = async ()=>{
    assert.ok(await page.locator('.nav-overlay').isHidden());
    assert.equal(await page.locator('.workspace').evaluate(el=>el.inert),false);
    assert.equal(await menu.getAttribute('aria-modal'),null);
    assert.equal(await trigger.getAttribute('aria-expanded'),'false');
  };
  await page.setViewportSize({width:700,height:678});
  for (const [key,selector] of [['Control+k','#global-search'],['n','#record-form']]) {
    await trigger.click();
    await page.keyboard.press(key);
    await page.locator(selector).waitFor();
    await unblocked();
    await page.keyboard.press('Escape');
  }
  await trigger.click();
  await page.setViewportSize({width:1000,height:768});
  await page.locator('.workspace:not([inert])').waitFor();
  await unblocked();
  await menu.locator('[href="#tasks"]').click();
  await page.setViewportSize({width:375,height:712});
  assert.ok(await menu.isHidden());
  await trigger.click();
  await page.locator('.nav-overlay').click({position:{x:340,y:240}});
  await unblocked();
});
