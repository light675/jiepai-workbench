'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const {service,tmp,start,env}=require('../../qa/lab.cjs');
const {build,git,jury,fixture,attach,makeCode,codeName,drawing,asset,deliveries}=require('../../qa/engineering.cjs');
const {openDatabase,migrations,hash,verifyBackup}=require('../../agent/database.cjs');
async function sealed(a,n=3,task='b'){
  let row=await a.begin(a.bound,task);
  if(a.source.code.length)row=await a.edit(row,makeCode(n));
  if(a.source.assets.length)row=await a.edit(row,drawing(n),asset);
  return a.seal(row);
}
test('V7-01 · 新工程先只读预览，未经确认不建目录也不初始化 Git，绑定后仍须有效授权',async t=>{
  const f=fixture(t,{create:true}),app=await service(t,{env:f.env,manualClock:true}),a=await attach(app,f);
  await a.preview('main',403);await a.activate('wrong',403);await a.activate();
  const view=await a.preview();
  assert.equal(view.create,true);assert.equal(fs.existsSync(f.root),false);
  await a.bind(view,{init:false},400);
  assert.equal(fs.existsSync(f.root),false);
  const bound=await a.bind(view);assert.equal(bound.primary,true);
  assert.equal(git(f.root,'branch','--show-current'),'main');
  assert.equal(git(f.root,'status','--porcelain'),'');
  await a.post('/sources/revoke',{});await a.preview('main',403);await a.activate(f.pin,403);
  assert.equal((await a.get('/sources')).items.length,1);
});
test('V7-01 · 多来源切换、绑定一次性凭单与作用域，阻断目录注入和越权席位',async t=>{
  const other=path.join(tmp(t),'source');fs.mkdirSync(other);
  const a=await build(t,{kind:'snapshot',more:[{key:'other',label:'其他',root:other,kind:'snapshot',assets:['report.md'],code:[],allow:['propose']}]});
  const b=await a.bind(await a.preview('other'));
  await a.post('/sources/primary',{id:b.id});assert.equal((await a.get('/sources')).items[0].id,b.id);
  await a.post('/sources/preview',{key:'other',root:'outside'},400);
  await a.get('/sources',{},403,await a.seat('alpha'));
  await a.call('/sources/activate',{...a.s,projectId:'new',code:a.pin},403);
  const files=await a.call('/sources'+a.query,undefined,200,{headers:{'x-jiepai-owner':randomUUID()}});
  assert.equal(files.authorized,false);assert.equal(files.items.length,0);
});
test('V7-01 · 工程清单拒绝凭据、链接、脚本、穿越和工作台本身，原件保持原样',async t=>{
  const f=fixture(t);
  const {issue}=require('../../agent/engineering-permit.cjs');
  for(const code of ['../file','src/.env','AGENTS.md','auth.json','secrets.env','tool.cmd','C:/bad.js','link/../file','aux.dll']){
    assert.throws(()=>issue({git:f.permit.git,sources:[{...f.source,code:[code]}]}));
  }
  assert.throws(()=>issue({git:f.permit.git,sources:[{...f.source,root:path.resolve(__dirname,'../..')}]}));
  const p=path.join(f.root,codeName),other=path.join(f.base,'linked');
  const app=await service(t,{env:f.env,manualClock:true}),a=await attach(app,f);await a.activate();
  fs.linkSync(p,other);await a.preview('main',403);fs.unlinkSync(other);
  fs.writeFileSync(p,'password='+randomUUID());
  await a.preview('main',422);assert.ok(fs.readFileSync(p,'utf8').startsWith('password='));
});
test('V7-02 · 并发争用仅一方占用，同一请求可重放，不改原资料，撤回后可重新委派',async t=>{
  const a=await build(t,{kind:'snapshot'}),spec=await a.proposal(a.bound.id);
  const [one,two]=await Promise.all([a.post('/changes',spec),a.post('/changes',spec)]);
  assert.equal(one.id,two.id);
  const blocked=await a.begin(a.bound,'srv',{},409);assert.equal(blocked.error,'ENGINE_BUSY');
  const s=await a.edit(one,drawing(2),asset);
  await a.edit(one,drawing(3),asset,409);
  await a.edit(s,'bad','outside.md',400);
  await a.edit(s,'bad','../file',400);
  assert.deepEqual(fs.readFileSync(path.join(a.root,asset)),drawing(1));
  await a.op(s,'cancel',{reason:'用户撤回'});
  const next=await a.begin(a.bound,'srv');
  assert.notEqual(next.id,s.id);
  assert.deepEqual(fs.readFileSync(path.join(s.workspace,asset)),drawing(2));
});
test('V7-02 · 含暂存和未暂存改动，先保护原始文件；交付保留无关修改且拒绝过时 Git 提交',async t=>{
  const a=await build(t),target=path.join(a.root,codeName);
  fs.writeFileSync(target,makeCode(2));git(a.root,'add','--',codeName);fs.writeFileSync(target,makeCode(4));
  let p=await a.preview();assert.equal(p.base.git.dirty[0].status,'MM');
  const spec=await a.proposal(a.bound.id);
  assert.equal((await a.post('/changes',spec,409)).error,'DIRTY');
  const r=await a.post('/changes',{...spec,includeDirty:true});
  assert.equal(fs.readFileSync(path.join(r.workspace,'..','base',codeName),'utf8'),makeCode(4));
  assert.equal(git(a.root,'show',':'+codeName),makeCode(2).trim());
  const modified=await a.seal(await a.edit(r,makeCode(3)));
  const j=await jury(a),row=await j.pass(modified);
  git(a.root,'commit','-m','outside refresh');
  const changed=await deliveries(a).prepare(row,{},409);
  assert.equal(changed.error,'HEAD_CHANGED');assert.equal(fs.readFileSync(target,'utf8'),makeCode(4));
  assert.equal((await a.get('/versions')).items.length,0);
  assert.equal(fs.readFileSync(path.join(row.workspace,codeName),'utf8'),makeCode(3));
});
test('V7-02 · 丢失封存证据和越界改动不能合并，原件仍在',async t=>{
  const a=await build(t,{kind:'snapshot'}),j=await jury(a);
  const editing=await a.begin(a.bound);
  fs.writeFileSync(path.join(editing.workspace,'outside.md'),'意外改动');
  await a.seal(editing,409);
  fs.unlinkSync(path.join(editing.workspace,'outside.md'));
  const row=await j.pass(await a.seal(await a.edit(editing,drawing(2),asset)));
  fs.writeFileSync(path.join(row.workspace,asset),drawing(3));
  const d=deliveries(a);
  await d.prepare(row,{},409);
  fs.writeFileSync(path.join(row.workspace,asset),drawing(2));
  fs.unlinkSync(path.join(row.workspace,'..','sealed',asset));
  await d.prepare(row,{},409);
  assert.deepEqual(fs.readFileSync(path.join(a.root,asset)),drawing(1));
  assert.equal((await a.get('/versions')).items.length,0);
});
test('V7-03 · 作者不能签署，空测试凭据无效，未验证及审计异议阻断，补测使旧签署失效',async t=>{
  const a=await build(t,{kind:'snapshot'}),j=await jury(a);
  let r=await sealed(a);
  await j.record(r,'director',{decision:'approve'},await a.seat('gamma'),403);
  await j.record(r,'test',{method:'hash'},j.auditor,403);
  await j.sign(r,{},409);await j.audit(r,{},409);
  await j.check(r,'AC-1',{method:'manual',outcome:'pass',transcript:'通过'},400);
  await j.check(r,'AC-1',{method:'unverified'});r=await a.info(r.id);
  await j.check(r,'AC-2',{method:'na'});r=await a.info(r.id);
  await j.sign(r,{},409);
  await j.check(r,'AC-1',{method:'hash',name:asset,expected:hash(drawing(3))});r=await a.info(r.id);
  await j.audit(r,{decision:'object',objection:'图纸编号不明确'});r=await a.info(r.id);
  await j.sign(r,{},409);await j.audit(r);r=await a.info(r.id);await j.sign(r);r=await a.info(r.id);
  assert.equal(r.state,'approved');
  assert.ok(r.ledger.find(x=>x.payload.objection));
  await j.check(r,'AC-1',{method:'unverified'});r=await a.info(r.id);
  assert.equal(r.state,'submitted');assert.equal((await a.get('/assurance',{id:r.id})).approved,false);
  await deliveries(a).prepare(r,{},409);
  await a.call('/runs/'+r.id+'/reviews',{version:r.artifactVersion,decision:'complete'},409);
});
test('V7-05 · 真实 Git 与二进制混合。失败、退回、独立修复、复测、审计、合并、回写、恢复与受控回收',async t=>{
  const a=await build(t,{kind:'hybrid'}),j=await jury(a),d=deliveries(a);
  const target=path.join(a.root,codeName),binary=path.join(a.root,asset),user=path.join(a.root,'outside.md');
  fs.writeFileSync(user,'用户之前的暂存');git(a.root,'add','outside.md');fs.writeFileSync(user,'用户的未提交内容');
  const initial=git(a.root,'rev-parse','HEAD');
  let r=await sealed(a,2);assert.equal(git(a.root,'rev-parse','HEAD'),initial);
  const first=await j.check(r);assert.equal(first.decision,'fail');
  assert.notEqual(first.payload.exit,0);r=await a.info(r.id);
  await j.check(r,'AC-2',{method:'hash',name:asset,expected:hash(drawing(2))});r=await a.info(r.id);
  await j.audit(r,{decision:'object',objection:'重试上限未达到三'});r=await a.info(r.id);
  await j.sign(r,{decision:'reject',reason:'上限必须为三'});r=await a.info(r.id);
  assert.deepEqual(r.repair.details.items,['AC-1']);assert.deepEqual(r.repair.details.kept,['AC-2']);
  assert.equal((await a.run(r.id)).decision,'rejected');
  let fix=await a.begin(a.bound,'b',{parent:r.id});
  assert.equal(fs.readFileSync(path.join(fix.workspace,codeName),'utf8'),makeCode(2));
  assert.deepEqual(fs.readFileSync(path.join(fix.workspace,asset)),drawing(2));
  assert.equal((await a.info(r.id)).repair.successor,fix.id);
  fix=await a.seal(await a.edit(fix,makeCode(3)));
  assert.notEqual(r.proposal.digest,fix.proposal.digest);assert.equal((await a.run(fix.id)).previousId,r.id);
  const checked=await j.check(fix);assert.equal(checked.decision,'pass');assert.match(checked.payload.stdout,/maxAttempts=3/);
  fix=await a.info(fix.id);
  await j.check(fix,'AC-2',{method:'hash',name:asset,expected:hash(drawing(2))});fix=await a.info(fix.id);
  await j.audit(fix);fix=await a.info(fix.id);await j.sign(fix);fix=await a.info(fix.id);
  const view=await d.prepare(fix),request=d.request(fix,view);
  await a.post('/delivery',{...request,proof:'bad'},409);
  const result=await a.post('/delivery',request);assert.deepEqual(await a.post('/delivery',request),result);
  assert.equal(git(a.root,'rev-parse','HEAD'),fix.proposal.git.revision);
  assert.equal(fs.readFileSync(target,'utf8'),makeCode(3));assert.deepEqual(fs.readFileSync(binary),drawing(2));
  assert.equal(fs.readFileSync(user,'utf8'),'用户的未提交内容');assert.equal(git(a.root,'show',':outside.md'),'用户之前的暂存');
  const app=await a.review('b','complete','applied',fix.id);
  assert.equal(app.application.status,'applied');
  const stable=await a.get('/versions',{id:result.id});assert.equal(stable.manifest.digest,fix.proposal.manifest.digest);
  fix=await a.info(fix.id);
  await a.op(fix,'reclaim',{confirmed:true,digest:fix.proposal.digest});assert.equal(fs.existsSync(fix.workspace),false);
  assert.ok(fs.existsSync(path.join(fix.workspace,'..','sealed',asset)));
  fs.writeFileSync(binary,drawing(7));
  const conflict=await d.prepare(fix,{action:'restore',stable:result.id,side:'base'},409);
  assert.equal(conflict.error,'BOTH_VERSIONS');assert.deepEqual(fs.readFileSync(binary),drawing(7));
  fs.writeFileSync(binary,drawing(2));
  const restored=await d.rollback(fix,result);assert.notEqual(restored.revision,initial);
  assert.equal(git(a.root,'rev-parse','HEAD^'),result.revision);
  assert.equal(fs.readFileSync(target,'utf8'),makeCode(1));assert.deepEqual(fs.readFileSync(binary),drawing(1));
  assert.equal(fs.readFileSync(user,'utf8'),'用户的未提交内容');assert.equal(git(a.root,'show',':outside.md'),'用户之前的暂存');
  assert.equal((await a.get('/versions')).items.length,2);
  const act=(await a.get('/restorations')).items[0];assert.equal(act.runId,fix.id);assert.equal(act.status,'pending');
  assert.ok((await a.run(fix.id)).recheck);
  await a.post('/restorations/ack',{id:act.id,applyId:act.applyId,decision:'reopened',reason:'测试回执'});
  assert.equal((await a.get('/restorations')).items[0].status,'reopened');
});
test('V7-05 · 文件夹二进制清单可按旧稳定版恢复，位置敏感的改动要求单独签署',async t=>{
  const a=await build(t,{kind:'snapshot',source:{assets:['api/demo.bin']}}),j=await jury(a),d=deliveries(a);
  const name='api/demo.bin',r=await a.begin(a.bound);
  let candidate=await a.seal(await a.edit(r,drawing(5),name));
  assert.deepEqual(candidate.proposal.sensitive,[name]);
  for(const ac of candidate.acceptance){
    await j.check(candidate,ac.id,{method:'hash',name,expected:hash(drawing(5))});candidate=await a.info(candidate.id);
  }
  await j.audit(candidate);candidate=await a.info(candidate.id);
  await j.sign(candidate,{},409);await j.sign(candidate,{publicChange:true});candidate=await a.info(candidate.id);
  const result=await d.integrate(candidate);
  assert.equal(result.revision,null);
  await d.rollback(candidate,result);assert.equal(fs.existsSync(path.join(a.root,name)),false);
  await d.rollback(candidate,result,'stable');
  assert.deepEqual(fs.readFileSync(path.join(a.root,name)),drawing(5));
});
test('V7-06 · V6 运行库升级、审计和稳定版只追加、独立备份',t=>{
  const dir=tmp(t);openDatabase({dir,list:migrations.slice(0,6)}).close();
  const storage=openDatabase({dir});
  try{assert.equal(verifyBackup(storage.preMigration.file),6);assert.equal(verifyBackup(storage.backup().file),migrations.length);}
  finally{storage.close();}
});


