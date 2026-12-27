'use strict';
const {randomUUID}=require('node:crypto');
const {sample,delegation,service}=require('./lab.cjs');
function transfer(){
  const w=sample(),p=w.projects[0];
  p.name='ZTransfer · 双端示例';
  Object.assign(p.tasks[0],{status:'done',completedOn:'2026-01-02'});
  p.tasks[3].title='客户端';
  for(const [id,title,dependency] of [['srv','服务端','a'],['join','双端集成',''],['doc','说明文档','']])
    p.tasks.push({...p.tasks[3],id,title,number:p.tasks.length+1,dependency,progressLog:[]});
  return w;
}
function catalog(w=transfer()){
  return w.projects[0].tasks.map(({id,title,parent,dependency,status,priority,phase,due,completedOn})=>
    ({projectId:w.selected,id,title,parent,dependency,status,priority,phase,due,completedOn,extra:id==='join'?['b','srv']:[]}));
}
async function build(t,options={}){
  const app=await service(t,{manualClock:true,...options}),w=transfer();
  return connect(app,w);
}
async function connect(app,w,prior={}){
  const {call,origin,server}=app;
  const s={instance:randomUUID(),generation:randomUUID(),projectId:w.selected,...prior};
  const query='?'+new URLSearchParams(s);
  const sync=(tasks=catalog(w),expectedRevision=0,serial=false,status=200)=>call('/queue/context',{...s,tasks,serial,expectedRevision},status);
  const freeze=(id='b',goal='断线恢复')=>call('/bindings',{...delegation(origin,w,id),...s,goal});
  const list=()=>call('/orders'+query);
  const pulse=()=>call('/queue/advance',s);
  const action=(o,action,body={},status=200,settings)=>call('/orders/'+o.id,{...s,version:o.version,action,...body},status,settings);
  const get=async id=>(await list()).orders.find(x=>x.taskId===id);
  async function spec(id,adjust={}){
    const b=await freeze(id);
    const {graph}=await list(),team=await call('/teams/roster'+query);
    return {...s,requestId:randomUUID(),bindingId:b.bindingId,expectedRevision:b.revision,planRevision:graph.revision,teamRevision:team.revision,
      method:'smart',executor:'mock',mode:'stage',scenario:'success',paths:[],...adjust};
  }
  const order=async (id,adjust={},expected=200,settings)=>call('/orders',await spec(id,adjust),expected,settings);
  const run=id=>call('/runs/'+id);
  function advance(n=0){server.runtime.advance(Date.now()+n);}
  async function drain(){await pulse();advance(500);advance(2500);return list();}
  async function review(id,decision='complete',ack='applied',runId){
    const r=await run(runId||(await get(id)).runId);
    const result=await call('/runs/'+r.id+'/reviews',{version:r.version,decision,reason:'独立核对测试结果'});
    if(decision==='reject'||ack==='none')return result;
    const {id:app}=result.application;
    await call('/applications/'+app+'/prepare',{version:r.version,generation:s.generation,digest:r.digest});
    const response=await call('/applications/'+app+'/ack',{version:r.version,status:ack,marker:app,reason:ack==='conflict'?'外部修改':''});
    await pulse();return response;
  }
  const seat=async member=>{
    const data=await call('/seats',{...s,member,confirmed:true,minutes:5});
    return {headers:{'x-jiepai-seat':data.secret},id:data.id};
  };
  const msg=(body={},status=200,settings)=>call('/messages',{...s,id:randomUUID(),channel:'team',taskId:'b',impact:false,text:'本轮验证',...body},status,settings);
  const meeting=(extra={},settings)=>call('/meetings',{...s,topic:'掉线重试的幂等性',members:['alpha','echo','sigma'],chair:'alpha',secretary:'echo',
    rounds:2,budget:6,taskId:'',...extra},200,settings);
  const stage=(r,action,body={},settings,status=200)=>call('/meetings/'+r.id,{...s,version:r.version,action,...body},status,settings);
  const read=(r,settings,status=200)=>call('/meetings'+query+'&id='+r.id,undefined,status,settings);
  return {...app,w,s,query,sync,freeze,list,pulse,action,get,order,spec,run,advance,drain,review,seat,msg,meeting,stage,read};
}
module.exports={build,connect,catalog,transfer};
