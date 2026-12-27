'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {plan,profile,modelNames}=require('../../ops/local/execution.cjs');
const P=require('../../agent/permit.cjs'),Spaces=require('../../agent/local-spaces.cjs');
const {directory,materialize}=require('../../agent/opencode-profile.cjs');
const {hash,openDatabase}=require('../../agent/database.cjs');

test('本机模型白名单保留命名空间和标签，去重，拒绝远程模型及错误目录',()=>{
  const models=[{name:'b:1'},{name:'org/Example:9b'},{name:'b:1'},{name:'a:cloud'},{name:'a:3b-cloud'},
    {name:'g',remote_model:'cloud'},{name:'d',remote_host:'example.invalid'}];
  assert.deepEqual(modelNames({models}),['b:1','org/Example:9b']);
  for(const input of [{},{models:[]},{models:[{name:'z:cloud'}]},{models:[{name:'x#high'}]},{models:[{name:'a/../x'}]}])
    assert.throws(()=>modelNames(input));
  assert.throws(()=>profile(['test'],80));
  const value=profile(['b:1','org/Example:9b'],17649),env={};
  materialize(value,'@role',env,{});
  assert.equal(env.OPENCODE_DISABLE_MODELS_FETCH,'1');
  const p=JSON.parse(env.OPENCODE_CONFIG_CONTENT).providers.localbench;
  assert.equal(p.settings.baseURL,'http://127.0.0.1:17649/v1');
  assert.deepEqual(Object.keys(p.models),['b:1','org/Example:9b']);
  assert.throws(()=>materialize(value,'opencode/big-pickle',{},{}));
  assert.throws(()=>materialize(value,'localbench/missing',{},{}));
  assert.throws(()=>materialize({freeOnly:true,providers:{}},'vendor/paid',{},{}));
});

test('项目工作区只读，Codex 和免费模型均需显式选用，普通许可不可使用动态 Codex',()=>{
  const settings={dir:path.resolve('not-created'),opencode:'opencode.exe',codex:'codex.exe'};
  const normal=plan(settings);
  assert.deepEqual(normal.files,['README.md','sum.js']);
  assert.equal(normal.resources.length,1);
  assert.equal(normal.resources[0].model,'@role');
  assert.throws(()=>plan({...settings,model:'@role'}));
  assert.equal(plan({...settings,model:'example'}).resources.at(-1).model,'example');
  const perProject=plan({...settings,spaces:true,model:'@role',free:true});
  assert.deepEqual(perProject.files,['README.md']);
  assert.deepEqual(perProject.write,[]);
  assert.equal(perProject.spaces,true);
  assert.equal(perProject.root,path.join(settings.dir,'workspaces'));
  assert.deepEqual(perProject.resources.map(r=>r.id),['local-ollama','opencode-free','codex-read']);
  assert.ok(perProject.resources.every(r=>r.mode==='read'&&r.endpoint===''&&r.model==='@role'));
  const codex=perProject.resources.at(-1);
  assert.equal(codex.terms,'subscription');
  assert.throws(()=>P.resource(codex));
  assert.deepEqual(P.resource(codex,true),{...codex,exe:path.resolve(codex.exe)});
});

