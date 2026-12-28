'use strict';
// Local setup only. The inherited input pipe is the only supported source of the owner secret.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {client,ORIGIN}=require('./client.cjs'),{context,pairLocal}=require('./enroll.cjs'),{read,open}=require('./tunnel.cjs');
async function main(){
  const [op,dir,app]=process.argv.slice(2);
  if(!['Pair','Check','Inspect'].includes(op)||process.stdin.isTTY)throw Error();
  const engine=path.join(app,'support/app'),config=path.join(dir,'device/active.json'),profile=read(dir);
  const pack=require(path.join(engine,'agent/integrity.cjs')).check(engine);
  if(!['11.3.0','11.3.1','11.4.0','11.4.1','11.5.0','11.5.1','11.5.2','11.5.3','11.5.4','11.5.5','11.6.0','11.6.1','11.6.2','11.6.3','11.6.4','11.6.5','11.6.6'].includes(pack.version))throw Error();
  const {cfg,keys,ca}=require(path.join(engine,'agent/node-worker.cjs')).readOptions(config);
  if(cfg.origin!==ORIGIN||cfg.roots.length||cfg.adapters.length||cfg.terminal||cfg.telemetry||
    cfg.expires<=Date.now()||!profile.ca.equals(ca))throw Error();
  const program=path.join(app,'support/oracle/WindowsSmoke.exe');
  if(!fs.lstatSync(program).isFile())throw Error();
  const fingerprint=require(path.join(engine,'agent/node-wire.cjs')).fingerprint(keys.publicKey);
  const proof={device:keys.id,fingerprint,program:crypto.createHash('sha256').update(fs.readFileSync(program)).digest('hex'),
    expires:new Date(cfg.expires).toISOString()};
  if(op==='Inspect')return proof;
  const data=[];
  for await(const part of process.stdin)data.push(part);
  const c=client(ca),link=await open(profile,undefined,c);
  try{
    try{await c.login(Buffer.concat(data).toString());}finally{data.forEach(b=>b.fill(0));}
    const scope=context(path.join(dir,'pairing.json')),query='?'+new URLSearchParams(scope);
    const find=async()=>(await c.api('/nodes'+query)).items.find(n=>n.id===keys.id);
    if(op==='Pair'){
      if(await find())throw Object.assign(Error(),{code:'IDENTITY_EXISTS'});
      await pairLocal(c,scope,engine,config,keys.id,fingerprint);
    }
    const current=await find();
    if(!current||current.os!=='win32'||current.fingerprint!==fingerprint||current.status!=='paired')throw Error();
    const policy=await c.api('/nodes/windows-test'+query);
    return {...proof,paired:true,permitted:policy.enabled&&policy.device===proof.device&&policy.program===proof.program};
  }finally{try{await c.logout();}finally{await link.close();}}
}
main().then(result=>console.log(JSON.stringify(result))).catch(e=>{
  console.error(/^[A-Z0-9_]{1,42}$/.test(e.code||'')?e.code:'CHECK');process.exitCode=1;
});
