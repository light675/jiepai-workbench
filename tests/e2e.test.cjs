'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {chromium} = require('playwright-core');
const server = require('../edge-server.cjs');
const TODAY = '2028-02-28';
const RECORD = '#record-form';
const PROJECT = '#project-form';
const taskButton = '[data-action="record"][data-kind="tasks"]:not([data-id])';
let browser;
let origin;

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

async function workspace(t) {
  const context = await browser.newContext({
    timezoneId: 'Asia/Shanghai', locale: 'zh-CN', viewport: {width: 1440, height: 960}, acceptDownloads: true
  });
  const page = await context.newPage();
  const errors = [];
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(String(error)));
  page.on('response', response => {
    if (response.status() >= 400) errors.push(response.status() + ' ' + response.url());
  });
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, []);
  });
  // 00:30 in Shanghai. Computing "today" from UTC would give a different day.
  await page.clock.setFixedTime(new Date('2028-02-27T16:30:00Z'));
  await page.goto(origin);
  const click = selector => page.locator(selector + ':visible').first().click();
  const nav = view => click('#navigation a[href="#' + view + '"]');
  const field = (name, form = RECORD) => page.locator(form + ' [name="' + name + '"]');
  const action = (name, id) => '#content [data-action="' + name + '"][data-id="' + id + '"]';
  const submit = async (selector = RECORD) => {
    await click(selector + ' [type="submit"]');
    assert.equal(await page.locator('#dialog').isVisible(), false,
      'Save did not close the dialog. ' + await page.locator('#dialog .form-error').allTextContents());
  };
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('jiepai-workspace-v1')));
  const selected = async () => {
    const data = await saved();
    return data.projects.find(project => project.id === data.selected);
  };
  const choose = async role => {
    await click('#role-control [data-action="roles"]');
    await click('#dialog [data-action="choose-role"][data-role="' + role + '"]');
    assert.equal((await selected()).role, role);
  };
  const newProject = async (name, role, template = 'empty') => {
    await click('#sidebar [data-action="new-project"]');
    await field('role', PROJECT).selectOption(role);
    await field('template', PROJECT).selectOption(template);
    await field('name', PROJECT).fill(name);
  };
  const editProject = async () => {
    await click('[data-action="projects"]');
    await click('#dialog [data-action="edit-project"]');
  };
  return {page, click, nav, field, action, submit, saved, selected, choose, newProject, editProject};
}

