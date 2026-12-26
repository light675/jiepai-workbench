'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {chromium} = require('playwright-core');
const server = require('../edge-server.cjs');
let browser,origin;

test.before(async()=>{
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({channel:'msedge',headless:true});
});
test.after(async()=>{
  server.close();
  server.closeAllConnections();
  await browser?.close();
});

async function open(t,width=1280) {
  const page = await browser.newPage({viewport:{width,height:745},locale:'zh-CN',timezoneId:'America/New_York'});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4500);
  t.after(async()=>{await page.close();assert.deepEqual(errors,[]);});
  await page.clock.setFixedTime(new Date('2028-12-31T16:05:00.000Z'));
  await page.goto(origin);
  // Never read or write the system clipboard.
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{
    value:{writeText: async value=>{window.copied=value;}}
  }));
  return page;
}

const journal = '[data-action=journal]';
const shown = '.journal-row p';
const stored = page => page.evaluate(()=>localStorage.getItem('jiepai-workspace-v1'));
test('项目进度记录按北京时间跨年分组，区分本周、近 30 天，搜索命中单条原文', async t=>{
  const page = await open(t);
  await page.evaluate(()=>{
    const [a,b] = currentProject().tasks;
    a.title = '项目底稿';
    b.title = '校审记录';
    b.parent = a.id;
    b.status = 'done';
    a.progressLog = [
      {note:'跨年后的修改',recordedAt:'2028-12-31T16:03:00.000Z'},
      {note:'前一天的修改',recordedAt:'2028-12-31T15:59:59.000Z'},
      {note:'较早资料',recordedAt:'2028-12-02T15:59:59.999Z'}
    ];
    b.progressLog = [
      {note:'<strong>原文</strong>\n检查完成',recordedAt:'2028-12-31T16:04:00.000Z'},
      {note:'30 天内第一条',recordedAt:'2028-12-02T16:00:00.000Z'}
    ];
    render();
  });
  const original = await stored(page);
  await page.locator(journal).click();
  const period = page.locator('.journal-filters select'), query = page.locator('.journal-filters input');
  assert.deepEqual(await page.locator('.journal-results h3').allTextContents(),
    ['今天 · 2029-01-01','2028-12-31','2028-12-03','2028-12-02']);
  assert.equal(await page.locator(shown+' strong').count(),0);
  for (const scope of ['today','week']) {
    await period.selectOption(scope);
    assert.deepEqual(await page.locator(shown).allTextContents(),['<strong>原文</strong>\n检查完成','跨年后的修改']);
  }
  await period.selectOption('month');
  assert.equal(await page.locator(shown).count(),4);
  await query.fill('前一天');
  assert.deepEqual(await page.locator(shown).allTextContents(),['前一天的修改']);
  await query.fill('T-02');
  await page.locator('[data-copy]').click();
  const text = await page.evaluate(()=>window.copied);
  assert.match(text,/2 条进度记录[\s\S]+00:04  T-02  校审记录[\s\S]+30 天内第一条/);
  assert.doesNotMatch(text,/底稿|较早资料/);
  await query.fill('找不到');
  assert.equal(await page.locator('[data-copy]').isDisabled(),true);
  await query.fill('项目底稿');
  await page.locator('.journal-row [data-action=record]').first().click();
  assert.equal(await page.locator('#record-form [name=title]').inputValue(),'项目底稿');
  assert.equal(await stored(page),original);
});

test('进度记录分页、复制全部命中项、复制受限时保留手选，任务历史按需加载', async t=>{
  const page = await open(t,320);
  await page.evaluate(()=>{
    const task = currentProject().tasks[0];
    task.title = 'X'.repeat(120);
    task.progressLog = Array.from({length:51},(_,i)=>({
      note:'记录-'+String(i).padStart(3,'0')+' '+('Z'.repeat(185)),
      recordedAt:new Date(Date.parse('2028-12-31T12:00:00Z') + i*60000).toISOString()
    }));
    render();
  });
  await page.locator(journal).click();
  const rows = page.locator(shown);
  assert.equal(await rows.count(),24);
  assert.match(await rows.first().textContent(),/记录-050/);
  assert.ok(await page.evaluate(()=>[dialog,$('.journal-results'),$('.journal-actions')].every(el=>el.scrollWidth<=el.clientWidth+1)));
  await page.locator('[data-step="1"]').click();
  await page.locator('[data-step="1"]').click();
  assert.equal(await rows.count(),3);
  assert.equal(await page.locator('[data-step="1"]').isDisabled(),true);
  await page.locator('[data-copy]').click();
  assert.equal(await page.evaluate(()=>window.copied.match(/记录-\d{3}/g).length),51);
  await page.evaluate(()=>navigator.clipboard.writeText = async()=>{throw Error('Clipboard denied');});
  await page.locator('[data-copy]').click();
  const selected = page.locator('.journal-copy-text');
  await selected.waitFor();
  assert.ok(await selected.evaluate(el=>el.selectionStart===0 && el.selectionEnd===el.value.length));
  await page.locator('.journal-row [data-action=progress]').first().click();
  await page.fill('#progress-form [name=note]','下一项');
  assert.equal(await page.locator('.progress-history time').count(),24);
  await page.locator('[data-action=earlier-progress]').click();
  await page.locator('[data-action=earlier-progress]').click();
  assert.equal(await page.locator('.progress-history time').count(),51);
  assert.equal(await page.locator('#progress-form [name=note]').inputValue(),'下一项');
  await page.keyboard.press('Control+Enter');
  await page.locator(journal).click();
  assert.equal(await rows.first().textContent(),'下一项');
});

test('没有进度记录时可以直接前往任务清单',async t=>{
  const page = await open(t);
  const before = await stored(page);
  await page.locator(journal).click();
  await page.locator('#dialog [data-help=journal]').click();
  await page.keyboard.press('Escape');
  await page.locator('[data-action=journal-tasks]').click();
  assert.match(page.url(),/#tasks$/);
  assert.equal(await stored(page),before);
});
