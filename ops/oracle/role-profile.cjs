'use strict';
// Run only after local pairing. This profile cannot authorize project files or shells.
const fs=require('node:fs'),path=require('node:path');
function draft(bin){
  const adapters=[['codex','Codex CLI','OpenAI','ChatGPT'],['agy','Antigravity CLI','Google','Antigravity']].map(
    ([type,name,provider,alias])=>{
      const id='jp-'+type;
      return {id,type,name,grade:'B',timeout:240,resource:{id,channel:type,model:'@role',mode:'read',
        terms:'subscription',provider,alias,exe:path.join(bin,type),timeoutSec:240,endpoint:''}};
    });
  return {adapters,roots:[],terminal:null,reconnect:true,telemetry:false,parallel:2,
    limits:{maxLoad:95,minFreeMB:1024,minDiskMB:4096,from:0,to:0}};
}
if(require.main===module){
  const root='/opt/jiepai',dir='/var/lib/jiepai-role-cli/device';
  const setup=require(root+'/v10/agent/node-setup.cjs');
  const spec=dir+'/role-'+require('node:crypto').randomUUID()+'.json';
  const file=dir+'/proposed.json';
  fs.writeFileSync(spec,JSON.stringify(draft(root+'/bin')),{flag:'wx',mode:0o600});
  try{
    setup.prepare(dir+'/node.json',spec,file,43200);
    const {tools,roots,expires}=setup.check('node',file);
    if(tools!==2||roots!==0)throw Error('Unexpected authority');
    console.log(JSON.stringify({tools,roots,expires:new Date(expires)}));
  }finally{fs.unlinkSync(spec);}
}
module.exports={draft};