// Explicitly opt in. Use only a new test directory, the local model inventory and CLI help.
// Neither a project prompt nor an authenticated Codex command is sent.
test('Windows 实机签发、复核、项目隔离、期限、白名单和已有目录保护',{
  skip:process.platform!=='win32'||process.env.JIEPAI_LOCAL_GRANT_QA!=='isolated-only',timeout:180000
},async t=>{
  const base=process.env.JIEPAI_QA_ROOT;
  assert.ok(path.isAbsolute(base)&&fs.realpathSync.native(base)===base);
  const dir=fs.mkdtempSync(path.join(base,'grant-'));
  let owned;
  t.after(async()=>{
    if(owned){owned.stop();await new Promise(resolve=>setTimeout(resolve,750));}
    assert.equal(path.dirname(dir),base);
    assert.equal(fs.realpathSync.native(dir),dir);
    fs.rmSync(dir,{recursive:true,maxRetries:3});
  });
  // Optionally start a disposable discovery endpoint. Refuse an already occupied port.
  const exe=process.env.JIEPAI_QA_OLLAMA_EXE;
  if(exe){
    const root=path.join(dir,'isolated-discovery');fs.mkdirSync(root);
    const profileFile=path.join(root,'local.json');
    const runtime={exe,binaryHash:P.binaryHash(exe),models:process.env.OLLAMA_MODELS,port:11434};
    fs.writeFileSync(path.join(root,'ollama-runtime.json'),JSON.stringify(runtime),{flag:'wx'});
    fs.writeFileSync(profileFile,JSON.stringify(profile(['discovery:latest'],runtime.port)),{flag:'wx'});
    const server=require('../../agent/ollama-host.cjs').host(path.join(root,'execution.json'),root);
    try{
      const result=await server.probe({profileFile},AbortSignal.timeout(14000));
      assert.ok(result.models.length&&server.live(result.id));
    }catch(e){server.stop();throw e;}
    owned=server;
  }
  const out=path.join(dir,'private'),ps=path.resolve(__dirname,'../../ops/local/Initialize-Execution.ps1');
  const call=args=>JSON.parse(execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-File',ps,'-AsJson','-Directory',out,...args],{
    shell:false,windowsHide:true,cwd:dir,encoding:'utf8',timeout:80000,stdio:['ignore','pipe','pipe'],
    env:{...process.env,TEMP:dir,TMP:dir}
  }));
  const proof=call(['-ProjectSpaces','-Minutes','129600','-IncludeFree',
    ...(process.env.JIEPAI_LOCAL_CODEX_CHECK==='help-only'?['-CodexModel','@role']:[])]);
  assert.ok(proof.ok&&proof.spaces&&!proof.activationFile);
  assert.equal(proof.port,17649);assert.equal(proof.discoveryPort,11434);
  assert.equal(proof.execution,path.join(out,'execution.json'));
  assert.ok(!fs.existsSync(path.join(out,'activation.txt')));
  assert.deepEqual(fs.readdirSync(path.join(out,'workspaces')),[]);
  assert.throws(()=>call(['-ProjectSpaces']));
  const recheck=call(['-Check','-DiscoveryPort','11434']);
  assert.deepEqual(recheck.resources,proof.resources);
  const permit=P.config(proof.execution,path.join(dir,'runtime'));
  const [local,free,codex]=permit.resources;
  assert.equal(local.profileFile,path.join(out,'local.json'));
  assert.equal(free.profileFile,path.join(out,'free.json'));
  assert.deepEqual(directory(local),{localOnly:true,catalog:proof.resources[0].catalog});
  assert.deepEqual(directory(free),{freeOnly:true});
  assert.ok(proof.resources[1].catalog.length&&proof.resources[1].catalog.every(require('../../agent/role-models.cjs').free));
  if(codex)assert.equal(proof.resources[2].login,'pending');
  const store=openDatabase({dir:path.join(dir,'runtime')});
  try{
    const a=hash('first'),b=hash('second');
    const first=Spaces.scope(permit,a,store),second=Spaces.scope(permit,b,store);
    assert.notEqual(first.root,second.root);
    assert.throws(()=>Spaces.scope(permit,a,{network:true}));
    const actor={owner:randomUUID()},now=Date.now();
    const activate=(key,cfg,space)=>Spaces.activate(store.db,key,cfg,actor,{confirmed:true,space},now);
    assert.throws(()=>activate(b,second,first.challenge));
    const auth=activate(a,first,first.challenge);
    assert.equal(auth.expiresAt,now+7*86400000);
    assert.equal(fs.existsSync(second.root),false);
    assert.deepEqual(Spaces.files(first),['README.md']);
    assert.equal(activate(a,first,first.challenge).expiresAt,auth.expiresAt);
    const team=Spaces.starter(first);
    assert.ok(team.members.every(x=>x.models.length&&x.models.every(id=>
      proof.resources[0].catalog.includes(team.models.find(m=>m.id===id).name))));
  }finally{store.close();}
});
