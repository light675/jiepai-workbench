'use strict';
const {randomUUID}=require('node:crypto'),{setTimeout:pause}=require('node:timers/promises');
const {setup}=require('./rules.cjs'),C=require('../agent/notice-content.cjs');
function notices(a,now=Date.now()){
  const post=(op,...args)=>a.post('/notifications/'+op,...args);
  const read=(seat,status=200)=>a.get('/notifications',{},status,seat);
  const conn=(mode='online',expectedRevision=0,more={},status=200,seat)=>
    post('connection',{transport:'simulation',enabled:true,expectedRevision,mode,confirmed:true,...more},status,seat);
  const spec=(name='demo-lab',more={})=>({transport:'simulation',destination:name,purpose:'project',events:C.kinds,
    enabled:true,delegate:false,quiet:null,tz:'Asia/Shanghai',minutes:0,dailyAt:'',dedupSeconds:0,limit:24,
    template:'metrics',expires:now+5*86400000,...more});
  const route=(p=spec(),changes={},status=200,seat)=>post('route',{spec:p,id:null,expectedRevision:0,connectionRevision:1,confirmed:true,...changes},status,seat);
  const compose=(r,more={})=>({target:r.id,revision:r.revision,kind:'custom',intent:'send',text:'双端检查完毕，请复核测试结果',...more});
  const preview=(data,status=200,seat)=>post('preview',data,status,seat);
  const send=async (data,seat,more={},status=200)=>{
    const proof=more.proof||(await preview(data,200,seat)).proof;
    const req={...data,requestId:randomUUID(),proof,confirmed:true,...more};
    return {...await post('submit',req,status,seat),request:req};
  };
  const wait=async(id,state='simulated',time=4000)=>{
    const limit=Date.now()+time;let current;
    while(Date.now()<limit){
      current=(await read()).outbox.find(x=>x.id===id);
      if([state].flat().includes(current?.status))return current;
      await pause(20);
    }
    throw Error('投递状态不符 '+JSON.stringify([state,current?.status,current?.reason]));
  };
  return {...a,read,delivery:post,conn,route,target:spec,compose,noticePreview:preview,send,wait};
}
async function example(t,mode='online',options={}){
  const a=notices(await setup(t,null,options));if(mode)await a.conn(mode);return a;
}
module.exports={notices,example};
