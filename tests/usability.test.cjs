'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {chromium} = require('playwright-core');
const server = require('../edge-server.cjs');
const TODAY = '2028-12-31';
const TOMORROW = '2029-01-01';
const editor = '#record-form';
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

const field = (page, name) => page.locator(editor + ' [name="' + name + '"]');
const nav = (page, view) => page.locator('#navigation a[href="#' + view + '"]').click();
const byId = (action, id) => '[data-action="' + action + '"][data-id="' + id + '"]';
const check = id => '[data-change="completion"][data-id="' + id + '"]';
const tasks = page => page.evaluate(() => {
  const state = JSON.parse(localStorage.getItem('jiepai-workspace-v1'));
  return state.projects.find(p => p.id === state.selected).tasks;
});

async function submit(page, form = editor) {
  await page.locator(form + ' [type="submit"]').click();
  assert.equal(await page.locator('#dialog').isVisible(), false,
    'Form did not save. ' + (await page.locator('#dialog .form-error').allTextContents()).join(' '));
}

async function workspace(t,options={}) {
  const context = await browser.newContext({
    locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: {width: 1536, height: 960},...options
  });
  const errors = [];
  context.setDefaultTimeout(5000);
  context.on('page', page => page.on('pageerror', error => errors.push(String(error))));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  await context.clock.setFixedTime(new Date('2028-12-30T16:30:00Z'));
  const page = await context.newPage();
  await page.goto(origin);
  await page.locator('#sidebar [data-action="new-project"]:visible').first().click();
  await page.locator('#project-form [name="name"]').fill('年末总结');
  await page.locator('#project-form [name="role"]').selectOption('student');
  await page.locator('#project-form [name="template"]').selectOption('empty');
  await submit(page, '#project-form');
  return page;
}

async function quickTask(page, title, remaining = '0') {
  await page.keyboard.press('n');
  await field(page, 'title').fill(title);
  await field(page, 'remaining').fill(remaining);
  await submit(page);
}

test('Edge • N 新建、批量子任务、母任务内勾选、待确认与 Ctrl+K 搜索', async t => {
  const page = await workspace(t);
  await page.keyboard.press('n');
  await field(page, 'title').fill('完成课设');
  await page.keyboard.press('Control+k');
  assert.equal(await field(page, 'title').inputValue(), '完成课设');
  await field(page, 'phase').fill('交付');
  await field(page, 'subject').fill('机械设计');
  await field(page, 'studyType').selectOption('课程设计');
  await field(page, 'remaining').fill('1');
  await page.locator(editor + ' summary').filter({hasText: '批量添加子任务'}).click();
  await field(page, 'childLines').fill('合法第一项\n' + '甲'.repeat(121));
  await page.locator(editor + ' [type="submit"]').click();
  assert.match(await page.innerText(editor + ' .form-error'), /120/);
  assert.deepEqual(await tasks(page), []);
  await field(page, 'childLines').fill('  整理资料  \n\n完成图纸\n  \n导出报告');
  await submit(page);

  const [parent, ...children] = await tasks(page);
  assert.equal(Object.hasOwn(parent, 'childLines'), false);
  assert.deepEqual(children.map(t => t.title), ['整理资料', '完成图纸', '导出报告']);
  assert.equal(new Set([parent, ...children].map(t => t.number)).size, 4);
  for (const child of children) {
    assert.equal(child.parent, parent.id);
    assert.equal(child.dependency, '');
    assert.equal(child.start, TODAY);
    assert.equal(child.due, TOMORROW);
    assert.equal(child.phase, '交付');
    assert.equal(child.subject, '机械设计');
    assert.equal(child.studyType, '课程设计');
  }
  const openParent = () => page.locator('.focus-line ' + byId('record', parent.id)).click();
  const childBoxes = page.locator(editor + ' [data-child-check]');
  await openParent();
  assert.equal(await childBoxes.count(), 3);
  await childBoxes.nth(0).check();
  assert.equal((await tasks(page))[1].status, 'todo');
  await submit(page);
  assert.equal((await tasks(page))[1].completedOn, TODAY);
  assert.equal(await page.getAttribute('.project-progress [role="progressbar"]', 'aria-valuenow'), '33');
  await openParent();
  assert.equal(await childBoxes.nth(0).isChecked(), true);
  await childBoxes.nth(1).check();
  await childBoxes.nth(2).check();
  await submit(page);
  assert.equal((await tasks(page))[0].status, 'todo');
  assert.match(await page.innerText('.project-progress'), /母任务待确认/);
  assert.match(await page.innerText('.focus-panel'), /待确认/);
  await page.locator('.focus-panel ' + check(parent.id)).click();
  assert.equal((await tasks(page))[0].status, 'done');
  assert.doesNotMatch(await page.innerText('.project-progress'), /待确认/);
  await page.keyboard.press('Control+k');
  await page.locator('#global-search').fill('导出报告');
  await page.locator('#search-results ' + byId('record', children[2].id)).click();
  assert.equal(await field(page, 'title').inputValue(), '导出报告');
  await page.keyboard.press('Escape');
  await nav(page, 'tasks');
  await page.locator('#record-search').press('n');
  assert.equal(await page.inputValue('#record-search'), 'n');
  assert.equal(await page.locator('#dialog').isVisible(), false);
});

