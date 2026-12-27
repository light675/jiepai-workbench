'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {storeFixture}=require('../../qa/lab.cjs'),{demo,spec}=require('../../qa/cycles.cjs');
const {client}=require('../../qa/hosting.cjs'),{transfer,build}=require('../../qa/coop.cjs');
const {lab}=require('../../qa/ui-agent.cjs'),{panel,screen,co,active,confirm}=require('../../qa/host-ui.cjs');
const {hash}=require('../../agent/database.cjs'),{scope}=require('../../agent/records.cjs');
const M=require('../../agent/capacity.cjs'),E=require('../../agent/evaluation.cjs');
const {quotaId}=require('../../agent/resource-policy.cjs');
function fixture(t){
  const store=storeFixture(t),actor={source:'http://127.0.0.1:18010',owner:hash('anonymous')},db=store.db;
  const key=scope(actor,{instance:randomUUID(),generation:randomUUID(),projectId:'demo'});
  const add=(model,extra,status,options,ms)=>{
    const job={id:randomUUID(),node:'node-private',model,role:'engineer',member:'gamma',quota:quotaId(actor,{provider:'provider',alias:model}),
      seconds:20,kind:'execution',terms:'free',difficulty:'B',...extra};
    return store.write(()=>{
      M.reserve({actor,store},key,job,ms);
      if(status)M.finish(db,job.id,status,options,ms+1300);
      return job;
    });
  };
  return {store,db,key,actor,add};
}
test('V10-05 · 时间、模型、职责、项目、节点和任务过滤，未知费用和缺样本不按零处理',t=>{
  const {db,actor,key,add}=fixture(t),now=Date.now();
  const model='=PRIVATE-MODEL-BETA';
  add(model,{terms:'paid',cents:4},'failed',{outcome:'TIMEOUT'},now);
  add(model,{terms:'paid',cents:5},'succeeded',{cents:3,usage:{input:100,output:5}},now+5000);
  add('unknown-node',{kind:'meeting',meeting:'topic-A'},'failed',{outcome:'do not share private output'},now+6000);
  add('another',{kind:'audit',difficulty:'S'},'failed',{outcome:'QUOTA'},now+9000);
  add('pending',{},null,null,now+12000);
  const time={from:String(now),to:String(now+13000)};
  const query={...time,format:'json',group:'model'};
  const stats=M.stats(db,actor,key,query);
  const b=stats.items.find(x=>x.name===model);
  assert.equal(b.rate,0.5);assert.equal(b.firstRate,null);
  assert.equal(b.cents,null);assert.equal(b.knownCents,3);assert.equal(b.unknownCents,1);
  assert.equal(b.tokens,null);assert.equal(b.knownTokens,105);assert.equal(b.failed,1);assert.equal(b.faults.timeout,1);
  assert.equal(b.averageMs,1300);
  assert.equal(stats.items.find(r=>r.name==='pending').rate,null);
  assert.equal(stats.items.find(r=>r.name==='unknown-node').faults.other,1);
  for(const [group,n] of [['role',1],['node',1],['scope',1],['kind',3],['difficulty',2]]){
    const v=M.stats(db,actor,key,{...query,group});assert.equal(v.items.length,n);
  }
  assert.equal(M.stats(db,actor,key,{...query,kind:'audit',difficulty:'S'}).items[0].faults.quota,1);
  assert.equal(M.stats(db,actor,key,{...query,to:String(now+5000)}).items[0].samples,1);
  assert.equal(M.stats(db,actor,key,{...query,origin:'simulated'}).items.length,0);
  assert.equal(M.stats(db,{...actor,owner:hash('another')},key,{...query,all:'1'}).items.length,0);
  const json=E.build(db,actor,key,query),csv=E.build(db,actor,key,{...query,format:'csv'});
  assert.doesNotMatch(csv.text+json.text,/PRIVATE|node-private|topic-A|gamma|private output|=|http/i);
  assert.ok(json.local.some(x=>x.name===model));assert.ok(!csv.text.includes(key));
  assert.equal(JSON.parse(json.text).find(x=>x.samples===2).cents,null);
  const [head,...rows]=csv.text.trim().split('\r\n').map(x=>x.split(','));
  assert.ok(rows.every(r=>r.length===head.length));assert.equal(rows[0][head.indexOf('cents')],'');
  assert.equal(csv.digest,hash(csv.text));assert.equal(rows.length,4);
});
test('V10-05 · 进度与验收分开，独立审查用量不重算一次签收，导出变化要重新预览',async t=>{
  const a=client(await build(t));
  await a.sync();
  for(const [task,choice] of [['b','progress'],['srv','complete'],['doc','reject']]){
    const b=await a.freeze(task);
    const run=await a.call('/runs',{bindingId:b.bindingId,expectedRevision:b.revision,executor:'mock',member:'gamma',
      scenario:'success',mode:'project',requestId:randomUUID()});
    a.advance(500);a.advance(2600);await a.review(task,choice,'applied',run.id);
  }
  const query={to:String(Date.now()+3600000),group:'model',format:'json'};
  const info=await a.get('/capacity/export-preview',query),b=JSON.parse(info.text)[0];
  assert.equal(b.samples,3);assert.equal(b.progressOnly,1);assert.equal(b.completed,1);
  assert.equal(b.rejected,1);assert.equal(b.firstReview,2);assert.equal(b.firstRate,0.5);
  const req={query:info.query,proof:info.proof,confirmed:true};
  await a.post('/capacity/export',{...req,confirmed:false},400);
  await a.post('/capacity/export',{...req,query:{...req.query,all:'1'}},409);
  await a.post('/capacity/export',req,403,await a.seat('alpha'));
  const result=await a.post('/capacity/export',req);assert.equal(result.digest,info.digest);assert.equal(result.text,info.text);
  assert.deepEqual(Object.keys(result).sort(),['digest','format','rows','text']);
  await a.stop();
  const store=require('../../agent/database.cjs').openDatabase({dir:a.dir});
  try{
    const {db}=store;
    const base=db.prepare('SELECT * FROM capacity_holds ORDER BY rowid DESC LIMIT 1').get(),actor={source:a.origin,owner:base.owner};
    const id=randomUUID();
    store.write(()=>{
      M.reserve({store,actor},base.scope,{id,work:base.work,node:'demo',model:base.model,role:'auditor',member:'sigma',
        quota:base.quota,seconds:15,kind:'audit',simulated:true,terms:'simulation'});
      M.finish(db,id,'succeeded');
    });
    const after=M.stats(db,actor,base.scope,info.query).items[0];
    assert.equal(after.samples,4);assert.equal(after.firstReview,2);
    assert.throws(()=>E.exportFile({store,actor,body:{...a.s,...req}},base.scope),e=>e.code==='EVALUATION_CHANGED');
  }finally{store.close();}
});
test('V10-05 · 两阶段托管的验收与模拟样本分开，首验率可复核',async t=>{
  const a=await demo(t);await a.start(spec('project'));const c=await a.pump(24);
  assert.equal(c.status,'final');
  const f=await a.get('/capacity/export-preview',{format:'json',group:'scope',to:Date.now()+3600000});
  const data=JSON.parse(f.text);assert.equal(data.length,1);
  assert.equal(data[0].source,'simulation');assert.equal(data[0].firstRate,1);
  assert.equal(data[0].completed,4);assert.equal(data[0].samples,4);
  assert.doesNotMatch(f.text,/ZTransfer|断线|gamma|server|127\.0/);
});
test('V10-05 · Edge 按来源筛选，CSV 与 JSON 预览下载完全相同，不产生外部连接',async t=>{
  const app=await lab(t,{manualClock:true}),p=await app.tab('agent',transfer()),outside=[];
  p.on('request',r=>{if(!r.url().startsWith(app.origin)&&/^https?:/.test(r.url()))outside.push(r.url());});
  await active(p);await panel(p,'capacity');await co(p,'stats');await screen(p,'capStats');
  await p.locator('#ag-coop [name=origin]').selectOption('simulated');
  await co(p,'exportStats');await screen(p,'capExport');
  for(const format of ['csv','json']){
    const content=await p.locator('#ag-coop details[open] pre').last().textContent();
    const [file]=await Promise.all([p.waitForEvent('download'),confirm(p)]);
    assert.ok(file.suggestedFilename().endsWith('.'+format));
    const text=require('node:fs').readFileSync(await file.path(),'utf8');
    assert.equal(text.replace(/\r\n/g,'\n'),content);
    if(format==='csv'){await co(p,'format');await p.locator('#ag-coop [type=submit]').filter({hasText:'JSON'}).waitFor();}
  }
  assert.deepEqual(outside,[]);
});
