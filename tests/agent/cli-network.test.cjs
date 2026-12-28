'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const CLI=require('../../agent/cli.cjs'),Agy=require('../../agent/agy.cjs');
const Network=require('../../agent/cli-network.cjs'),Upstream=require('../../agent/opencode-upstream.cjs');
const {tmp}=require('../../qa/lab.cjs');
const model='test-model',exit={code:1,confirmed:true,signal:null};
const init={type:'turn.started'},answer={type:'item.completed',item:{type:'agent_message',phase:'final_answer',text:'{"summary":"完成"}'}};
const reconnect={type:'error',message:'Reconnecting... 1/5 (stream disconnected before completion)'};
function read(channel,list,status=exit,direct=true){
  const events=[],reader=CLI.observer(channel,e=>events.push(e),model,null,direct);
  for(const e of list)reader.observe(JSON.stringify(e));
  return {events,...reader.result(status)};
}
test('网络诊断 · 续签握手超时与凭据被撤销分开处理',()=>{
  for(const s of ['network error: TLS handshake timeout','dial tcp lookup host: i/o timeout',
    'wsarecv: broken','deadline exceeded: connection timed out','request timeout','fetch failed','read ECONNRESET',
    'stream disconnected before completion','HTTP 504 Gateway timeout','连接超时']){
    assert.equal(CLI.classify({error:{cause:{message:s}}}),'OFFLINE',s);
    assert.equal(Agy.catalogIssue('Not logged in. '+s),'OFFLINE',s);
  }
  for(const s of ['invalid_grant','refresh token has been revoked','HTTP 401','invalid_token']){
    assert.equal(CLI.classify(s),'LOGIN');
    assert.equal(Agy.catalogIssue(s+' TLS handshake timeout'),'LOGIN');
  }
  assert.equal(CLI.classify({message:'HTTP 429 too many requests',cause:'socket timeout'}),'QUOTA');
  assert.equal(read('agy',[],{...exit,stderr:'not logged in; TLS handshake timeout'}).error,'OFFLINE');
  assert.equal(read('agy',[],{...exit,stderr:'invalid_grant'}).error,'LOGIN');
});
test('网络诊断 · Codex 内部重连后接收同一轮完成事件，不重复启动',()=>{
  for(const direct of [false,true]){
    const run=read('codex',[init,reconnect,{...reconnect,message:'Reconnecting… 2/5'},answer,{type:'turn.completed'}],{...exit,code:0},direct);
    assert.equal(run.error,undefined);assert.equal(run.output.summary,'完成');
    assert.equal(run.events.filter(e=>e.name==='reconnect').length,2);
    assert.doesNotMatch(JSON.stringify(run.events),/stream disconnected/);
    assert.equal(read('codex',[init,reconnect],exit,direct).error,'OFFLINE');
    assert.equal(read('codex',[init,reconnect,{type:'turn.failed',error:{message:'HTTP 401'}}],exit,direct).error,'LOGIN');
    assert.equal(read('codex',[init,reconnect,{type:'turn.failed',error:{message:'request failed'}}],exit,direct).error,'OFFLINE');
    assert.equal(read('codex',[init,{type:'error',message:'ordinary error'},answer,{type:'turn.completed'}],{...exit,code:0},direct).error,'EXIT');
  }
});
test('网络诊断 · 启动前明确连不上才能重新尝试，不重放已动手或结果未知的工作',()=>{
  const event={type:'error',error:{message:'TLS handshake timeout'}};
  for(const channel of ['codex','opencode']){
    assert.equal(read(channel,[event]).safeReconnect,true);
    for(const status of [{confirmed:false},{signal:'SIGINT'},{stopReason:'PERMIT_EXPIRED'},{stopReason:'CANCELLED'},
      {stderr:'quota exceeded'},{stderr:'stream disconnected'},{error:'PIPE'}])
      assert.equal(read(channel,[event],{...exit,...status}).safeReconnect,undefined);
    for(const list of [[init,event],[event,event],[event,answer],[{...event,usage:{}}],
      [{...event,error:{code:'ECONNREFUSED',isRetryable:false}}],[{...event,part:{type:'text'}}],
      [{...event,error:{message:'socket timed out'}}],[{...event,error:{message:'stream disconnected'}}]])
      assert.equal(read(channel,list).safeReconnect,undefined);
    assert.equal(read(channel,[],{...exit,stderr:'TLS handshake timeout'}).safeReconnect,undefined);
  }
  const work={type:'item.started',item:{type:'command_execution'}};
  assert.equal(read('codex',[init,work,event]).safeReconnect,undefined);
  const agy={event:'error',message:'ENOTFOUND host'};
  assert.equal(read('agy',[agy]).safeReconnect,true);
  assert.equal(read('agy',[agy,agy]).safeReconnect,undefined);
  assert.equal(read('agy',[agy],{...exit,confirmed:false}).safeReconnect,undefined);
});
test('长工程 · 工具活动与错误在 140 个事件后仍可被巡查且不带原始命令',()=>{
  const event=status=>({type:'item.completed',item:{type:'command_execution',status,command:'private-command'}});
  const run=read('codex',[init,...Array(150).fill(event('completed')),event('failed'),event('completed'),answer,{type:'turn.completed'}],{...exit,code:0});
  assert.equal(run.events.filter(e=>e.name==='tool').length,151);
  assert.deepEqual(run.events.slice(151,153).map(e=>e.name),['tool-error','tool']);
  assert.doesNotMatch(JSON.stringify(run.events),/private-command/);
  assert.equal(run.output.summary,'完成');
  const failed=event('failed');failed.item.id='private-tool-id';
  const repeated=read('codex',[init,failed,failed]);
  assert.equal(repeated.events.filter(e=>e.name==='tool-error').length,1);
  assert.doesNotMatch(JSON.stringify(repeated.events),/private-tool-id/);
  const agy=read('agy',[{event:'init',conversation_id:'demo',init:{permission_mode:'proceed-in-sandbox',model}},
    {event:'step_update',step_update:{conversation_id:'demo',step_type:'command',state:'ACTIVE'}},
    ...Array(2).fill({event:'step_update',step_update:{conversation_id:'demo',step_type:'command',step_index:0,state:'FAILED'}})]);
  assert.deepEqual(agy.events.map(x=>x.name),['start','tool','tool-error']);
});
test('登录和模型探测 · 复用 CLI 账号，旧令牌续签中断时只重查一次，明确失效不重试',async t=>{
  const r={channel:'agy',terms:'subscription',mode:'read',model:'@role'};
  for(const [failure,expected] of [['Not logged in. Showing default models.',2],['TLS handshake timeout',2],['invalid_grant',1]]){
    const input=[];
    const driver=CLI.cli({fixture:(_,args)=>{
      input.push(args.join(' '));
      const reply=args[0]==='--version'?'1.6.4':args[0]==='--help'?Agy.features.join(' '):model+'\tFixture';
      const err=input.length===3?failure:'';
      return ['-e','console.log('+JSON.stringify(reply)+');console.error('+JSON.stringify(err)+')'];
    }});
    const result=driver.probe(r,tmp(t),new AbortController().signal);
    if(expected===1)await assert.rejects(result,{reason:'LOGIN'});
    else assert.deepEqual((await result).catalog,[model]);
    assert.deepEqual(input,['--version','--help',...Array(expected).fill('models')]);
  }
});
test('网络诊断 · 取消时中止退避，服务端目录查询不跟随重定向、不重试拒绝访问',async t=>{
  const controller=new AbortController();let n=0;
  const attempt=Network.probe(controller.signal,async()=>{n++;throw Object.assign(Error('temporary'),{retryProbe:true});});
  setImmediate(()=>controller.abort());
  await assert.rejects(attempt,{reason:'CANCELLED'});assert.equal(n,1);
  const endpoint='https://example.invalid';
  const responses=[503,200,401,302];
  const mock=t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.equal(url,endpoint+'/models');assert.equal(opts.method,'GET');assert.equal(opts.redirect,'manual');
    return Response.json({data:[model]},{status:responses.shift()});
  });
  assert.deepEqual(await Upstream.list('fixture',{endpoint}),['fixture/'+model]);
  await assert.rejects(Upstream.list('fixture',{endpoint}),{catalogWarning:'UPSTREAM_AUTH'});
  await assert.rejects(Upstream.list('fixture',{endpoint}),{catalogWarning:'UPSTREAM_UNAVAILABLE'});
  assert.equal(mock.mock.callCount(),4);
});