test('Edge • 项目与任务日期、职业字段、分支、子任务、进度点、完成与撤销、刷新和备份', async t => {
  const {page, click, nav, field, action, submit, saved, selected, choose, newProject, editProject} = await workspace(t);
  await newProject('工程制图课程', 'student');
  assert.equal(await field('start', PROJECT).inputValue(), TODAY);
  await field('remaining', PROJECT).fill('2');
  assert.equal(await field('due', PROJECT).inputValue(), '2028-03-01');
  await field('due', PROJECT).fill('2028-03-07');
  assert.equal(await field('remaining', PROJECT).inputValue(), '8');
  await submit(PROJECT);
  assert.equal((await selected()).due, '2028-03-07');
  await editProject();
  assert.equal(await field('role', PROJECT).inputValue(), 'student');
  await field('name', PROJECT).fill('工程制图实训');
  await field('remaining', PROJECT).fill('10');
  await submit(PROJECT);
  assert.equal((await selected()).name, '工程制图实训');
  assert.equal((await selected()).due, '2028-03-09');
  assert.equal((await selected()).tasks.length, 0);

  await click('#content ' + taskButton);
  assert.equal(await field('start').inputValue(), TODAY);
  await field('title').fill('完成装配图');
  await field('subject').fill('机械制图');
  await field('studyType').selectOption('考试');
  await field('remaining').fill('0');
  assert.equal(await field('due').inputValue(), TODAY);
  await field('due').fill('2028-02-29');
  assert.equal(await field('remaining').inputValue(), '1');
  await field('remaining').fill('');
  assert.equal(await field('due').inputValue(), '');
  await field('remaining').fill('4');
  await submit();
  const root = (await selected()).tasks[0];
  assert.equal(root.due, '2028-03-03');
  assert.equal(Object.hasOwn(root, 'remaining'), false);
  await nav('role');
  assert.match(await page.innerText('#content'), /机械制图/);
  assert.match(await page.innerText('#content'), /最近考试/);

  await choose('cad');
  await nav('role');
  await click(action('record', root.id));
  await field('drawing').fill('A-108');
  await field('revision').fill('R2');
  await field('review').selectOption('校对');
  await submit();
  assert.match(await page.innerText('#content'), /A-108/);
  await page.locator('#content [data-change="stage"]').selectOption('归档');
  assert.equal(await page.locator(action('record', root.id)).count(), 0);
  await choose('code');
  await nav('role');
  await click(action('record', root.id));
  await field('moduleName').fill('渲染器');
  await field('branch').fill('feature/drawing');
  await submit();
  assert.match(await page.innerText('#content'), /feature\/drawing/);
  await choose('general');
  await choose('student');
  await nav('tree');
  await click(action('edit-record', root.id));
  assert.equal(await field('subject').inputValue(), '机械制图');
  await field('title').fill('完成装配图与清单');
  await submit();
  const edited = (await selected()).tasks[0];
  assert.equal(edited.drawing, 'A-108');
  assert.equal(edited.branch, 'feature/drawing');
  assert.equal(edited.title, '完成装配图与清单');

  for (const title of ['补齐剖视图', '检查单位']) {
    await click(action('add-subtask', root.id));
    await field('title').fill(title);
    await submit();
  }
  for (const title of ['导出图纸', '提交评审']) {
    await click(action('follow-task', root.id));
    await field('title').fill(title);
    await submit();
  }
  const tasks = (await selected()).tasks;
  const children = tasks.filter(task => task.parent === root.id);
  assert.equal(children.length, 2);
  assert.equal(tasks.filter(task => task.dependency === root.id && !task.parent).length, 2);
  assert.equal(await page.locator('#content [data-action="edit-record"]').count(), 3);
  for (const child of children) assert.equal(await page.locator(action('edit-record', child.id)).count(), 0);

  await nav('tasks');
  const child = children[0];
  const note = '剖面标注尺寸已核对。';
  await click(action('progress', child.id));
  await field('note', '#progress-form').fill(note);
  await submit('#progress-form');
  const getChild = async () => (await selected()).tasks.find(task => task.id === child.id);
  assert.equal((await getChild()).progressLog[0].note, note);
  const checkbox = '#content [data-change="completion"][data-id="' + child.id + '"]';
  for (const status of ['done', 'todo', 'done']) {
    await click(checkbox);
    assert.equal((await getChild()).status, status);
    assert.equal((await getChild()).completedOn, status === 'done' ? TODAY : '');
  }
  await nav('tree');
  const meter = action('edit-record', root.id) + ' [role="meter"]';
  assert.equal(await page.getAttribute(meter, 'aria-valuenow'), '50');
  await page.reload();
  assert.equal(await page.getAttribute(meter, 'aria-valuenow'), '50');
  assert.equal((await getChild()).progressLog[0].note, note);

  await click('[data-action="settings"]');
  const [download] = await Promise.all([page.waitForEvent('download'), click('#dialog [data-action="export"]')]);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  const buffer = Buffer.concat(chunks);
  const snapshot = JSON.parse(buffer.toString('utf8'));
  assert.deepEqual(snapshot, await saved());
  await page.keyboard.press('Escape');
  await choose('cad');
  assert.notDeepEqual(await saved(), snapshot);
  await click('[data-action="settings"]');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('#dialog [data-action="import"]')]);
  await chooser.setFiles({name: 'restore.json', mimeType: 'application/json', buffer});
  await click('#dialog [data-action="apply-import"]');
  await page.reload();
  assert.deepEqual(await saved(), snapshot);
  assert.equal((await selected()).role, 'student');
  assert.equal((await getChild()).progressLog[0].note, note);
});

