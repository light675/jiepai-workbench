'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {chromium} = require('playwright-core');
const service = require('../edge-server.cjs');
let browser, origin;

test.before(async()=>{
  service.listen(0,'127.0.0.1');
  await once(service,'listening');
  origin = 'http://127.0.0.1:' + service.address().port;
  browser = await chromium.launch({channel:'msedge',headless:true});
});
test.after(async()=>{
  await browser?.close();
  service.close();
  service.closeAllConnections();
});

const today = '2028-12-31';
const tomorrow = '2029-01-01';
const yesterday = '2028-12-30';
async function openRole(t,role,rows,links={}) {
  const page = await browser.newPage({
    locale:'zh-CN',timezoneId:'Asia/Shanghai',hasTouch:true,reducedMotion:'reduce',
    viewport:{width:1376,height:810}
  });
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(5000);
  t.after(async()=>{ await page.close(); assert.deepEqual(errors,[]); });
  await page.clock.setFixedTime(new Date('2028-12-31T04:00:00Z'));
  await page.goto(origin+'/#role');
  await page.evaluate(({role,rows,links,now})=>{
    const project = makeProject('年末交付','',false,{role});
    project.tasks = rows.map((task,i)=>({
      id:'t'+i,number:i+1,title:'任务 '+i,priority:'P2',status:'todo',phase:'准备',
      start:task.due||now,due:'',parent:'',dependency:'',milestone:false,
      description:'',progressLog:[],completedOn:task.status==='done'?now:'',...task
    }));
    for (const kind of ['requirements','defects']) {
      project[kind] = (links[kind]||[]).map((record,i)=>({
        id:kind+i,number:i+1,title:'事项 '+i,due:'',status:'todo',description:'',task:'',
        ...(kind==='requirements'?{priority:'P2',version:''}:{severity:'normal'}),...record
      }));
    }
    localStorage.setItem('jiepai-workspace-v1',JSON.stringify({version:3,projects:[project],selected:project.id}));
  },{role,rows,links,now:today});
  await page.reload();
  return page;
}
const stored = page=>page.evaluate(()=>JSON.parse(localStorage.getItem('jiepai-workspace-v1')).projects[0]);

test('CAD 台账可组合筛选、按图号自然排序，切换环节和完成状态都能撤销',async t=>{
  const page = await openRole(t,'cad',[
    {title:'总装图',drawing:'A-10',revision:'B1',review:'设计',due:yesterday},
    {title:'局部大样',drawing:'A-2',revision:'B2',review:'校对',due:yesterday},
    {title:'旧版',drawing:'A-2',revision:'B1',review:'归档',due:yesterday,status:'done'},
    {title:'复核',drawing:'B-7',review:'审核',due:tomorrow},
    {title:'待分配'}
  ]);
  const before = await stored(page);
  const rows = page.locator('#cad-results tbody tr');
  const tabs = page.locator('.cad-summary');
  const filter = status=>tabs.locator('[data-filter="'+status+'"]').click();
  const stage = page.locator('[data-change=stage]');
  assert.deepEqual(await tabs.locator('strong').allTextContents(),['5','4','2','1']);
  await filter('late');
  await page.locator('[data-change=cadOrder]').selectOption('drawing');
  assert.deepEqual(await rows.locator('.cad-drawing').allTextContents(),['A-2','A-10']);
  await page.locator('#cad-search').fill('a-2  b2');
  await stage.selectOption('校对');
  assert.equal(await rows.count(),1);
  assert.equal(await rows.locator('.text-button').innerText(),'局部大样');
  assert.deepEqual(await stored(page),before);
  await rows.locator('.cad-review').selectOption('审核');
  assert.equal(await rows.count(),0);
  assert.equal((await stored(page)).tasks[1].review,'审核');
  await page.locator('#toast button').click();
  assert.deepEqual(await stored(page),before);
  await rows.locator('input').click();
  assert.equal((await stored(page)).tasks[1].status,'done');
  assert.equal(await rows.count(),0);
  assert.deepEqual(await tabs.locator('strong').allTextContents(),['5','3','1','2']);
  await page.keyboard.press('Control+z');
  assert.deepEqual(await stored(page),before);
  await stage.selectOption(' ');
  await page.locator('#cad-results [data-action=clear-filters]').click();
  assert.equal(await rows.count(),5);
});