test('Edge • 取消、关闭和 Esc 保护实际改动，撤销全部修改后直接退出', async t => {
  const page = await workspace(t);
  const guard = page.locator('#discard-edits');
  const unloadPrevented = () => page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})));
  await page.keyboard.press('n');
  assert.equal(await unloadPrevented(),false);
  await field(page,'title').fill('尚未保存');
  assert.equal(await unloadPrevented(),true);
  await page.keyboard.press('Escape');
  await guard.waitFor();
  assert.equal(await guard.locator('[data-keep-editing]:focus').count(),1);
  await page.keyboard.press('Escape');
  await guard.waitFor({state:'hidden'});
  assert.equal(await field(page,'title').inputValue(),'尚未保存');
  await page.locator('#dialog .dialog-head [data-action=close]').click();
  await guard.locator('[data-keep-editing]').click();
  await field(page,'title').fill('');
  assert.equal(await unloadPrevented(),false);
  await page.keyboard.press('Escape');
  await page.locator('#dialog').waitFor({state:'hidden'});
  assert.deepEqual(await tasks(page),[]);
  await page.locator('#sidebar [data-action=new-project]').first().click();
  await page.locator('#project-form [name=role]').selectOption('code');
  await page.locator('#project-form [data-action=close]').click();
  await guard.locator('[data-discard]').click();
  assert.equal(await page.locator('#dialog').isVisible(),false);
  assert.equal(await page.evaluate(()=>currentProject().role),'student');
});

test('Edge • 输入法组合键不触发新建和保存，Ctrl+Enter 校验并提交，恢复任务焦点', async t => {
  const page = await workspace(t);
  const compositionKey = key=>page.evaluate(key=>{
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,isComposing:true,ctrlKey:key==='Enter'}));
  }, key);
  await compositionKey('n');
  assert.equal(await page.locator('#dialog').isVisible(),false);
  await page.keyboard.press('n');
  await page.keyboard.press('Control+Enter');
  assert.equal(await page.locator('#dialog').isVisible(),true);
  await field(page,'title').fill('交付图纸');
  await compositionKey('Enter');
  assert.deepEqual(await tasks(page),[]);
  await page.keyboard.press('Control+Enter');
  const [task] = await tasks(page);
  assert.equal(task.title,'交付图纸');
  const record = '.focus-line '+byId('record',task.id);
  await page.locator(record).click();
  await field(page,'title').fill('交付新版图纸');
  await page.keyboard.press('Control+Enter');
  await page.locator(record+':focus').waitFor();
  assert.equal((await tasks(page))[0].title,'交付新版图纸');
  await page.locator('.focus-line '+byId('progress',task.id)).click();
  await page.fill('#progress-form [name=note]','已核对');
  await page.keyboard.press('Escape');
  await page.locator('#discard-edits [data-keep-editing]').click();
  await page.keyboard.press('Control+Enter');
  assert.deepEqual((await tasks(page))[0].progressLog.map(p=>p.note),['已核对']);
});

test('Edge • 在母任务内修改子任务后跳转会询问，未确认之前不提交表单', async t => {
  const page = await workspace(t);
  await page.keyboard.press('n');
  await field(page,'title').fill('母任务');
  await page.locator(editor+' summary').filter({hasText:'批量添加子任务'}).click();
  await field(page,'childLines').fill('步骤一');
  await submit(page);
  const [root,leaf] = await tasks(page);
  await page.locator('.focus-line '+byId('record',root.id)).click();
  await page.locator('[data-child-check]').check();
  await page.locator(editor+' '+byId('record',leaf.id)).click();
  await page.locator('#discard-edits [data-keep-editing]').click();
  assert.equal(await field(page,'title').inputValue(),'母任务');
  assert.equal(await page.locator('[data-child-check]').isChecked(),true);
  await page.locator(editor+' '+byId('record',leaf.id)).click();
  await page.locator('#discard-edits [data-discard]').click();
  assert.equal(await field(page,'title').inputValue(),'步骤一');
  assert.equal((await tasks(page))[1].status,'todo');
});

