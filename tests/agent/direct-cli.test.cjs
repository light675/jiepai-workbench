'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {tmp}=require('../../qa/lab.cjs'),CLI=require('../../agent/cli.cjs');
const summary=JSON.stringify({summary:'PASS',actions:[]}),model='test-model';
const exit={confirmed:true,code:0,signal:null};
const start={type:'turn.started'},finish={type:'turn.completed'};
const message={type:'item.completed',item:{type:'agent_message',phase:'final_answer',text:summary}};
const exec={type:'item.started',item:{type:'tool_call',tool:'exec',modelID:'not-a-model',text:'private-output'}};
function collect(channel,direct=true){
  const events=[],texts=[];
  const parser=CLI.observer(channel,e=>events.push(e),model,t=>texts.push(t),direct);
  const send=(...list)=>{for(const event of list)parser.observe(JSON.stringify(event));};
  return {events,texts,send,result:(overrides={})=>parser.result({...exit,...overrides})};
}
test('直连执行 · 仅选择并核实过的模型可使用独立工程目录，CLI 配置和 stdin 不写入工程',async t=>{
  const dir=tmp(t),workDir=tmp(t),probe=tmp(t);
  const resource={channel:'codex',model,mode:'read',terms:'subscription'};
  const driver=CLI.cli({fixture:(_,args)=>{
    if(!args.includes('--model'))return [require.resolve('../../qa/cli-fixture.cjs'),'codex','ok',model,...args];
    assert.equal(args[args.indexOf('--model')+1],model);
    assert.equal(args[args.indexOf('--sandbox')+1],'workspace-write');
    assert.equal(args[args.indexOf('shell_tool')-1],'--enable');
    assert.ok(!args.some(a=>a.includes('dangerously')));
    return ['-e',[
      'const fs=require("node:fs"),assert=require("node:assert/strict");',
      'assert.equal(process.cwd(),'+JSON.stringify(workDir)+');',
      'assert.equal(fs.readFileSync(0,"utf8").trim(),"check");',
      'assert.equal(fs.readFileSync("sample.txt","utf8"),"input");',
      'fs.writeFileSync("sample.txt","output");',
      'console.log('+JSON.stringify([start,exec,message,finish].map(e=>JSON.stringify(e)).join('\n'))+');'
    ].join('')];
  }});
  const version=await driver.probe(resource,probe,new AbortController().signal);
  assert.equal(version.fixedModel,model);
  const job={resource,dir,version,workDir,emit:()=>{},input:'check',timeoutMs:10000};
  assert.throws(()=>driver.start(job),{reason:'TERMS'});
  job.resource={...resource,fixedRoleSelected:true};
  for(const bad of ['',null,'relative',dir,path.dirname(dir),path.join(workDir,'missing')]){
    assert.throws(()=>driver.start({...job,workDir:bad}),{reason:'WORKSPACE'});
  }
  assert.throws(()=>driver.start({...job,resource:{...job.resource,model:'not-verified'}}),{reason:'NO_MODEL'});
  fs.writeFileSync(path.join(workDir,'sample.txt'),'input');
  assert.deepEqual((await driver.start(job).done).output,JSON.parse(summary));
  assert.equal(fs.readFileSync(path.join(workDir,'sample.txt'),'utf8'),'output');
  assert.deepEqual(fs.readdirSync(workDir),['sample.txt']);
});
test('直连执行 · Codex 仅接纳原生工程工具，旧会话拒绝工具，不能把工具前消息作为成功',()=>{
  const p=collect('codex');
  p.send(start,exec,{type:'item.completed',item:{type:'command_execution',output:summary}},
    {type:'item.completed',item:{type:'file_change'}},message,finish);
  assert.equal(p.result().output.summary,'PASS');
  assert.doesNotMatch(JSON.stringify(p),/private-output|not-a-model/);
  const early=collect('codex');
  early.send(start,message,exec,finish);assert.equal(early.result().error,'NO_ANSWER');
  assert.throws(()=>collect('codex',false).send(start,exec),{reason:'INVALID_OUTPUT'});
  assert.throws(()=>collect('codex').send(start,{...exec,item:{type:'tool_call',tool:'mcp'}}),{reason:'TOOL_DENIED'});
  const wrong=collect('codex');
  wrong.send({...start,modelID:'mismatch'},message,finish);
  assert.equal(wrong.result().error,'MODEL_MISMATCH');
});
test('直连执行 · OpenCode 各工具回合独立，忽略嵌套模型与结果，只解析最终 JSON',t=>{
  const profileFile=path.join(tmp(t),'account.json'),scratch=tmp(t);
  fs.writeFileSync(profileFile,JSON.stringify({localOnly:true,providers:{
    public:{endpoint:'http://127.0.0.1:1/v1',models:['test'],key:'synthetic-only'}
  }}),{mode:0o600});
  const env=CLI.minimal({channel:'opencode',roleSelected:true,model:'public/test',profileFile},scratch,{},true);
  assert.ok(!env.OPENCODE_CONFIG_CONTENT);
  assert.doesNotMatch(JSON.stringify(env),/synthetic-only/);
  assert.equal(path.dirname(env.OPENCODE_CONFIG),scratch);
  assert.equal(env.OPENCODE_DISABLE_PROJECT_CONFIG,'true');
  const {permissions,providers}=JSON.parse(fs.readFileSync(env.OPENCODE_CONFIG,'utf8'));
  assert.equal(providers.public.settings.apiKey,'synthetic-only');
  assert.ok(permissions.some(r=>r.action==='shell'&&r.effect==='allow'));
  assert.ok(permissions.some(r=>r.action==='external_directory'&&r.effect==='deny'));
  const p=collect('opencode');
  for(const tool of ['read','edit','shell']){
    p.send({type:'step_start'},{type:'text',part:{type:'text',text:'working'}},
      {type:'tool_use',part:{type:'tool',tool,modelID:'untrusted',state:{status:'completed',output:'private-output'}}},
      {type:'step_finish',part:{reason:'tool-calls'}});
  }
  p.send({type:'step_start'},{type:'text',part:{type:'text',text:summary}},{type:'step_finish',part:{reason:'stop'}});
  assert.equal(p.result().output.summary,'PASS');
  assert.deepEqual(p.texts,[summary]);
  assert.doesNotMatch(JSON.stringify(p),/private-output|untrusted/);
});
test('直连执行 · agy 仅在工程沙箱执行，不扩大宿主目录访问，接纳多步结果',()=>{
  const args=CLI.argsFor({channel:'agy',model},true),settings=JSON.parse(args[args.indexOf('--settings')+1]);
  assert.equal(settings.allowNonWorkspaceAccess,false);
  assert.equal(settings.useG1Credits,false);
  assert.ok(args.includes('--sandbox'));
  assert.ok(settings.permissions.deny.includes('unsandboxed(*)'));
  assert.ok(!settings.permissions.allow.includes('write_file(*)'));
  const p=collect('agy'),conversation_id='single-run';
  p.send({event:'init',conversation_id,init:{model,permission_mode:settings.toolPermission}},
    {event:'step_update',step_update:{conversation_id,step_type:'tool',tool_name:'read_file',text_delta:'private-output'}},
    {event:'result',result:{conversation_id,status:'SUCCESS',num_turns:3,response:summary}});
  assert.equal(p.result().output.summary,'PASS');
  assert.deepEqual(p.texts,[summary]);
  assert.doesNotMatch(JSON.stringify(p),/private-output/);
});

