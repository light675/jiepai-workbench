'use strict';
// Run as the worker account only. A model is resolved by the hub from the saved role at dispatch.
const fs=require('node:fs'),path=require('node:path');
const base='/var/lib/jiepai-worker',root='/opt/jiepai';
const draft=path.join(base,'grant.json');
const model=process.argv[2];
const adapters=[
  {id:'inspect',type:'inventory',name:'清单核对',grade:'C',timeout:20},
  {id:'contract',type:'check',name:'隔离样例核对',grade:'B',timeout:25,script:root+'/ops/contract.cjs'}
];
if(model){
  if(model!=='@role')throw Error('Use @role with the dedicated OpenCode account');
  adapters.push({id:'cloud-review',name:'OpenCode · 角色选模',type:'opencode',grade:'B',timeout:150,resource:{
    id:'cloud-review',channel:'opencode',mode:'read',exe:root+'/bin/opencode',terms:'role',model,
    provider:'OpenCode',alias:'甲骨文独立工作端',timeoutSec:150,endpoint:''}});
}
const grant={parallel:1,reconnect:true,telemetry:false,terminal:null,
  limits:{maxLoad:95,minFreeMB:1024,minDiskMB:4096,from:0,to:0},adapters,roots:[
    {id:'sandbox',label:'隔离验收工程',modes:['fixed'],dir:base+'/work/example',files:['sum.js'],write:[],actions:adapters.map(a=>a.id)},
    {id:'transfer',label:'只读清单 · 显式传入',modes:['sync'],files:['README.md','request.txt','sum.js','src/index.js','src/main.py','src/main.cpp'],write:[],actions:['inspect']}
  ]};
fs.writeFileSync(draft,JSON.stringify(grant,null,2),{flag:'wx',mode:0o600});
const out=require(root+'/v10/agent/node-setup.cjs').prepare(base+'/device/node.json',draft,base+'/device/active.json',43200);
console.log(JSON.stringify({expires:new Date(out.expires),adapters:out.tools.map(t=>t[0]),roots:out.roots.length}));
