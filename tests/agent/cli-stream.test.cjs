'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {tmp}=require('../../qa/lab.cjs');
const CLI=require('../../agent/cli.cjs'),Agy=require('../../agent/agy.cjs');
const {fixture,driver}=require('../../qa/real-lab.cjs');
const prefix='{"summary":"总设计师',full=prefix+'已收到","actions":[]}';
const exit={confirmed:true,code:0,signal:null};
const session='fixture-only',model='test-model';
const init={event:'init',conversation_id:session,init:{permission_mode:'strict',model}};
const step=(text_delta,o={})=>({event:'step_update',step_update:{conversation_id:session,step_index:2,
  state:'ACTIVE',step_type:'agent_response',text_delta,...o}});
const result=response=>({event:'result',result:{conversation_id:session,status:'SUCCESS',model,num_turns:1,response}});
function observe(channel,onText){
  const texts=[],events=[];
  const reader=CLI.observer(channel,e=>events.push(e),model,onText||((text)=>texts.push(text)));
  return {send:(...items)=>items.forEach(e=>reader.observe(JSON.stringify(e))),texts,events,done:()=>reader.result(exit)};
}
test('流式回答 · agy 子进程真实 JSONL 分包只累积 agent_response，最终结果校准，状态事件不带正文',async t=>{
  const packets=[init,step('{"summary":"输入"}',{step_type:'user_input'}),step('',{thinking_delta:'内部推理'}),
    step(prefix),step('已收到',{thinking_delta:'隐藏'}),step('","actions":[]}',{state:'DONE'}),
    step('{"summary":"记录"}',{step_type:'checkpoint'}),result(full)];
  const d=CLI.cli({fixture:(_resource,args)=>{
    const echo=text=>['-e','console.log('+JSON.stringify(text)+')'];
    if(args[0]==='--version')return echo('1.6.4');
    if(args[0]==='--help')return echo(Agy.features.join(' '));
    if(args[0]==='models')return echo(model+'\tFixture');
    return ['-e','require("node:fs").readFileSync(0);console.error("private stderr");'+
      'const data=Buffer.from('+JSON.stringify(packets.map(x=>JSON.stringify(x)).join('\r\n'))+');'+
      'const i=data.indexOf("总")+1;process.stdout.write(data.subarray(0,i));setImmediate(()=>process.stdout.write(data.subarray(i)));'];
  }});
  const resource={channel:'agy',terms:'subscription',mode:'read',model:'@role'};
  const version=await d.probe(resource,tmp(t),new AbortController().signal);
  const texts=[],timeline=[];
  const run=d.start({resource:{...resource,roleSelected:true,model},dir:tmp(t),input:'输入',timeoutMs:5000,version,
    onText:x=>{texts.push(x);timeline.push('preview');},emit:e=>timeline.push(e)});
  const receipt=await run.done;
  assert.equal(receipt.error,undefined);
  assert.deepEqual(texts,[prefix,prefix+'已收到',full]);
  assert.equal(timeline.at(-1).name,'finish');assert.ok(timeline.indexOf('preview')>0);
  assert.doesNotMatch(JSON.stringify(timeline),/输入|总设计师|内部推理|隐藏|记录|private/);
  assert.deepEqual(receipt.output,JSON.parse(full));
  const short=observe('agy');
  short.send(init,result(full));assert.deepEqual(short.texts,[full]);
  const corrected=observe('agy');
  corrected.send(init,step(prefix),result('{"summary":"更正"}'));
  assert.deepEqual(corrected.texts,[prefix,'{"summary":"更正"}']);
});
test('流式回答 · OpenCode 只收助手文本，分段累积与同 ID 快照增量互不重复',()=>{
  const x=observe('opencode'),text=(id,text,o={})=>({type:'text',part:{type:'text',id,text,...o}});
  x.send({type:'step_start',modelID:model},{type:'reasoning',part:{type:'reasoning',text:full}},
    text('0',full,{synthetic:true}),text('0',full,{role:'user'}),text('0',full,{type:'reasoning'}),
    text('1',prefix),text('1',prefix+'已收到'),text('1',prefix+'已收到'),text('2','","actions":[]}'));
  assert.deepEqual(x.texts,[prefix,prefix+'已收到',full]);
  x.send({type:'step_finish',part:{reason:'stop'}});
  assert.deepEqual(x.done().output,JSON.parse(full));
  assert.doesNotMatch(JSON.stringify(x.events),/总设计师|summary/);
});
test('流式回答 · Codex 按真实 agent_message 快照更新，未报告阶段时只交付最终一条',()=>{
  const x=observe('codex'),item=(type,text,phase)=>({type,item:{type:'agent_message',text,phase}});
  x.send({type:'turn.started'},item('item.completed','{"summary":"过程"}','commentary'),
    {type:'item.completed',item:{type:'reasoning',text:full}},item('item.updated',prefix,'final_answer'));
  assert.deepEqual(x.texts,[prefix]);
  x.send(item('item.completed',full,'final_answer'),{type:'turn.completed'});
  assert.deepEqual(x.texts,[prefix,full]);assert.deepEqual(x.done().output,JSON.parse(full));
  const legacy=observe('codex');
  legacy.send({type:'turn.started'},item('item.completed','{"summary":"不是结果"}'),item('item.completed',full));
  assert.deepEqual(legacy.texts,[]);
  legacy.send({type:'turn.completed'});assert.deepEqual(legacy.texts,[full]);
  const notFinal=observe('codex');
  notFinal.send({type:'turn.started'},item('item.completed',full,'commentary'),{type:'turn.completed'});
  assert.equal(notFinal.done().error,'INVALID_OUTPUT');assert.deepEqual(notFinal.texts,[]);
});
test('流式回答 · 凭据、提示词、工具、错账号与会话越界不得产生正文，预览失败不改变结果',()=>{
  for(const text of ['{"summary":"Bearer example-fixture-value"}','{"summary":"\\u0073k-example-fixture-value"}',
    '{"summary":"<think>不要展示</think>"}','{"summary":"ok","prompt":"用户指令"}','{"summary":"password=test-only"}']){
    const x=observe('agy');
    x.send(init,step(text),result(text));assert.deepEqual(x.texts,[]);
  }
  for(const patch of [{tool_name:'tool'},{subagent_info:{}},{conversation_id:'other'}]){
    const x=observe('agy');x.send(init);
    assert.throws(()=>x.send(step(full,patch)));assert.deepEqual(x.texts,[]);
  }
  const wrong=observe('opencode');
  wrong.send({type:'step_start',modelID:'wrong'},{type:'text',part:{type:'text',text:full}});
  assert.deepEqual(wrong.texts,[]);
  for(const fn of [()=>{throw Error('disconnected');},async()=>{throw Error('disconnected');}]){
    const x=observe('agy',fn);x.send(init,step(prefix),result(full));assert.deepEqual(x.done().output,JSON.parse(full));
  }
});
test('流式回答 · 无增量的 Codex 与 OpenCode 子进程只回调一次，诊断输出不进入答案',async t=>{
  for(const channel of ['codex','opencode']){
    const d=driver('stderr'),r=fixture(channel),signal=new AbortController().signal;
    const version=await d.probe(r,tmp(t),signal),texts=[];
    const receipt=await d.start({version,resource:r,input:'APPROVED INPUT',dir:tmp(t),signal,
      timeoutMs:5000,emit:()=>{},onText:x=>texts.push(x)}).done;
    assert.equal(receipt.error,undefined);
    assert.deepEqual(texts,[JSON.stringify(receipt.output)]);assert.doesNotMatch(texts[0],/Bearer/);
  }
});
test('agy 目录 · 成功退出仍需拒绝 stdout 或 stderr 的未登录和默认目录，不返回诊断内容',async t=>{
  const r={channel:'agy',terms:'subscription',mode:'read',model:'@role'};
  const catalog=model+'\tFixture';
  const banner='private payload, not for display';
  const probe=(stdout,stderr)=>{
    const d=CLI.cli({fixture:(_resource,args)=>{
      const output=args[0]==='--version'?'1.6.4':args[0]==='--help'?Agy.features.join(' '):stdout;
      return ['-e','console.log('+JSON.stringify(output)+');console.error('+JSON.stringify(args[0]==='models'?stderr:'')+');'];
    }});
    return d.probe(r,tmp(t),new AbortController().signal);
  };
  for(const [warning,reason,onStdout] of [
    ['\x1b[33mNot logged in\x1b[0m. Showing default models.','LOGIN',false],
    ['You are not signed in.','LOGIN',true],
    ['Authentication required.','LOGIN',false],
    ['Could not connect. Falling back to cached models.','OFFLINE',false],
    ['Showing built-in models.','OFFLINE',true]
  ]){
    const msg=warning+'\n'+banner;
    assert.deepEqual(Agy.models(msg+'\n'+catalog),[]);
    await assert.rejects(probe(onStdout?msg+'\n'+catalog:catalog,onStdout?'':msg),
      e=>e.reason===reason&&!e.message.includes(banner));
  }
  const ok=await probe(catalog,'diagnostic-only\tIgnore me');
  assert.deepEqual(ok.catalog,[model]);assert.equal(ok.verified,false);
});
