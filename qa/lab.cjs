'use strict';
// All fixtures have throwaway origins and paths. Never select or import the owner's browser profile.
const {randomUUID}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {createServer}=require('../edge-server.cjs');
const {chromium}=require('playwright-core');
const {openDatabase}=require('../agent/database.cjs');
const projects=require('../dist/project-access.js');
const env={JIEPAI_AGENT:'1',JIEPAI_SIMULATE:'1',JIEPAI_REAL:'0'};
function tmp(t){
  const base=path.resolve(process.env.JIEPAI_QA_ROOT||process.env.JIEPAI_DATA_DIR||os.tmpdir());
  fs.mkdirSync(base,{recursive:true});
  const p=fs.mkdtempSync(path.join(base,'jiepai-lab-'));
  if(t)t.after(()=>clean(p));
  return p;
}
function clean(p) {
  assert.match(path.basename(p),/^jiepai-lab-[\w-]{6}$/);
  assert.ok(!fs.lstatSync(p).isSymbolicLink());
  fs.rmSync(p,{force:true,recursive:true,maxRetries:6,retryDelay:150});
}
function storeFixture(t){
  const dir=tmp(), store=openDatabase({dir});
  t.after(()=>{ store.close();clean(dir); });
  return store;
}
function sample() {
  const mk=(id,title,number,patch={})=>({id,title,number,start:'2026-01-01',due:'2026-01-03',phase:'交付',
    parent:'',dependency:'',completedOn:'',priority:'P1',milestone:false,status:'todo',description:'',progressLog:[],...patch});
  const done={parent:'a',status:'done',completedOn:'2026-01-02'};
  const project={id:'p',name:'传输实验',description:'仅供隔离测试',start:'',due:'',role:'code',
    tasks:[mk('a','协议确认',1),mk('a1','发送',2,done),mk('a2','接收',3,done),mk('b','断线重连',4,{dependency:'a',moduleName:'连接'})],
    requirements:[{id:'req',number:1,title:'不中断传输',description:'',priority:'P1',status:'todo',due:'',task:'b',version:'v1'}],
    defects:[{id:'bug',number:1,title:'重试失效',description:'',severity:'major',status:'todo',due:'',task:'b'}]};
  return {version:3,selected:'p',projects:[project]};
}
function delegation(source='http://127.0.0.1:1',workspace=sample(),taskId='b'){
  return {confirmed:true,source,instance:randomUUID(),generation:randomUUID(),projectId:workspace.selected,taskId,
    context:projects.context(workspace,workspace.selected,taskId),goal:'断线恢复',acceptance:['不重复上传','自动恢复']};
}
async function start(options={},port=0) {
  const server=createServer({env,...options});
  if(port===17641)throw Error('不使用个人端口');
  server.listen(port,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  assert.notEqual(server.address().port,17641);
  let nonce;
  try {
    const html=await(await fetch(origin,{headers:{connection:'close'}})).text();
    nonce=html.match(/name="jiepai-runtime" content="([^"]+)"/)[1];
  } catch(error) {await stop();throw error;}
  const owner=randomUUID();
  async function call(route,body,expected=200,options={}) {
    const {headers,...extra}=options;
    const response=await fetch(origin+'/api/agent'+route,{method:body===undefined?'GET':'POST',
      headers:{origin,connection:'close','content-type':'application/json','x-jiepai-client':nonce,'x-jiepai-owner':owner,...headers},
      body:JSON.stringify(body),...extra});
    const result=await response.json();
    const allowed=Array.isArray(expected)?expected:[expected];
    assert.ok(allowed.includes(response.status),route+' HTTP '+response.status+', expected '+allowed.join('/')+' '+JSON.stringify(result).slice(0,300));
    return result;
  }
  async function stop(){
    if(!server.listening)return;
    const closed=once(server,'close');
    server.close();server.closeAllConnections();
    await closed;
  }
  return {server,origin,call,stop,nonce,owner};
}
async function service(t,options={}) {
  const dir=tmp();
  const app=await start({dir,...options});
  t.after(async()=>{await app.stop();clean(dir);});
  return {...app,dir};
}
async function edge(t,app,options={}) {
  const browser=await chromium.launch({channel:'msedge',headless:true});
  const context=await browser.newContext({timezoneId:'Asia/Shanghai',locale:'zh-CN',viewport:{width:1440,height:920},acceptDownloads:true,...options});
  context.setDefaultTimeout(6000);
  const errors=[],external=[];
  context.on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
  await context.route('**/*',route=>{
    const url=route.request().url();
    if(url.startsWith(app.origin+'/') && !url.includes('/api/plan')) return route.continue();
    external.push(new URL(url).origin);
    return route.abort();
  });
  t.after(async()=>{await context.close();await browser.close();assert.deepEqual(errors,[]);assert.deepEqual(external,[]);});
  async function tab(hash='',ws) {
    const p=await context.newPage();
    await p.goto(app.origin+'/#'+hash);
    if(ws!==undefined){
      await p.evaluate(ws=>localStorage.setItem(STORAGE_KEY,typeof ws==='string'?ws:JSON.stringify(ws)),ws);
      await p.reload();
    }
    return p;
  }
  return {browser,context,tab};
}
const read=p=>p.evaluate(()=>JSON.parse(localStorage.getItem(STORAGE_KEY)));
// Evaluate the resolved result, as opposed to the truthiness of the returned Promise.
async function until(page,predicate,arg,timeout=6000) {
  const started=Date.now();
  do {
    if(await page.evaluate(predicate,arg)===true)return;
    await new Promise(done=>setTimeout(done,25));
  }while(Date.now()-started<timeout);
  throw Error('浏览器始终未满足预期条件 '+predicate.toString());
}
module.exports={tmp,clean,storeFixture,sample,delegation,start,service,edge,read,env,until};
