'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {chromium} = require('playwright-core');
const server = require('../edge-server.cjs');

const APPEARANCE = 'jiepai-appearance-v1';
const WORKSPACE = 'jiepai-workspace-v1';
const COLORS = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple'];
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

const stored = (page, key) => page.evaluate(name => localStorage.getItem(name), key);
const open = page => page.locator('[data-action="appearance"]:visible').first().click();
const close = page => page.keyboard.press('Escape');
const mode = (page, value) => page.locator('[data-action="set-theme"][data-theme="' + value + '"]').click();
const color = (page, value) => page.locator('[data-action="set-accent"][data-accent="' + value + '"]').click();
const toggle = page => page.locator('[data-action="toggle-theme"]:visible').first().click();

function readContrasts() {
  const paint = document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  function luminance(color) {
    paint.fillStyle = color;
    paint.fillRect(0,0,1,1);
    const rgb = paint.getImageData(0,0,1,1).data;
    return [.2126,.7152,.0722].reduce((sum,weight,index)=>{
      const value = rgb[index]/255;
      return sum+weight*(value<=.04045 ? value/12.92 : ((value+.055)/1.055)**2.4);
    },0);
  }
  function ratio(text,base=text) {
    const [light,dark] = [getComputedStyle(document.querySelector(text)).color,
      getComputedStyle(document.querySelector(base)).backgroundColor].map(luminance).sort((a,b)=>b-a);
    return (light+.05)/(dark+.05);
  }
  return {
    primary:ratio('.button.primary'), navigation:ratio('.nav-link.active'), date:ratio('.cal-day.today'),
    adjacentMonth:ratio('.cal-day.outside:not(.today)','.calendar'),
    breadcrumb:ratio('.breadcrumb-divider','body'), helper:ratio('#appearance-note','#dialog')
  };
}

async function checkAppearance(page, resolved, accent, preference) {
  await page.locator('html[data-theme="' + resolved + '"][data-accent="' + accent + '"]').waitFor({state: 'attached'});
  if (preference) {
    assert.deepEqual(JSON.parse(await stored(page, APPEARANCE)), {mode: preference, accent});
  }
}

async function workspace(t, colorScheme = 'light') {
  const context = await browser.newContext({
    locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: {width: 1440, height: 960},
    colorScheme, reducedMotion: 'reduce'
  });
  const errors = [];
  context.setDefaultTimeout(5000);
  context.on('page', page => page.on('pageerror', error => errors.push(String(error))));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  const page = await context.newPage();
  await page.goto(origin);
  // Start with an actual saved workspace so the isolation check cannot pass on two nulls.
  await page.locator('#sidebar [data-action="new-project"]:visible').first().click();
  await page.locator('#project-form [name="name"]').fill('独立外观测试');
  await page.locator('#project-form [type="submit"]').click();
  const original = await stored(page, WORKSPACE);
  assert.ok(original && original.includes('独立外观测试'));
  return {page, original};
}

test('Edge • 深浅两套七色主题立即应用，刷新保留，顶栏切换不改变主题色和项目', async t => {
  const {page, original} = await workspace(t, 'dark');
  await checkAppearance(page, 'light', 'green');
  await open(page);
  const backgrounds = new Set();
  for (const theme of ['dark', 'light']) {
    await mode(page, theme);
    const accents = new Set();
    for (const accent of COLORS) {
      await color(page, accent);
      await checkAppearance(page, theme, accent, theme);
      assert.equal(await page.getAttribute('[data-action="set-theme"][aria-pressed="true"]', 'data-theme'), theme);
      assert.equal(await page.getAttribute('[data-action="set-accent"][aria-pressed="true"]', 'data-accent'), accent);
      const css = await page.evaluate(() => {
        const style = getComputedStyle(document.documentElement);
        return {accent: style.getPropertyValue('--accent').trim(), bg: style.getPropertyValue('--bg').trim()};
      });
      assert.ok(css.accent && css.bg);
      accents.add(css.accent);
      backgrounds.add(css.bg);
      for (const [item,value] of Object.entries(await page.evaluate(readContrasts))) {
        assert.ok(value>=4.5,[theme,accent,item,value].join(' '));
      }
      assert.equal(await stored(page, WORKSPACE), original);
    }
    assert.equal(accents.size, 7);
  }
  assert.ok(backgrounds.size >= 2);
  await close(page);
  await toggle(page);
  await checkAppearance(page, 'dark', 'purple', 'dark');
  await page.reload();
  await checkAppearance(page, 'dark', 'purple', 'dark');
  await toggle(page);
  await checkAppearance(page, 'light', 'purple', 'light');
  await open(page);
  await page.locator('[data-action="reset-appearance"]').click();
  await checkAppearance(page, 'light', 'green', 'light');
  await close(page);
  assert.equal(await stored(page, WORKSPACE), original);
});

