'use strict';
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {until}=require('./hub.cjs');
const W=require('../agent/node-wire.cjs'),P=require('../agent/node-packet.cjs');
const {authorized}=require('../agent/worker-tools.cjs');
const {createWorker}=require('../agent/worker-jobs.cjs');
const files=[{name:'sum.js',text:'function sum(){return 1;}\n'}];
function checker(delay=350){
  return `'use strict';
const fs=require('node:fs'),assert=require('node:assert/strict');
const text=fs.readFileSync('sum.js','utf8');
assert.ok(text.includes('return 1;'));
assert.throws(()=>fs.readFileSync('unlisted.txt'),e=>e.code==='ERR_ACCESS_DENIED');
assert.throws(()=>fs.writeFileSync('sum.js','changed'),e=>e.code==='ERR_ACCESS_DENIED');
console.log(JSON.stringify({note:'示例 · 已读取原文并检查目录边界'}));
setTimeout(()=>console.log(JSON.stringify({summary:'示例检查已确认目标语句',file:'sum.js',evidence:'return 1;',edits:[]})),`+delay+');';
}
function configure(device,{delay,adapters=[],payload,parallel=1,ttl=600000,source,overwrite=false}={}){
  const {dir,cfg}=device;
  const script=path.join(dir,'check.cjs'),repo=path.join(dir,'workspace');
  if(!overwrite){
    fs.writeFileSync(script,payload??checker(delay),{flag:'wx',mode:0o600});
    fs.mkdirSync(repo,{mode:0o700});
    fs.writeFileSync(path.join(repo,'sum.js'),source||files[0].text);
    fs.writeFileSync(path.join(repo,'unlisted.txt'),'PRIVATE-STAYS-ON-DEVICE');
  }
  cfg.adapters=[{id:'exam',name:'语句检查',type:'check',grade:'B',timeout:12,script,sha256:W.digest(fs.readFileSync(script))},
    {id:'scan',name:'清单检查',type:'inventory',grade:'C',timeout:5},...adapters];
  cfg.roots=[{id:'demo',label:'示例工作区',files:['sum.js'],write:['sum.js'],dir:repo,
    modes:['fixed','sync'],actions:cfg.adapters.map(a=>a.id)}];
  cfg.parallel=parallel;
  cfg.expires=Date.now()+ttl;
  fs.writeFileSync(device.config,JSON.stringify(cfg,null,2),{mode:0o600});
  return {...device,script,repo};
}
function launch(device,extra={}){
  const tools=authorized(device.cfg);
  const driver=createWorker({...device,tools,...extra});
  return {...device,tools,driver};
}
function assignment(device,options={}){
  const c=device.tools.capabilities();
  const task={id:randomUUID(),lease:randomUUID(),target:device.keys.id,policy:c.policy,binding:randomUUID(),root:'demo',adapter:'exam',
    mode:'fixed',baseline:c.roots[0].digest,files:[],write:[],work:{goal:'示例',acceptance:[],context:{},cooperation:{prerequisites:[],rules:[]}},
    expires:Date.now()+40000,timeout:10,identity:2,access:1,...options};
  const stamp=P.seal(task),ref={id:task.id,lease:task.lease,stamp};
  return {task,stamp,ref,offer:{type:'offer',task,stamp},cmd:type=>({...ref,type})};
}
async function grant(a,node,options={}){
  return a.post('/nodes/decision',{node:node.id,revision:node.revision,action:'link',confirmed:true,expected:node.access.revision,
    capabilities:node.digest,expires:Math.min(node.capabilities.expires,Date.now()+480000),adapters:node.capabilities.adapters.map(x=>x.id),
    roots:['demo'],...options});
}
async function register(t,a,name='示例终端',cfg={},opts={}){
  const d=launch(configure(a.prepare(name),cfg),opts);
  a.hold(d.driver);
  await d.tools.probe();
  const pair=await a.add(d,{driver:d.driver});
  const access=await grant(a,pair.current);
  const current=await a.node(d.id);
  return {...pair,...d,access,current};
}
module.exports={until,checker,configure,launch,assignment,files,grant,register};


async function project(t,options={}){
  const a=await require('./hub.cjs').labHub(t,{dispatch:true,...options});
  await a.login();
  const coop=require('./coop.cjs');
  const c=await coop.connect(a,coop.transfer(),a.s);
  await c.sync();
  const device=(...args)=>register(t,a,...args);
  async function draft(targets,fields={},id='b',goal='断线恢复'){
    const binding=await c.freeze(id,goal);
    const nodes=[targets].flat().map(x=>x.id||x);
    return {...a.s,bindingId:binding.bindingId,expectedRevision:binding.revision,teamRevision:0,member:'delta',mode:'stage',
      targets:nodes,strategy:nodes.length===1?'fixed':'prefer',workspace:'fixed',root:'demo',adapter:'exam',
      files:[],write:[],difficulty:'B',deadline:Date.now()+80000,...fields};
  }
  const preview=(draft,status=200)=>a.call('/nodes/jobs/preview',draft,status);
  const submit=(body,proof,extra={},status=200)=>a.call('/nodes/jobs',{...body,proof,requestId:randomUUID(),confirmed:true,...extra},status);
  const dispatch=async(targets,fields,id,goal)=>{
    const spec=await draft(targets,fields,id,goal);
    const p=await preview(spec);
    return submit(spec,p.proof);
  };
  const wait=async(r,state='succeeded',max=12500)=>{
    let current;
    try{return await until(async()=>{
      current=await c.run(r.id||r);
      return [state].flat().includes(current.status)&&current;
    },max);}catch{throw Error('expected '+state+', actual '+JSON.stringify([current?.status,current?.reason,current?.remote]));}
  };
  const command=(r,action,status=200)=>a.call('/runs/'+r.id+'/actions',{action},status);
  const jobs=async id=>(await a.get('/nodes/jobs',id?{id}:{})).items;
  return {...a,coop:c,device,draft,preview,submit,dispatch,run:c.run,wait,command,jobs};
}
module.exports.project=project;
