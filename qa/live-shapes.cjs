'use strict';
// This rehearsal serves only the synthetic traffic below. It accepts no target or user trace.
const assert=require('node:assert/strict');
const {createServer}=require('node:http');
const {once}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {lab}=require('./ui-agent.cjs');
const {env,tmp,until}=require('./lab.cjs');
const {transfer}=require('./coop.cjs');
const {co,screen,panel,confirm,apply}=require('./host-ui.cjs');
const hash=b=>createHash('sha256').update(b).digest('hex');
const marker='JIEPAI_DEMO_'+randomUUID().replaceAll('-','');
async function trace(t,browser){
  const site=createServer(async(req,res)=>{
    for await(const _ of req){}
    if(req.url==='/'){
      res.writeHead(200,{'Content-Type':'text/html; charset=UTF-8','Set-Cookie':'demo='+marker+'; HttpOnly; SameSite=Strict'});
      res.end('<!doctype html><title>Independent synthetic HAR example</title>');return;
    }
    res.writeHead(req.method==='POST'?201:200,{'Content-Type':'application/json','X-Example':marker});
    res.end(JSON.stringify({success:true,message:marker,privateField:marker,records:[],amount:req.url.endsWith('n=2')?'two':1}));
  });
  site.listen(0,'127.0.0.1');await once(site,'listening');
  const origin='http://127.0.0.1:'+site.address().port;
  const file=path.join(tmp(t),'synthetic.har');
  try{
    const ctx=await browser.newContext({recordHar:{path:file,mode:'full',content:'embed'}});
    try{
      const page=await ctx.newPage();await page.goto(origin+'/');
      await page.evaluate(async value=>{
        for(const endpoint of ['/v1/tasks','/v1/tasks','/not-approved']){
          const response=await fetch(endpoint+'?label='+value+'&n='+(window.completed?2:1),{method:'POST',
            headers:{'Content-Type':'application/json','X-Example':value},body:JSON.stringify({message:value,privateField:value})});
          const data=await response.json();
          if(data.message!==value)throw Error('invalid demonstration');
          window.completed=true;
        }
        await (await fetch('/v1/tasks')).json();
      },marker);
    }finally{await ctx.close();}
    const har=fs.readFileSync(file);
    assert.ok(har.includes(marker));return {origin,har};
  }finally{site.closeAllConnections();const done=once(site,'close');site.close();await done;}
}
async function run(){
  const [flag,python,folder,out]=process.argv.slice(2);
  assert.equal(flag,'--synthetic-loopback');assert.ok(path.isAbsolute(out)&&!fs.existsSync(out));
  const after=[],t={after:f=>after.push(f)};
  try{
    const options={env:{...env,JIEPAI_RAE_PYTHON:python,JIEPAI_RAE_WHEELS:folder}};
    const {tab,browser,dir}=await lab(t,options);
    const {origin,har}=await trace(t,browser);
    const p=await tab('agent',transfer()),bodies=[];
    p.on('request',r=>{if(r.postData())bodies.push(r.postData());});
    const field=name=>p.locator('#ag-coop [name="'+name+'"]');
    const info=()=>p.evaluate(()=>AgentClient.request('/api-shapes?'+new URLSearchParams(AgentWorkflow.scope())));
    await panel(p,'shapes');await co(p,'probe');
    await p.getByText(/本机探测通过/).waitFor();
    await co(p,'grant');await screen(p,'shapeGrant');
    await field('origin').fill(origin);await field('routes').fill('POST /v1/tasks');
    await field('fields').fill('message, amount, success, records');await confirm(p);
    await screen(p,'shapes');
    await field('har').setInputFiles({name:'demo.har',mimeType:'application/json',buffer:har});
    await apply(p);await screen(p,'shapePreview');
    await p.getByText('符合 2 条',{exact:false}).waitFor();
    assert.equal((await info()).items.length,0);
    await confirm(p);await screen(p,'shapes');
    const result=await info();
    assert.equal(result.config.active,true);
    const data=result.items[0].report;
    assert.equal(data.observations.length,1);
    const obs=data.observations[0];
    assert.equal(obs.path,'/v1/tasks');assert.equal(obs.verb,'POST');assert.equal(obs.status,201);assert.equal(obs.count,2);
    assert.equal(obs.request[0].type,'string');
    assert.deepEqual(obs.response.find(x=>x.name==='amount').type.split('|').sort(),['integer','string']);
    assert.equal(obs.response.find(x=>x.name==='records').type,'array');
    const last=bodies.map(b=>JSON.parse(b)).find(x=>x.requestId&&x.rows);
    assert.ok(last&&last.rows.length===2);
    const replay=await p.evaluate(body=>AgentClient.request('/api-shapes/analyze',body),last);
    assert.equal(replay.replayed,true);
    await co(p,'revoke');await screen(p,'shapeRevoke');await confirm(p);
    await until(p,()=>!!document.querySelector('#ag-coop[data-screen=shapes]'));
    const end=await info();assert.ok(!end.config.active&&end.items.length===1);
    assert.equal(await p.evaluate(async body=>{try{await AgentClient.request('/api-shapes/analyze',body);return false;}catch(e){return e.message.includes('授权');}},last),true);
    const text=JSON.stringify([bodies,result,end,await p.evaluate(()=>Object.entries(localStorage))]);
    assert.ok(!text.includes(marker)&&!text.includes('privateField')&&!text.includes('not-approved'));
    for(const f of fs.readdirSync(dir,{recursive:true}).map(x=>path.join(dir,x)).filter(x=>fs.statSync(x).isFile())){
      const bytes=fs.readFileSync(f);
      assert.ok(!bytes.includes(marker)&&!bytes.includes('privateField'));
    }
    const digests=fs.readdirSync(folder).filter(f=>f.endsWith('.whl')).map(f=>({file:f,sha256:hash(fs.readFileSync(path.join(folder,f)))}));
    const evidence={at:new Date().toISOString(),selfHosted:true,externalTarget:false,siteClosedBeforeImport:true,
      realHar:true,rawCount:JSON.parse(har).log.entries.length,synthetic:true,rawMarkerInHar:true,rawMarkerInPostsOrData:false,
      build:browser.version(),replayedOnce:true,revokedBlocked:true,model:false,toolPackets:last.rows,digests,data};
    fs.writeFileSync(out,JSON.stringify(evidence,null,2),{flag:'wx'});console.log(JSON.stringify(evidence));
  }finally{for(const f of after.reverse())await f();}
}
run().catch(e=>{console.error(e.message.replaceAll(marker,'[filtered]').slice(0,360));process.exitCode=1;});