test('Edge • 月历跨年、当天与过去任务、今日筛选和交付标记', async t => {
  const page = await workspace(t);
  const day = date => page.locator('.cal-day[data-day="' + date + '"]');
  const month = offset => page.locator('[data-action="month"][data-offset="' + offset + '"]').click();
  const heading = () => page.innerText('.month-heading h2');
  async function add(date, title, remaining) {
    await day(date).click();
    await page.locator('#dialog [data-action="day-task"]').click();
    assert.equal(await field(page, 'due').inputValue(), date);
    assert.equal(await field(page, 'start').inputValue(), date < TODAY ? date : TODAY);
    assert.equal(await field(page, 'remaining').inputValue(), remaining);
    await field(page, 'title').fill(title);
    await submit(page);
    assert.match(await day(date).getAttribute('aria-label'), /1 项任务待交付/);
  }
  assert.match(await heading(), /2028\s*年\s*12\s*月/);
  assert.equal(await page.getAttribute('.cal-day.today', 'data-day'), TODAY);
  await add(TODAY, '年末复盘', '0');
  await add('2028-12-30', '补录昨天', '-1');
  await month('1');
  assert.match(await heading(), /2029\s*年\s*1\s*月/);
  await add(TOMORROW, '新年计划', '1');
  await month('-1');
  assert.match(await heading(), /2028\s*年\s*12\s*月/);
  await month('1');
  await month('0');
  assert.match(await heading(), /2028\s*年\s*12\s*月/);
  await page.locator('[data-action="focus"][data-key="today"]').click();
  assert.equal(await page.locator('.focus-line').count(), 1);
  assert.match(await page.innerText('.focus-line'), /年末复盘/);
  await page.locator('.focus-line [data-change="completion"]').click();
  assert.doesNotMatch(await day(TODAY).getAttribute('class'), /has-tasks/);
  await day(TODAY).click();
  assert.match(await page.innerText('.day-task'), /年末复盘[\s\S]*已完成/);
});

test('Edge • 时间图按天与按周拖动，开始和截止日期同步移动且刷新保留', async t => {
  const page = await workspace(t);
  await quickTask(page, '修改论文', '3');
  await nav(page, 'gantt');
  for (const selector of ['#navigation a[href="#gantt"]','#breadcrumb','#content h1']) {
    assert.equal((await page.locator(selector).innerText()).trim(), '时间图');
  }
  assert.ok((await page.title()).includes('时间图'));
  const bar = page.locator('.gantt-bar');
  async function drag(ticks, start, due) {
    await bar.scrollIntoViewIfNeeded();
    const {x, y, width, height} = await bar.boundingBox();
    const tick = await page.locator('.gantt-tick').first().boundingBox();
    const cx = x + width / 2, cy = y + height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + tick.width * ticks, cy, {steps: 12});
    await page.mouse.up();
    const [task] = await tasks(page);
    assert.equal(task.start, start);
    assert.equal(task.due, due);
    assert.equal(await page.locator('#dialog').isVisible(), false);
  }
  await drag(2, '2029-01-02', '2029-01-05');
  await page.locator('[data-change="scale"]').selectOption('week');
  await drag(-1, '2028-12-26', '2028-12-29');
  await page.reload();
  await bar.click();
  assert.equal(await field(page, 'start').inputValue(), '2028-12-26');
  assert.equal(await field(page, 'due').inputValue(), '2028-12-29');
  assert.equal(await field(page, 'remaining').inputValue(), '-2');
});

test('Edge • 两个标签页双向同步任务、完成状态与撤销', async t => {
  const page = await workspace(t);
  const peer = await page.context().newPage();
  await peer.goto(origin + '/#tasks');
  await page.bringToFront();
  await quickTask(page, '跨窗口任务');
  const [task] = await tasks(page);
  const peerRow = peer.locator('#records-results ' + byId('record', task.id)).first();
  await peer.bringToFront();
  await peerRow.waitFor();
  assert.equal(await peerRow.innerText(), task.title);
  await peer.locator('#records-results ' + check(task.id)).click();
  await page.bringToFront();
  await page.locator('.project-progress [role="progressbar"][aria-valuenow="100"]').waitFor();
  assert.equal(await page.locator('.focus-line').count(), 0);
  await nav(page, 'tasks');
  await page.locator('#records-results ' + check(task.id)).click();
  await peer.bringToFront();
  await peer.locator('#records-results ' + check(task.id) + ':not(:checked)').waitFor();
  await peerRow.click();
  await field(peer, 'title').fill('另一窗口修改的名称');
  await submit(peer);
  await page.bringToFront();
  await page.getByRole('button', {name: '另一窗口修改的名称', exact: true}).waitFor();
  assert.equal((await tasks(page))[0].status, 'todo');
});