test('Edge • 各职业模板排期、切换项目保留职业、无效导入不覆盖当前工作区', async t => {
  const {page, click, field, submit, saved, selected, newProject} = await workspace(t);
  const created = [];
  for (const role of ['student', 'cad', 'code', 'general']) {
    await newProject('实训项目 ' + role, role, 'starter');
    await field('remaining', PROJECT).fill('2');
    await submit(PROJECT);
    const project = await selected();
    assert.equal(project.role, role);
    assert.ok(project.tasks.length >= 3);
    assert.equal(project.tasks[0].start, TODAY);
    assert.equal(project.tasks.at(-1).due, project.due);
    for (const task of project.tasks) {
      assert.ok(task.start <= task.due && task.start >= project.start && task.due <= project.due);
    }
    created.push(project);
  }
  for (const project of created) {
    await click('[data-action="projects"]');
    await click('#dialog [data-action="switch-project"][data-id="' + project.id + '"]');
    assert.equal((await selected()).role, project.role);
  }
  const previous = await saved();
  await click('[data-action="settings"]');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('#dialog [data-action="import"]')]);
  const broken = structuredClone(previous);
  broken.projects.at(-1).role = 'unknown';
  await chooser.setFiles({name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(broken))});
  await page.getByText('无法导入备份', {exact: true}).waitFor();
  assert.deepEqual(await saved(), previous);
});

test('Edge • 异常本地数据禁止覆盖，并能通过旧版备份恢复日期与进度', async t => {
  const {page, click, submit, saved, selected, newProject} = await workspace(t);
  await newProject('归档任务', 'general', 'starter');
  await submit(PROJECT);
  const old = await saved();
  old.version = 2;
  delete old.role;
  for (const project of old.projects) {
    delete project.start;
    delete project.due;
    delete project.role;
  }
  const oldTasks = old.projects.find(project => project.id === old.selected).tasks;
  oldTasks[0].status = 'active';
  oldTasks[0].progressLog.push({note: '已整理历史资料', recordedAt: '2027-07-08T06:30:00.000Z'});
  const damaged = '{"projects":[';
  await page.evaluate(value => localStorage.setItem('jiepai-workspace-v1', value), damaged);
  await page.reload();
  await newProject('不能覆盖既有记录', 'student');
  await click(PROJECT + ' [type="submit"]');
  assert.equal(await page.locator(PROJECT).isVisible(), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('jiepai-workspace-v1')), damaged);
  await page.keyboard.press('Escape');
  await page.locator('#discard-edits [data-discard]').click();
  await click('[data-action="settings"]');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('#dialog [data-action="import"]')]);
  await chooser.setFiles({name: 'legacy.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(old))});
  await click('#dialog [data-action="apply-import"]');
  await page.reload();
  assert.equal((await saved()).version, 3);
  const restored = await selected();
  assert.equal(restored.start, oldTasks[0].start);
  assert.equal(restored.due, oldTasks.at(-1).due);
  assert.equal(restored.tasks[0].status, 'todo');
  assert.deepEqual(restored.tasks[0].progressLog, oldTasks[0].progressLog);
  assert.equal(restored.tasks[1].dependency, oldTasks[0].id);
});

