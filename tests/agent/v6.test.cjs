'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {randomUUID}=require('node:crypto');
const {tmp,start,env,clean}=require('../../qa/lab.cjs');
const {setup,wait}=require('../../qa/cli-workflow.cjs');
const {file,codeText}=require('../../qa/real-lab.cjs');
const {build,connect,transfer}=require('../../qa/coop.cjs');
const {notebook,exampleSkill,sample}=require('../../qa/knowledge.cjs');
const {migrations,openDatabase,restore,verifyBackup}=require('../../agent/database.cjs');

async function books(t){
  const a=await build(t);await a.sync();
  const w=transfer();w.selected=w.projects[0].id='another';
  const b=await connect(a,w,{...a.s,projectId:w.selected});await b.sync();
  return {a,b,l:notebook(a),r:notebook(b)};
}
test('V6-01 · 同名项目与相同任务号的检索隔离，中文短词、引号、换代和不同用户',async t=>{
  const {a,b,l,r}=await books(t);
  const one=await l.draft(),two=await r.draft({content:'二号项目复用不同协议'});
  await l.approve(one);await r.approve(two);
  for(const q of ['上传编号','编号','传']){
    const result=await l.get('/knowledge',{q});assert.equal(result.total,1);
    assert.equal(result.search,q.length>=3?'fts5':'literal');
    assert.equal(result.items[0].id,one.id);
  }
  assert.equal((await r.get('/knowledge',{q:'上传编号'})).total,0);
  assert.equal((await l.get('/knowledge',{q:'" OR *"'})).total,0);
  assert.equal((await r.preview()).manifest[0].id,two.id);
  assert.equal((await l.preview()).manifest[0].id,one.id);
  await r.read(one,null,404);
  const foreign='?'+new URLSearchParams({...b.s,generation:randomUUID()});
  assert.equal((await a.call('/knowledge'+foreign)).total,0);
  assert.equal((await a.call('/knowledge'+a.query,undefined,200,{headers:{'x-jiepai-owner':randomUUID()}})).total,0);
  await r.get('/knowledge',{},403,await a.seat('echo'));
});
test('V6-01 · 全局记忆须经用户脱敏确认，后续未批准版本、目录绑定和审计细节不跨项目',async t=>{
  const {a,b,l,r}=await books(t);
  const secretary=await a.seat('echo');
  await l.draft({}, {layer:'global'},secretary,403);
  await l.draft({directory:'src'},{layer:'global'},null,400);
  const g=await l.draft({category:'issue',content:'批准的跨项目约定'},{layer:'global'});
  await l.approve(g,null,400);
  assert.equal((await r.get('/knowledge')).total,0);
  const published=await l.change(g,'approve',{confirmGlobal:true});
  const old=await r.plan();b.advance(500);b.advance(3000);
  assert.equal(old.dispatchContext.memory.manifest[0].id,g.id);
  const draft=await l.update(published,{category:'issue',content:'这个修订不公开'});
  assert.equal((await r.get('/knowledge',{q:'不公开'})).total,0);
  const info=await r.read(g);assert.equal(info.head,1);assert.equal(info.editable,false);
  assert.deepEqual(info.events,[]);assert.deepEqual(info.history,[]);
  await r.read(g,null,404,2);await r.change(draft,'disable',{},404);
  const result=await l.change(draft,'approve',{confirmGlobal:true});
  assert.ok(result.other>=1);
  assert.equal((await b.run(old.id)).decision,'needs_recheck');
  await l.change(result,'disable');
  assert.equal((await r.get('/knowledge')).total,0);
});
test('V6-01 · 个人记忆仅限本人及用户。共用会话不加载，任务与目录、职责范围严格生效',async t=>{
  const {a,l,r}=await books(t),writer=await a.seat('gamma'),other=await a.seat('echo');
  const privateDoc=await l.draft({category:'issue',content:'个人未公开条目'},{layer:'personal',member:'gamma'},writer);
  await l.draft({category:'issue'},{layer:'personal',member:'gamma'},other,403);
  await l.read(privateDoc,other,404);await l.approve(privateDoc,writer);
  assert.equal((await l.get('/knowledge',{},200,other)).total,0);
  assert.equal((await r.get('/knowledge')).total,0);
  assert.equal((await l.preview()).manifest.length,0);
  await l.configure({include:[{id:privateDoc.id,revision:1}]});
  assert.equal((await l.preview()).manifest.length,1);
  assert.doesNotMatch(JSON.stringify(await l.preview({member:'echo'})),/个人未公开条目/);
  const d=await l.draft({tasks:['b'],roles:['engineer'],directory:'src/http'},{layer:'task'});await l.approve(d);
  await l.draft({tasks:['srv','doc']},{layer:'task'},null,400);
  assert.equal((await l.preview({files:['src/http2/a.c']})).manifest.length,1);
  assert.equal((await l.preview({files:['src/http/a.c']})).manifest.length,2);
  assert.equal((await l.preview({member:'echo',files:['src/http/a.c']})).manifest.length,0);
  assert.equal((await l.preview({task:'doc',files:['src/http/a.c']})).manifest.length,0);
});
test('V6-02 · 秘书保留草案，成员按权限看已生效的旧版。目标由用户确认，审批、并发编辑和回退留痕',async t=>{
  const {a,l}=await books(t),lead=await a.seat('alpha'),writer=await a.seat('gamma'),secretary=await a.seat('echo');
  const goal=await l.draft({category:'charter'}, {},secretary);
  await l.approve(goal,lead,403);await l.approve(goal);
  const k=await l.draft({category:'standard'},{layer:'shared'},secretary);
  await l.approve(k,secretary,403);await l.read(k,writer,404);
  const ok=await l.approve(k,lead);
  const changes={category:'standard',content:'第二版尚未批准'};
  const pending=await l.update(ok,changes,secretary);
  await l.update(ok,changes,secretary,409);
  assert.equal((await l.read(k,writer)).revision,1);
  assert.equal((await l.get('/knowledge',{q:'尚未批准'},200,writer)).total,0);
  assert.equal((await l.read(k,lead)).active,1);
  const active=await l.approve(pending,lead);
  const restored=await l.post('/knowledge/restore',{id:k.id,revision:1,expected:active.epoch},200,secretary);
  assert.equal(restored.revision,3);assert.equal(restored.active,2);
  const head=await l.read(k);assert.equal(head.history.length,3);
  assert.equal(head.digest,head.history[2].digest);assert.notEqual(head.digest,head.history[1].digest);
  assert.equal(head.events[0].detail.from,1);
  await l.approve(restored,lead);
  assert.equal((await l.read(k,writer)).revision,3);
});
test('V6-02 · AGENTS.md 双向对比、双更拦截、拒绝陈旧确认、手工合并和写后原文复核',async t=>{
  const {l}=await books(t);
  const doc={content:'原文',directory:'lib',category:'standard'};
  let k=await l.approve(await l.draft(doc));
  const sync=(direction,file='原文',proof,merged,status=200)=>l.post('/knowledge/sync',{id:k.id,directory:'lib',expected:k.epoch,file,direction,proof,merged},status);
  let state=await sync('compare');
  await sync('verify','原文',state.proof);
  k=await l.update(k,{...doc,content:'知识更新'});
  state=await sync('compare','文件更新');assert.equal(state.conflict,true);assert.equal(state.previous,'原文');
  assert.equal((await sync('import','文件更新',state.proof,null,409)).error,'BOTH_CHANGED');
  await sync('export','文件更新',state.proof,null,409);
  await sync('merge','又有变化',state.proof,'合并',409);
  const merged=await sync('merge','文件更新',state.proof,'文件更新及知识更新');
  assert.equal(merged.active,1);assert.equal(merged.revision,3);
  k=await l.read(k);
  state=await sync('compare','文件更新');
  await sync('export','文件更新',state.proof,null,400);
  k=await l.approve(k);
  state=await sync('compare','文件更新');
  const out=await sync('export','文件更新',state.proof);
  assert.equal(out.content,'文件更新及知识更新');
  await sync('verify','文件更新',state.proof,null,400);
  state=await sync('compare',out.content);await sync('verify',out.content,state.proof);
  assert.equal((await l.read(k)).sync.revision,3);
  state=await sync('compare','新规范');
  await sync('import','新规范',state.proof);
  assert.equal((await l.read(k)).active,3);
  assert.equal((await l.read(k)).content,'新规范');
});
test('V6-02 · 拒绝越界目录、敏感内容、未登记任务及类型切换',async t=>{
  const {l}=await books(t);
  for(const directory of ['../app','web/.env','C:/Users','/tmp','lib\\src','private'])await l.draft({directory},{},null,403);
  await l.draft({content:'password='+randomUUID()},{},null,422);
  await l.draft({content:'C:\\Users\\placeholder\\private.md'},{},null,422);
  await l.draft({tasks:['gone']},{},null,400);
  const k=await l.draft();await l.update(k,{category:'skill'},{},400);
});
test('V6-03 · 部分任务变更公共规范，受影响分支和下游待复核，另一分支可验收',async t=>{
  const {a,l}=await books(t);
  const k=await l.approve(await l.draft({tasks:['b']}));
  const client=await l.plan(),server=await l.plan('beta','srv');a.advance(500);a.advance(3500);
  await a.order('join');await a.pulse();
  const copy=await l.update(k,{tasks:['b'],content:'重传现在需要独立签名'});
  assert.equal((await a.run(client.id)).decision,'pending');
  const change=await l.approve(copy);
  assert.deepEqual(change.affected.sort(),['b','join']);
  const old=await a.run(client.id);assert.equal(old.decision,'needs_recheck');
  assert.equal((await a.get('join')).state,'decision');
  await a.call('/runs/'+client.id+'/reviews',{version:old.version,decision:'progress'},409);
  assert.equal((await a.run(server.id)).decision,'pending');
  await a.review('srv','complete','applied',server.id);
  assert.equal((await a.run(server.id)).application.status,'applied');
});
test('V6-03 · 手选、超长阻断、可选材料整条省略和已固定版本被撤回',async t=>{
  const {l}=await books(t);
  const d=await l.approve(await l.draft({content:'约定'.repeat(600)}));
  const extra=await l.approve(await l.draft({category:'release',content:'说明'.repeat(500)}));
  await l.configure({limit:256});
  const preview=await l.preview();assert.equal(preview.blocks.length,1);
  assert.equal(preview.omitted.length,2);assert.equal(preview.manifest.length,0);
  await l.plan('gamma','b',409);
  await l.configure({mode:'manual',include:[{id:d.id,revision:1}]},1);
  await l.configure({mode:'manual'},1,409);
  const r=await l.plan(),data=r.dispatchContext.memory;
  assert.equal(data.manifest[0].id,d.id);assert.equal(data.omitted[0].id,extra.id);
  await l.change(d,'disable');
  assert.ok((await l.preview()).blocks.some(x=>x.includes('固定版本')));
});
test('V6-03 · 失败实验保留参数基线，旧重试理由不能自动同意新一版',async t=>{
  const {l}=await books(t);
  const doc={tasks:['b'],category:'experiment',experiment:{parameters:'块长 8',baseline:'b17',outcome:'超时',failed:true}};
  let k=await l.approve(await l.draft(doc));
  const view=await l.preview();assert.equal(view.warnings[0].baseline,'b17');assert.equal(view.blocks.length,1);
  assert.equal((await l.preview({task:'doc'})).warnings.length,0);
  await l.plan('gamma','b',409);
  await l.configure({reason:'改为四个分片'});
  assert.equal((await l.preview()).material.retry,'改为四个分片');
  k=await l.update(k,{...doc,content:'另一个失败实验'});await l.approve(k);
  await l.plan('gamma','b',409);
});


