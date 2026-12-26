'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {chromium} = require('playwright-core');
const server = require('../edge-server.cjs');
let browser, origin;

test.before(async () => {
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({channel:'msedge',headless:true});
});
test.after(async () => {
  server.close();
  server.closeAllConnections();
  await browser?.close();
});

async function timeline(t, width = 1280) {
  const page = await browser.newPage({viewport:{width,height:800}, locale:'zh-CN', timezoneId:'Asia/Shanghai'});
  const errors = [];
  page.setDefaultTimeout(4000);
  page.on('pageerror',error=>errors.push(error.message));
  t.after(async()=>{await page.close(); assert.deepEqual(errors,[]);});
  await page.clock.setFixedTime(new Date('2028-12-30T16:30:00Z'));
  await page.goto(origin + '/#gantt');
  await page.evaluate(()=>{
    const p = makeProject('排期测试','');
    const task = (number,title,start,due,extras={})=>({
      id:'x'+number,number,title,start,due,phase:'',status:'todo',priority:'P2',
      completedOn:'',description:'',parent:'',dependency:'',progressLog:[],milestone:false,...extras
    });
    p.tasks = [
      task(1,'完成调研','2028-12-30','2029-01-02'),
      task(2,'远期交付 <测试>','2032-02-29','2032-03-01'),
      task(3,'只有截止日','','2031-04-16'),
      task(4,'待定','',''),
      task(5,'元旦前里程碑','2028-12-31','2028-12-31',{milestone:true,dependency:'x1'}),
      task(6,'只有开始日','2028-12-31','')
    ];
    if(!save({version:3,selected:p.id,projects:[p]})) throw Error('Unable to save fixture');
    render();
  });
  return page;
}
const stored = p=>p.evaluate(()=>localStorage.getItem(STORAGE_KEY));
const jump = async (p,date)=>{
  await p.fill('#timeline-go input',date);
  await p.click('#timeline-go button');
};
test('时间图定位远期任务、跳转到最近排期、切换粒度均不写入工作区',async t=>{
  const p = await timeline(t);
  const before = await stored(p);
  assert.equal(await p.locator('.gantt-bar').count(),2);
  assert.equal(await p.locator('.dependency-line').count(),1);
  assert.match(await p.innerText('[data-action=timeline-unscheduled]'),/3/);
  await jump(p,'2032-02-29');
  assert.equal(await p.getAttribute('.gantt-bar','data-id'),'x2');
  assert.match(await p.innerText('.gantt-tick.anchored'),/02\/29/);
  await p.selectOption('[data-change=scale]','week');
  assert.equal(await p.inputValue('#timeline-go input'),'2032-02-29');
  assert.equal(await p.locator('.gantt-tick').count(),12);
  await p.click('[data-action=gantt-next]');
  assert.equal(await p.inputValue('#timeline-go input'),'2032-04-18');
  assert.equal(await p.locator('.gantt-bar').count(),0);
  await p.click('#content [data-action=timeline-locate]');
  assert.equal(await p.locator('.gantt-bar:focus').getAttribute('data-id'),'x2');
  await p.click('[data-action=gantt-today]');
  assert.equal(await p.inputValue('#timeline-go input'),'2028-12-31');
  await p.click('[data-action=timeline-picker]');
  await p.fill('#timeline-query','T-02');
  assert.equal(await p.locator('#timeline-results button').count(),1);
  assert.match(await p.innerText('#timeline-results'),/远期交付 <测试>/);
  await p.press('#timeline-query','Enter');
  assert.equal(await p.locator('.gantt-bar:focus').getAttribute('data-id'),'x2');
  assert.equal(await stored(p),before);
});

test('待排期只列不完整的任务，保存起止日期后直接定位到新排期',async t=>{
  const p = await timeline(t);
  const before = JSON.parse(await stored(p)).projects[0].tasks;
  await p.click('[data-action=timeline-unscheduled]');
  assert.equal(await p.locator('#timeline-results button').count(),3);
  await p.fill('#timeline-query','只有截止');
  await p.click('#timeline-results button');
  assert.equal(await p.inputValue('#record-form [name=due]'),'2031-04-16');
  assert.equal(await p.inputValue('#record-form [name=start]'),'');
  await p.fill('#record-form [name=start]','2031-04-10');
  await p.click('#record-form [type=submit]');
  assert.equal(await p.locator('.gantt-bar:focus').getAttribute('data-id'),'x3');
  assert.match(await p.innerText('[data-action=timeline-unscheduled]'),/2/);
  before[2].start='2031-04-10';
  assert.deepEqual(JSON.parse(await stored(p)).projects[0].tasks,before);
});

test('时间图窄屏保留选中日，跨越日期边界不会产生无效日期',async t=>{
  const p = await timeline(t,320);
  const before=await stored(p);
  await p.evaluate(()=>setAppearance({mode:'dark',accent:'orange'}));
  for(const scale of ['day','week']) {
    await p.selectOption('[data-change=scale]',scale);
    await jump(p,'2032-02-29');
    assert.ok(await p.evaluate(()=>{
      const anchor=document.querySelector('.anchored').getBoundingClientRect();
      const label=document.querySelector('.gantt-label').getBoundingClientRect();
      const box=document.querySelector('.gantt-scroll').getBoundingClientRect();
      return anchor.left>=label.right-1 && anchor.right<=box.right+1 && document.documentElement.scrollWidth<=innerWidth;
    }));
    await jump(p,'0001-01-01');
    assert.ok(await p.isDisabled('[data-action=gantt-prev]'));
    assert.match(await p.innerText('.gantt-note'),/0001-01-01/);
    await jump(p,'9999-12-31');
    assert.ok(await p.isDisabled('[data-action=gantt-next]'));
    assert.match(await p.innerText('.gantt-note'),/9999-12-31/);
  }
  assert.equal(await stored(p),before);
});