async function getDownload(page,action) {
  const [item] = await Promise.all([page.waitForEvent('download'),page.locator('#dialog [data-action='+action+']').click()]);
  const chunks=[];
  for await (const chunk of await item.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}
async function fileFrom(page,text) {
  const [file] = await Promise.all([page.waitForEvent('filechooser'),page.locator('#dialog [data-action=import]').click()]);
  await file.setFiles({name:'review.json',mimeType:'application/json',buffer:Buffer.from(text)});
}

test('Edge • 单项目导出、预览、按项目添加副本，原工作区和任务引用保持不变',async t=>{
  const {page,click,newProject,submit,saved,selected} = await workspace(t);
  await newProject('一期施工图','cad','starter');
  await submit(PROJECT);
  await page.evaluate(()=>{
    const original=state.projects[0];
    original.tasks[2].progressLog.push({note:'保留历史',recordedAt:'2027-01-01T12:00:00.000Z'});
    localStorage.setItem('jiepai-planner-connection',JSON.stringify({model:'connection-private',address:'http://127.0.0.1'}));
    if (!save(state)) throw Error('setup');
  });
  const original=await saved();
  await click('[data-action=settings]');
  const text=await getDownload(page,'export-project');
  const subset=JSON.parse(text);
  assert.equal(subset.projects.length,1);
  assert.equal(subset.selected,original.selected);
  assert.deepEqual(subset.projects[0],await selected());
  assert.doesNotMatch(text,/connection-private|保留历史|Atlas/);
  const full=await getDownload(page,'export');
  assert.deepEqual(JSON.parse(full),original);
  await page.setViewportSize({width:320,height:720});
  await fileFrom(page,'\uFEFF'+full);
  await page.locator('#backup-project').waitFor();
  assert.ok(await page.evaluate(()=>dialog.scrollWidth<=dialog.clientWidth+1));
  assert.match(await page.locator('#backup-preview').innerText(),/CAD 设计师/);
  await page.selectOption('#backup-project',original.projects[0].id);
  assert.match(await page.locator('#backup-preview').innerText(),/1 个进度点/);
  assert.deepEqual(await saved(),original);
  await click('#dialog [data-action=copy-import]');
  await page.reload();
  const next=await saved();
  assert.deepEqual(next.projects.slice(0,-1),original.projects);
  const copy=await selected();
  assert.notEqual(copy.id,original.projects[0].id);
  assert.equal(copy.name,original.projects[0].name+'（副本）');
  assert.deepEqual(copy,{...original.projects[0],name:copy.name,id:copy.id});
  await page.setViewportSize({width:1280,height:840});
  await click('[data-action=settings]');
  await fileFrom(page,full);
  await page.selectOption('#backup-project',original.projects[0].id);
  await click('#dialog [data-action=copy-import]');
  assert.equal((await selected()).name,original.projects[0].name+'（副本 2）');
  assert.deepEqual((await saved()).projects.slice(0,-1),next.projects);
});

test('Edge • 损坏或空的原件可单独下载，保护状态不会导出示例工作区',async t=>{
  const {page,click} = await workspace(t);
  for(const value of ['{"projects":[', '']) {
    await page.evaluate(raw=>localStorage.setItem(STORAGE_KEY,raw),value);
    await page.reload();
    await page.locator('.storage-banner').waitFor();
    await click('[data-action=storage-warning]');
    assert.equal(await page.locator('#dialog [data-action=export]').count(),0);
    assert.equal(await getDownload(page,'export-original'),value);
    const valid=await page.evaluate(()=>JSON.stringify(demoWorkspace()));
    await fileFrom(page,valid);
    await page.locator('#backup-project').waitFor();
    assert.equal(await page.locator('#dialog [data-action=copy-import]').count(),0);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate(()=>localStorage.getItem(STORAGE_KEY)),value);
  }
});

test('Edge • 旧文件异步读取结束不会覆盖新开的编辑窗口，陈旧预览禁止替换最新数据',async t=>{
  const {page,click,saved} = await workspace(t);
  const input=await page.evaluate(()=>JSON.stringify(demoWorkspace()));
  await page.evaluate(()=>{
    const original=File.prototype.text;
    File.prototype.text=function(){
      File.prototype.text=original;
      return new Promise(resolve=>{window.finishRead=resolve;});
    };
  });
  await click('[data-action=settings]');
  await fileFrom(page,input);
  await page.locator('.backup-loading').waitFor();
  await page.keyboard.press('Escape');
  await page.keyboard.press('n');
  await page.fill('#record-form [name=title]','另一个草稿');
  await page.evaluate(text=>window.finishRead(text),input);
  assert.equal(await page.locator('#record-form [name=title]').inputValue(),'另一个草稿');
  await page.keyboard.press('Escape');
  await page.locator('#discard-edits [data-discard]').click();
  await click('[data-action=settings]');
  await fileFrom(page,input);
  await page.locator('#backup-project').waitFor();
  await page.evaluate(()=>{
    const branch = demoWorkspace();
    branch.projects[0].name='最新副本';
    localStorage.setItem(STORAGE_KEY,JSON.stringify(branch));
  });
  await click('#dialog [data-action=apply-import]');
  assert.match(await page.locator('.backup-review .form-error').innerText(),/其他窗口/);
  assert.equal((await saved()).projects[0].name,'最新副本');
});
