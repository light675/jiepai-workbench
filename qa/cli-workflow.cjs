'use strict';
const {randomUUID}=require('node:crypto');
const {service,delegation}=require('./lab.cjs');
const {ready}=require('./ui-agent.cjs');
const {configFixture}=require('./real-lab.cjs');
const {scope}=require('./team.cjs');
const sleep=ms=>new Promise(done=>setTimeout(done,ms));
async function wait(call,id,condition=r=>['succeeded','failed','cancelled','interrupted'].includes(r.status),timeout=12000){
  const deadline=Date.now()+timeout;
  let r;
  do{
    r=await call('/runs/'+id);
    if(condition(r))return r;
    await sleep(60);
  }while(Date.now()<deadline);
  throw Error('运行尚未达到条件 '+r.status+' '+r.reason);
}
async function register({call,origin},f,channel='codex',s=scope()){
  const query='?'+new URLSearchParams(s);
  const base=await call('/teams',{...s,expectedRevision:0,action:'save',config:f.config});
  const activate=(status=200)=>call('/execution/activate',{...s,code:f.code},status);
  await activate();
  const policy=await call('/execution'+query);
  const resource=policy.resources.find(x=>x.channel===channel);
  const model=f.config.models.find(m=>m.name===resource.model);
  const probe=()=>call('/execution/probe',{...s,resource:resource.id});
  const input={...delegation(origin,ready()),...s,goal:resource.mode==='read'?'请指出源文件中函数名、当前返回值和所在行，解释调用结果。只读。':
    '将 maxAttempts 的返回值从一改为三，只改返回语句，用最短唯一原文定位替换。',acceptance:resource.mode==='read'?['定位函数与实际返回语句']:['上限为三，原接口不变']};
  const b=await call('/bindings',input);
  function fields(check){
    return {resource:resource.id,bindingId:b.bindingId,expectedRevision:b.revision,model:model.id,teamRevision:base.revision,member:f.writer.id,checkId:check.id};
  }
  const preview=(fields,status=200)=>call('/execution/preview',fields,status);
  const form=(fields,preview,previousId=null)=>({...fields,proof:preview.proof,requestId:randomUUID(),confirmed:true,mode:'stage',executor:channel,...(previousId?{previousId}:{})});
  async function prepare(previousId=null){
    const check=await probe();
    if(check.stage==='failed')throw Error('预检未通过 '+check.error+' '+check.reason);
    const values=fields(check),view=await preview(values);
    return {check,values,view,body:form(values,view,previousId)};
  }
  return {s,query,b,resource,model,input,probe,fields,preview,form,prepare,activate};
}
async function setup(t,scenario='success',channel='codex'){
  const f=configFixture(t,scenario);
  const app=await service(t,{env:f.env,driver:f.driver});
  return {...app,...f,...await register(app,f,channel)};
}
module.exports={setup,wait,register,sleep};