test('V6-04 · 自动检查点与人工备注可重开，在新会话核对原始委派、版本及遗留事项',async t=>{
  const {a,l,r}=await books(t),first=await l.plan();
  a.advance(500);
  await a.call('/runs/'+first.id+'/actions',{action:'pause'});
  const {items}=await l.get('/handover',{task:'b'});
  assert.deepEqual(items.map(x=>x.kind),['paused','queued']);
  assert.equal((await l.checkpoint(items[0].id)).verified,false);
  await a.call('/runs/'+first.id+'/actions',{action:'resume'});
  a.advance(500);a.advance(5000);
  const completed=await a.run(first.id);assert.equal(completed.status,'succeeded');
  await a.review('b','reject','none',first.id);
  const cp=await l.post('/handover',{runId:first.id,kind:'model',done:'提交第一版',todo:'重写幂等键',next:'先复现超时',failed:'分块过大'});
  const point=await l.get('/handover',{id:cp.id});
  assert.equal(point.payload.artifact,completed.artifact.digest);
  assert.equal(point.payload.notes.next,'先复现超时');assert.equal(point.payload.simulated,true);
  await r.checkpoint(cp.id,404);
  const verified=await l.checkpoint(cp.id);assert.ok(verified.verified);
  assert.equal(verified.files,'no-files');assert.equal(verified.notes.todo,'重写幂等键');
  await l.configure({checkpoint:{id:cp.id,digest:'mismatch'}},0,409);
  await l.configure({checkpoint:{id:cp.id,digest:cp.digest}});
  const retry=await l.plan('beta');assert.equal(retry.dispatchContext.memory.material.handover.notes.next,'先复现超时');
  assert.equal((await l.checkpoint(cp.id)).verified,false);
});
test('V6-04 · 有实际副本时分别核验源文件和交付，缺失、修改与撤权均明确阻塞',async t=>{
  const app=await setup(t,'success','opencode'),l=notebook(app);
  const k=await l.draft({content:'保持传输协议 R7',directory:'src'});
  await l.approve(k);
  const {view,body}=await app.prepare();
  assert.match(view.input,/保持传输协议 R7/);
  const r=await wait(app.call,(await app.call('/runs',body)).id);
  assert.equal(r.status,'succeeded');assert.equal(r.dispatchContext.memory.manifest[0].id,k.id);
  const cp=(await l.get('/handover',{task:'b'})).items[0];
  const check=await l.checkpoint(cp.id);
  assert.equal(check.files,'source-and-copy');assert.equal(check.verified,true,check.issues.join());assert.deepEqual(check.changes,[file]);
  const origin=path.join(app.root,file),copy=path.join(app.dir,r.local.workspace,file);
  fs.appendFileSync(origin,'// changed');
  assert.match((await l.checkpoint(cp.id)).issues.join(),/源文件/);
  fs.writeFileSync(origin,codeText);
  const saved=fs.readFileSync(copy);
  fs.writeFileSync(copy,'copy damaged');
  assert.match((await l.checkpoint(cp.id)).issues.join(),/副本/);
  fs.writeFileSync(copy,saved);
  assert.equal((await l.checkpoint(cp.id)).verified,true);
  await app.call('/execution/revoke',app.s);
  assert.match((await l.checkpoint(cp.id)).issues.join(),/授权/);
});
test('V6-04 · 重启后可按原身份读取交接，新绑定旧交接失效，历史明细保持原样',async t=>{
  const a=await build(t);await a.sync();const l=notebook(a);
  await l.plan();a.advance(500);a.advance(3500);
  const cp=(await l.get('/handover')).items[0];
  const old=(await l.get('/handover',{id:cp.id})).payload;
  const port=a.server.address().port;await a.stop();
  const reopened=await start({dir:a.dir,env,manualClock:true},port);
  try{
    const app=await connect({...reopened,call:(url,body,status)=>reopened.call(url,body,status,{headers:{'x-jiepai-owner':a.owner}})},a.w,a.s);
    const next=notebook(app);
    assert.deepEqual((await next.get('/handover',{id:cp.id})).payload,old);
    assert.equal((await next.checkpoint(cp.id)).verified,true);
    await app.freeze('b','全新的目标');
    assert.equal((await next.checkpoint(cp.id)).verified,false);
    assert.equal((await next.get('/handover',{id:cp.id})).payload.goal,'断线恢复');
  }finally{await reopened.stop();}
});
test('V6-05 · 技能的试运行、总设计师独立签署、启用、版本更新和撤回必须按序进行',async t=>{
  const {a,l,r}=await books(t);
  const writer=await a.seat('gamma'),lead=await a.seat('alpha');
  let k=await l.draft(exampleSkill,{},writer);
  assert.equal((await l.preview()).manifest.length,0);
  await l.approve(k,null,409);await l.change(k,'endorse',{},409,lead);
  const test=await l.change(k,'test',{sample},200,writer);
  assert.equal(test.passed,true);assert.equal(test.evidence.network,false);
  assert.equal(test.result,'审查 样例 A，只列出证据，内容 版本 2');
  await l.change(k,'endorse',{},403,writer);
  await l.change(k,'endorse',{},403);
  k=await l.change(k,'endorse',{},200,lead);
  assert.equal((await l.preview()).manifest.length,0);
  k=await l.approve(k,lead);
  assert.match((await l.preview()).material.documents[0].content,/审查 客户端/);
  assert.equal((await r.preview()).manifest.length,0);
  k=await l.update(k,{...exampleSkill,content:'第二版 {{input}}'},writer);
  await l.approve(k,lead,409);
  assert.equal((await l.preview()).manifest[0].revision,1);
  await l.change(k,'disable');assert.equal((await l.preview()).manifest.length,0);
});
test('V6-05 · 全局技能需要限定许可的受限试验、总设计师审核和用户独立同意',async t=>{
  const {a,l,r}=await books(t);
  const lead=await a.seat('alpha');
  let k=await l.draft(exampleSkill,{layer:'global'});
  await l.change(k,'test',{sample});k=await l.change(k,'endorse',{},200,lead);
  await l.approve(k,null,400);await l.change(k,'approve',{confirmGlobal:true},403,lead);
  assert.equal((await r.preview()).manifest.length,0);
  k=await l.change(k,'approve',{confirmGlobal:true});
  assert.equal((await r.preview()).manifest[0].id,k.id);
  assert.equal((await l.read(k)).events[0].detail.global,true);
  await l.change(k,'disable');assert.equal((await r.preview()).manifest.length,0);
});
test('V6-05 · 禁止脚本、未知变量、扩权和未知许可。最新测试不合格则先前签署失效',async t=>{
  const {a,l}=await books(t),lead=await a.seat('alpha');
  for(const doc of [{content:'{{file}}'},{content:'<script>unsafe</script>'},{skill:{...exampleSkill.skill,rights:['text','shell']}},
    {skill:{...exampleSkill.skill,license:'未知'}}]){
    const k=await l.draft({...exampleSkill,...doc});
    const result=await l.change(k,'test',{sample});assert.equal(result.passed,false);
    assert.ok(result.issues.length);await l.change(k,'endorse',{},409,lead);
  }
  let k=await l.draft(exampleSkill);
  await l.change(k,'test',{sample});k=await l.change(k,'endorse',{},200,lead);
  await l.change(k,'test',{sample:{...sample,expected:'does not occur'}});
  await l.approve(k,null,409);
});
test('V6-03 · 真实调用链使用预览的确切版本，审批后过期的启动确认不进入执行器',async t=>{
  const app=await setup(t),l=notebook(app);
  const prior=await app.prepare(),k=await l.draft({content:'协议草案'});await l.approve(k);
  assert.equal((await app.call('/runs',prior.body,409)).error,'BASE_CHANGED');
  const ready=await app.prepare();
  assert.match(ready.view.input,/协议草案/);assert.equal(ready.view.plan.memory.manifest[0].revision,1);
  const r=await app.call('/runs',ready.body);
  assert.equal(r.dispatchContext.memory.digest,ready.view.plan.memory.digest);
  assert.equal((await wait(app.call,r.id)).status,'succeeded');
});
test('V6-06 · V5 升级保全原备份，检索与审计在独立恢复后有效',async t=>{
  const dir=tmp(t),restoreTo=path.join(tmp(t),'new'),list=migrations.slice(0,5);
  const old=openDatabase({dir,list});old.close();
  const next=openDatabase({dir});
  assert.equal(verifyBackup(next.preMigration.file),5);
  next.close();
  const app=await start({dir,env,manualClock:true});
  try{
    const a=await connect(app,transfer());await a.sync();const l=notebook(a);
    const first=await l.approve(await l.draft());
    assert.ok((await l.get('/knowledge',{q:'上传编号'})).total);
    const id=first.id;
    await app.stop();
    const db=openDatabase({dir});
    try{
      assert.throws(()=>db.db.exec("UPDATE documents SET content='bad'"),/IMMUTABLE/);
      assert.throws(()=>db.db.exec("DELETE FROM knowledge_log"),/IMMUTABLE/);
      const backup=db.backup();
      assert.equal(verifyBackup(backup.file),migrations.length);
      restore(backup.file,restoreTo);
      const copy=openDatabase({dir:restoreTo});
      try{
        assert.equal(copy.db.prepare("SELECT d.id FROM documents d JOIN document_search f ON f.rowid=d.seq WHERE document_search MATCH '上传编号'").get().id,id);
        assert.equal(copy.db.prepare('SELECT count(*) n FROM knowledge_log').get().n,2);
      }finally{copy.close();}
    }finally{db.close();}
  }finally{await app.stop();}
});


