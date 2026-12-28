'use strict';
const {sample,service,edge,read}=require('./lab.cjs');
const assert=require('node:assert/strict');
const attr=(k,id)=>'['+k+'="'+id+'"]';
const pick=(p,k,id)=>p.locator(attr('data-ag',k)+(id?attr('data-id',id):'')+':visible').first();
// Exercise retained legacy capabilities without adding compatibility buttons
// to the product. Current entry points are tested through real clicks.
async function openPanel(p,screen,key=''){
  await p.waitForFunction(()=>{const s=document.querySelector('.ag-link-status');return s&&s.textContent!=='连接中';});
  await p.evaluate(async ({screen,key})=>AgentSpace.openPanel(screen,key),{screen,key});
  await p.locator('#ag-coop[data-screen="'+screen+'"]').waitFor();
}
// V3–V10 retained the seven fixed member IDs until a team was explicitly
// configured. Seed a real historical discussion via the public API before
// opening that project, so the migration path must preserve those IDs.
async function legacyProject(tab,w){
  const p=await tab('overview',w);
  await p.evaluate(async()=>{
    const scope=await AgentWorkflow.ensure(currentProject().id);
    await AgentClient.request('/messages',{...scope,id:crypto.randomUUID(),channel:'sigma',text:'旧版审计会话',impact:false,taskId:''});
    AgentSpace.enter();
  });
  await p.locator('#ag-compose textarea:enabled').waitFor({state:'attached'});
  const team=await p.evaluate(()=>AgentClient.request('/teams/roster?'+new URLSearchParams(AgentWorkflow.scope())));
  assert.equal(team.revision,0);assert.equal(team.lead,'alpha');
  return p;
}
async function openLegacyTeam(p,id=''){
  await p.locator('.ag-app').waitFor();
  await p.evaluate(async id=>{
    const m={project:currentProject(),health:await AgentClient.request('/health')};
    await AgentTeam.open(m,id,async work=>{
      try{
        await work();
        if(!dialog.open)window.dispatchEvent(new CustomEvent('jiepai-team-changed',{detail:{scope:m.scope}}));
      }catch(err){
        const box=document.querySelector('#ag-team .form-error');
        if(!box)throw err;
        box.hidden=false;box.textContent=err.message;
      }
    });
  },id);
  await p.locator('#ag-team').waitFor();
}
async function click(p,k,id){
  if(k==='coop'&&['queue','meetings','breakdownResources','engineering','cycles'].includes(id))return openPanel(p,id);
  if(['task','sample','history'].includes(k)&&!(await pick(p,k,id).isVisible()))await pick(p,'tasks').click();
  await pick(p,k,id).click();
}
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
// Load a draft written by the old private-chat composer. The new history
// view may show this text but must never type or send it on the user's behalf.
async function legacyDraft(p,text){
  await p.evaluate(text=>{
    const key='jiepai-agent-desk:'+JSON.stringify([state.selected,ProjectAccess.identity()?.generation||'']);
    const room=document.querySelector('.ag-log').dataset.room;
    const data=JSON.parse(sessionStorage.getItem(key)||'{}');
    data.drafts={...data.drafts,[room]:text};
    sessionStorage.setItem(key,JSON.stringify(data));
  },text);
  await p.reload();
  await p.locator('#ag-root [data-connection=live]').waitFor();
  await click(p,'tty-history');
  const draft=p.locator('[data-role-draft] p').first();
  await draft.filter({hasText:text}).waitFor();
  assert.equal(await p.locator('#ag-compose').count(),0);
  return draft;
}
module.exports={legacyDraft,legacyProject,openPanel,openLegacyTeam,pick,click,nav,ready,lab,preview,submit,closed,dispatch,history,approve,complete,restore,task,read};
