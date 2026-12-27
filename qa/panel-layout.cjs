'use strict';
// Real first-entry panels and navigation in an isolated browser with no CLI or external service enabled.
require('./isolated.cjs');
const assert=require('node:assert/strict');
const {start,edge,tmp,clean,env}=require('./lab.cjs');
const {panel,screen}=require('./host-ui.cjs');
const {workspace}=require('./ztransfer.cjs');
async function main(){
  const dir=tmp(),after=[],app=await start({dir,env:{...env,JIEPAI_SIMULATE:'0'}});
  try{
    const {tab,browser}=await edge({after:fn=>after.push(fn)},app);
    const w=workspace();w.projects[0].name='ZTransfer 跨端断线续传示例 · '.repeat(4);
    const p=await tab('agent',w);
    const issues=[],sizes=[[1440,900],[1280,720],[1024,630],[760,540],[640,560],[375,670],[320,568]];
    let checks=0,screens=0;
    await panel(p,'queue');
    const ids=await p.locator('.co-nav [data-tab]').evaluateAll(els=>els.map(el=>el.dataset.tab));
    assert.equal(new Set(ids).size,23);
    for(const name of ids){
      await p.setViewportSize({width:1440,height:900});
      if(name!=='queue')await p.locator('.co-nav [data-tab="'+name+'"]').click();
      await screen(p,name);
      for(const [width,height] of sizes){
        await p.setViewportSize({width,height});
        for(const mode of ['light','dark']){
          const result=await p.evaluate(async mode=>{
            appearance.mode=mode;appearance.accent=mode==='dark'?'purple':'blue';applyAppearance();
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const one=s=>document.querySelector(s),issues=[];
            let checks=0;
            const verify=(test,context)=>{checks++;if(!test)issues.push(context);};
            for(const el of document.querySelectorAll('#dialog,#ag-coop,.co-main,.co-body,.co-heading,.co-row,.co-title,.co-line,#ag-coop .dialog-actions,.co-pair,.co-picker')){
              if(!el.getClientRects().length)continue;
              verify(el.scrollWidth-el.clientWidth<=2,[el.className||el.id,el.scrollWidth-el.clientWidth]);
            }
            const rect=el=>el.getBoundingClientRect(),body=one('.co-body'),rail=one('.co-links');
            const active=one('.co-nav button[aria-pressed=true]');
            verify(!!active,'no active panel');
            if(active){
              const a=rect(active),b=rect(rail);
              verify(a.left>=b.left-1&&a.right<=b.right+1&&a.top>=b.top-1&&a.bottom<=b.bottom+1,'active outside rail');
            }
            verify(rect(body).height>=90,['short body',rect(body).height]);
            verify(!!one('.co-heading .help-button'),'help missing');
            for(const el of document.querySelectorAll('.co-main button,.co-main input,.co-main select,.co-main textarea')){
              if(!el.getClientRects().length||el.closest('details:not([open])'))continue;
              const a=rect(el);
              verify(a.left>=-1&&a.right<=innerWidth+1,[el.name||el.dataset.co||el.className,a.left,a.right]);
            }
            const modal=rect(one('#dialog'));
            verify(modal.left>=-1&&modal.right<=innerWidth+1&&modal.bottom<=innerHeight+1&&modal.top>=-1,'dialog outside viewport');
            return {issues,checks};
          },mode);
          checks+=result.checks;screens++;
          if(result.issues.length)issues.push({name,width,mode,issues:result.issues.slice(0,8)});
        }
      }
    }
    console.log(JSON.stringify({engine:browser.version(),panels:ids.length,screens,checks,issues:issues.length,
      affected:[...new Set(issues.map(x=>x.name))],types:[...new Set(issues.flatMap(x=>x.issues).map(x=>Array.isArray(x)?x[0]:x))],
      examples:issues.filter(i=>i.mode==='light').slice(0,16)}));
    assert.equal(issues.length,0);
  }finally{for(const fn of after)await fn();await app.stop();clean(dir);}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
