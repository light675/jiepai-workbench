'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {tmp}=require('../../qa/lab.cjs');
const CLI=require('../../agent/cli.cjs'),Agy=require('../../agent/agy.cjs');
const R=require('../../agent/reasoning.cjs'),Roles=require('../../agent/role-models.cjs');
const echo=v=>['-e','console.log('+JSON.stringify(v)+')'];
const codex={channel:'codex',terms:'subscription',mode:'read',model:'@role'};
const codexHelp='--json --sandbox read-only --ephemeral --ignore-user-config --ignore-rules --no-subagents --no-read-memories --web-search --disable --model --reasoning-summary';
const catalog=[{slug:'example',visibility:'list',default_reasoning_level:'low',
  supported_reasoning_levels:[{effort:'high',description:'private information'},{effort:'low'},'ultra','invalid']},
  {slug:'other',supported_reasoning_levels:['medium']},{slug:'unavailable',visibility:'hide',supported_reasoning_levels:['low']}];
test('Codex · 从账号的模型清单读取档位，内置参数优先，旧 CLI 使用进程内配置，默认请求不附加参数',async t=>{
  let launched=0;
  const driver=CLI.cli({fixture:(_,args)=>{
    if(args[0]==='--version')return echo('codex-cli 0.180.0');
    if(args[1]==='--help')return echo(codexHelp+' --config --effort <LEVEL>');
    if(args[0]==='login')return echo('Logged in using ChatGPT');
    if(args[0]==='debug')return echo(JSON.stringify({models:catalog}));
    launched++;
    assert.deepEqual(args.slice(-5),['--model','example','--effort','high','-']);
    assert.ok(!args.join(' ').includes('model_reasoning_effort'));
    return echo([{type:'turn.started'},{type:'item.completed',item:{type:'agent_message',text:'{"summary":"ok"}'}},
      {type:'turn.completed'}].map(e=>JSON.stringify(e)).join('\n'));
  }});
  const version=await driver.probe(codex,tmp(t),new AbortController().signal);
  assert.deepEqual(version.reasoning,{example:{levels:['low','high','ultra'],defaultLevel:'low'},other:{levels:['medium'],defaultLevel:''}});
  assert.equal(version.effortFlag,true);
  const fixed={...codex,model:'example'};
  const old={fixedModel:'example',reasoning:R.codex(catalog,['example'],codexHelp+' -c, --config')};
  assert.deepEqual(R.codex(catalog,['example'],codexHelp),{});
  assert.deepEqual(CLI.argsFor({...fixed,effort:'low'},false,old).slice(-3),['-c','model_reasoning_effort="low"','-']);
  assert.deepEqual(CLI.argsFor({...fixed,effort:'default'},true,version),CLI.argsFor(fixed,true));
  assert.equal(R.validate(fixed,undefined,version),'default');
  const job={resource:{...fixed,roleSelected:true,effort:'high'},dir:tmp(t),input:'go',emit:()=>{},version,timeoutMs:10000};
  for(const effort of ['medium','--config',null,{},false,'HIGH','']){
    assert.throws(()=>driver.start({...job,resource:{...job.resource,effort}}),{reason:'EFFORT'});
  }
  assert.equal(launched,0);
  const result=await driver.start(job).done;
  assert.equal(result.error,undefined);assert.equal(result.output.summary,'ok');assert.equal(launched,1);
});
test('agy · 只允许已列出的同系列档位，发送完整型号，严格核对 init 回执',async t=>{
  const r={...codex,channel:'agy'},session='qa',catalog=['gemini-4-neon-low','gemini-4-neon-high','gemini-4-neon-xhigh','other-medium'];
  const help=Agy.features.join(' ')+'\n  --effort Reasoning effort (none|low|medium|high|xhigh|max)';
  const driver=CLI.cli({fixture:(_,args)=>{
    if(args[0]==='--version')return echo('1.6.4');
    if(args[0]==='--help')return echo(help);
    if(args[0]==='models')return echo(catalog.map(s=>s+'\tModel').join('\n'));
    assert.deepEqual(args.slice(3,5),['--model','gemini-4-neon-low']);
    assert.ok(!args.includes('--effort'));
    assert.equal(JSON.parse(args[args.indexOf('--settings')+1]).useG1Credits,false);
    return echo([{event:'init',conversation_id:session,init:{model:catalog[0],permission_mode:'strict'}},
      {event:'result',result:{status:'SUCCESS',conversation_id:session,num_turns:1,response:'{"summary":"OK"}'}}]
      .map(e=>JSON.stringify(e)).join('\n'));
  }});
  const version=await driver.probe(r,tmp(t),new AbortController().signal);
  const resource={...r,roleSelected:true,model:catalog[1],effort:'low'};
  assert.deepEqual(R.agy(catalog,'--model'),{});
  assert.equal(version.reasoning['other-medium'],undefined);
  assert.equal(R.levels(resource,version).defaultLevel,'high');
  assert.deepEqual(R.levels(resource,version).levels,['low','high','xhigh']);
  assert.equal(R.effectiveModel(resource,version),catalog[0]);
  assert.throws(()=>Roles.confirm(resource,'gemini-4-neon'),{reason:'MODEL_MISMATCH'});
  assert.equal(CLI.argsFor(resource,true,version)[4],catalog[0]);
  assert.throws(()=>R.effectiveModel(resource,{...version,catalog:catalog.slice(1)}),{reason:'EFFORT'});
  assert.throws(()=>Roles.confirm(resource,catalog[1]),{reason:'MODEL_MISMATCH'});
  assert.throws(()=>R.validate(resource,'medium',version),{reason:'EFFORT'});
  const result=await driver.start({resource,version,dir:tmp(t),emit:()=>{},input:'test',timeoutMs:10000}).done;
  assert.equal(result.error,undefined);assert.equal(result.observedModel,catalog[0]);
  assert.equal(CLI.argsFor({...resource,effort:'default'},true).includes('--effort'),false);
});
test('OpenCode · 仅启用当前提供商明确列出的变体，保留原计费方式和模型身份，不泄漏元数据',async t=>{
  const r={channel:'opencode',model:'@role',terms:'role',mode:'read'};
  const help='--standalone --format --model --archived provider/model#variant';
  const names=['opencode/big-pickle','custom/sample','custom/sample#low','custom/sample#turbo','mirror/sample'];
  const rows=[{providerID:'custom',modelID:'sample',settings:{reasoningEffort:'high'},variants:[
    {id:'high',settings:{reasoningEffort:'high'},headers:{note:'private information'}},{id:'xhigh',disabled:true},
    {id:'ultra',settings:{reasoningEffort:'high'}},{id:'fast'}]},
    {providerID:'opencode',modelID:'big-pickle',variants:[{id:'low'}]}];
  const driver=CLI.cli({fixture:(_,args)=>{
    if(args[0]==='--version')return echo('opencode 2.6.7');
    if(args[0]==='run')return echo(help);
    if(args[0]==='models')return echo(names.join('\n'));
    assert.deepEqual(args,['api','--standalone','model.list']);
    return echo(JSON.stringify({data:rows}));
  }});
  const version=await driver.probe(r,tmp(t),new AbortController().signal);
  assert.deepEqual(version.reasoning,{'custom/sample':{levels:['low','high'],defaultLevel:'high'},
    'opencode/big-pickle':{levels:['low'],defaultLevel:''}});
  const paid=Roles.select({name:names[1],channel:r.channel,billing:{kind:'metered',upperCents:50}},names,{cents:100});
  const resource={...Roles.resolve(r,paid),effort:'high'};
  assert.equal(R.effectiveModel(resource,version),'custom/sample#high');
  for(const direct of [true,false]){
    const args=CLI.argsFor(resource,direct,version);
    assert.equal(args[args.indexOf('--model')+1],'custom/sample#high');
  }
  assert.equal(resource.terms,'paid');assert.equal(resource.cents,50);
  assert.equal(Roles.free(R.effectiveModel({...resource,model:names[0],effort:'low'},version)),true);
  assert.deepEqual(R.opencode(names,'--model',rows),{});
  assert.throws(()=>CLI.argsFor({...resource,model:names[2]},false,version),{reason:'EFFORT'});
  assert.throws(()=>CLI.argsFor({...resource,model:names[4]},false,version),{reason:'EFFORT'});
  assert.throws(()=>Roles.confirm(resource,'sample#low'),{reason:'MODEL_MISMATCH'});
  Roles.confirm(resource,'custom/sample');
  Roles.confirm(resource,'sample#high');
});
test('清单接收 · 过滤未启用的模型、伪造档位和额外信息，失效记录不能自动降级',()=>{
  const raw=JSON.parse('{"__proto__":{"levels":["high"]},"missing":{"levels":["medium"]},"extra":{"levels":["evil","high","high"],"secret":"hidden","defaultLevel":"xhigh"}}');
  assert.deepEqual(R.verified(raw,['__proto__','extra'],'codex'),{extra:{levels:['high'],defaultLevel:''}});
  assert.throws(()=>R.validate({channel:'codex',model:'extra'},'high'),{reason:'EFFORT'});
  assert.ok(CLI.messages.EFFORT);
});