test('CAD 台账在分屏和手机容纳长图号、版次及任务名，触摸即可修改',async t=>{
  const page = await openRole(t,'cad',[
    {title:'阀组装配与尺寸复核'.repeat(8),drawing:'Y-C-180-D-302-'.repeat(3),revision:'B'.repeat(40),due:tomorrow,review:'审核'},
    {title:'名称'.repeat(24),drawing:'Z-02',revision:'修订 1.0',due:'',review:''}
  ]);
  for (const width of [320,360,410,525,570,660,768,820,980,1024,1080,1366]) {
    await page.setViewportSize({width,height:720});
    const overflow = await page.evaluate(()=>{
      const wrap = document.querySelector('#cad-results .table-wrap');
      const row = wrap.querySelector('tbody tr');
      const boxes = [...row.querySelectorAll('td')].map(el=>el.getBoundingClientRect());
      const overlaps = boxes.some((a,i)=>boxes.slice(i+1).some(b=>
        Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 &&
        Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1));
      return overlaps || wrap.scrollWidth>wrap.clientWidth+1 || [...row.querySelectorAll('td')].some(el=>el.scrollWidth>el.clientWidth+1);
    });
    assert.equal(overflow,false,'台账宽度 '+width);
  }
  await page.setViewportSize({width:320,height:740});
  const first = page.locator('#cad-results tbody tr').first();
  await first.locator('input').tap();
  assert.equal((await stored(page)).tasks[0].status,'done');
  await first.locator('.text-button').tap();
  assert.equal(await page.locator('#record-form [name=revision]').inputValue(),'B'.repeat(40));
});

