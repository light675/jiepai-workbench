'use strict';
const {sample,service,edge,read}=require('./lab.cjs');
const assert=require('node:assert/strict');
const attr=(k,id)=>'['+k+'="'+id+'"]';
const pick=(p,k,id)=>p.locator(attr('data-ag',k)+(id?attr('data-id',id):'')+':visible').first();
const click=(p,k,id)=>pick(p,k,id).click();
const nav=async (p,view)=>{if(await p.locator('#ag-root').count())await click(p,'back');await p.locator('#navigation a[href="#'+view+'"]').click();};
function ready(){
  const w=sample();w.projects[0].tasks[0].status='done';w.projects[0].tasks[0].completedOn='2026-01-03';return w;
}
async function lab(t,appOptions={},browserOptions={}) {
  const app=await service(t,appOptions);
  const browser=await edge(t,app,browserOptions);
  return {...app,...browser};
}
async function preview(p,id='b'){
  await p.locator('#content [data-action=delegate]'+attr('data-id',id)+':visible').first().click();
  await p.locator('#ag-dispatch').waitFor();
  return p.locator('#ag-dispatch');
}
const submit=p=>p.locator('#ag-dispatch [type=submit]').click();
const closed=p=>p.locator('#dialog').waitFor({state:'hidden'});
async function dispatch(p,scenario='success',id='b'){
  const form=await preview(p,id);
  await form.locator('[name=scenario]').selectOption(scenario);
  await submit(p);await closed(p);
  await p.locator('.ag-details .ag-note').waitFor();
  return (await history(p)).records[0];
}
async function history(p){
  return p.evaluate(()=>AgentClient.request('/runs?'+new URLSearchParams(AgentWorkflow.scope())));
}
async function approve(p,op='progress',note='前置已核对'){
  await p.locator('[data-ag-note]').fill(note);
  await click(p,op);await p.locator('.ag-receipt').waitFor();
}
async function complete(p,runId){
  return p.evaluate(id=>AgentClient.request('/runs/'+id),runId);
}
async function restore(p,w){
  await p.locator('#sidebar [data-action=settings]').click();
  await p.locator('#import-file').setInputFiles({name:'import.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(w))});
  await p.locator('#dialog [data-action=apply-import]').click();await closed(p);
}
const task=async(p,id='b')=>(await read(p)).projects[0].tasks.find(t=>t.id===id);
module.exports={pick,click,nav,ready,lab,preview,submit,closed,dispatch,history,approve,complete,restore,task,read};