test('Edge • 完成后移出筛选结果也能撤销，恢复准确的旧完成日，编辑输入不抢 Ctrl+Z',async t=>{
  const page = await workspace(t);
  await quickTask(page,'提交归档');
  await page.evaluate(()=>{
    const task=currentProject().tasks[0];
    task.status='done';task.completedOn='2028-08-01';
    task.progressLog.push({note:'初次提交',recordedAt:'2028-08-01T05:30:00.000Z'});
    if (!save(state)) throw Error('setup');
    render();
  });
  const original = await tasks(page);
  await nav(page,'tasks');
  await page.locator('[data-action=status-filter][data-filter=done]').click();
  await page.locator(check(original[0].id)).click();
  assert.equal(await page.locator('.record-table tbody tr').count(),0);
  assert.equal((await tasks(page))[0].completedOn,'');
  await page.locator('#toast button').click();
  assert.deepEqual(await tasks(page),original);
  await page.locator(check(original[0].id)).click();
  await page.locator('#record-search').press('Control+z');
  assert.equal((await tasks(page))[0].status,'todo');
  await page.locator('#content').focus();
  await page.keyboard.press('Control+z');
  assert.deepEqual(await tasks(page),original);
  assert.equal(await page.locator('#toast button').count(),0);
});

test('Edge • 更新尚未同步到界面时，撤销不能覆盖另一份数据',async t=>{
  const page = await workspace(t);
  await quickTask(page,'待处理');
  await nav(page,'tasks');
  const [task] = await tasks(page);
  await page.locator(check(task.id)).click();
  await page.evaluate(()=>{
    const next = JSON.parse(localStorage.getItem(STORAGE_KEY));
    next.projects.find(p=>p.id===next.selected).tasks[0].title = '新窗口的内容';
    localStorage.setItem(STORAGE_KEY,JSON.stringify(next));
  });
  await page.locator('#toast button').click();
  assert.equal((await tasks(page))[0].title,'新窗口的内容');
  assert.equal((await tasks(page))[0].status,'done');
  assert.match(await page.locator('#toast').innerText(),/其他窗口/);
});

test('Edge • 时间图拖动实时预览，Esc 保留原排期，松开后可以撤销位移',async t=>{
  const page = await workspace(t);
  await quickTask(page,'回归测试','3');
  await nav(page,'gantt');
  const original = await tasks(page);
  const bar = page.locator('.gantt-bar');
  const move = async()=>{
    await bar.scrollIntoViewIfNeeded();
    const box = await bar.boundingBox();
    const x=box.x+box.width/2, y=box.y+box.height/2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+90,y,{steps:5});
    assert.match(await page.locator('.schedule-preview').innerText(),/推迟 2 天 · 2029-01-02 至 2029-01-05/);
    assert.deepEqual(await tasks(page),original);
  };
  await move();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await page.locator('.schedule-preview').count(),0);
  assert.equal(await page.locator('#dialog').isVisible(),false);
  assert.deepEqual(await tasks(page),original);
  await move();
  await page.mouse.up();
  assert.equal((await tasks(page))[0].start,'2029-01-02');
  await page.locator('#toast button').click();
  assert.deepEqual(await tasks(page),original);
  await bar.click();
  assert.equal(await field(page,'start').inputValue(),TODAY);
});

