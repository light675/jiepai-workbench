'use strict';
// Deliberate, opt-in real provider test. Never part of npm test. Only sends the synthetic task and one fixture file.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {hash,openDatabase}=require('../agent/database.cjs');
const {safeText}=require('../agent/workbox.cjs');
const {issue}=require('../agent/permit.cjs');
const {env,tmp,start,clean}=require('./lab.cjs');
const {seed,teamFor,file,codeText}=require('./real-lab.cjs');
const {register,wait}=require('./cli-workflow.cjs');
async function verifyReal({channel,exe,model,endpoint='',output,timeoutSec=180,suggestPatch=false}){
  assert.ok(!suggestPatch||(channel==='codex'&&!endpoint));
  const report={channel,requested:model,stage:'preflight',os:process.platform,arch:process.arch,node:process.versions.node,
    time:new Date().toISOString(),mode:'synthetic-only',verified:false};
  const dir=tmp(),root=path.join(dir,'synthetic'),storage=path.join(dir,'runtime'),grant=path.join(dir,'one-use.json');
  const hookDir=path.join(dir,'no-hooks');
  fs.mkdirSync(hookDir);
  const git=(...args)=>execFileSync('git',['-c','core.hooksPath='+hookDir,'-c','core.autocrlf=false','-c','commit.gpgsign=false',
    '-c','user.name=Jiepai Synthetic QA','-c','user.email=synthetic@example.invalid',...args],{
      cwd:root,encoding:'utf8',windowsHide:true,env:{...process.env,GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_CONFIG_NOSYSTEM:'1',
        GIT_TERMINAL_PROMPT:'0'},stdio:['ignore','pipe','pipe']}).trim();
  assert.ok(!fs.existsSync(output),'evidence already exists');
  console.log('isolated fixture',path.basename(dir),channel);
  let app,code,policy;
  try{
    seed(root);
    git('init','--quiet','-b','main');git('add','--',file);git('commit','--quiet','-m','Synthetic retry policy');
    report.repository={commit:git('rev-parse','HEAD'),before:hash(fs.readFileSync(path.join(root,file))),gitClean:git('status','--porcelain')===''};
    const readOnly=channel==='codex'&&!suggestPatch;
    const resource={id:channel,channel,mode:readOnly?'read':'patch',exe,model,endpoint,
      provider:channel==='codex'?'OpenAI':'本机',alias:'合成验收',terms:channel==='codex'?'subscription':model.startsWith('ollama/')?'local':'free',timeoutSec};
    const issued=issue({label:'节拍独立合成仓库',root,files:[file],write:readOnly?[]:[file],resources:[resource]},25);
    code=issued.code;policy=issued.permit;
    fs.writeFileSync(grant,JSON.stringify(policy),{flag:'wx',mode:0o600});
    const f={...teamFor(policy.resources),code};
    app=await start({env:{...env,JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:grant},dir:storage});
    report.stage='activation';
    const w=await register(app,f,channel);
    report.stage='probe';
    const probe=await w.probe();
    report.probe=probe;
    assert.ok(probe.stage==='connected'&&!probe.fixture,'probe did not authorize');
    report.stage='preview';
    const fields=w.fields(probe);
    const preview=await w.preview(fields);
    assert.ok(!preview.fixture&&preview.input.includes('maxAttempts')&&preview.input.includes('return 1;'));
    assert.equal(preview.plan.files.length,1);assert.equal(preview.plan.files[0].name,file);
    assert.equal(preview.plan.files[0].sha256,report.repository.before);
    const body=w.form(fields,preview);
    report.instruction=w.input.goal;
    report.plan=preview.plan;
    report.stage='invoke';
    console.log('approved synthetic snapshot',preview.plan.target,probe.version);
    const r=await app.call('/runs',body);
    report.runId=r.id;
    const done=await wait(app.call,r.id,undefined,(timeoutSec+25)*1000);
    report.result={status:done.status,reason:done.reason,simulated:done.simulated,exit:done.local,startedAt:done.startedAt,finishedAt:done.finishedAt,
      decision:done.decision,artifact:done.artifact};
    const events=await app.call('/events?runId='+done.id+'&limit=200');
    report.events=events.items.map(e=>({seq:e.seq,type:e.type,at:e.at,data:e.data}));
    assert.equal(done.status,'succeeded',done.reason);
    assert.equal(done.simulated,false);assert.equal(done.artifact.fixture,false);
    assert.equal(done.local.exitCode,0);assert.equal(done.local.outcome,'OK');
    report.stage='independent-assertions';
    assert.equal(done.decision,'pending');
    assert.ok(report.events.some(e=>e.type==='cli-event'&&e.data.name==='response'));
    const patchFile=path.join(storage,done.local.workspace,file);
    assert.ok(fs.lstatSync(patchFile).isFile());
    const actual=fs.readFileSync(patchFile,'utf8');
    assert.equal(hash(actual),done.artifact.files[0].sha256);
    assert.equal(done.artifact.diff.evidence.name,file);
    assert.ok(codeText.includes(done.artifact.diff.evidence.quote));
    if(readOnly){
      assert.equal(actual,codeText);
      assert.ok(done.artifact.summary.includes('maxAttempts')&&/[1一]/.test(done.artifact.summary),'缺少源函数或返回值');
      assert.deepEqual(done.artifact.diff.patches,[]);
    }else{
      assert.ok(done.artifact.diff.patches.length>0);
      // Execute only if every byte matches the static, reviewed test vector.
      assert.equal(actual,codeText.replace('return 1;','return 3;'));
      assert.equal(require(patchFile)(),3);
      report.exactFixtureResult=3;
    }
    report.stage='approval';
    const outcome=await app.call('/runs/'+done.id+'/reviews',{decision:'progress',version:done.version,note:'独立合成样例已核验，不写入用户项目'});
    assert.equal(outcome.application.status,'pending');assert.equal(outcome.simulated,false);
    report.acceptance='合成样例已人工规则核验，已调用审核接口，未向浏览器写回';
    assert.equal((await app.call('/execution'+w.query)).resources[0].check.verified,true);
    await app.call('/execution/revoke',w.s);
    assert.equal((await app.call('/execution'+w.query)).authorized,false);
    await app.stop();app=null;
    const db=openDatabase({dir:storage});
    try{
      const backup=db.backup();
      const content=fs.readFileSync(backup.file);
      assert.ok(!content.includes(Buffer.from(code)));
      assert.ok(!content.includes(Buffer.from(grant)));
      assert.ok(!/(?:\bsk-[\w-]{12,}|Bearer +[\w-]{10,}|-----BEGIN PRIVATE KEY-----)/i.test(content.toString('latin1')));
      report.backup={digest:hash(content),credentialMarkers:false};
    }finally{db.close();}
    report.stage='completed';report.verified=true;
  }catch(e){
    report.failure={code:e.code||e.reason||'FAILED',message:(e.expose||e.code==='ERR_ASSERTION')?
      String(e.message).split('\n')[0].replace(/[a-z]:[\\/]\S+/gi,'[path]').slice(0,200):'隔离检查失败，请在节点核对权限和程序。'};
    if(report.failure.message.includes(code||'not-a-code'))report.failure.message='activation failed';
  }finally{
    if(app)await app.stop();
    if(fs.existsSync(grant)&&fs.lstatSync(grant).isFile())fs.unlinkSync(grant);
    if(report.repository){
      const after=hash(fs.readFileSync(path.join(root,file)));
      const clean=git('status','--porcelain')===''&&git('rev-parse','HEAD')===report.repository.commit;
      Object.assign(report.repository,{after,unchanged:clean&&after===report.repository.before});
      if(!report.repository.unchanged)report.verified=false;
    }
    if(report.verified){
      clean(dir);
      report.cleaned=!fs.existsSync(dir);
    }
    report.finished=new Date().toISOString();
    const body=JSON.stringify(report,null,2);
    if(code&&body.includes(code))throw Error('refusing unsafe evidence');
    safeText(body);
    fs.writeFileSync(output,body,{flag:'wx'});
    console.log(JSON.stringify({verified:report.verified,stage:report.stage,reason:report.failure,probe:report.probe?.error,
      exit:report.result?.exit?.outcome,baselineUnchanged:report.repository?.unchanged,runId:report.runId}));
    if(!report.verified)process.exitCode=1;
  }
  return report;
}
if(require.main===module){
  const [confirm,channel,exe,model,output,option='',...rest]=process.argv.slice(2);
  const suggestPatch=channel==='codex'&&option==='--suggest-patch',endpoint=suggestPatch?'':option;
  if(rest.length||(channel==='codex'&&endpoint)||confirm!=='--authorized-synthetic-only'||!['codex','opencode'].includes(channel)||!path.isAbsolute(exe)||!path.isAbsolute(output)||!process.env.JIEPAI_QA_ROOT)
    throw Error('此测试需要明确允许执行合成样例，并指定隔离根目录、可执行文件、目标模型和新的证据文件。');
  verifyReal({channel,exe,model,endpoint,output,suggestPatch}).catch(e=>{console.error('verification failed',e.code||e.reason||'local check');process.exitCode=1;});
}
module.exports={verifyReal};
