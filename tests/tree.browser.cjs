// Run using node --test tests/tree.browser.cjs with playwright-core and Edge.
// Every request is intercepted. The browser profile and all task data are disposable.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright-core');

test('tree navigation, controls and layout in Edge', async t => {
  const browser = await chromium.launch({channel: 'msedge', headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1) || 'index.html';
    if (url.hostname !== '127.0.0.1' || !/^[\w.-]+\.(html|js|css)$/.test(file)) return route.abort();
    const source = path.join(__dirname, '../dist', file);
    return fs.existsSync(source) ? route.fulfill({path: source}) : route.abort();
  });
  await page.goto('http://127.0.0.1:18881/');
  await page.evaluate(() => {
    const project = makeProject('嵌套任务 <示例>', '');
    const task = (id, dependency = '', parent = '') => ({
      id, dependency, parent, title: '任务 ' + id, number: Number(id.slice(1)), status: 'todo',
      priority: 'P2', start: today(), due: today(), milestone: false, completedOn: '',
      phase: '', description: '', progressLog: []
    });
    project.tasks = [
      task('t1'), task('t2', 't1'), task('t3', 't1'), task('t4', 't3'),
      task('t5', '', 't1'), {...task('t6', '', 't1'), status: 'done', completedOn: today()},
      {...task('t7', 't2'), title: '检查 <img src=x onerror=alert(1)> 的处理方式'}
    ];
    for (let i = 8; i <= 16; i++) project.tasks.push(task('t' + i, 't' + (i - 1)));
    if (!save({version: 3, selected: project.id, projects: [project]})) throw new Error('failed to save');
    route('tree');
  });
  assert.deepEqual(errors, []);
  const node = id => page.locator('[data-node="' + id + '"]');
  const card = id => node(id).locator('.jt-edit');
  assert.equal(await page.locator('.jt-task').count(), 14);
  assert.equal(await node('t5').count(), 0);
  assert.equal(await page.locator('.jt-board img').count(), 0);
  assert.equal(await node('t1').locator('.jt-meter').getAttribute('aria-valuenow'), '50');
  const first = await node('t1').boundingBox();
  const second = await node('t2').boundingBox();
  const third = await node('t3').boundingBox();
  assert.ok(first.x + first.width < second.x && first.y === second.y);
  assert.ok(second.x === third.x && second.y + second.height < third.y);
  const frame = await page.locator('.jt-viewport').boundingBox();
  await page.mouse.move(frame.x + 200, frame.y + 180);
  await page.mouse.down();
  await page.mouse.move(frame.x + 60, frame.y + 180, {steps: 4});
  await page.mouse.up();
  assert.ok(await page.locator('.jt-viewport').evaluate(el => el.scrollLeft > 100));
  await page.evaluate(() => {treeLocate('t5'); render();});
  assert.ok(await card('t1').evaluate(el => el === document.activeElement));
  await page.locator('[data-action="new-record"]').first().click();
  const field = name => page.locator('#record-form [name="' + name + '"]');
  const submit = async title => {
    await field('title').fill(title);
    await page.locator('#record-form [type=submit]').click();
    assert.ok(await page.locator('#dialog').isHidden());
  };
  assert.equal(await field('start').inputValue(), await page.evaluate(() => today()));
  assert.equal(await field('parent').inputValue(), '');
  assert.equal(await field('dependency').inputValue(), '');
  await page.keyboard.press('Escape');
  await card('t1').click();
  assert.equal(await field('title').inputValue(), '任务 t1');
  await submit('编辑母任务');
  assert.equal(await card('t1').locator('strong').innerText(), '编辑母任务');
  await node('t1').locator('.jt-add').click();
  assert.equal(await field('parent').inputValue(), 't1');
  assert.equal(await field('dependency').inputValue(), '');
  await submit('新子任务');
  assert.equal(await page.locator('.jt-task').count(), 14);
  assert.ok(await card('t1').evaluate(el=>el===document.activeElement));
  assert.equal(await node('t1').locator('.jt-meter').getAttribute('aria-valuenow'), '33');
  await card('t1').focus();
  await page.keyboard.press('ArrowRight');
  assert.ok(await card('t2').evaluate(el => el === document.activeElement));
  await page.keyboard.press('ArrowLeft');
  assert.ok(await card('t1').evaluate(el => el === document.activeElement));
  await node('t1').locator('.jt-fold').click();
  assert.equal(await page.locator('.jt-task').count(), 1);
  await page.locator('.jt-jump').selectOption('t16');
  assert.equal(await page.locator('.jt-task').count(), 14);
  assert.ok(await card('t16').evaluate(el => el === document.activeElement));
  assert.ok(await page.locator('.jt-viewport').evaluate(el => el.scrollLeft > 0));
  const snapshot = await page.evaluate(()=>localStorage.getItem(STORAGE_KEY));
  const size = async()=>Math.round((await node('t2').boundingBox()).width);
  const full = await size();
  await page.locator('[data-zoom=out]').click();
  assert.ok((await size())<full);
  await page.locator('[data-zoom=fit]').click();
  assert.equal(await page.locator('[data-zoom=reset]').innerText(),'50%');
  assert.equal(await page.locator('[data-zoom=out]').isDisabled(),true);
  await page.locator('[data-zoom=in]').click();
  assert.equal(await page.locator('[data-zoom=reset]').innerText(),'60%');
  await page.locator('.jt-jump').selectOption('t16');
  await page.locator('.jt-switch').click();
  assert.equal(await page.locator('.jt-zoom').isVisible(),false);
  assert.ok(await card('t16').evaluate(el=>el===document.activeElement));
  await page.locator('.jt-switch').click();
  assert.ok(await card('t16').evaluate(el=>el===document.activeElement));
  assert.equal(await page.locator('[data-zoom=reset]').innerText(),'60%');
  await page.keyboard.press('End');
  assert.ok(await page.locator('.jt-edit').last().evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Home');
  assert.ok(await card('t1').evaluate(el=>el===document.activeElement));
  await page.locator('[data-zoom=reset]').click();
  assert.equal(await size(),full);
  await page.locator('.jt-origin').click();
  assert.ok(await page.locator('.jt-viewport').evaluate(el=>!el.scrollTop && !el.scrollLeft));
  assert.equal(await page.evaluate(()=>localStorage.getItem(STORAGE_KEY)),snapshot);
  await page.locator('.jt-jump').selectOption('t1');
  await node('t2').locator('input[type=checkbox]').click();
  assert.ok(await node('t2').locator('input[type=checkbox]').isChecked());
  await node('t2').locator('input[type=checkbox]').click();
  assert.equal(await node('t2').locator('input[type=checkbox]').isChecked(), false);
  await node('t1').locator('.jt-fold').click();
  await node('t1').locator('.jt-follow').click();
  assert.equal(await field('parent').inputValue(), '');
  assert.equal(await field('dependency').inputValue(), 't1');
  assert.equal(await field('start').inputValue(), await page.evaluate(() => today()));
  await submit('新的后续任务');
  const follow = page.locator('.jt-edit').filter({hasText: '新的后续任务'});
  assert.equal(await page.locator('.jt-task').count(), 15);
  assert.ok(await follow.evaluate(el => el === document.activeElement));
  await page.reload();
  assert.equal(await follow.count(), 1);
  assert.equal(await card('t1').locator('strong').innerText(), '编辑母任务');
  assert.equal(await node('t1').locator('.jt-meter').getAttribute('aria-valuenow'), '33');
  await page.locator('.jt-switch').click();
  assert.ok((await node('t2').boundingBox()).y > (await node('t1').boundingBox()).y);
  await page.locator('.jt-switch').click();
  for (const width of [390, 320]) {
    await page.setViewportSize({width, height: 844});
    assert.ok(await page.locator('.jt-switch').isHidden());
    assert.ok(await page.locator('.jt-zoom').isHidden());
    assert.ok(await page.locator('.jt-viewport').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.ok((await node('t2').boundingBox()).y > (await node('t1').boundingBox()).y);
    await node('t1').locator('.jt-fold').click();
    await page.locator('.jt-expand').click();
    assert.equal(await page.locator('.jt-task').count(), 15);
  }
  await page.evaluate(() => {
    currentProject().tasks = [];
    render();
  });
  assert.ok(await page.getByText('添加首个任务', {exact: true}).isVisible());
  assert.deepEqual(errors, []);
});