test('Edge • 短窗口能直接找到设置，窄屏概览的进度和快捷操作分行对齐',async t=>{
  const {page} = await workspace(t);
  await page.setViewportSize({width:1024,height:720});
  const data = await page.locator('#sidebar [data-action=settings]').boundingBox();
  assert.ok(data.y>=0 && data.y+data.height<=720);
  for (const width of [320,375,410]) {
    await page.setViewportSize({width,height:720});
    const stats = await page.locator('.stats-line').evaluate(el=>[...el.children].map(c=>{
      const {x,y,width,height}=c.getBoundingClientRect();
      return {x,y,right:x+width,center:y+height/2};
    }));
    const [rate,totals,journal,tree] = stats;
    assert.ok(rate.right<totals.x && journal.right<tree.x && totals.right<=width);
    assert.ok(Math.abs(rate.center-totals.center)<2 && Math.abs(journal.center-tree.center)<2);
    assert.ok(journal.y>rate.center && tree.y>totals.center);
  }
});

test('Edge • 跟随系统响应实时变化，显式选择后不再跟随', async t => {
  const {page, original} = await workspace(t);
  await open(page);
  await mode(page, 'system');
  await color(page, 'orange');
  await close(page);
  await checkAppearance(page, 'light', 'orange', 'system');
  await page.emulateMedia({colorScheme: 'dark'});
  await checkAppearance(page, 'dark', 'orange', 'system');
  await page.reload();
  await checkAppearance(page, 'dark', 'orange', 'system');
  await page.emulateMedia({colorScheme: 'light'});
  await checkAppearance(page, 'light', 'orange', 'system');
  await open(page);
  await mode(page, 'light');
  await close(page);
  await page.emulateMedia({colorScheme: 'dark'});
  await page.reload();
  await checkAppearance(page, 'light', 'orange', 'light');
  assert.equal(await stored(page, WORKSPACE), original);
});

test('Edge • 跨标签同步外观时按各自系统解析，保留另一窗口的草稿和保存按钮', async t => {
  const {page, original} = await workspace(t);
  const peer = await page.context().newPage();
  await peer.emulateMedia({colorScheme: 'dark'});
  await peer.goto(origin + '/#tasks');
  await checkAppearance(peer, 'light', 'green');
  await peer.keyboard.press('n');
  const draft = peer.locator('#record-form [name="title"]');
  await draft.fill('尚未保存的内容');
  await page.bringToFront();
  await open(page);
  await mode(page, 'system');
  await color(page, 'red');
  await close(page);
  await checkAppearance(page, 'light', 'red', 'system');
  await peer.bringToFront();
  await checkAppearance(peer, 'dark', 'red', 'system');
  assert.equal(await draft.inputValue(), '尚未保存的内容');
  assert.equal(await peer.locator('#record-form [type="submit"]').isEnabled(), true);
  assert.equal(await peer.locator('.sync-warning').count(), 0);
  await close(peer);
  await peer.locator('#discard-edits [data-discard]').click();
  await open(peer);
  await mode(peer, 'dark');
  await color(peer, 'blue');
  await close(peer);
  await page.bringToFront();
  await checkAppearance(page, 'dark', 'blue', 'dark');
  assert.equal(await stored(page, WORKSPACE), original);
});

test('Edge • 外观偏好损坏时回退到浅色与绿色，正常操作后恢复保存', async t => {
  const {page, original} = await workspace(t, 'dark');
  for (const [raw, theme = 'light', accent = 'green'] of [
    ['{'], ['null'], ['[]'], ['{"mode":"invalid","accent":"unknown"}'], ['{"mode":2,"accent":false}'],
    ['{"mode":"dark","accent":"unknown"}', 'dark'], ['{"mode":"invalid","accent":"blue"}', 'light', 'blue']
  ]) {
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [APPEARANCE, raw]);
    await page.reload();
    await checkAppearance(page, theme, accent);
    assert.equal(await stored(page, WORKSPACE), original);
  }
  await open(page);
  await color(page, 'cyan');
  await close(page);
  await page.reload();
  await checkAppearance(page, 'light', 'cyan', 'light');
  assert.equal(await stored(page, WORKSPACE), original);
});

test('Edge • 外观写入失败时提示仅当前页有效，刷新恢复上次保存的偏好', async t => {
  const {page, original} = await workspace(t);
  await open(page);
  await color(page, 'yellow');
  await page.evaluate(key => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(name, value) {
      if (name === key) throw new DOMException('Storage full', 'QuotaExceededError');
      return write.call(this, name, value);
    };
  }, APPEARANCE);
  await mode(page, 'dark');
  await checkAppearance(page, 'dark', 'yellow');
  assert.match(await page.innerText('#appearance-note'), /无法保存|仅在此页面/);
  await page.reload();
  await checkAppearance(page, 'light', 'yellow', 'light');
  assert.equal(await stored(page, WORKSPACE), original);
});
