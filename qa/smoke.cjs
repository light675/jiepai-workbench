'use strict';
require('./isolated.cjs');
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const {once}=require('node:events');
const target=path.resolve(process.argv[2] || path.join(__dirname,'..'));
const server=require(path.join(target,'edge-server.cjs'));
async function smoke(){
  const errors=[];
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port+'/';
  assert.notEqual(server.address().port,17641);
  assert.equal(await (await fetch(origin+'health')).text(),'jiepai-edge-workspace');
  const files=fs.readdirSync(path.join(target,'dist')).filter(n=>/\.(css|html|js)$/.test(n));
  for(const file of files) {
    const response=await fetch(origin+(file==='index.html'?'':file));
    assert.equal(response.status,200,file);
    assert.equal(await response.text(),fs.readFileSync(path.join(target,'dist',file),'utf8').replace(/^\uFEFF/,''));
  }
  assert.equal((await fetch(origin+'api/plan',{method:'POST'})).status,403);
  for(const rel of ['edge-server.cjs','package.json','agent/runtime.cjs','agent.sqlite'])assert.equal((await fetch(origin+rel)).status,404);
  const browser=await chromium.launch({channel:'msedge',headless:true});
  try{
    const page=await browser.newPage({locale:'zh-CN',viewport:{width:1366,height:768},timezoneId:'Asia/Shanghai'});
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>r.request().url().startsWith(origin)?r.continue():r.abort());
    page.setDefaultTimeout(4000);
    await page.goto(origin);
    for(const route of ['tasks','tree','role','agent','gantt','requirements','defects','overview']) {
      await page.locator('#navigation [href="#'+route+'"]').click();
      assert.equal(await page.locator('h1').count(),1);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),route);
    }
    await page.locator('#sidebar [data-mode=settings]').click();
    assert.ok(await page.locator('#planner-config-form').isVisible());
    await page.keyboard.press('Escape');
    await page.keyboard.press('n');
    assert.equal(await page.locator('#record-form [name=start]').inputValue(),await page.evaluate(()=>today()));
    assert.equal(await page.evaluate(()=>localStorage.getItem('jiepai-workspace-v1')),null);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({engine:browser.version(),port:server.address().port,assets:files.length,routes:8,health:true,workspaceWrites:0,errors}));
  }finally{await browser.close()}
}
smoke().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{server.closeAllConnections();server.close()});