test('V7-02 · 真实交付保留暂存内容、原工作文件和未提交的旁路修改，缺失暂存副本拒绝提升',async t=>{
  const a=await build(t),target=path.join(a.root,codeName),outside=path.join(a.root,'outside.md');
  fs.writeFileSync(target,makeCode(2));git(a.root,'add','--',codeName);fs.writeFileSync(target,makeCode(4));
  fs.writeFileSync(outside,'旁路暂存');git(a.root,'add','--','outside.md');fs.writeFileSync(outside,'未提交');
  const r=await a.begin(a.bound,'b',{includeDirty:true});
  assert.equal(fs.readFileSync(path.join(r.staged,codeName),'utf8'),makeCode(2));
  const row=await (await jury(a)).pass(await a.seal(await a.edit(r,makeCode(3)))),d=deliveries(a);
  const staged=path.join(row.staged,codeName);
  fs.renameSync(staged,staged+'.saved');
  await d.prepare(row,{},409);assert.equal(fs.readFileSync(target,'utf8'),makeCode(4));
  fs.renameSync(staged+'.saved',staged);
  const receipt=await d.integrate(row);
  assert.equal(receipt.verified,true);
  assert.equal(fs.readFileSync(staged,'utf8'),makeCode(2));
  assert.equal(fs.readFileSync(path.join(row.workspace,'..','base',codeName),'utf8'),makeCode(4));
  assert.equal(git(a.root,'show',':outside.md'),'旁路暂存');assert.equal(fs.readFileSync(outside,'utf8'),'未提交');
  assert.equal(git(a.root,'show','HEAD:outside.md'),'独立内容');
  assert.equal(git(a.root,'show','HEAD:'+codeName),makeCode(3).trim());
});
test('V7-02 · 大文件中部和分块边界出现敏感串时停止，拒绝留存上传内容',async t=>{
  const a=await build(t,{kind:'snapshot'}),dir=path.join(a.root,asset);
  const part=Buffer.alloc(256*1024-5,65);
  const needle=' api_'+'key=invalid_example_not_real';
  fs.writeFileSync(dir,Buffer.concat([part,Buffer.from(needle)]));
  assert.equal((await a.preview('main',422)).error,'SENSITIVE');
  fs.writeFileSync(dir,drawing(3));
  const row=await a.begin(a.bound);
  const upload=randomUUID(),body={upload,name:asset,total:Buffer.byteLength(needle)};
  await a.op(row,'upload',{...body,data:Buffer.from(needle.slice(0,6)).toString('base64'),offset:0});
  await a.op(row,'upload',{...body,data:Buffer.from(needle.slice(6)).toString('base64'),offset:6},422);
  assert.deepEqual(fs.readFileSync(dir),drawing(3));
  assert.equal(fs.readdirSync(path.dirname(row.workspace)).some(f=>f.startsWith('upload-')),false);
});
test('V7-02 · 工程作业响应项目暂停和全局停止，保留副本、明确恢复后才允许编辑',async t=>{
  const a=await build(t,{kind:'snapshot'}),r=await a.begin(a.bound);
  const before=await a.edit(r,drawing(2),asset);
  await a.post('/controls/project',{});
  const row=await a.info(r.id);assert.equal(row.state,'interrupted');
  await a.op(row,'resume',{confirmed:true},409);
  await a.post('/controls',{mode:'open'});
  const resumed=await a.op(row,'resume',{confirmed:true});
  await a.call('/controls/all',{mode:'stopped'});
  const stopped=await a.info(r.id);assert.equal(stopped.state,'interrupted');
  await a.seal(resumed,409);assert.deepEqual(fs.readFileSync(path.join(before.workspace,asset)),drawing(2));
  assert.deepEqual(fs.readFileSync(path.join(a.root,asset)),drawing(1));
});
test('V7-04 · OCR 关闭保留人工通道，越权请求拒绝，行号和敏感输出逐项核对',async t=>{
  const a=await build(t,{kind:'snapshot'}),row=await sealed(a),j=await jury(a);
  const body={id:row.id,version:row.version,digest:row.proposal.digest};
  assert.equal((await a.post('/external-review/preview',body,403,j.auditor)).error,'REVIEW_OFF');
  await a.post('/external-review/preview',body,403,await a.seat('gamma'));
  assert.equal((await a.get('/external-review',{id:row.id})).items.length,0);
  assert.equal((await j.pass(row)).state,'approved');
  const item={path:'retry.js',lines:[{line:2,text:'return 0;'}],diff:'-1\n+0',rules:'核实',status:'modified'};
  const parse=(line,content)=>require('../../agent/code-review.cjs').checkResult(item,{impact:'影响重试',comments:[
    {line,content,severity:'high',suggestion:'核对最低次数'}]});
  assert.throws(()=>parse(10,'行号超出范围'));
  assert.throws(()=>parse(2,'password='+'example_placeholder_only'));
  assert.equal(parse(2,'下限').findings[0].quote,'return 0;');
});
test('V7-05 · 交付完成后存档前中断，禁止盲目重放，核对现场后只登记一个稳定版',async t=>{
  const a=await build(t,{kind:'snapshot'}),d=deliveries(a),j=await jury(a);
  const row=await j.pass(await sealed(a)),p=await d.prepare(row);
  const writes=require('../../agent/engineering-files.cjs'),original=writes.finish;
  const request=d.request(row,p);
  try{
    writes.finish=()=>{throw Error('合成验收中断');};
    const response=await a.post('/delivery',request,409);assert.equal(response.error,'DELIVERY_UNCERTAIN');
  }finally{writes.finish=original;}
  assert.deepEqual(fs.readFileSync(path.join(a.root,asset)),drawing(3));
  const {pending,items}=await a.get('/versions');assert.equal(items.length,0);assert.equal(pending[0].status,'uncertain');
  assert.equal((await a.post('/delivery',request,409)).error,'RECHECK');
  await d.prepare(row,{},409);
  const data={id:pending[0].id,reason:'对照原始文件和哈希',confirmed:true};
  await a.post('/delivery/reconcile',{...data,action:'discard'},409);
  const resolved=await a.post('/delivery/reconcile',{...data,action:'verify'});
  assert.equal(resolved.verified,true);
  assert.equal((await a.post('/delivery',request)).id,resolved.id);
  assert.equal((await a.get('/versions')).items.length,1);
});
test('V7-06 · 重开同一临时服务后手工工作区必须重新核对才能续作',async t=>{
  const a=await build(t,{kind:'snapshot'}),r=await a.edit(await a.begin(a.bound),drawing(2),asset);
  const port=Number(new URL(a.origin).port);
  await a.stop();
  const next=await start({dir:a.dir,env:a.env,manualClock:true},port);
  try{
  const call=(p,body,status=200)=>next.call(p,body,status,{headers:{'x-jiepai-owner':a.owner}});
  const row=await call('/changes'+a.query+'&id='+r.id);
  assert.equal(row.state,'interrupted');assert.equal(row.version,r.version+1);
  const resume=()=>call('/changes/'+row.id+'/resume',{...a.s,confirmed:true,version:row.version});
  assert.equal((await resume()).state,'editing');
  assert.deepEqual(fs.readFileSync(path.join(row.workspace,asset)),drawing(2));
  assert.deepEqual(fs.readFileSync(path.join(a.root,asset)),drawing(1));
  }finally{await next.stop();}
});


