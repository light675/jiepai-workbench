'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {randomBytes}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const {env,tmp}=require('../../qa/lab.cjs'),{lab}=require('../../qa/ui-agent.cjs');
const {confirm,screen}=require('../../qa/host-ui.cjs');
const {read,preview,testText,workspace}=require('../../qa/oracle-flow.cjs');
const {setup}=require('../../qa/hosting.cjs'),{notices}=require('../../qa/notifications.cjs');
const {hash}=require('../../agent/database.cjs'),{parse}=require('../../agent/desktop.cjs');
const S=require('../../agent/oracle-ssh.cjs'),O=require('../../agent/oracle-bot.cjs'),C=require('../../agent/notice-content.cjs');
const alias='isolated-fixture';
const random=()=>randomBytes(32).toString('hex');
const verified=(body,change={})=>({state:'accepted',requestId:body.requestId,digest:body.digest,contract:S.digest,ok:true,
  chunks:1,at:Date.now(),textHash:body.textHash,...change});
async function synthetic(t,opts={}){
  const dir=tmp(t),file=path.join(dir,'offline.json'),sent=[];
  const binding=random(),pin={binding,challenge:random(),contract:S.digest};
  t.mock.method(S,'inspect',async(a,c)=>{assert.equal(a,alias);return {...pin,challenge:c||pin.challenge};});
  t.mock.method(S,'exchange',async(a,f)=>{
    assert.equal(a,alias);sent.push(f);
    if(opts.unknown)return null;
    return verified(f);
  });
  const permit=await O.issue(alias,file,opts.purpose||'test',90,opts.purpose==='project'?4:1);
  const config={transport:'oracle',profile:permit.profile,credentialRef:permit.credentialRef,code:permit.code,
    expectedRevision:0,confirmed:true,enabled:true};
  return {sent,permit,dir,file,config,settings:{...env,JIEPAI_SIMULATE:'0',JIEPAI_ORACLE_CONFIG:file}};
}
test('V10-04 · 本地契约测试拒绝不匹配的接收结果、多个分段、错误正文和二次投递',async t=>{
  const f=await synthetic(t);
  assert.throws(()=>parse(['--demo','--oracle',f.file]));
  for(const arg of ['-v','user@server','dummy a','host:9921','127.0.0.1','a\nother'])assert.throws(()=>S.args(arg));
  const flags=S.args(alias);assert.equal(flags.at(-2),alias);
  assert.ok(flags.includes('StrictHostKeyChecking=yes')&&flags.includes('ClearAllForwardings=yes')&&flags.includes('BatchMode=yes'));
  const message={...C.message(null,'',{config:{}},'custom','',true),targetRef:'private-test',kind:'custom'};
  const input={requestId:random(),digest:C.digest(message),message};
  const driver=O.open(f.file,path.join(f.dir,'test'));
  assert.equal(driver.status().remaining,1);assert.ok(!O.open(f.file,f.dir));
  const rejected={...message,summary:'其他消息'};
  assert.throws(()=>O.render(rejected,'test'));
  assert.throws(()=>O.render({...message,targetRef:'another'},'test'));
  assert.equal(O.render(message,'test'),testText);
  const send=o=>o.deliver(input,new AbortController().signal);
  const results=await Promise.all([send(driver),send(O.open(f.file))]);
  assert.deepEqual(results.map(x=>x.state).sort(),['accepted','not-accepted']);
  assert.equal(f.sent.length,1);assert.equal(f.sent[0].text,testText);
  const req=f.sent[0];assert.equal(req.textHash,hash(testText));
  for(const invalid of [{chunks:2},{ok:false},{requestId:random()},{at:0},{textHash:random()},{contract:random()},{digest:random()}])
    assert.equal(S.receipt(verified(req,invalid),req).state,'unknown');
  assert.equal(S.receipt({state:'blocked'},req).state,'not-accepted');
  assert.equal(S.receipt(null,req).state,'unknown');
  assert.equal(O.open(f.file).status().remaining,0);
  assert.equal((await send(O.open(f.file))).state,'not-accepted');
  assert.equal(f.sent.length,1);
  const copy=path.join(f.dir,'copy.json');fs.copyFileSync(f.file,copy);assert.equal(O.open(copy),undefined);
  const altered=JSON.parse(fs.readFileSync(f.file,'utf8'));altered.expires=Date.now()-1;altered.issued-=5000;
  fs.writeFileSync(f.file,JSON.stringify(altered));assert.equal(driver.validate(),false);assert.equal(O.open(f.file),undefined);
});
test('V10-04 · 离线双窗口提交只调用一次，未知不得重放，授权码与服务端信息不进入记录',async t=>{
  const f=await synthetic(t,{unknown:true}),a=notices(await setup(t,undefined,{env:f.settings}));
  const wrong={...f.config,code:random().slice(0,48)};
  await a.delivery('connection',wrong,403);await a.delivery('connection',f.config);
  const opts={purpose:'test',transport:'oracle',events:[],limit:1,expires:Date.now()+60000};
  await a.route(a.target('wrong-test',opts),{},403);
  await a.route(a.target('private-test',{...opts,purpose:'project',events:['daily']}),{},403);
  await a.route(a.target('private-test',{...opts,expires:f.permit.expires+1}),{},403);
  const t1=await a.route(a.target('private-test',opts));
  const body=a.compose(t1,{intent:'test',text:''});
  await a.noticePreview({...body,text:'不允许自定义测试'},400);
  const v=await a.noticePreview(body);assert.equal(v.rendered,testText);assert.equal(f.sent.length,0);
  const [first,second]=await Promise.all([a.send(body),a.send(body)]);
  assert.notEqual(first.id,second.id);
  assert.ok((await a.delivery('submit',first.request)).replay);
  a.advance(5);
  await a.wait(first.id,'unknown');
  for(const ms of [1000,70000,90000000])a.advance(ms);
  assert.equal(f.sent.length,1);
  const records=await a.read();
  assert.equal(records.counts.unknown,1);assert.equal(records.counts.accepted,undefined);
  for(const value of [f.permit.code,alias,hash(f.permit.code),f.file,f.sent[0].binding,f.sent[0].challenge])
    assert.ok(!JSON.stringify(records).includes(value));
  assert.equal(records.items[0].active,false);
  await a.delivery('reconcile',{id:first.id,confirmed:true},409);assert.equal(f.sent.length,1);
});
test('V10-04 · 离线替身证明演练模式不启用真许可，项目权限与单次测试不可混用',async t=>{
  const f=await synthetic(t,{purpose:'project'});
  const a=notices(await setup(t,undefined,{env:{...f.settings,JIEPAI_SIMULATE:'1'}}));
  await a.delivery('connection',f.config,409);
  const b=notices(await setup(t,undefined,{env:f.settings}));
  await b.delivery('connection',f.config);
  const opts={purpose:'project',transport:'oracle',events:['custom'],limit:3,expires:Date.now()+60000};
  await b.route(b.target('private-test',{...opts,purpose:'test',events:[]}),{},403);
  const route=await b.route(b.target('private-owner',opts));
  await b.noticePreview(b.compose(route,{intent:'test',text:''}),400);
  const v=await b.send(b.compose(route));
  const changed=JSON.parse(fs.readFileSync(f.file,'utf8'));changed.binding=random();
  fs.writeFileSync(f.file,JSON.stringify(changed));
  b.advance(500);await b.wait(v.id,'frozen');assert.equal(f.sent.length,0);
  assert.equal((await b.read()).items[0].active,false);
});
test('V10-04 · Edge 使用隔离传输替身核对项目入口、固定预览、单次许可、接收摘要与审计',async t=>{
  const f=await synthetic(t),a=await lab(t,{env:f.settings,manualClock:true}),p=await a.tab('agent',workspace());
  await preview(p,f.permit);assert.equal(f.sent.length,0);
  await confirm(p);await screen(p,'notificationLog');
  a.server.runtime.advance(Date.now()+1000);
  let data;
  for(let i=0;i<80;i++){
    data=await read(p);
    if(data.counts.accepted===1)break;
    await delay(25);
  }
  assert.equal(f.sent.length,1);assert.equal(f.sent[0].text,testText);
  assert.equal(data.outbox.length,1);assert.equal(data.counts.accepted,1);
  const proof=data.audit.find(x=>x.operation==='accepted').data.proof;
  assert.deepEqual(proof,{provider:'dsh-qqbot',ok:true,chunks:1,textHash:hash(testText),contract:S.digest});
  assert.equal(data.connections.find(x=>x.transport==='oracle').setup.remaining,0);
  assert.ok(!JSON.stringify(data).includes(f.permit.code));
});