test('学生视图跨年周按末级任务统计，单独显示考试，按天和科目添加会保留选择',async t=>{
  const subject = '高数 A & B';
  const page = await openRole(t,'student',[
    {subject,studyType:'考试',title:'高数期末考试',due:tomorrow},
    {subject,studyType:'复习',title:'整理公式',due:today,parent:'t0'},
    {subject,studyType:'复习',title:'复查错题',due:tomorrow,parent:'t0'},
    {subject,studyType:'考试',title:'上次测验',due:yesterday},
    {subject,studyType:'复习',title:'已完成的复习',due:tomorrow,status:'done'},
    {subject,studyType:'阅读',title:'下周阅读',due:'2029-01-07'},
    {subject,studyType:'作业',title:'一周内',due:'2029-01-06'}
  ]);
  const before = await stored(page);
  const days = page.locator('.study-days button');
  const week = page.locator('.study-agenda>.role-row');
  const tomorrowButton = days.nth(1);
  assert.match(await page.locator('.exam-strip').innerText(),/高数期末考试.*明天考试/s);
  assert.deepEqual(await days.locator('small').allTextContents(),['1 项','1 项','—','—','—','—','1 项']);
  assert.equal(await week.count(),3);
  await page.setViewportSize({width:320,height:745});
  await page.locator('.study-overdue summary').tap();
  await tomorrowButton.tap();
  assert.ok(await page.locator('.study-overdue[open]').isVisible());
  assert.equal(await week.count(),1);
  assert.equal(await week.locator('.text-button').innerText(),'复查错题');
  assert.match(await page.locator('.role-group-title').last().innerText(),/1 \/ 6/);
  assert.deepEqual(await stored(page),before);
  assert.ok(await page.locator('.study-days').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await page.locator('[data-action=subject-task]').tap();
  const form = page.locator('#record-form');
  assert.equal(await form.locator('[name=subject]').inputValue(),subject);
  assert.equal(await form.locator('[name=remaining]').inputValue(),'1');
  assert.equal(await form.locator('[name=due]').inputValue(),tomorrow);
  assert.equal(await form.locator('[name=start]').inputValue(),today);
  await form.locator('[name=title]').fill('准备文具');
  await form.locator('[type=submit]').tap();
  assert.equal(await week.count(),2);
  assert.equal((await stored(page)).tasks.at(-1).subject,subject);
  await tomorrowButton.tap();
  assert.equal(await week.count(),4);
  await days.nth(2).tap();
  assert.equal(await week.count(),0);
  await page.locator('.study-selected [data-action=day-task]').tap();
  assert.equal(await form.locator('[name=due]').inputValue(),'2029-01-02');
  await page.keyboard.press('Escape');
  await page.locator('.study-selected [data-action=study-day]').tap();
  assert.equal(await week.count(),4);
});

test('学生周待办展开状态在确认完成和撤销时保留，选择日期后重新折叠',async t=>{
  const page = await openRole(t,'student',Array.from({length:10},()=>({due:today,subject:'物理',studyType:'复习'})));
  const extra = page.locator('.study-more');
  assert.equal(await page.locator('.study-agenda .role-row:visible').count(),7);
  await extra.locator('summary').click();
  await extra.locator('[data-change=completion]').first().click();
  assert.equal(await extra.locator('.role-row:visible').count(),2);
  await page.locator('#toast button').click();
  assert.equal(await extra.locator('.role-row:visible').count(),3);
  await page.locator('.study-days button').first().click();
  assert.equal(await extra.locator('.role-row:visible').count(),0);
});

test('工程师看板筛选仍考虑隐藏前置和子任务，能检索无版本需求、缺陷及目标版本',async t=>{
  const page = await openRole(t,'code',[
    {title:'服务端接口',moduleName:'服务',branch:'feat/service'},
    {title:'契约验证',moduleName:'测试',parent:'t0',status:'done'},
    {title:'登录页面',moduleName:'前端',branch:'feat/session',dependency:'t0'},
    {title:'结算页面',moduleName:'前端',branch:'feat/pay'},
    {title:'检查清单',status:'done'}
  ],{
    requirements:[{title:'未定发布日',task:'t2'},{title:'折扣功能',task:'t3',version:'v4.0',status:'done'}],
    defects:[{title:'会话失效',task:'t2',severity:'major'},{title:'结算按钮',task:'t3',status:'done'}]
  });
  const before = await stored(page);
  const modules = page.locator('[data-change=codeModule]');
  const related = page.locator('[data-change=codeRelated]');
  const search = page.locator('#code-search');
  const count = page.locator('#code-count');
  const columns = page.locator('.role-code .role-group');
  const links = page.locator('.code-links');
  await modules.selectOption('前端');
  await related.selectOption('bugs');
  assert.equal(await count.innerText(),'1');
  assert.match(await columns.nth(1).innerText(),/登录页面/);
  assert.match(await columns.nth(1).innerText(),/等待 T-01.*服务端接口/s);
  assert.match(await columns.nth(1).innerText(),/子任务 1\/1/);
  assert.match(await links.innerText(),/未验收 · 未定版本 · 未定发布日/);
  assert.match(await links.innerText(),/严重 · 会话失效/);
  await search.fill('FEAT/session  会话失效');
  assert.equal(await count.innerText(),'1');
  await links.locator('[data-kind=requirements]').click();
  assert.equal(await page.locator('#record-form [name=title]').inputValue(),'未定发布日');
  await page.keyboard.press('Escape');
  await related.selectOption('version');
  assert.equal(await count.innerText(),'0');
  await search.fill('v4.0');
  assert.equal(await count.innerText(),'1');
  assert.match(await links.innerText(),/已验收 · v4.0 · 折扣功能/);
  await search.fill('');
  await related.selectOption('requirements');
  assert.equal(await count.innerText(),'1');
  assert.deepEqual(await stored(page),before);
  await page.locator('.code-blocker .text-button').click();
  await page.locator('#record-form [name=status]').selectOption('done');
  await page.locator('#record-form [type=submit]').click();
  assert.match(await columns.first().innerText(),/登录页面/);
  assert.equal(await page.locator('.code-blocker').count(),0);
  await page.locator('.code-filters [data-action=clear-filters]').click();
  assert.equal(await count.innerText(),'5');
  await modules.selectOption(' ');
  assert.equal(await count.innerText(),'1');
  assert.match(await columns.last().innerText(),/检查清单/);
});

test('工程师看板在窄屏容纳长模块与分支，搜索版本号不改变工作区',async t=>{
  const page = await openRole(t,'code',[
    {title:'模块联调',moduleName:'接口与兼容性'.repeat(11),branch:'feature/'+('abc'.repeat(20))}
  ],{requirements:[{title:'版本验收',version:'v2.8.4',task:'t0'}]});
  const before = await stored(page);
  for (const width of [320,375,510,700,768,960,1120,1400]) {
    await page.setViewportSize({width,height:760});
    await page.locator('#code-search').fill('v2.8.4');
    assert.equal(await page.locator('.code-links[open]').count(),1);
    assert.ok(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.code-filters,.role-group,.role-row,.code-links')].every(el=>el.scrollWidth<=el.clientWidth+1)),String(width));
    await page.locator('#code-search').fill('');
  }
  assert.deepEqual(await stored(page),before);
});

test('通用阶段可从概览直达，过滤列表保持分母，从阶段添加任务自动带入阶段',async t=>{
  const phase = '测试 / 验收 & "签字"';
  const page = await openRole(t,'general',[
    {phase,title:'已交付',due:yesterday,status:'done'},
    {phase,title:'验收会议',due:tomorrow,milestone:true},
    {phase,title:'待校验',due:yesterday},
    {phase:'实现',title:'开发'},
    {phase:'',title:'未分组'}
  ]);
  const before = await stored(page);
  await page.locator('#navigation a[href="#overview"]').click();
  const button = page.locator('.phase-line').filter({hasText:phase});
  assert.match(await button.locator('strong').innerText(),/1 \/ 3/);
  await button.click();
  const group = page.locator('.role-group');
  const filter = page.locator('[data-change=phaseFilter]');
  assert.equal(await page.locator('[data-change=phaseName]').inputValue(),phase);
  assert.equal(await group.count(),1);
  for (const [value,expected] of [['milestone',['验收会议']],['late',['待校验']],['todo',['待校验','验收会议']]]) {
    await filter.selectOption(value);
    assert.deepEqual(await group.locator('.text-button').allTextContents(),expected);
    assert.equal(await group.locator('[role=progressbar]').getAttribute('aria-valuenow'),'33');
  }
  assert.deepEqual(await stored(page),before);
  await page.setViewportSize({width:320,height:720});
  await group.locator('[data-action=phase-task]').tap();
  const form = page.locator('#record-form');
  assert.equal(await form.locator('[name=phase]').inputValue(),phase);
  await form.locator('[name=title]').fill('归档验收表');
  await form.locator('[type=submit]').tap();
  assert.equal((await stored(page)).tasks.at(-1).phase,phase);
  assert.equal(await group.locator('[role=progressbar]').getAttribute('aria-valuenow'),'25');
});

test('概览的出图环节与台账行数一致，未分配图纸可直达，项目进度独立计算',async t=>{
  const page = await openRole(t,'cad',[
    {review:'审核',title:'总图'},
    {review:'审核',parent:'t0',title:'局部详图',status:'done'},
    {review:'',phase:'校对',title:'未分配'}
  ]);
  const overview = ()=>page.locator('#navigation a[href="#overview"]').click();
  await overview();
  assert.match(await page.locator('.stats-line').innerText(),/1 \/ 2/);
  const stage = page.locator('.phase-line').filter({hasText:'审核'});
  assert.equal(await stage.locator('strong').innerText(),'1 / 2');
  await stage.click();
  assert.equal(await page.locator('#cad-count').innerText(),'2');
  await overview();
  await page.locator('.phase-line').filter({hasText:'待指定'}).click();
  assert.equal(await page.locator('#cad-count').innerText(),'1');
  assert.equal(await page.locator('#cad-results .text-button').innerText(),'未分配');
});

test('学生科目与工程师队列从概览进入后，焦点跟随选择项',async t=>{
  for (const [role,name] of [['student','物理'],['code','已完成']]) {
    const page = await openRole(t,role,[
      {subject:'英语',title:'任务一',due:today},{subject:'物理',title:'任务二',status:'done'}
    ]);
    await page.locator('#navigation a[href="#overview"]').click();
    await page.locator('.phase-line').filter({hasText:name}).click();
    assert.equal(await page.locator('.role-group:focus h2').innerText(),name);
  }
});