test('V7-06 · 文档中的新建清单由签发工具创建，禁用模拟和 CLI 仍可验收，稳定版与证据拒绝改写',async t=>{
  const base=tmp(t),root=path.join(base,'drawing'),cfg=path.join(base,'cfg.json'),grant=path.join(base,'grant.json');
  const sample=JSON.parse(fs.readFileSync(path.join(__dirname,'../../docs/engineering.example.json'),'utf8')),src=sample.sources[0];
  src.root=root;
  fs.writeFileSync(cfg,JSON.stringify(sample));
  const text=require('node:child_process').execFileSync(process.execPath,[path.join(__dirname,'../../agent/engineering-permit.cjs'),cfg,grant,'60'],
    {windowsHide:true,encoding:'utf8'});
  const app=await service(t,{env:{...env,JIEPAI_SIMULATE:'0',JIEPAI_REAL:'0',JIEPAI_ENGINE_CONFIG:grant}});
  const a=await attach(app,{root,pin:text.trim().split(/\r?\n/).at(-1),source:src});
  await a.activate();
  const view=await a.preview(src.key),source=await a.bind(view);
  const b=await a.freeze(),j=await jury(a);
  const edit=await a.post('/changes',{source:source.id,bindingId:b.bindingId,expectedRevision:b.revision,
    requestId:randomUUID(),baseline:source.base.digest,paths:src.assets,member:'gamma',confirmed:true});
  const submitted=await a.seal(await a.edit(edit,'abc',src.assets[0])),row=await j.pass(submitted);
  assert.equal(row.proposal.manifest.items[0].sha256,'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  const d=deliveries(a),stable=await d.integrate(row);
  assert.equal(fs.readFileSync(path.join(root,src.assets[0]),'utf8'),'abc');
  await d.rollback(row,stable);
  assert.equal(fs.existsSync(path.join(root,src.assets[0])),false);
  await a.stop();
  const store=openDatabase({dir:a.dir});
  try{
    for(const [table,code] of [['assurance','IMMUTABLE_ASSURANCE'],['stable_versions','IMMUTABLE_STABLE']]){
      const original=store.db.prepare('SELECT * FROM '+table).all();
      assert.ok(original.length>=2);
      assert.throws(()=>store.db.exec("UPDATE "+table+" SET digest='x'"),new RegExp(code));
      assert.throws(()=>store.db.exec('DELETE FROM '+table),new RegExp(code));
      assert.deepEqual(store.db.prepare('SELECT * FROM '+table).all(),original);
    }
    const note=store.backup();assert.equal(verifyBackup(note.file),migrations.length);
  }finally{store.close();}
});
test('V7-03 · 修复不能替换验收条件，新修订阻止旧签署且能安全释放占用',async t=>{
  const a=await build(t,{kind:'snapshot'}),bad=await sealed(a,2);
  await a.review('b','reject','none',bad.id);
  const next=await a.call('/bindings',{...require('../../qa/lab.cjs').delegation(a.origin,a.w),...a.s,acceptance:['任意内容']});
  const data={requestId:randomUUID(),member:'gamma',paths:[asset],confirmed:true,bindingId:next.bindingId,expectedRevision:next.revision,
    source:a.bound.id,baseline:a.bound.base.digest};
  assert.equal((await a.post('/changes',{...data,parent:bad.id},409)).error,'REPAIR_AC');
  const original=await a.post('/changes',{...data,requestId:randomUUID()});
  const submitted=await a.seal(await a.edit(original,drawing(4),asset)),j=await jury(a);
  await a.freeze('b','任务已修订');
  await j.check(submitted,'AC-1',{method:'hash',name:asset,expected:hash(drawing(4))},409);
  const reread=await a.info(submitted.id);assert.ok(reread.recheck);
  await a.op(reread,'cancel',{reason:'按新基准处理'});
  assert.equal((await a.preview()).locks.length,0);
  assert.deepEqual(fs.readFileSync(path.join(submitted.workspace,asset)),drawing(4));
});
