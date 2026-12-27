'use strict';
require('./isolated.cjs');
const {start,tmp,clean,sample,edge}=require('./lab.cjs');
const {click}=require('./ui-agent.cjs');
const assert=require('node:assert/strict');
async function layout(){
  const dir=tmp(),app=await start({dir}),after=[];
  const issues=[];
  let screens=0,checks=0;
  try {
    const {tab,browser}=await edge({after(fn){after.push(fn);}},app);
    const data=sample();
    data.projects[0].name='接口审计与断网恢复'.repeat(10);
    data.projects[0].tasks[3].title='ProjectPipeline'.repeat(8);
    const p=await tab('agent',data);
    const widths=[320,375,640,768,960,1024,1280,1366,1536,1920];
    const scan=async key=>{
      const result=await p.evaluate(async()=>{
        await new Promise(requestAnimationFrame);
        const all=['.ag-bar','.studio-links','.ag-app','.ag-chat','.ag-compose-wrap','.ag-task-list','.ag-events','.ag-people',
          '.ag-org','.ag-side .ag-details','.studio-tree','.ag-body','.ag-sender','.studio-monitor-header','.studio-node','.studio-shortcuts','.ag-assignee','.ag-layouts','.ag-subhead',
          '.ag-title','.ag-controls','.ag-sim','.ag-welcome','.ag-post','.ag-detail-title','.ag-context'];
        const issues=[];let checks=0;
        for(const e of document.querySelectorAll(all.join(','))){
          if(!e.getClientRects().length)continue;
          checks++;
          if(e.scrollWidth-e.clientWidth>2)issues.push([e.className,e.scrollWidth-e.clientWidth]);
        }
        for(const el of document.querySelectorAll('.ag-bar button,.studio-links button')){
          if(!el.getClientRects().length)continue;
          checks++;
          const r=el.getBoundingClientRect();
          if(r.left<-1||r.right>innerWidth+1 || r.height<20)issues.push([el.dataset.ag,r.left,r.right]);
        }
        if(document.documentElement.scrollWidth>innerWidth+1 || document.body.scrollHeight>innerHeight+2)issues.push(['root',innerWidth,innerHeight]);
        return {issues,checks};
      });
      checks+=result.checks;
      screens++;
      if(result.issues.length)issues.push([key,result.issues]);
    };
    for(const color of ['light','dark']){
      await p.evaluate(mode=>{appearance.mode=mode;appearance.accent=mode==='dark'?'yellow':'purple';applyAppearance();},color);
      for(const width of widths){
        await p.setViewportSize({width,height:width<800?650:width<=1024?690:850});
        for(const sampleMode of [false,true]){
          if(sampleMode)await click(p,'sample');
          for(const view of ['chat','org']){
            await click(p,'layout',view);
            if(await p.locator('.ag-side:visible').count())await click(p,'hide-detail');
            await scan([color,width,sampleMode,view,'main']);
            await click(p,'tasks');
            await p.locator('.ag-task-list [data-id="'+(sampleMode?'reconnect':'b')+'"]').click();
            await p.locator('.ag-detail-title').waitFor();
            await scan([color,width,sampleMode,view,'detail']);
            await click(p,'hide-detail');
          }
          if(sampleMode)await click(p,'sample');
        }
      }
    }
    console.log(JSON.stringify({screens,checks,issues:issues.length,examples:issues.slice(0,8),engine:browser.version()}));
    assert.equal(issues.length,0);
  }finally{for(const fn of after)await fn();await app.stop();clean(dir);}
}
layout().catch(error=>{console.error(error);process.exitCode=1});
