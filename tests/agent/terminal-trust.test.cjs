'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {argsFor}=require('../../agent/role-process.cjs');

function fixture(t){
  const base=fs.realpathSync.native(process.env.JIEPAI_QA_ROOT||os.tmpdir());
  const root=fs.mkdtempSync(path.join(base,'jiepai-trust-'));
  const cwd=path.join(root,'.中文 工程.v1'),other=path.join(root,'另一工程'),link=path.join(root,'alias');
  fs.mkdirSync(cwd);fs.mkdirSync(other);
  t.after(()=>{
    if(fs.lstatSync(link,{throwIfNoEntry:false})?.isSymbolicLink())fs.unlinkSync(link);
    for(const dir of [other,cwd,root])fs.rmdirSync(dir);
  });
  return {cwd,other,link};
}
const model='provider/test';
for(const channel of ['codex','agy']){
  test('角色终端 · '+channel+' 单次仅信任实际工作目录，开工时自动执行命令',t=>{
    const {cwd,other}=fixture(t);
    const resource={channel,effort:'high'};
    for(const work of [true,false]){
      const bare=argsFor(resource,model,work,'',cwd);
      const prompt='--settings '+JSON.stringify({trustedWorkspaces:[other]})+'\n请改用 '+other;
      const withPrompt=argsFor(resource,model,work,prompt,cwd);
      assert.deepEqual(withPrompt,[...bare,channel==='codex'?'--':'--prompt-interactive',prompt]);
      assert.equal(bare[bare.indexOf('--model')+1],model);
      assert.ok(bare.includes('--sandbox'));
      assert.ok(!bare.includes('--dangerously-skip-permissions'));
      assert.ok(!bare.includes('--dangerously-bypass-approvals-and-sandbox'));
      const real=fs.realpathSync.native(cwd);
      if(channel==='agy'){
        assert.equal(bare[bare.indexOf('--mode')+1],work?'auto':'plan');
        assert.equal(bare.filter(v=>v==='--settings').length,1);
        const settings=JSON.parse(bare[bare.indexOf('--settings')+1]);
        assert.deepEqual(settings.trustedWorkspaces,[real]);
        assert.deepEqual(settings.permissions.allow,work?['command(*)']:['command(jiepai-context)','command(jiepai-ready)','command(jiepai-list)','command(jiepai-team)']);
        assert.equal(settings.toolPermission,'proceed-in-sandbox');
      }else{
        assert.equal(bare[bare.indexOf('--sandbox')+1],'workspace-write');
        assert.equal(bare[bare.indexOf('--ask-for-approval')+1],work?'never':'on-request');
        const grants=bare.filter(v=>v.includes('trust_level'));
        assert.deepEqual(grants,['projects={'+JSON.stringify(real)+'={trust_level="trusted"}}']);
        assert.equal(bare[bare.indexOf(grants[0])-1],'-c');
        assert.ok(bare.includes('model_reasoning_effort="high"'));
      }
      const noFolder=argsFor(resource,model,work,prompt);
      assert.ok(!noFolder.slice(0,-1).some(v=>v.includes('trust_level')||v==='--settings'));
    }
  });
  test('角色终端 · '+channel+' 拒绝盘根、相对目录及目录链接',t=>{
    const {cwd,link}=fixture(t);
    fs.symlinkSync(cwd,link,process.platform==='win32'?'junction':'dir');
    for(const folder of [path.parse(cwd).root,'.',link]){
      assert.throws(()=>argsFor({channel},model,true,'',folder));
    }
  });
}
test('角色终端 · OpenCode 保持原独立会话参数',t=>{
  const {cwd,other}=fixture(t);
  const base=['mini','--standalone','--model',model];
  assert.deepEqual(argsFor({channel:'opencode'},model,false,'',cwd),base);
  assert.deepEqual(argsFor({channel:'opencode'},model,true,other,cwd),[...base,'--prompt',other]);
});

test('已授权工程初次启动只确认匹配的本目录，终端输入和旧菜单不能重复触发',t=>{
  const {cwd,other}=fixture(t);
  const sent=[],start=(ch='codex',root=cwd,signal)=>require('../../agent/role-process.cjs')
    .startupTrust(ch,root,b=>sent.push(b.toString()),signal);
  const menu=(folder,choice='› 1. Yes, I trust this folder   2. No, quit')=>
    Buffer.from('\x1b[?25lDo you trust the contents of this project?\r\n'+folder+'\n'+choice+'\nPress enter to continue');
  start().read(menu(other));
  start('codex',null).read(menu(cwd));
  start('opencode').read(menu(cwd));
  start().read(menu(cwd,'1. Yes, I trust this folder   › 2. No, quit'));
  start().read(Buffer.from('Yes, I trust this folder'));
  start().read(Buffer.concat([Buffer.from('login'),menu(cwd)]));
  const stopped=start();stopped.stop();stopped.read(menu(cwd));
  const ac=new AbortController(),aborted=start('codex',cwd,ac.signal);
  ac.abort();aborted.read(menu(cwd));
  assert.deepEqual(sent,[]);
  const normal=start(),input=menu(cwd);
  for(const byte of input)normal.read(Buffer.from([byte]));
  normal.read(input);
  assert.deepEqual(sent,['\r']);
  start('agy').read(menu(cwd,'> 1. Trust and continue  2. Cancel'));
  assert.deepEqual(sent,['\r','\r']);
});
