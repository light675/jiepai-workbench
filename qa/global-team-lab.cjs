'use strict';
// Disposable tools, paths and CLI process doubles. No model account, home or real credential is ever selected.
const fs=require('node:fs'),path=require('node:path');
const {tmp,env}=require('./lab.cjs');
const {issue}=require('../agent/permit.cjs'),{cli}=require('../agent/cli.cjs');
function isolated(t,{full=false}={}){
  const root=tmp(t),folder=path.join(root,'workspaces'),profileFile=path.join(root,'profile.json');
  const script=path.resolve(__dirname,'cli-fixture.cjs'),policyFile=path.join(root,'permit.json');
  fs.mkdirSync(folder,{mode:0o700});
  const write=(f,v)=>fs.writeFileSync(f,JSON.stringify(v),{mode:0o600});
  write(profileFile,{});
  const calls=[];
  const resources=['codex','opencode'].map(channel=>{
    const exe=path.join(root,channel+(process.platform==='win32'?'.exe':''));
    fs.copyFileSync(script,exe);fs.chmodSync(exe,0o700);
    return {id:full&&channel==='opencode'?'opencode-catalog':channel,channel,provider:channel,alias:'测试',mode:'read',endpoint:'',timeoutSec:15,exe,
      model:'@role',...(channel==='codex'?{terms:'subscription'}:{terms:'role',profileFile})};
  });
  const {permit}=issue({spaces:true,root:folder,label:'隔离',files:['README.md'],write:[],resources},120);
  write(policyFile,permit);
  const driver=cli({fixture:(r,args)=>{
    calls.push(args.includes('--help')?'help':args[0]);
    if(args[0]==='models')return ['-e','console.log("vendor/Model A\\nopencode/fixture-free\\n..\\nvendor/Model A")'];
    return [script,r.channel,'success','codex-test',...args];
  }});
  return {driver,folder,calls,policyFile,env:{...env,JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:policyFile}};
}
module.exports={isolated};
