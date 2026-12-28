'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const child=require('node:child_process'),{pathToFileURL}=require('node:url'),{randomUUID}=require('node:crypto');
const {tmp}=require('../../qa/lab.cjs'),{git}=require('../../qa/engineering.cjs');
const Checkout=require('../../agent/direct-checkout.cjs');
const scope='a'.repeat(64),url='https://github.com/org/example.git';
function env(t,key,value){
  const old=process.env[key];
  t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
  process.env[key]=value;
}
function fixture(t,remote){
  const root=tmp(t),repo=path.join(root,'demo'),area=path.join(root,'jiepai-managed');
  fs.mkdirSync(repo);fs.mkdirSync(area);
  git(repo,'init','--template=','--initial-branch=main','.');
  fs.writeFileSync(path.join(repo,'entry.txt'),'sample');
  git(repo,'add','entry.txt');git(repo,'commit','-m','first');
  const head=git(repo,'rev-parse','HEAD'),dir=path.join(area,remote?scope:'crew-'+scope);
  const calls=[],exec=child.execFile;
  // Only replace the network transport. Use a real local repository for
  // clone, revision verification, publishing and cleanup without any account.
  t.mock.method(child,'execFile',(file,args,options,cb)=>{
    if(args.includes('clone')){
      calls.push({args,options});
      const local=args.map(arg=>arg==='protocol.file.allow=never'?'protocol.file.allow=always':arg);
      local[local.length-2]=pathToFileURL(repo).href;
      return exec(file,local,{...options,env:{...options.env,GIT_ALLOW_PROTOCOL:'file'}},cb);
    }
    if(!args.includes('rev-parse'))throw Error('unexpected subprocess');
    return exec(file,args,options,cb);
  });
  return {root,repo,calls,state:{scope,area,dir,checkout:{url,head}}};
}
test('GitHub 工作副本 · 公开凭据隔离、提交变化拒绝、持久化且绝不覆盖',async t=>{
  const {state,calls}=fixture(t,false),{area,dir,checkout}=state;
  env(t,'JIEPAI_CREW_CHECKOUT','invalid');
  env(t,'HTTPS_PROXY','https://sample:dummy@example.invalid');
  await assert.rejects(Checkout.prepare({...state,dir:area},false),{code:'GIT_FETCH'});
  await assert.rejects(Checkout.prepare({...state,checkout:{url,head:''}},false),{code:'GIT_FETCH'});
  assert.equal(calls.length,0);
  await assert.rejects(Checkout.prepare({...state,checkout:{url,head:'b'.repeat(40)}},false),{code:'GIT_CHANGED'});
  assert.deepEqual(fs.readdirSync(area),[]);
  await Checkout.prepare(state,false);
  assert.equal(git(dir,'rev-parse','HEAD'),checkout.head);
  assert.equal(fs.readFileSync(path.join(dir,'entry.txt'),'utf8'),'sample');
  fs.writeFileSync(path.join(dir,'entry.txt'),'local edits');
  await assert.rejects(Checkout.prepare(state,false),{code:'GIT_EXISTS'});
  assert.equal(fs.readFileSync(path.join(dir,'entry.txt'),'utf8'),'local edits');
  assert.equal(calls.length,2);
  for(const {args,options:{env,cwd}} of calls){
    assert.equal(args.at(-2),url);
    assert.ok(args.includes('credential.helper=')&&!args.some(x=>x.includes('git-credential')));
    assert.equal(env.GIT_ALLOW_PROTOCOL,'https');
    assert.equal(env.GIT_TERMINAL_PROMPT,'0');
    assert.equal(env.HOME,cwd);
    assert.equal(env.USERPROFILE,cwd);
    assert.equal(env.HTTPS_PROXY,undefined);
    assert.equal(fs.existsSync(cwd),false);
  }
});
test('GitHub 独立工作副本服务 · 只允许指定字段，严格限定目录，不返回路径或重试',async t=>{
  const {root,calls,state}=fixture(t,true),{area,dir,checkout}=state;
  const address=process.platform==='win32'?'\\\\.\\pipe\\jp-co-'+randomUUID():path.join(root,'checkout.sock');
  env(t,'JIEPAI_CREW_ROOT',root);env(t,'JIEPAI_CREW_CHECKOUT',address);
  let connections=0;
  const server=net.createServer({allowHalfOpen:true},socket=>{connections++;Checkout.serve(socket);});
  await new Promise((resolve,fail)=>server.once('error',fail).listen(address,resolve));
  t.after(()=>server.close());
  const send=async value=>{
    const socket=net.createConnection({path:address});
    socket.write(JSON.stringify(value)+'\n');
    let reply='';
    for await(const data of socket)reply+=data;
    return JSON.parse(reply);
  };
  const request={scope,...checkout};
  for(const bad of [{dir},{url:'https://user:pass@github.com/org/repo'},{url:'file:///tmp/repo'},
    {head:'main'},{head:'c'.repeat(41)},{scope:'../outside'},{command:'git status'}]){
    assert.deepEqual(await send({...request,...bad}),{status:'failed'});
  }
  assert.equal(calls.length,0);
  assert.deepEqual(fs.readdirSync(area),[]);
  const before=connections;
  await Checkout.prepare(state,true);
  assert.equal(connections,before+1);
  assert.equal(git(dir,'rev-parse','HEAD'),checkout.head);
  assert.deepEqual(await send(request),{status:'exists'});
  assert.deepEqual(fs.readdirSync(area),[scope]);
  assert.equal(calls.length,1);
  env(t,'JIEPAI_CREW_CHECKOUT',address+'-missing');
  const other='d'.repeat(64);
  await assert.rejects(Checkout.prepare({...state,scope:other,dir:path.join(area,other)},true),{code:'GIT_FETCH'});
  assert.equal(calls.length,1);
});
