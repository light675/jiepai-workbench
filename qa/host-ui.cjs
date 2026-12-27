'use strict';
const {click,closed}=require('./ui-agent.cjs');
const {until}=require('./lab.cjs');
const {transfer}=require('./coop.cjs');
const fs=require('node:fs');
const co=(p,key)=>p.locator('#ag-coop [data-co="'+key+'"]').click();
const screen=(p,key)=>p.locator('#ag-coop[data-screen="'+key+'"]').waitFor();
const apply=p=>p.locator('#ag-coop [type=submit]').click();
const confirm=async p=>{await p.locator('#ag-coop [name=checked]').check();await apply(p);};
async function panel(p,key='hosting'){
  await click(p,'coop','queue');
  await p.locator('#ag-coop [data-tab="'+key+'"]').click();
  await screen(p,key);
}
const host=p=>p.evaluate(()=>AgentClient.request('/hosting?'+new URLSearchParams(AgentWorkflow.scope())));
async function preview(p){
  await panel(p);
  await co(p,'inspect');await screen(p,'hostInspect');
}
async function prep(p){
  await preview(p);
  await confirm(p);
  await p.locator('#ag-coop [data-co=abort]').waitFor();
}
async function active(p){
  await prep(p);await confirm(p);await closed(p);
  await until(p,()=>document.querySelector('#save-status').textContent.includes('托管主本'));
  return host(p);
}
async function file(p,action){
  const [d]=await Promise.all([p.waitForEvent('download'),co(p,action)]);
  return fs.readFileSync(await d.path());
}
async function selectFile(p,buffer){
  await p.locator('#ag-coop input[type=file]').setInputFiles({name:'export.json',mimeType:'application/json',buffer});
}
function mixed(){
  const w=transfer(),extra=structuredClone(w.projects[0]);
  extra.id='second';extra.name='另一个个人项目 X0403';extra.role='student';
  w.projects.push(extra);return w;
}
module.exports={co,screen,apply,confirm,panel,host,preview,prep,active,file,selectFile,mixed};
