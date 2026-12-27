'use strict';
// A process double. This file is never a configured executable or packaged runtime entry.
const [channel,scenario,model,...args]=process.argv.slice(2);
const codex=channel==='codex';
function send(item){console.log(JSON.stringify(item));}
if(args[0]==='--version'){
  console.log(codex?'codex-cli 0.180.0':'opencode v2.6.7');process.exit(0);
}
if(args.includes('--help')){
  if(scenario==='old')console.log('--help');
  else console.log('--json --sandbox read-only --ephemeral --ignore-user-config --ignore-rules --no-subagents --no-read-memories --web-search --disable --reasoning-summary --model --standalone --format --archived');
  process.exit(0);
}
if(args[0]==='login'){console.error(scenario==='login'?'Not logged in':'Logged in using ChatGPT');process.exit(0);}
if(args[0]==='debug'){send({models:[{slug:scenario==='missing'?'absent':model},{slug:'reserved-hidden',visibility:'hide'}]});process.exit(0);}
if(args[0]==='models'){console.log(scenario==='missing'?'absent':model);process.exit(0);}
let input='';
process.stdin.setEncoding('utf8');process.stdin.on('data',s=>input+=s);
process.stdin.on('end',()=>{
  if(!input.includes('APPROVED INPUT')||process.env.OPENAI_API_KEY||process.env.JIEPAI_DATA_DIR)process.exit(9);
  if(codex&&(!args.includes('read-only')||!args.includes('shell_tool')||args.at(-1)!=='-'))process.exit(8);
  if(!codex&&!args.includes('--standalone'))process.exit(7);
  if(scenario==='exit'){console.error('synthetic error only');process.exit(12);}
  if(scenario==='quota'){send({type:'error',error:{message:'insufficient quota'}});process.exit(1);}
  if(scenario==='bad'){console.log('#bad-output');process.exit(0);}
  send(codex?{type:'turn.started',model}:{type:'step_start',sessionID:'private-fixture',modelID:model});
  if(scenario==='slow'){setTimeout(()=>{},30000);return;}
  if(scenario==='tool'){send({type:'tool_use',part:{type:'tool',tool:'shell'}});return;}
  const output={summary:'替身产物，用于校验参数与状态',file:'src/retry.cjs',evidence:'return 1;',edits:[]};
  if(!codex||scenario==='codex-patch')output.edits=[{file:output.file,before:'return 1;',after:'return 3;'}];
  if(scenario==='proof')output.evidence='not in file';
  if(scenario==='badfile')output.edits[0].file='../other.cjs';
  if(scenario==='sensitive')output.summary='Bearer '+'test-credential-'.repeat(3);
  if(scenario==='stderr')console.error('Bearer '+'test-credential-'.repeat(3));
  const text=JSON.stringify(scenario==='breakdown'?{summary:'替身提案',tasks:[
    {title:'前置协议',phase:'一',after:0,acceptance:'检查编号'},{title:'重连实现',phase:'二',after:1,acceptance:'独立重连复验'}
  ]}:output);
  if(codex){
    send({type:'item.completed',item:{type:'agent_message',text}});
    if(scenario!=='partial')send({type:'turn.completed',usage:{input_tokens:13,output_tokens:11}});
  }else{
    send({type:'text',part:{type:'text',text}});
    send({type:'step_finish',part:{reason:'stop',tokens:{input:13,output:11}}});
  }
});