test('Edge • 另一窗口改动时保留未提交的表单，关闭后同步最新任务', async t => {
  const page = await workspace(t);
  await quickTask(page, '待核对的任务');
  const [task] = await tasks(page);
  const peer = await page.context().newPage();
  await peer.goto(origin + '/#tasks');
  await page.bringToFront();
  await page.locator('.focus-line ' + byId('record', task.id)).click();
  await field(page, 'title').fill('本窗口未保存的草稿');
  await peer.bringToFront();
  const peerRow = peer.locator('#records-results ' + byId('record', task.id)).first();
  for (const name of ['来自另一窗口', '另一窗口的最终标题']) {
    await peerRow.click();
    await field(peer, 'title').fill(name);
    await submit(peer);
  }
  await page.bringToFront();
  await page.locator('#dialog .sync-warning').waitFor();
  assert.equal(await field(page, 'title').inputValue(), '本窗口未保存的草稿');
  assert.equal(await page.locator(editor + ' [type="submit"]').isDisabled(), true);
  assert.equal((await tasks(page))[0].title, '另一窗口的最终标题');
  await page.keyboard.press('Escape');
  await page.locator('#discard-edits [data-discard]').click();
  await page.getByRole('button', {name: '另一窗口的最终标题', exact: true}).waitFor();
  assert.equal(await page.locator('#dialog .sync-warning').count(), 0);
  await page.locator('.focus-line ' + byId('record', task.id)).click();
  assert.equal(await page.locator(editor + ' [type="submit"]').isEnabled(), true);
  assert.equal(await field(page, 'title').inputValue(), '另一窗口的最终标题');
});

test('Edge • 全部项目搜索在选择后才切换，同编号同 ID 的任务保留各自项目的职业字段',async t=>{
  const page = await workspace(t);
  await page.evaluate(()=>{
    const a = makeProject('学习计划','',true,{role:'student'});
    const b = makeProject('施工图复核','',true,{role:'cad'});
    a.tasks[0].title = '课程设计';
    b.tasks[0].title = '底图校审';
    b.tasks[0].drawing = 'A-101';
    a.tasks[0].id = b.tasks[0].id = 'duplicate';
    a.tasks[1].dependency = b.tasks[1].dependency = 'duplicate';
    if (!save({version:3,projects:[a,b],selected:a.id})) throw Error('setup');
    render();
  });
  const stored = ()=>page.evaluate(()=>localStorage.getItem(STORAGE_KEY));
  const original = await stored();
  await page.keyboard.press('Control+k');
  const query = page.locator('#global-search');
  const hit = page.locator('#search-results [role=option]');
  await query.fill('A-101');
  assert.equal(await hit.count(),0);
  await page.selectOption('#search-scope','all');
  assert.equal(await hit.count(),1);
  assert.match(await hit.innerText(),/施工图复核/);
  await query.fill('T-01');
  assert.equal(await hit.count(),2);
  assert.match(await hit.first().innerText(),/课程设计/);
  await query.press('ArrowDown');
  assert.equal(await hit.last().getAttribute('aria-selected'),'true');
  await query.evaluate(el=>el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,isComposing:true})));
  assert.equal(await query.isVisible(),true);
  assert.equal(await stored(),original);
  await query.press('Enter');
  assert.equal(await field(page,'title').inputValue(),'底图校审');
  assert.equal(await field(page,'drawing').inputValue(),'A-101');
  assert.equal(await page.evaluate(()=>activeRole()),'cad');
  await field(page,'title').fill('校审完成');
  await submit(page);
  const state = JSON.parse(await stored());
  assert.equal(state.projects[0].tasks[0].title,'课程设计');
  assert.equal(state.projects[1].tasks[0].title,'校审完成');
  await page.keyboard.press('Control+k');
  assert.equal(await page.locator('#search-scope').inputValue(),'current');
  await page.selectOption('#search-scope','all');
  await query.fill('学习计划');
  await query.press('Enter');
  assert.equal(await page.evaluate(()=>activeRole()),'student');
  assert.match(page.url(),/#overview$/);
});

test('Edge • 大量搜索命中可跨页键选，进度片段安全展示，关闭搜索不写入',async t=>{
  const page = await workspace(t);
  await page.evaluate(()=>{
    const p = currentProject();
    const sample = makeProject('示例','',true).tasks[0];
    p.tasks = Array.from({length:52},(_,i)=>({...sample,id:'s'+i,number:i+1,title:'周报'+(i+1),progressLog:[]}));
    p.tasks[3].progressLog.push({note:'<img src=x> 进度匹配 <strong>完成</strong>',recordedAt:new Date().toISOString()});
    if (!save(state)) throw Error('setup');
    render();
  });
  await page.setViewportSize({width:320,height:640});
  const before = await tasks(page);
  await page.keyboard.press('Control+k');
  const query = page.locator('#global-search');
  const results = page.locator('#search-results [role=option]');
  await query.fill('进度匹配');
  assert.equal(await results.count(),1);
  assert.match(await results.innerText(),/<img src=x>/);
  assert.equal(await page.locator('.finder-excerpt img,.finder-excerpt strong').count(),0);
  await query.fill('周报');
  assert.equal(await results.count(),24);
  await query.press('ArrowUp');
  assert.equal(await results.count(),4);
  assert.equal(await query.getAttribute('aria-activedescendant'),'search-hit-51');
  await query.press('ArrowDown');
  assert.equal(await query.getAttribute('aria-activedescendant'),'search-hit-0');
  await page.locator('#search-pages [data-offset="1"]').click();
  assert.equal(await query.getAttribute('aria-activedescendant'),'search-hit-24');
  await page.selectOption('#search-type','requirements');
  assert.equal(await results.count(),0);
  assert.equal(await query.getAttribute('aria-activedescendant'),null);
  assert.ok(await page.evaluate(()=>dialog.scrollWidth<=dialog.clientWidth+1));
  await query.press('Escape');
  assert.equal(await page.locator('#dialog').isVisible(),false);
  assert.deepEqual(await tasks(page),before);
});

