'use strict';
const {randomUUID}=require('node:crypto');
const {setup,refs}=require('./hosting.cjs');
const clocks=new WeakMap();
function task(id,phase=1,changes={}){
  return {taskId:id,phase,goal:'复核 '+id+' 的可靠性',member:'gamma',criteria:[{kind:'simulation',label:'核对 '+id+' 的原始交付'}],...changes};
}
function spec(mode='stage',extra={}){
  return {mode,auto:false,executor:'mock',goal:'完成双端断线恢复',limits:'仅在隔离样例执行，禁止发布',acceptance:'双端独立复核完成后验证集成与文档',
    maxRounds:4,maxRuns:16,parallel:2,stall:2,meetingBudget:8,deadline:Date.now()+1800000,
    tasks:[task('b'),task('srv',1,{member:'beta'}),task('join',2),task('doc',2,{member:'nova'})],...extra};
}
function cycles(a,h){
  const get=async (id='')=>(await a.get('/cycles',id?{id}:{})).current;
  const preview=(plan,status=200)=>a.post('/cycles/preview',{...refs(h),plan},status);
  const start=async(plan,extras={},status=200)=>{
    const proof=extras.proof||(await preview(plan)).proof;
    return a.post('/cycles/start',{...refs(h),plan,proof,requestId:randomUUID(),confirmed:true,...extras},status);
  };
  const common=(c,action,opts)=>({id:c.id,version:c.version,reason:'隔离验收 · '+action,action,...opts});
  const cmd=(c,action,data={},status=200,seat)=>a.post('/cycles/action',{gate:c.activeGate,confirmed:true,...common(c,action,data)},status,seat);
  const adjust=async(c,action,data,status=200)=>{
    const {proof}=await a.post('/cycles/impact',common(c,action,data));
    return cmd(c,action,{...data,proof},status);
  };
  function move(ms=300){
    const now=Math.max((clocks.get(a.server)||Date.now())+ms,Date.now());
    clocks.set(a.server,now);a.server.runtime.advance(now);
  }
  async function pump(n=1){for(let i=0;i<n;i++)move(2500);return get();}
  return {...a,h,preview,start,getCycle:get,cmd,adjust,move,pump};
}
async function demo(t,options={}){
  const a=await setup(t,undefined,options);
  await a.sync();
  const h=await a.activate(await a.prepare());
  return cycles(a,h);
}
module.exports={demo,cycles,spec,task};
