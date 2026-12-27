'use strict';
// Only invoked against the isolated OpenSSH fixture. Credentials remain in process memory.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {browser,login,screen,co,field,form,sign}=require('./node-ui.cjs');
const {until,pause}=require('./hub.cjs');
async function exercise(info,scope,device,loginInfo,poll,step){
  const web=await browser(info.url,Buffer.from(info.ca));
  const {p,context}=web;
  try{
    step('Edge sign-in and connection');
    await login(p,info.url,info.secret,scope);
    await co(p,'device',device.id);await screen(p,'nodeDetail');await co(p,'terminal');
    await screen(p,'nodeTerminal');await co(p,'enable');await screen(p,'nodeTermEnable');
    await field(p,'seconds').selectOption('60');
    await field(p,'auth').fill(info.operator);await sign(p);
    await screen(p,'nodeTerminal');
    const active=await until(async()=>{
      const item=(await poll()).items.find(x=>x.id===device.id);
      return item?.active?.state==='online'&&item.active;
    },16000);
    await co(p,'reload');
    await form(p).locator('[data-co=files]').waitFor();
    step('Edge transfer');
    await co(p,'files');await screen(p,'nodeTermFiles');
    assert.doesNotMatch(await form(p).innerText(),/outside\.txt/);
    const download=p.waitForEvent('download');await co(p,'read','sample.txt');
    const result=await download;
    assert.equal(fs.readFileSync(await result.path(),'utf8'),'JIEPAI-DEMO-files\n');
    await co(p,'back');await screen(p,'nodeTerminal');
    step('Edge terminal');
    const page=context.waitForEvent('page');await form(p).getByRole('link',{name:'打开终端'}).click();
    const terminal=await page;
    await terminal.locator('[name=access]').fill(info.operator);
    await terminal.getByRole('button',{name:'连接终端'}).click();
    await terminal.locator('.xterm-screen').waitFor();
    await terminal.locator('.xterm-helper-textarea').focus();
    await terminal.keyboard.type('printf "JPROLE=%s" "$(id -un)"');
    await terminal.keyboard.press('Enter');
    await terminal.locator('.xterm-rows').getByText(/JPROLE=jptestuser/).first().waitFor();
    assert.equal(await terminal.evaluate(()=>location.hash),'');
    assert.equal(await terminal.evaluate(k=>JSON.stringify([localStorage,sessionStorage]).includes(k),info.operator),false);
    step('Edge revocation');
    const audit=await poll();
    assert.ok(audit.history.some(h=>h.tunnel===active.id&&h.state==='started'&&h.purpose==='shell'));
    p.once('dialog',d=>d.accept());await co(p,'stop');
    await terminal.locator('#state').getByText(/断开/).first().waitFor({timeout:3500}).catch(async()=>{
      assert.match(await terminal.locator('#state').textContent(),/断开/);
    });
    await until(async()=>!(await poll()).items.find(x=>x.id===device.id).active);
    return {connected:true,osUser:true,blankHash:true,privateInput:true,revoked:true,download:true};
  }finally{await web.close();}
}
module.exports={exercise};