test('Edge • 概览未完成需求和缺陷链接与筛选后行数一致',async t=>{
  const page = await workspace(t);
  await page.evaluate(()=>{state=demoWorkspace();render();});
  for (const kind of ['requirements','defects']) {
    const link = page.locator('.related-link[data-kind='+kind+']');
    const count = Number(await link.locator('b').innerText());
    await link.click();
    assert.equal(await page.locator('.list-summary [aria-pressed=true]').getAttribute('data-filter'),'todo');
    assert.equal(await page.locator('#records-results tbody tr').count(),count);
    await nav(page,'overview');
  }
});

test('Edge • 窄屏清单触控记进度、添加子任务、折叠、完成与撤销无需横向滚动',async t=>{
  const page = await workspace(t,{hasTouch:true});
  await quickTask(page,'核对方案','1');
  const [parent] = await tasks(page);
  await nav(page,'tasks');
  const tools = page.locator('#record-options');
  const row = page.locator('.record-table tbody tr').filter({has:page.locator(check(parent.id))});
  for (const width of [320,375,540,768,1024,1366]) {
    await page.setViewportSize({width,height:700});
    assert.ok(await page.evaluate(()=>{
      const box = document.querySelector('#records-results .table-wrap');
      const rects = [...box.querySelectorAll('tbody tr:first-child button,tbody tr:first-child input')].map(el=>el.getBoundingClientRect());
      return box.scrollWidth<=box.clientWidth+1 && rects.every(r=>r.left>=0 && r.right<=innerWidth+1 && r.width>12);
    }),String(width));
  }
  await page.setViewportSize({width:320,height:700});
  assert.equal(await tools.isVisible(),false);
  assert.match(await row.locator('.due-cell').innerText(),/2029\/01\/01/);
  await row.locator('[data-action=progress]').tap();
  await page.locator('#progress-form textarea').fill('尺寸已核对');
  await page.locator('#progress-form [type=submit]').tap();
  assert.equal((await tasks(page))[0].progressLog.length,1);
  await row.locator('[data-action=add-subtask]').tap();
  assert.equal(await field(page,'parent').inputValue(),parent.id);
  await field(page,'title').fill('核对清单');
  await page.locator('#record-form [type=submit]').tap();
  assert.equal((await tasks(page))[1].parent,parent.id);
  await page.locator('[data-action=list-options]').tap();
  await tools.locator('[data-change=layout]').selectOption('nested');
  await page.locator('[data-action=list-options]').tap();
  await row.locator('.task-fold').tap();
  assert.equal(await page.locator('.record-table tbody tr').count(),1);
  await row.locator('.task-fold').tap();
  assert.equal(await page.locator('.record-table tbody tr').count(),2);
  await row.locator(check(parent.id)).tap();
  assert.equal((await tasks(page))[0].status,'done');
  await row.locator(check(parent.id)).tap();
  assert.equal((await tasks(page))[0].status,'todo');
  await row.locator('.row-tools [data-action=record]').tap();
  assert.equal(await field(page,'title').inputValue(),'核对方案');
});

