'use strict';
// Enrollment checks the public fingerprint recorded directly at the selected machine.
// No folder or terminal permissions are granted by this step.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {client}=require('./client.cjs');
const check=require('node:assert/strict');
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const read=file=>fs.readFileSync(file,'utf8').trim();
function context(file){
  if(!fs.existsSync(file)){
    fs.writeFileSync(file,JSON.stringify({instance:crypto.randomUUID(),generation:crypto.randomUUID(),projectId:'isolated-validation'}),{mode:0o600,flag:'wx'});
  }
  return JSON.parse(read(file));
}
async function connectOnce(engine,config,code){
  check.match(code,/^[a-f0-9-]{36}\.[a-f0-9]{24}$/);
  const n=require(path.resolve(engine,'agent/node-worker.cjs')),data=n.readOptions(config);
  const tools=require(path.resolve(engine,'agent/worker-tools.cjs')).authorized(data.cfg);
  const publicFingerprint=require(path.resolve(engine,'agent/node-wire.cjs')).fingerprint(data.keys.publicKey);
  await new Promise((resolve,reject)=>{
    const link=n.connect({...data,code,driver:{capabilities:tools.capabilities}});
    const timer=setTimeout(()=>done(Error('PAIR_TIMEOUT')),16000);
    function done(e){clearTimeout(timer);link.close();if(e)reject(e);else resolve();}
    link.once('pending',()=>done());
    link.once('blocked',()=>done(Error('PAIR_DENIED')));
    link.once('connected',()=>done(Error('ALREADY_ENROLLED')));
  });
  return {id:data.keys.id,fingerprint:publicFingerprint};
}
async function approve(c,scope,id,fp,os){
  check.match(fp,/^[a-f0-9]{64}$/);check.ok(['linux','win32'].includes(os));
  const rows=await c.api('/nodes?'+new URLSearchParams(scope));
  const n=rows.items.find(b=>b.id===id);
  check.ok(n&&n.canApprove&&n.fingerprint===fp&&n.os===os&&n.status==='pending');
  check.equal(n.capabilities.terminal,'disabled');
  if(os==='win32')check.ok(!n.capabilities.roots.length&&!n.capabilities.adapters.length);
  return c.api('/nodes/decision',{...scope,node:id,revision:n.revision,action:'approve',fingerprint:fp,confirmed:true});
}
async function pairLocal(c,scope,engine,config,id,fp){
  const invite=await c.api('/nodes/invite',{...scope,minutes:3,confirmed:true});
  const proof=await connectOnce(engine,config,invite.code);
  check.ok(proof.id===id&&proof.fingerprint===fp);
  return approve(c,scope,id,fp,'win32');
}
async function cli(){
  const [op,...args]=process.argv.slice(2);
  if(op==='present'){
    const input=[];for await(const chunk of process.stdin)input.push(chunk);
    const info=await connectOnce('/opt/jiepai/v10','/var/lib/jiepai-worker/device/active.json',Buffer.concat(input).toString().trim());
    console.log(JSON.stringify(info));return;
  }
  const home='/var/lib/jiepai-hub/controller';
  const c=client(fs.readFileSync('/etc/jiepai/hub-public.pem')),scope=context(home+'/validation.json');
  await c.login(read(home+'/owner.secret'));
  try{
    if(op==='invite'){
      if(process.stdout.isTTY||args[0]!=='--private-pipe')throw Error('PIPE_REQUIRED');
      const v=await c.api('/nodes/invite',{...scope,minutes:3,confirmed:true});process.stdout.write(v.code+'\n');
    }else if(op==='approve'){
      const a=await approve(c,scope,args[0],args[1],'linux');
      console.log(JSON.stringify({approved:a.status==='paired'}));
    }else if(op==='smoke-policy'){
      // Only public identifiers and a locally reviewed executable digest are written.
      const [device,fingerprint,program]=args;
      const node=(await c.api('/nodes?'+new URLSearchParams(scope))).items.find(d=>d.id===device);
      if(!node||node.os!=='win32'||node.fingerprint!==fingerprint||node.status!=='paired'||
        node.capabilities.expires<=Date.now()||node.capabilities.terminal!=='disabled'||node.capabilities.roots.length||
        !/^[a-f0-9]{64}$/.test(program))throw Error('DEVICE_MISMATCH');
      console.log(JSON.stringify({device,fingerprint,program,expires:node.capabilities.expires}));
    }else if(op==='status'){
      const health=await c.api('/health');
      const list=await c.api('/nodes?'+new URLSearchParams(scope));
      console.log(JSON.stringify({ready:health.ready,version:health.version,hub:health.hub,dispatch:list.dispatch,nodes:list.items.map(n=>({
        name:n.name,os:n.os,status:n.status,live:n.live,terminal:n.capabilities.terminal,roots:n.capabilities.roots.length,
        tools:n.capabilities.adapters.map(a=>[a.id,a.status]),expiry:new Date(n.capabilities.expires)}))}));
    }else throw Error('BAD_OP');
  }finally{await c.logout();}
}
if(require.main===module)cli().catch(e=>{console.error('Enrollment check failed',e.code||'CHECK',e.status||'');process.exitCode=1;});
module.exports={context,approve,connectOnce,pairLocal};