test('V6-05 · 更换总设计师后旧签署与席位失效，新签署仍必须具备协调权限',async t=>{
  const a=await build(t),l=notebook(a),{trio}=require('../../qa/team.cjs');
  const {config,lead,tester}=trio();
  await a.call('/teams',{...a.s,action:'save',config,expectedRevision:0});
  const old=await a.seat(lead.id);let k=await l.draft(exampleSkill);
  await l.change(k,'test',{sample});k=await l.change(k,'endorse',{},200,old);
  await a.call('/teams',{...a.s,action:'transfer',member:tester.id,expectedRevision:1});
  await l.approve(k,null,409);
  await l.change(k,'endorse',{},401,old);
  await l.change(k,'endorse',{},403,await a.seat(lead.id));
  const current=await a.seat(tester.id);
  k=await l.change(k,'endorse',{},200,current);await l.approve(k,current);
  assert.equal((await l.read(k)).active,1);
});
test('V6-03 · 项目手工装配开关保全已指定材料，优先于任务自动装配设置',async t=>{
  const {l}=await books(t);
  const d=await l.approve(await l.draft());
  const e=await l.approve(await l.draft({category:'issue'}));
  await l.configure({include:[{id:d.id,revision:1}]});
  assert.equal((await l.preview()).manifest.length,2);
  await l.configure({mode:'manual'},0,200,'');
  const selected=await l.preview();
  assert.equal(selected.mode,'manual');assert.deepEqual(selected.manifest.map(x=>x.id),[d.id]);
  assert.equal(selected.omitted[0].id,e.id);
  await l.configure({mode:'auto'},1,200,'');
  assert.equal((await l.preview()).manifest.length,2);
});
test('V6-03 · 个人记忆可随指定成员委派但不能进入其群聊的模型上下文',async t=>{
  const app=await setup(t,'success','opencode'),l=notebook(app);
  const {s,call,writer:member}=app;
  const k=await l.approve(await l.draft({category:'issue',content:'不可用于讨论的私有内容'},{layer:'personal',member:member.id}));
  await l.configure({include:[{id:k.id,revision:1}]},0,200,'');
  const p=await call('/messages',{...s,id:randomUUID(),channel:'team',text:'简短汇报',mentions:[member.id],taskId:'',impact:false});
  const check=await app.probe();
  const current=await call('/calls/preview',{...s,channel:'team',messageId:p.id,member:member.id,model:app.model.id,resource:app.resource.id,teamRevision:1,checkId:check.id});
  assert.doesNotMatch(JSON.stringify(current),/不可用于讨论的私有内容/);
  assert.ok(!current.plan.manifest.some(row=>row.document===k.id));
});
test('V6-01 · 中文引号和已发布旧正文在草稿覆盖后仍可定位，搜索指向匹配版',async t=>{
  const {l}=await books(t);
  const k=await l.approve(await l.draft({content:'使用 "协议 A" 的规则测试'}));
  await l.update(k,{content:'改用 B'});
  const results=await l.get('/knowledge',{q:'"协议 A"'});
  assert.equal(results.total,1);assert.equal(results.items[0].revision,1);
  assert.equal((await l.read(k,null,200,1)).head,2);
});
