'use strict';
const {randomUUID}=require('node:crypto');
const {service,delegation}=require('./lab.cjs');
const {ready}=require('./ui-agent.cjs');
const R=require('../dist/agent-roster.js');
const scope=()=>({instance:randomUUID(),generation:randomUUID(),projectId:'p'});
function trio(){
  const config=R.preset('lite'),[lead,writer,tester]=config.members,node=config.nodes[0];
  node.grants=['read','write','test'];node.parallel=3;
  const other={...R.node('远端演示'),type:'remote'};
  const account={id:randomUUID(),alias:'演示账号',provider:'本地资源'};
  const model={id:randomUUID(),channel:'opencode',account:account.id,node:node.id,name:'local/review-model',endpoint:'',enabled:true,parallel:1};
  const second={...model,id:randomUUID(),name:'local/review-b',node:other.id};
  const tool={id:randomUUID(),type:'program',name:'编辑器',source:'内置',version:'1.0',scope:'副本',
    needs:['read','write'],roles:['engineer'],nodes:[node.id],enabled:true};
  config.accounts.push(account);config.nodes.push(other);config.models.push(model,second);config.tools.push(tool);
  for(const m of [writer,tester]){m.nodes=[node.id,other.id];m.models=[model.id,second.id];}
  writer.toolIds=[tool.id];tester.candidate=true;lead.proxy=tester.id;
  return {config,lead,writer,tester,node,other,account,model,second,tool};
}
async function setup(t,options={}){
  const app=await service(t,{manualClock:true,...options});
  const s=scope(),query='?'+new URLSearchParams(s);
  const save=(config,expectedRevision=0,status=200)=>app.call('/teams',{...s,expectedRevision,action:'save',config},status);
  const binding=async(id='b',w=ready())=>app.call('/bindings',{...delegation(app.origin,w,id),...s});
  const dispatch=(b,member,status=200)=>app.call('/runs',{executor:'mock',mode:'stage',member,scenario:'success',bindingId:b.bindingId,
    expectedRevision:b.revision,requestId:randomUUID()},status);
  return {...app,s,query,save,binding,dispatch,...trio()};
}
module.exports={R,scope,trio,setup};
