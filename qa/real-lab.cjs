'use strict';
const path=require('node:path'),fs=require('node:fs');
const {randomUUID,randomBytes}=require('node:crypto');
const {hash}=require('../agent/database.cjs');
const {cli}=require('../agent/cli.cjs');
const {trio}=require('./team.cjs');
const {env,tmp}=require('./lab.cjs');
const file='src/retry.cjs';
const codeText="'use strict';\nmodule.exports = function maxAttempts() { return 1; };\n";
function fixture(channel='codex',scenario='success'){
  return {id:channel,channel,mode:channel==='codex'?'read':'patch',exe:path.resolve(process.execPath,'..',channel+(process.platform==='win32'?'.exe':'')),
    model:channel==='codex'?'test-read':'opencode/test-free',endpoint:'',provider:'测试',alias:'独立账号',
    terms:channel==='codex'?'subscription':'free',timeoutSec:15};
}
function driver(scenario='success'){
  return cli({fixture:(r,args)=>[path.join(__dirname,'cli-fixture.cjs'),r.channel,typeof scenario==='function'?scenario():scenario,r.model,...args]});
}
function seed(root){
  fs.mkdirSync(path.join(root,'src'),{recursive:true});
  fs.writeFileSync(path.join(root,file),codeText,{flag:'wx'});
}
function teamFor(resources){
  const {config,writer,tester,lead,node}=trio();
  config.nodes=[node];node.grants.push('network');config.tools=[];
  config.accounts=[];config.models=[];
  for(const r of resources){
    const account={id:randomUUID(),alias:r.alias,provider:r.provider};
    let acc=config.accounts.find(x=>x.alias===account.alias&&x.provider===account.provider);
    if(!acc){acc=account;config.accounts.push(acc);}
    config.models.push({id:randomUUID(),name:r.model,channel:r.channel,node:node.id,account:acc.id,endpoint:r.endpoint,enabled:true,parallel:1});
  }
  for(const m of [lead,writer,tester]){
    m.nodes=[node.id];m.toolIds=[];m.models=config.models.map(x=>x.id);m.grants.push('network');
  }
  return {config,writer,tester,lead,node};
}
function configFixture(t,scenario='success',options={}){
  const dir=tmp(t),root=path.join(dir,'goal'),policyFile=path.join(dir,'permit.json');
  seed(root);
  const code=randomBytes(24).toString('hex');
  const resources=[fixture('codex'),fixture('opencode')];
  const policy={label:'合成交付验证',root,files:[file],write:[file],resources,codeHash:hash(code),expiresAt:Date.now()+3600000,...options};
  fs.writeFileSync(policyFile,JSON.stringify(policy),{flag:'wx'});
  return {root,code,policy,policyFile,...teamFor(resources),driver:driver(scenario),
    env:{...env,JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:policyFile}};
}
module.exports={fixture,driver,seed,teamFor,file,codeText,configFixture};
