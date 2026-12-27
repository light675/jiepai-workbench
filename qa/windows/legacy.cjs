'use strict';
// Use only synthetic workspaces and a fresh, unrelated browser profile.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const {setTimeout:delay}=require('node:timers/promises');
const {chromium}=require('playwright-core');

async function isFree(port){
  const s=net.createServer();
  await new Promise((resolve,reject)=>{
    s.once('error',reject);
    s.listen({exclusive:true,host:'127.0.0.1',port},()=>s.close(resolve));
  });
}
function start(bin,home,mode){
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^((NODE|ELECTRON|JIEPAI|WEBVIEW2)_|LOCALAPPDATA$)/i.test(k)));
  env.LOCALAPPDATA=home;
  const proc=spawn(path.join(bin,'app/runtime/node.exe'),[path.join(bin,'host.cjs')],{
    cwd:bin,env,windowsHide:true,shell:false,stdio:['pipe','pipe','ignore']
  });
  const output=[];
  const closed=new Promise((resolve,reject)=>{
    proc.once('error',reject);proc.once('exit',(code,signal)=>resolve({code,signal}));
  });
  const lines=createInterface({input:proc.stdout});
  lines.on('line',s=>{if(s.startsWith('JP1 '))output.push(s.slice(4));});
  const send=s=>proc.stdin.write(s+'\n');
  const wait=async(s,n=1,max=8000)=>{
    for(let i=0;i<max/50;i++){
      if(output.filter(x=>x===s).length>=n)return;
      if(proc.exitCode!==null)break;
      await delay(50);
    }
    throw Error('Missing '+s+' in '+output.join(','));
  };
  const finish=async()=>{
    const response=await Promise.race([closed,delay(9000,'timeout',{ref:false})]);
    assert.deepEqual(response,{code:0,signal:null});
  };
  send(JSON.stringify({mode,grants:[]}));
  return {proc,send,wait,finish,output,closed};
}
async function exercise(ctx,bin,home,mode){
  const demo=mode==='edge-demo',port=demo?17643:17642;
  const origin='http://127.0.0.1:'+port;
  const data=path.join(home,'Jiepai',(demo?'Demo-':'Agent-')+port,'runtime.sqlite');
  const url=origin+'/#overview';
  const steps=[];
  await isFree(port);
  const child=start(bin,home,mode);
  let first,second;
  try{
    await child.wait('READY '+port+' ONLINE');
    assert.ok(fs.existsSync(data));
    child.send('OPEN');
    first=await ctx.newPage();
    await first.goto(url);
    await first.locator('.overview-grid').waitFor({timeout:5000});
    await first.locator('#navigation a[href="#agent"]').click();
    await child.wait('EDGE_OPEN');
    const injected=await first.locator('script[src^="/desktop-presence/"]').getAttribute('src');
    assert.match(injected,/^\/desktop-presence\/[a-f0-9]{48}\.js$/);
    for(const route of [injected,injected.slice(0,-3),'/desktop-presence/other','/shutdown']){
      const response=await fetch(origin+route,{signal:AbortSignal.timeout(1500)});
      assert.equal(response.status,404);await response.arrayBuffer();
    }
    steps.push('兼容端口与独立存储位置、页面在线标记和非页面请求拒绝');
    await first.locator('.ag-link-status').filter({hasText:demo?'本机已连接':'本机执行关闭'}).waitFor({timeout:5000});
    assert.equal(await first.evaluate(()=>localStorage.getItem('jiepai-workspace-v1')),null);
    await first.locator('[data-ag=save-sample]').click({timeout:4500});
    await first.waitForFunction(()=>localStorage.getItem('jiepai-workspace-v1')!==null,null,{timeout:4500});
    const raw=await first.evaluate(()=>localStorage.getItem('jiepai-workspace-v1'));
    assert.ok(JSON.parse(raw).projects.length);
    steps.push('临时 Edge 示例实际写入');
    second=await ctx.newPage();
    await second.goto(url);
    await second.locator('.overview-grid').waitFor({timeout:5000});
    await second.locator('#navigation a[href="#agent"]').click();
    await second.waitForFunction(()=>document.querySelector('.ag-link-status')?.textContent.includes('本机'),null,{timeout:4500});
    assert.equal(await second.evaluate(()=>localStorage.getItem('jiepai-workspace-v1')),raw);
    await first.close();
    await delay(5300);
    assert.equal(child.output.includes('EDGE_CLOSED'),false);
    child.send('DETACH');
    await child.wait('KEEP VISIBLE');
    await second.reload();
    await second.locator('.ag-link-status').waitFor({timeout:4000});
    assert.equal(await second.evaluate(()=>localStorage.getItem('jiepai-workspace-v1')),raw);
    steps.push('另一窗口保持连接、刷新后读取原值');
    if(!demo){
      await second.locator('[data-ag=back]').click({timeout:4000});
      await second.locator('#sidebar [data-action=settings]').click({timeout:4000});
      const download=second.waitForEvent('download',{timeout:6500});
      await second.locator('#dialog [data-action=export]').click({timeout:4000});
      const file=path.join(home,'旧版普通-验收.json');
      await (await download).saveAs(file);
      assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),JSON.parse(raw));
      steps.push('下载原 Edge 入口项目备份并核对全部项目字段');
    }
    await second.close();
    await child.wait('EDGE_CLOSED');
    child.send('DETACH');
    await child.wait('CLOSING');
    await child.finish();
    await isFree(port);
    steps.push('最后一页关闭后自动退出并释放端口');
    return {mode,port,steps,passed:true};
  }finally{
    if(first&&!first.isClosed())await first.close();
    if(second&&!second.isClosed())await second.close();
    if(child.proc.exitCode===null){
      child.proc.stdin.end();
      await Promise.race([child.closed,delay(4500,null,{ref:false})]);
      if(child.proc.exitCode===null)child.proc.kill();
    }
  }
}
async function run(){
  assert.equal(process.platform,'win32');
  assert.equal(process.argv.length,4);
  const bin=path.join(path.resolve(process.argv[2]),'support');
  const home=path.resolve(process.argv[3]);
  assert.ok(home.includes('\\桌面版开发\\临时\\')&&!fs.existsSync(home));
  assert.equal(fs.realpathSync.native(path.dirname(home)).toLowerCase(),path.dirname(home).toLowerCase());
  fs.mkdirSync(home);
  const profile=path.join(home,'测试浏览器');
  const ctx=await chromium.launchPersistentContext(profile,{channel:'msedge',headless:true,timeout:20000,args:['--no-first-run','--disable-background-networking','--disable-sync']});
  const results=[];
  try{
    for(const mode of ['edge','edge-demo'])results.push(await exercise(ctx,bin,home,mode));
    assert.equal(fs.existsSync(path.join(home,'Jiepai','Desktop')),false);
  }finally{await ctx.close();}
  await isFree(17644);
  const child=start(bin,home,'app');
  try{
    await child.wait('READY 17644 ONLINE');
    child.send('STATUS');await child.wait('STATE IDLE');
    child.proc.stdin.end();
    await child.finish();
    await isFree(17644);
    results.push({mode:'app',steps:['窗口管道断开，空闲服务自行回收'],passed:true});
  }finally{if(child.proc.exitCode===null)child.proc.kill();}
  console.log(JSON.stringify(results,null,2));
}
run().catch(error=>{console.error(error.message);process.exitCode=1;});