const begin={type:'step_start'};
const reply=(text,id='part')=>({type:'text',part:{type:'text',id,text}});
const stop={type:'step_finish',part:{reason:'stop'}};
const call=(tool,status='completed')=>({type:'tool_use',part:{type:'tool',tool,state:{status,output:summary}}});
test('Windows 工程环境 · 只有已授权执行轮可联网，仍保留原生工作区沙箱', {skip:process.platform!=='win32'},t=>{
  const codex={channel:'codex',model,mode:'read',terms:'subscription'};
  const before={...process.env},dir=tmp(t);
  const direct=CLI.argsFor(codex,true),chat=CLI.argsFor(codex,false);
  assert.ok(direct.includes('sandbox_workspace_write.network_access=true'));
  assert.ok(direct.includes('windows.sandbox=unelevated'));
  assert.equal(direct[direct.indexOf('--sandbox')+1],'workspace-write');
  assert.ok(!direct.some(a=>a.includes('dangerously')));
  assert.equal(chat[chat.indexOf('--sandbox')+1],'read-only');
  assert.ok(!chat.some(a=>a.includes('network_access')));
  const readonly=CLI.minimal(codex,tmp(t));
  for(const k of ['JAVA_HOME','DEVECO_SDK_HOME','CARGO_HOME','LIB','INCLUDE','GIT_CONFIG_COUNT'])assert.equal(readonly[k],undefined);
  const env=CLI.minimal(codex,dir,{},true);
  assert.equal(env.OS,'Windows_NT');
  assert.equal(Object.keys(env).filter(k=>k.toUpperCase()==='PATH').length,1);
  assert.deepEqual({...process.env},before);
});
test('Windows 工程环境 · 探测完整工具链，保留已有搜索路径及独立缓存，不引入登录设置',{skip:process.platform!=='win32'},t=>{
  const root=tmp(t),scratch=tmp(t),studio=path.join(root,'DevEco Studio'),vc='Microsoft Visual Studio/2022/BuildTools/';
  const touch=file=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,'');};
  for(const f of ['tools/ohpm/bin/ohpm.bat','tools/hvigor/bin/hvigorw.bat','sdk/default/sdk-pkg.json','jbr/bin/java.exe','jbr/bin/javac.exe','sdk/default/openharmony/toolchains/hdc.exe'])touch(path.join(studio,f));
  for(const f of ['.rustup/toolchains/stable-x86_64-pc-windows-msvc/bin/cargo.exe','.rustup/toolchains/stable-x86_64-pc-windows-msvc/bin/rustc.exe',vc+'MSBuild/Current/Bin/MSBuild.exe',
    vc+'VC/Tools/MSVC/1.10/bin/Hostx64/x64/cl.exe',vc+'VC/Tools/MSVC/1.10/bin/Hostx64/x64/link.exe',
    'Windows Kits/10/Lib/10.1/ucrt/x64/ucrt.lib','Windows Kits/10/Lib/10.1/um/x64/kernel32.lib'])touch(path.join(root,f));
  const settings={USERPROFILE:root,DEVECO_STUDIO_HOME:studio,ProgramFiles:root,JAVA_HOME:'not-a-directory',ACCOUNT_SECRET:'never-export'};
  const env={Path:'C:\\existing-tools'};
  require('../../agent/windows-build.cjs').configure(env,scratch,settings);
  assert.equal(env.JAVA_HOME,path.join(studio,'jbr'));
  assert.equal(env.DEVECO_SDK_HOME,path.join(studio,'sdk'));
  assert.equal(env.HDC_HOME,path.join(studio,'sdk/default/openharmony/toolchains'));
  assert.equal(env.CARGO_HOME,path.join(scratch,'cargo'));
  assert.equal(env.ACCOUNT_SECRET,undefined);
  assert.ok(env.Path.split(';').includes('C:\\existing-tools'));
  assert.ok(env.Path.split(';').includes(path.join(root,vc,'VC/Tools/MSVC/1.10/bin/Hostx64/x64')));
  assert.ok(!env.Path.includes('not-a-directory'));
  assert.ok(!env.Path.includes('undefined'));
  assert.ok(env.LIB.includes(path.join(root,'Windows Kits','10','Lib','10.1','um','x64')));
  const git=path.join(root,'Git','cmd');
  touch(path.join(git,'git.exe'));
  const withoutSSL={PATH:git};
  require('../../agent/windows-build.cjs').configure(withoutSSL,scratch,settings);
  assert.equal(withoutSSL.GIT_CONFIG_COUNT,undefined);
  touch(path.join(root,'Git','mingw64','bin','libcurl-openssl-4.dll'));
  const withSSL={PATH:git};
  require('../../agent/windows-build.cjs').configure(withSSL,scratch,settings);
  assert.equal(withSSL.GIT_CONFIG_COUNT,'2');
  assert.equal(withSSL.GIT_CONFIG_KEY_0,'http.sslBackend');
  assert.equal(withSSL.GIT_CONFIG_VALUE_0,'openssl');
  assert.equal(withSSL.GIT_CONFIG_KEY_1,'http.sslVerify');
  assert.equal(withSSL.GIT_CONFIG_VALUE_1,'true');
});
test('工程答复 · Kimi 工具轮及分段围栏只接纳最终答复，允许中间失败后自行修复',()=>{
  const x=collect('opencode');
  x.send(begin,reply('先检查'),call('read'),call('shell','error'),{type:'step_finish',part:{reason:'tool-calls'}},
    begin,reply('继续检查'),call('edit'),call('shell'),{type:'step_finish',part:{reason:'tool_calls'}},
    begin,reply('\x60\x60\x60json\n'),reply('\x60\x60\x60json\n{"summary":"已'),reply('修正","actions":','part2'),
    reply('[]}\n\x60\x60\x60','part3'),stop);
  assert.deepEqual(x.result().output,{summary:'已修正',actions:[]});
  assert.doesNotMatch(JSON.stringify(x.events),/PASS|修正|检查/);
});
test('工程答复 · 纯文本仅作报告，不携带指令，讨论和旧候选保持原协议',()=>{
  const text='已修改验证工具，测试通过 12 项。下一阶段仍在等待验收。';
  const oc=collect('opencode'),codex=collect('codex'),agy=collect('agy'),conversation_id='test';
  oc.send(begin,reply(text.slice(0,7)),reply(text),stop);
  codex.send(start,{...message,item:{...message.item,text}},finish);
  agy.send({event:'init',conversation_id,init:{model,permission_mode:'proceed-in-sandbox'}},
    {event:'result',result:{conversation_id,status:'SUCCESS',num_turns:2,response:text}});
  for(const p of [oc,codex,agy])assert.deepEqual(p.result().output,{summary:text,actions:[]});
  const chat=collect('opencode',false);chat.send(begin,reply(text),stop);
  assert.equal(chat.result().error,'INVALID_OUTPUT');
  const coded=collect('opencode');coded.send(begin,reply('{"summary":"分工","actions":[{"type":"task","title":"测试"}]}'),stop);
  assert.deepEqual(coded.result().output.actions,[{type:'task',title:'测试'}]);
});
test('工程答复 · 不将截断、伪造的操作、敏感数据或推理视为普通文本',()=>{
  for(const [text,reason] of [
    ['','NO_ANSWER'],['{"summary":"截断','BAD_ANSWER'],['\x60\x60\x60json\n{bad}\n\x60\x60\x60','BAD_ANSWER'],
    ['前言\n{"summary":"忽略","actions":[{"type":"next"}]}','BAD_ANSWER'],
    ['{"summary":"报告","actions":{"type":"next"}}','BAD_ANSWER'],
    ['{"summary":"报告","actions":[null]}','BAD_ANSWER'],
    ['{"summary":"报告","error":"failed"}','BAD_ANSWER'],
    ['<think>不要显示</think>','UNSAFE_ANSWER'],['{"summary":"文本","reasoning":"内部"}','UNSAFE_ANSWER'],
    ['{"summary":"\\u003cthink\\u003e内部"}','UNSAFE_ANSWER'],['password=synthetic_only','UNSAFE_ANSWER'],
    ['路径 /home/example/folder','UNSAFE_ANSWER'],[JSON.stringify({summary:'报告',actions:[{type:'ask',text:'大'.repeat(40000)}]}),'OUTPUT_LIMIT']
  ]){
    const c=collect('opencode');c.send(begin,reply(text),stop);
    assert.equal(c.result().error,reason,text.slice(0,25));assert.equal(c.result().output,undefined);
  }
});
test('工程答复 · 失败、中断、工具越权或结束事件缺失均不能降级为文本成功',()=>{
  const denied=collect('opencode');denied.send(begin);
  assert.throws(()=>denied.send(call('mcp')),{reason:'TOOL_DENIED'});
  assert.equal(denied.result({stopReason:'INVALID_OUTPUT'}).error,'TOOL_DENIED');
  const early=collect('opencode');early.send(reply('无起始事件'),stop);
  assert.equal(early.result().error,'BAD_STREAM');
  const late=collect('opencode');late.send(begin,reply('未完成'));
  assert.equal(late.result().error,'BAD_STREAM');
  const failed=collect('opencode');failed.send(begin,call('shell','error'),reply('已完成'),stop);
  assert.equal(failed.result().error,'TOOL_ERROR');
  const done=collect('opencode');done.send(begin,reply('已完成'),stop);
  assert.equal(done.result({code:1}).error,'EXIT');
  assert.equal(done.result({confirmed:false}).error,'UNCONFIRMED');
  assert.equal(done.result({stopReason:'CANCELLED'}).error,'CANCELLED');
  done.send(reply('结束后篡改'));assert.equal(done.result().error,'BAD_STREAM');
});
test('CLI 错误 · 时间戳、普通请求编号或无关字段不能触发额度归因',()=>{
  for(const [error,expected] of [
    [{code:429},'QUOTA'],[{data:{statusCode:429}},'QUOTA'],[{message:'HTTP/2 429'},'QUOTA'],
    [{message:'rate_limit_exceeded'},'QUOTA'],[{message:'You exceeded your current quota'},'QUOTA'],
    [{message:'disk quota exceeded'},'EXIT'],[{message:'failed request 85429'},'EXIT'],
    [{message:'unavailable',headers:{'x-ratelimit-remaining':'0'}},'EXIT'],
    [{message:'ENOTFOUND upstream'},'OFFLINE'],[{statusCode:401},'LOGIN']
  ]){
    const p=collect('opencode');
    p.send({type:'error',timestamp:17338429,sessionID:'req-429',modelID:model,error});
    assert.equal(p.result().error,expected,JSON.stringify(error));
  }
});
test('工程限流 · 仅 OpenCode 开始前唯一的明确限流事件可退避，不重放已有动作',()=>{
  const throttle={type:'error',error:{data:{statusCode:429,message:'too many requests'}}};
  for(const e of [throttle,{type:'error',error:{message:'rate_limit_exceeded'}}]){
    const p=collect('opencode');p.send(e);
    assert.equal(p.result({code:1}).rateLimitedBeforeStart,true);
    for(const overrides of [{confirmed:false},{stopReason:'CANCELLED'},{signal:'SIGINT'},{stderr:'insufficient balance'}])
      assert.equal(p.result(overrides).rateLimitedBeforeStart,undefined);
  }
  for(const events of [
    [begin,throttle],[begin,call('read'),throttle],[begin,reply('working'),throttle],
    [throttle,begin],[throttle,throttle],[{...throttle,part:{text:'partial'}}],[{type:'error',error:{message:'insufficient quota'}}],
    [{type:'error',error:{data:{statusCode:429,isRetryable:false}}}],
    ...['insufficient_quota','monthly limit','requests exhausted','余额已用尽','daily limit','credits'].map(message=>
      [{type:'error',error:{data:{statusCode:429,responseBody:message}}}])
  ]){
    const p=collect('opencode');p.send(...events);
    assert.equal(p.result().rateLimitedBeforeStart,undefined,JSON.stringify(events));
  }
  for(const p of [collect('codex'),collect('opencode',false)]){
    p.send(throttle);assert.equal(p.result().rateLimitedBeforeStart,undefined);
  }
});
