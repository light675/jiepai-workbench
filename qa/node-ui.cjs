'use strict';
const {chromium}=require('playwright-core');
const {createHash,X509Certificate,randomUUID}=require('node:crypto'),assert=require('node:assert/strict');
const {transfer}=require('./coop.cjs');
const {until}=require('./lab.cjs');
const {click}=require('./ui-agent.cjs');
const form=p=>p.locator('#ag-coop'),field=(p,k)=>form(p).locator('[name="'+k+'"]');
const co=(p,k,id)=>form(p).locator('[data-co="'+k+'"]'+(id?'[data-key="'+id+'"]':'')).first().click();
const submit=p=>form(p).locator('[type=submit]').click();
const sign=async p=>{await field(p,'checked').check();await submit(p);};
async function screen(p,name){
  try{await p.locator('#ag-coop[data-screen="'+name+'"]').waitFor();}
  catch(e){
    const error=await p.locator('#dialog .form-error').first().textContent({timeout:400}).catch(()=>'');
    throw Error('缺少 '+name+'，页面停留在 '+await form(p).getAttribute('data-screen',{timeout:400}).catch(()=>'-')+' '+error);
  }
}
async function browser(origin,ca,options={}){
  const pin=createHash('sha256').update(new X509Certificate(ca).publicKey.export({type:'spki',format:'der'})).digest('base64');
  const browser=await chromium.launch({channel:'msedge',headless:true,args:['--ignore-certificate-errors-spki-list='+pin]});
  const context=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',viewport:{width:1440,height:920},acceptDownloads:true,...options});
  context.setDefaultTimeout(7500);
  const errors=[];
  context.on('page',p=>p.on('pageerror',x=>errors.push(x.message)));
  await context.route('**/*',route=>{
    if(route.request().url().startsWith(origin+'/'))return route.continue();
    errors.push('external request not allowed');return route.abort();
  });
  const p=await context.newPage();
  return {p,context,errors,async close(){await context.close();await browser.close();assert.deepEqual(errors,[]);}};
}
async function login(p,origin,secret,s,w=transfer()){
  await p.goto(origin+'/#agent');
  await p.locator('[name=secret]').fill(secret);
  await p.getByRole('button',{name:'登录'}).click();
  await p.locator('meta[name=jiepai-hub]').waitFor({state:'attached'});
  await p.waitForFunction(()=>typeof ProjectAccess!=='undefined'&&typeof STORAGE_KEY!=='undefined');
  await p.evaluate(({s,w})=>{
    localStorage.setItem(STORAGE_KEY,JSON.stringify(w));
    if(s)localStorage.setItem(ProjectAccess.sourceKey,JSON.stringify({owner:crypto.randomUUID(),instance:s.instance,generation:s.generation}));
  },{s,w});
  await p.reload();
  await until(p,()=>typeof AgentClient!=='undefined'&&AgentClient.hub&&AgentClient.enabled);
  await click(p,'coop','queue');
  await form(p).locator('[data-tab=nodes]').click();await screen(p,'nodes');
}
async function ui(t,a,options={}){
  const web=await browser(a.origin,a.tls.ca,options);
  a.hold(web);
  await login(web.p,a.origin,a.secret,a.s);
  return web;
}
module.exports={browser,login,ui,screen,sign,co,form,field,submit};
