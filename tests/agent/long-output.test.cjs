'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {tmp}=require('../../qa/lab.cjs');
const CLI=require('../../agent/cli.cjs'),Agy=require('../../agent/agy.cjs');
const {launch}=require('../../agent/managed-process.cjs');
const model='test-high',session='isolated-test';
const resource={channel:'agy',mode:'read',terms:'subscription',model:'@role',endpoint:''};
const initial={event:'init',conversation_id:session,init:{model,permission_mode:'proceed-in-sandbox'}};
const receipt=response=>({event:'result',result:{conversation_id:session,status:'SUCCESS',num_turns:8,model,response,
  usage:{input_tokens:7,output_tokens:6}}});
const answer=JSON.stringify({summary:'测试完成，未发布。',actions:[]});
const end={confirmed:true,code:0,signal:null};
async function project(t,body){
  const events=[];
  const driver=CLI.cli({fixture:(_,args)=>{
    const print=value=>['-e','console.log('+JSON.stringify(value)+')'];
    if(args[0]==='--version')return print('1.6.4');
    if(args[0]==='--help')return print(Agy.features.join(' '));
    if(args[0]==='models')return print(model+'\tTest (High)');
    return ['-e',[
      'const fs=require("node:fs");fs.readFileSync(0);',
      'function send(o){console.log(JSON.stringify(o));}',
      'send('+JSON.stringify(initial)+');',
      body,
      'process.stdout.write('+JSON.stringify(JSON.stringify(receipt(answer)))+');'
    ].join('\n')];
  }});
  const version=await driver.probe(resource,tmp(t),new AbortController().signal);
  const result=await driver.start({resource:{...resource,roleSelected:true,model},dir:tmp(t),version,
    workDir:tmp(t),emit:e=>events.push(e),input:'isolated test',timeoutMs:30000}).done;
  return {result,events};
}
test('工程流式 · 真实子进程累计多兆字节和单次巨型工具日志都保留最终回执',async t=>{
  const {result,events}=await project(t,[
    'const step={event:"step_update",step_update:{conversation_id:"isolated-test",step_type:"command",tool_name:"shell",tool_info:{output:"private".repeat(8192)}}};',
    'for(let i=0;i<100;i++)send(step);',
    'step.step_update.tool_info.output='+JSON.stringify('中文⚙️ " \\\n private ') +'.repeat(370000);',
    'step.step_update.tool_info.is_error=true;send(step);'
  ].join('\n'));
  assert.equal(result.error,undefined);
  assert.deepEqual(result.output,JSON.parse(answer));
  assert.equal(result.observedModel,model);
  assert.equal(result.stats.input,7);
  assert.equal(events.filter(e=>e.name==='tool').length,100);
  assert.equal(events.filter(e=>e.name==='tool-error').length,1);
  assert.doesNotMatch(JSON.stringify({events,result}),/private/);
});
test('工程流式 · 巨型日志尾部的未授权工具仍拒绝，不得跳过事件',async t=>{
  const {result}=await project(t,'send({event:"step_update",step_update:{tool_info:{output:"x".repeat(8000000)},conversation_id:"isolated-test",step_type:"tool",tool_name:"mcp"}});');
  assert.equal(result.error,'TOOL_DENIED');
  assert.equal(result.output,undefined);
});
test('工程流式 · 无法验证的超长事件不会杀进程，也不会接受后续成功',async t=>{
  const lines=[];
  const result=await launch({exe:process.execPath,cwd:tmp(t),args:['-e',
    'console.log(JSON.stringify({model:"x".repeat(6000000)}));console.log("done");'],
    timeoutMs:15000,projectStream:true,onLine:line=>lines.push(line)}).done;
  assert.equal(result.error,'BAD_STREAM');
  assert.equal(result.code,0);assert.equal(result.stopReason,'');
  assert.deepEqual(lines,['done']);
  const bounded=await launch({exe:process.execPath,cwd:tmp(t),args:['-e','console.log("x".repeat(1000))'],
    timeoutMs:15000,limit:100}).done;
  assert.equal(bounded.stopReason,'OUTPUT_LIMIT');
});
test('工程汇报 · 长摘要保留首尾和授权操作，不影响普通短报告，残缺 JSON 不算完成',()=>{
  function reply(text){
    const parser=CLI.observer('agy',()=>{},model,undefined,true);
    parser.observe(JSON.stringify(initial));
    try{parser.observe(JSON.stringify(receipt(text)));}catch{return parser.result({...end,stopReason:'INVALID_OUTPUT'});}
    return parser.result(end);
  }
  const summary='开头：'+'📦'.repeat(36000)+'末尾：仍有测试失败。';
  const actions=Array.from({length:6},(_,i)=>({type:'task',title:'测试 '+i}));
  for(const [raw,expected] of [[summary,[]],[JSON.stringify({summary,actions}),actions]]){
    const {output}=reply(raw);
    assert.ok(output.summary.length<=4000&&output.summary.isWellFormed());
    assert.match(output.summary,/^开头：.*省略.*仍有测试失败。$/s);
    assert.deepEqual(output.actions,expected);
  }
  assert.equal(reply('{"summary":"写了一半').error,'BAD_ANSWER');
  assert.deepEqual(reply('~~~ JSON\n'+answer+'\n~~~').output,JSON.parse(answer));
  assert.equal(reply('~~~json\n'+answer+'\n\x60\x60\x60').error,'BAD_ANSWER');
  assert.equal(reply('{"summary":"报告","actions":[{"type":""}]}').error,'BAD_ANSWER');
  assert.equal(reply(summary+'password=private_value').error,'UNSAFE_ANSWER');
  assert.deepEqual(reply('清单核实完成').output,{summary:'清单核实完成',actions:[]});
});