test('Edge • 进度曲线按末级任务统计，键盘跳转跨年日期，从两种交付明细打开任务',async t=>{
  const page = await workspace(t);
  await quickTask(page,'母任务');
  await page.evaluate(({today,tomorrow})=>{
    const key = 'jiepai-workspace-v1';
    const state = JSON.parse(localStorage.getItem(key));
    const project = state.projects.find(p=>p.id===state.selected);
    const [base] = project.tasks;
    project.tasks.push(
      {...base,id:'a',number:2,title:'交稿',parent:base.id,status:'done',completedOn:today},
      {...base,id:'b',number:3,title:'未排期',due:'',status:'done',completedOn:today},
      {...base,id:'c',number:4,title:'计划在明年',due:tomorrow},
      {...base,id:'d',number:5,title:'缺少完成日期',due:'',status:'done'},
      {...base,id:'e',number:6,title:'无效完成日期',due:'',status:'done',completedOn:tomorrow}
    );
    localStorage.setItem(key,JSON.stringify(state));
  },{today:TODAY,tomorrow:TOMORROW});
  await page.reload();
  const chart = page.getByRole('slider');
  const details = page.locator('[data-action=trend-day]');
  const note = await page.locator('.trend-note').innerText();
  assert.match(note,/3 项未设截止/);
  assert.match(note,/2 项缺少有效完成日期/);
  assert.match(await details.innerText(),/当日到期 1 · 实际完成 2/);
  await chart.press('Shift+ArrowRight');
  assert.equal(await details.getAttribute('data-day'),TOMORROW);
  assert.match(await details.innerText(),/实际完成 —/);
  await chart.press('Enter');
  assert.match(await page.locator('.deliveries').innerText(),/日期未到/);
  assert.deepEqual(await page.locator('.deliveries .text-button').allTextContents(),['计划在明年']);
  await page.keyboard.press('Escape');
  await chart.press('ArrowLeft');
  await details.click();
  const buttons = page.locator('.deliveries .text-button');
  assert.deepEqual(await buttons.allTextContents(),['交稿','交稿','未排期']);
  await buttons.last().click();
  assert.equal(await field(page,'title').inputValue(),'未排期');
  assert.equal(await field(page,'due').inputValue(),'');
});

test('Edge • 曲线改尺寸保留选日，端点可点，日期刻度可读且互不重叠',async t=>{
  const page = await workspace(t,{hasTouch:true});
  await quickTask(page,'元旦交付','1');
  const chart = page.getByRole('slider');
  const picker = page.locator('.trend-date input');
  await picker.fill(TOMORROW);
  await picker.blur();
  for (const width of [320,375,530,768,1024,1380]) {
    await page.setViewportSize({width,height:800});
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const readable = await chart.evaluate(svg=>{
      const rect = svg.getBoundingClientRect();
      const labels = [...svg.querySelectorAll('.trend-grid text[y="155"]')];
      return labels.length>=2 && labels.every((el,i)=>{
        const r = el.getBoundingClientRect();
        return r.left>=rect.left && r.right<=rect.right && r.height>=11 &&
          (!i || labels[i-1].getBoundingClientRect().right+3<=r.left);
      });
    });
    assert.ok(readable,'日期刻度 '+width);
    assert.equal(await picker.inputValue(),TOMORROW);
  }
  await page.setViewportSize({width:375,height:800});
  await chart.tap({position:{x:3,y:75}});
  assert.equal(await picker.inputValue(),await picker.getAttribute('min'));
  await chart.press('End');
  assert.equal(await picker.inputValue(),await picker.getAttribute('max'));
  await page.locator('.trend-date button').tap();
  assert.equal(await picker.inputValue(),TODAY);
  await page.locator('[data-action=trend-day]').tap();
  await page.locator('[data-action=day-task]').tap();
  assert.equal(await field(page,'due').inputValue(),TODAY);
});

test('Edge • 快捷截止日期跨年、冲突提示、里程碑回退与清除',async t=>{
  const page = await workspace(t,{hasTouch:true});
  await page.setViewportSize({width:320,height:700});
  await page.keyboard.press('n');
  const due = field(page,'due');
  const start = field(page,'start');
  const days = field(page,'remaining');
  const preset = value=>page.locator(editor+' [data-quick-due="'+value+'"]').tap();
  const hint = page.locator('.due-presets [role=status]');
  await field(page,'title').fill('新年计划');
  await preset(1);
  assert.equal(await due.inputValue(),TOMORROW);
  assert.equal(await days.inputValue(),'1');
  assert.match(await hint.innerText(),/周一截止 · 含首尾共 2 天/);
  await start.fill(TOMORROW);
  await preset(0);
  assert.equal(await start.inputValue(),TOMORROW);
  assert.match(await hint.innerText(),/截止日期早于开始日期/);
  await field(page,'milestone').check();
  assert.equal(await start.inputValue(),TODAY);
  await preset(7);
  assert.equal(await start.inputValue(),'2029-01-07');
  assert.equal(await days.inputValue(),'7');
  await preset('');
  assert.match(await hint.innerText(),/里程碑需要截止日期/);
  await field(page,'milestone').uncheck();
  assert.equal(await start.inputValue(),TOMORROW);
  assert.equal(await due.inputValue(),'');
  assert.equal(await days.inputValue(),'');
  await days.fill('1.5');
  assert.match(await hint.innerText(),/整数/);
  await preset(7);
  await submit(page);
  const [task] = await tasks(page);
  assert.equal(task.due,'2029-01-07');
  assert.equal(task.start,TOMORROW);
  assert.equal('remaining' in task,false);
});

