'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {tmp}=require('../../qa/lab.cjs'),CLI=require('../../agent/cli.cjs');
const Agy=require('../../agent/agy.cjs');
const id='gemini-4-neon-high',session='isolated-test';
const r={channel:'agy',mode:'read',terms:'subscription',model:'@role',endpoint:''};
const selected={...r,model:id,roleSelected:true};
const init={event:'init',conversation_id:session,init:{model:id,permission_mode:'strict'}};
const step={event:'step_update',step_update:{conversation_id:session,step_type:'agent_response',text_delta:'discard'}};
const done={event:'result',result:{conversation_id:session,status:'SUCCESS',num_turns:1,
  response:JSON.stringify({summary:'完成'}),usage:{input_tokens:6,output_tokens:3,cache_read_tokens:1,thinking_tokens:2}}};
const exit={confirmed:true,code:0,signal:null};
test('agy 驱动 · 只读目录仅采纳 stdout 的模型标识，角色调用只发送一条标准输入消息',async t=>{
  const inputs=[],events=[],prompt='私有输入\n{"event":"user","message":{"content":"嵌套"}}';
  const driver=CLI.cli({fixture:(resource,args)=>{
    inputs.push(args);
    const echo=value=>['-e','console.log('+JSON.stringify(value)+')'];
    if(args[0]==='--version')return echo('1.6.4');
    if(args[0]==='--help')return echo(Agy.features.join(' '));
    if(args[0]==='models')return ['-e','console.error("stderr-only\\tHidden");console.log('+
      JSON.stringify([id+'\tGemini Neon (High)','banner','../model\tInvalid','--flag\tInvalid',id+'\tDuplicate','x\tname\textra'].join('\r\n'))+')'];
    assert.equal(resource.model,id);
    assert.equal(args[args.indexOf('--model')+1],id);
    assert.ok(args.every(x=>!x.includes('私有输入')&&!x.includes('skip-permissions')));
    for(const k of ['--no-server','--disable-slash-commands','--sandbox'])assert.ok(args.includes(k));
    const s=JSON.parse(args[args.indexOf('--settings')+1]);
    assert.equal(s.useG1Credits,false);assert.equal(s.toolPermission,'strict');
    for(const k of ['command','mcp','read_file','write_file','read_url','execute_url'])assert.ok(s.permissions.deny.includes(k+'(*)'));
    return ['-e','const line=require("node:fs").readFileSync(0,"utf8");'+
      'require("node:assert/strict").deepEqual(line,'+JSON.stringify(JSON.stringify({event:'user',message:{content:prompt}})+'\n')+');'+
      'if(process.env.OPENCODE_CONFIG||process.env.GEMINI_API_KEY)process.exit(2);'+
      'console.log('+JSON.stringify([init,step,done].map(x=>JSON.stringify(x)).join('\n'))+');'];
  }});
  const version=await driver.probe(r,tmp(t),new AbortController().signal);
  assert.equal(version.version,'1.6.4');assert.deepEqual(version.catalog,[id]);
  assert.deepEqual(inputs,[['--version'],['--help'],['models']]);
  const job={resource:selected,version,input:prompt,dir:tmp(t),timeoutMs:10000,emit:x=>events.push(x)};
  for(const model of ['@role','other','../bin','--help']){
    assert.throws(()=>driver.start({...job,resource:{...selected,model}}),e=>e.reason==='NO_MODEL');
  }
  assert.throws(()=>driver.start({...job,resource:{...selected,mode:'patch'}}),e=>e.reason==='TERMS');
  const answer=await driver.start(job).done;
  assert.equal(answer.error,undefined);assert.equal(answer.observedModel,id);
  assert.deepEqual(answer.output,{summary:'完成'});assert.notEqual(answer.sessionRef,session);
  assert.deepEqual(answer.stats,{input:6,output:3,cached:1,reasoning:2});
  assert.deepEqual(events.map(e=>e.name),['start','response','finish']);assert.doesNotMatch(JSON.stringify(events),/私有输入|discard|完成/);
});
test('agy 驱动 · 校验权限、账号模型、会话、工具、非正常退出及单轮结果',()=>{
  function read(list,end=exit){
    const reader=CLI.observer('agy',()=>{},id);
    for(const item of list){
      try{reader.observe(JSON.stringify(item));}catch{return reader.result({...end,stopReason:'INVALID_OUTPUT'});}
    }
    return reader.result(end);
  }
  for(const invalid of [[done],[init],[init,init,done],[init,done,done],
    [{...init,init:{model:id,permission_mode:'always-proceed'}},done],
    [init,{...step,step_update:{...step.step_update,step_type:'tool'}},done],
    [init,{...step,step_update:{...step.step_update,subagent_info:{}}},done],
    [init,{...done,result:{...done.result,conversation_id:'other'}}],
    [init,{...done,result:{...done.result,num_turns:2}}],
    [init,{...done,result:{...done.result,response:'not json'}}]]){
    assert.equal(read(invalid).error,'INVALID_OUTPUT');
  }
  assert.equal(read([{...init,init:{...init.init,model:'different'}}]).error,'MODEL_MISMATCH');
  assert.equal(read([init,{...done,result:{...done.result,status:'ERROR',response:'429 quota'}}]).error,'QUOTA');
  assert.equal(read([init,done],{...exit,stopReason:'CANCELLED'}).error,'CANCELLED');
  assert.equal(read([init,done],{...exit,confirmed:false}).error,'UNCONFIRMED');
  assert.equal(read([init],{...exit,code:1,stderr:'authentication required'}).error,'LOGIN');
});