test('Edge • 项目、需求及缺陷都能快捷设定截止日期',async t=>{
  const page = await workspace(t);
  await page.locator('.project-deadline').click();
  await page.locator('#project-form [data-quick-due="7"]').click();
  await submit(page,'#project-form');
  for (const kind of ['requirements','defects']) {
    await nav(page,kind);
    await page.locator('.page-actions [data-kind="'+kind+'"]').click();
    await field(page,'title').fill('截止日期核对');
    await page.locator(editor+' [data-quick-due="1"]').click();
    assert.equal(await field(page,'start').count(),0);
    assert.equal(await field(page,'due').inputValue(),TOMORROW);
    await submit(page);
  }
  const project = await page.evaluate(()=>{
    const data = JSON.parse(localStorage.getItem('jiepai-workspace-v1'));
    return data.projects.find(p=>p.id===data.selected);
  });
  assert.equal(project.due,'2029-01-07');
  for (const kind of ['requirements','defects']) assert.equal(project[kind][0].due,TOMORROW);
});

test('Edge • 大量项目时保留侧栏入口，按职业与说明筛选，键盘切换仅更新当前项目',async t=>{
  const page = await workspace(t,{hasTouch:true});
  await quickTask(page,'第一步');
  await page.evaluate(()=>{
    const key = 'jiepai-workspace-v1',state = JSON.parse(localStorage.getItem(key));
    const original = state.projects.find(p=>p.id===state.selected);
    const task = original.tasks[0];
    state.projects = Array.from({length:48},(_,i)=>({
      ...original,id:'p'+i,role:['general','student','code','cad'][i%4],name:'项目 '+i,
      description: i%2===1 ? '图号'.repeat(48)+'<img alt="A-9">说明' : '普通',
      tasks:[task,{...task,parent:task.id,id:'detail',number:2,status:'done',completedOn:task.due}]
    }));
    state.selected = 'p41';
    localStorage.setItem(key,JSON.stringify(state));
  });
  await page.setViewportSize({width:1024,height:720});
  await page.reload();
  const read = ()=>page.evaluate(()=>JSON.parse(localStorage.getItem('jiepai-workspace-v1')));
  const before = await read();
  const activeVisible = ()=>page.locator('#project-control').evaluate(el=>{
    const selected = el.querySelector('[aria-current=true]').getBoundingClientRect();
    const bounds = el.getBoundingClientRect();
    return el.scrollHeight>el.clientHeight && selected.top>=bounds.top-1 && selected.bottom<=bounds.bottom+1;
  });
  assert.ok(await activeVisible());
  const footer = await page.locator('#sidebar [data-action=settings]').boundingBox();
  assert.ok(footer.y+footer.height<=720);
  await page.locator('.nav-label [data-action=projects]').click();
  const picker = page.locator('.project-picker'), input = picker.locator('#project-query');
  const cards = picker.locator('.project-card:visible');
  assert.match(await picker.locator('[aria-current=true]').innerText(),/1 项母任务待确认/);
  await input.fill('a-9');
  await picker.locator('select').selectOption('cad');
  assert.equal(await cards.count(),12);
  assert.equal(await picker.locator('img').count(),0);
  assert.equal(await cards.first().locator('mark').innerText(),'A-9');
  await input.fill('不存在的项目');
  assert.ok(await picker.locator('.project-empty').isVisible());
  await input.press('Enter');
  assert.deepEqual(await read(),before);
  await input.fill('A-9');
  await input.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.id),'p7');
  await page.keyboard.press('Enter');
  assert.deepEqual(await read(),{...before,selected:'p7'});
  assert.ok(await activeVisible());
  await page.setViewportSize({width:320,height:660});
  await page.locator('.menu-toggle').tap();
  await page.locator('.nav-label [data-action=projects]').tap();
  await input.fill('项目 45');
  assert.ok(await picker.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await cards.first().tap();
  assert.equal((await read()).selected,'p45');
  await page.locator('.menu-toggle').tap();
  assert.ok(await activeVisible());
});
