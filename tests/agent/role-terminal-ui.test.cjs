'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {lab,ready,click}=require('../../qa/ui-agent.cjs');
const {isolated}=require('../../qa/global-team-lab.cjs');
const refresh=p=>p.evaluate(()=>window.dispatchEvent(new CustomEvent('jiepai-team-changed')));
const waitFor=async condition=>{
  for(let i=0;i<160;i++){
    if(condition())return;
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.fail('没有收到预期的终端帧');
};
// A PTY accepts direct keyboard input. Keeping an additional compose form,
// even a hidden one, risks dispatching chat shortcuts into the wrong channel.
async function terminalOnly(p,member,extra=[]){
  const shell=p.locator('[data-role-shell]');
  assert.equal(await p.locator('#ag-compose').count(),0);
  assert.ok(await shell.isVisible());
  const effort=p.locator('.ag-chat [data-crew-effort=chat]');
  assert.equal(await effort.getAttribute('data-member'),member);
  const box=await shell.boundingBox();
  const viewport=p.viewportSize();
  for(const selector of ['[data-effort-model]','select[data-ag-change=effort]','[data-ag=tty-history]',
    '[data-role-status]','[data-ag=tty-close]',...extra]){
    const action=p.locator('.ag-chat '+selector);
    assert.ok(await action.isVisible(),selector+' 应在终端顶部可见');
    const pos=await action.boundingBox();
    assert.ok(pos.y+pos.height<=box.y+1,selector+' 不应位于终端下方或遮挡终端');
    assert.ok(pos.x>=-1&&pos.y>=-1&&pos.x+pos.width<=viewport.width+1,
      selector+' 超出视口 '+JSON.stringify({pos,viewport}));
  }
}
async function lastRow(shell,stream,seq){
  const label='last-row-'+seq;
  stream.send({type:'output',seq,data:Buffer.from('\x1b[9999;1H\x1b[2K'+label).toString('base64')});
  const row=shell.locator('.xterm-rows>div').last();
  await row.filter({hasText:label}).waitFor({timeout:3000});
  const last=await row.boundingBox(),area=await shell.boundingBox();
  assert.ok(last.y>=area.y-1&&last.y+last.height<=area.y+area.height+1&&
    last.y+last.height<=shell.page().viewportSize().height+1,
    '终端末行被遮挡 '+JSON.stringify({last,area}));
}
async function compose(p,text=''){
  const form=p.locator('#ag-compose');
  assert.ok(await form.locator('textarea').isVisible());
  assert.ok(await form.locator('[type=submit]').isVisible());
  assert.equal(await form.locator('textarea').inputValue(),text);
}

test('私聊终端 · 按需打开，真实 xterm 输入输出，重绘、重连和视图切换不会重复输入或关闭进程',async t=>{
  const f=isolated(t),{tab,context}=await lab(t,{env:{...f.env,JIEPAI_SIMULATE:'0'},driver:f.driver});
  const tickets=new Map(),streams=[],inputs=[],sizes=[],requests=[];
  // Only the PTY transport is a fixture. Keep the normal team stream and
  // xterm renderer, including composition, resizing and keyboard events.
  await context.route('**/api/agent/stream-ticket',async route=>{
    const body=route.request().postDataJSON();
    if(body.terminal){
      const ticket=randomUUID();
      tickets.set(ticket,body.terminal);
      return route.fulfill({json:{ticket}});
    }
    const response=await route.fetch(),json=await response.json();
    delete json.snapshot;await route.fulfill({response,json});
  });
  await context.routeWebSocket('**/api/agent/stream',ws=>{
    if(!tickets.size){ws.connectToServer();return;}
    const send=p=>ws.send(JSON.stringify(p));
    ws.onMessage(frame=>{
      const msg=JSON.parse(frame);
      if(msg.ticket){
        const id=tickets.get(msg.ticket);
        tickets.delete(msg.ticket);
        streams.push({id,ws,send,after:msg.after});
        send({type:'attached',id,cols:100,rows:28,reset:!msg.after});
        send({type:'output',seq:msg.after?msg.after+1:47,data:Buffer.from(msg.after?'重新连接\r\n':'角色终端 <img src=x>\r\n').toString('base64')});
      }else if(msg.type==='input')inputs.push(Buffer.from(msg.data,'base64').toString('utf8'));
      else if(msg.type==='resize')sizes.push(msg);
    });
  });
  const p=await tab('agent',ready());
  await p.locator('#ag-root [data-connection=live]').waitFor();
  const lead=await p.locator('.ag-log').getAttribute('data-room');
  const scope=await p.evaluate(()=>AgentWorkflow.scope());
  const current=await p.evaluate(()=>AgentClient.request('/crew?'+new URLSearchParams(AgentWorkflow.scope())));
  current.terminal={available:false,busy:false,sessions:{}};
  current.readiness[lead]={ready:true};current.mode='open';
  current.intake={busy:false};
  await p.route('**/api/agent/crew?*',r=>r.fulfill({json:current}));
  const open=p.locator('[data-ag=tty-open]'),close=p.locator('[data-ag=tty-close]');
  const shell=p.locator('[data-role-shell]'),draft=p.locator('#ag-compose textarea');
  const keyboard=shell.locator('textarea.xterm-helper-textarea');
  const noForm=async()=>{
    assert.equal(await p.locator('#ag-compose').count(),0,'角色私聊不能出现旧消息框');
    assert.ok(await p.locator('.ag-chat [data-ag=tty-history]').isVisible());
  };
  await refresh(p);
  await p.locator('.role-status-empty').waitFor();
  await noForm();
  assert.ok(!await open.isEnabled());
  const session=current.terminal.sessions;
  let finishOpen;
  const pending=new Promise(resolve=>{finishOpen=resolve;});
  await p.route('**/api/agent/crew/terminal',async r=>{
    const body=r.request().postDataJSON();requests.push(body);
    if(body.op==='open'&&body.member!==lead){
      await pending;
      return r.fulfill({status:409,json:{error:'OFFLINE',message:'隔离的执行端已离线'}});
    }
    if(body.op==='open')session[lead]={id:randomUUID(),member:lead,state:'live',cols:100,rows:28,work:false,model:'fixture'};
    if(body.op==='close'){
      session[lead].state='closed';
      current.terminal.briefing[lead]={state:'closed',reason:'会话结束'};
    }
    await r.fulfill({json:current});
  });
  current.terminal.available=true;
  await refresh(p);await p.locator('[data-ag=tty-open]:enabled').waitFor();
  assert.equal(requests.length,0);
  assert.equal(streams.length,0);
  await noForm();
  await click(p,'tty-history');
  await noForm();
  assert.ok(await p.locator('.ag-log').isVisible());
  await click(p,'tty-show');
  await open.click();
  await shell.filter({hasText:'角色终端'}).waitFor();
  assert.deepEqual(requests,[{...scope,member:lead,op:'open',cols:100,rows:28}]);
  assert.equal(await shell.locator('img').count(),0);
  assert.equal(await p.locator('.ag-log').isVisible(),false);
  await terminalOnly(p,lead,['[data-ag=start-work]','[data-intake]']);
  assert.equal(await p.locator('[data-briefing]').count(),0);
  assert.equal(await p.locator('[data-ag=start-work]').innerText(),'开始执行');
  assert.equal(inputs.length,0);
  await keyboard.focus();
  await p.keyboard.type('hello');
  await p.keyboard.insertText('中文');
  await p.keyboard.press('Enter');
  await waitFor(()=>inputs.join('')==='hello中文\r');
  const first=streams[0];
  first.send({type:'output',seq:47,data:Buffer.from('此帧不应重复').toString('base64')});
  first.send({type:'output',seq:48,data:Buffer.from('正在编译\r\n').toString('base64')});
  await shell.filter({hasText:'正在编译'}).waitFor();
  assert.doesNotMatch(await shell.innerText(),/不应重复/);
  await p.evaluate(()=>{document.documentElement.dataset.theme='dark';});
  current.terminal.sessions[lead].work=true;
  await refresh(p);await p.locator('.role-place').filter({hasText:'工程目录'}).waitFor();
  assert.ok(await keyboard.evaluate(el=>el===document.activeElement));
  await p.keyboard.press('Control+c');
  await waitFor(()=>inputs.join('').endsWith('\x03'));
  assert.equal(streams.length,1);
  await click(p,'tty-history');
  await noForm();
  current.terminal.sessions[lead].work=false;
  await refresh(p);await p.locator('.role-place').filter({hasText:'讨论目录'}).waitFor();
  await noForm();
  assert.equal(streams.length,1);
  assert.ok(await p.locator('.ag-log').isVisible());
  assert.equal(await shell.isVisible(),false);
  await click(p,'tty-show');
  await terminalOnly(p,lead);
  assert.equal(streams.length,1);
  const latest=shell.locator('.role-latest');
  const block='\x1b[6n'+Array.from({length:120},(_,i)=>'output-'+i+'\r\n').join('');
  first.send({type:'output',seq:49,data:Buffer.from(block).toString('base64')});
  await shell.filter({hasText:'output-119'}).waitFor();
  assert.equal(await latest.isVisible(),false);
  await shell.hover();
  await p.mouse.wheel(0,-650);
  await latest.waitFor();
  first.send({type:'output',seq:50,data:Buffer.from('保持用户上滚的位置\r\n').toString('base64')});
  await p.waitForTimeout(80);
  assert.doesNotMatch(await shell.innerText(),/保持用户上滚的位置/);
  await first.ws.close();
  await waitFor(()=>streams.length===2);
  assert.equal(streams[1].after,50);
  await latest.click();
  await shell.filter({hasText:'重新连接'}).waitFor();
  await latest.waitFor({state:'hidden'});
  assert.equal(inputs.join(''),'hello中文\r\x03');
  await lastRow(shell,streams[1],52);
  await p.setViewportSize({width:780,height:720});
  await waitFor(()=>sizes.some(s=>s.cols<100));
  await p.setViewportSize({width:390,height:800});
  await waitFor(()=>sizes.some(s=>s.cols<54));
  await terminalOnly(p,lead,['[data-ag=start-work]','[data-intake]']);
  await lastRow(shell,streams[1],53);
  const narrow=await shell.boundingBox();
  assert.ok(narrow.x>=0&&narrow.x+narrow.width<=390&&narrow.height>=120);
  assert.ok(sizes.every(s=>s.cols>=30&&s.cols<=320&&s.rows>=8&&s.rows<=120));
  await p.setViewportSize({width:1420,height:880});
  await click(p,'tty-history');
  await noForm();
  await click(p,'talk','team');
  await shell.waitFor({state:'detached'});
  await compose(p);
  await draft.fill('群聊草稿');
  assert.equal(await open.count(),0);
  assert.equal(await close.count(),0);
  assert.equal(requests.length,1);
  const [worker,idle]=await p.locator('.ag-peers .ag-person[data-ag=talk]').evaluateAll(
    (els,lead)=>els.map(el=>el.dataset.id).filter(id=>id!==lead),lead);
  assert.ok(worker&&idle);
  current.readiness[worker]={ready:true};
  current.readiness[idle]={ready:false,code:'NO_MODEL',message:'尚未选择测试模型'};
  await refresh(p);
  await click(p,'talk',idle);
  await p.locator('[data-readiness=NO_MODEL]').waitFor();
  await noForm();assert.ok(!await open.isEnabled());
  assert.equal(requests.length,1);
  await click(p,'talk',worker);
  try{
    await waitFor(()=>requests.length===2);
    assert.deepEqual(requests[1],{...scope,member:worker,op:'open',cols:100,rows:28});
    await noForm();
    await p.locator('[data-role-status]').filter({hasText:'连接中'}).waitFor();
    assert.ok(await open.isDisabled());
  }finally{finishOpen();}
  await p.locator('[data-ag=tty-open]:enabled').waitFor();
  await p.locator('[data-role-status]').filter({hasText:'连接失败'}).waitFor();
  await noForm();
  const snapshot=p.waitForResponse(r=>r.url().includes('/api/agent/crew?'));
  await refresh(p);await snapshot;
  assert.equal(requests.length,2,'后台刷新不能触发重复打开');
  await click(p,'talk','team');await compose(p,'群聊草稿');
  await click(p,'talk',lead);
  await shell.filter({hasText:'角色终端'}).waitFor();
  assert.equal(streams.at(-1).id,session[lead].id);
  assert.equal(streams.length,3);
  assert.equal(requests.length,2,'复用同一角色会话');
  session[lead]={...session[lead],id:randomUUID(),work:true,state:'starting'};
  const checks=current.terminal.briefing={
    [lead]:{state:'starting',reason:'准备工程终端'},
    [worker]:{state:'waiting',reason:'正在执行已有任务'},
    [idle]:{state:'connected',reason:'等待 CLI 读取角色说明'}
  };
  await refresh(p);
  await p.locator('.role-exit').filter({hasText:'切换到工程目录'}).waitFor();
  assert.equal(await p.locator('.role-state [data-briefing]').innerText(),'启动终端中');
  await waitFor(()=>streams.length===4);
  assert.equal(streams[3].after,0);
  assert.equal(streams[3].id,session[lead].id);
  await terminalOnly(p,lead,['[data-ag=start-work]']);
  await p.locator('[data-role-status]').filter({hasText:'正在启动'}).waitFor();
  await keyboard.focus();await p.keyboard.type('not-ready');await p.keyboard.press('Enter');
  assert.equal(inputs.join(''),'hello中文\r\x03');
  const stream=streams[3];
  stream.send({type:'status',state:'live',reason:'已连接'});
  await p.locator('[data-role-status]').filter({hasText:'已连接'}).waitFor();
  await p.keyboard.type('ok');
  await waitFor(()=>inputs.join('').endsWith('ok'));
  stream.send({type:'attached',id:session[lead].id,cols:99,rows:25,reset:true,through:4001});
  const queries='\x1b[6n\x1b[c\x1b[>c\x1b[?2004$p\x1b]10;?\x07\x1bP$qm\x1b\\\x1b[?1004h';
  stream.send({type:'output',seq:4001,data:Buffer.from(queries+'正在等待用户核对工程信任\r\n').toString('base64')});
  await shell.filter({hasText:'等待用户核对工程信任'}).waitFor();
  assert.equal(inputs.join(''),'hello中文\r\x03ok');
  stream.send({type:'output',seq:4002,data:Buffer.from('\x1b[?1004l\x1b[c').toString('base64')});
  await waitFor(()=>inputs.at(-1)==='\x1b[?1;2c');
  assert.equal(inputs.pop(),'\x1b[?1;2c');
  const id=session[lead].id;
  // A connected PTY can be blocked by a prompt even without a queued job.
  // A later progress check must not mask it or mark another worker as waiting.
  current.jobs=[lead,worker].map(member=>({id:randomUUID(),member,state:'running',startedAt:Date.now(),
    direct:true,reason:'总设计师已检查 · 继续执行',taskId:'b',channel:'team',model:'fixture'}));
  session[lead].state='live';
  checks[lead]={state:'connected',reason:'等待 CLI 读取角色说明'};
  session[idle]={...session[lead],id:randomUUID(),member:idle,hint:'CLI 提示登录，请在角色私聊里查看。'};
  session[lead].hint='CLI 正在询问是否信任目录，请在角色私聊里核对。';
  await refresh(p);
  await p.locator('.role-attention').filter({hasText:'是否信任目录'}).waitFor();
  await terminalOnly(p,lead,['[data-ag=start-work]','[data-crew=paused]','[data-crew=stopped]']);
  assert.equal(await p.locator('[data-ag=start-work]').innerText(),'工程授权');
  assert.equal(await p.locator('[data-role-status]').innerText(),'待你核对');
  assert.equal(await p.locator('.role-state [data-briefing]').innerText(),'待读取职责');
  assert.equal(streams.length,4);
  assert.equal(inputs.join(''),'hello中文\r\x03ok');
  for(const [width,height,seq] of [[1366,768,4003],[390,800,4004]]){
    const before=sizes.length;
    await p.setViewportSize({width,height});
    await waitFor(()=>sizes.length>before);
    await terminalOnly(p,lead,['[data-ag=start-work]','[data-intake]','[data-crew=paused]','[data-crew=stopped]','[data-briefing]']);
    await lastRow(shell,stream,seq);
  }
  await p.setViewportSize({width:1420,height:880});
  await click(p,'layout','org');
  const card=who=>p.locator('.studio-node[data-member="'+who+'"]');
  const count=tone=>p.locator('.studio-metrics [data-tone='+tone+'] b').innerText();
  assert.equal(await card(lead).getAttribute('data-tone'),'wait');
  assert.equal(await card(worker).getAttribute('data-tone'),'busy');
  assert.equal(await card(lead).locator('[data-briefing]').innerText(),'待读取职责');
  assert.equal(await card(lead).locator('.studio-status').innerText(),'待你核对');
  assert.equal(await card(worker).locator('[data-briefing]').innerText(),'等待自检');
  assert.equal(await card(worker).locator('.studio-status').innerText(),'进行中');
  assert.match(await card(worker).locator('.studio-job').innerText(),/继续执行/);
  assert.equal(await count('busy'),'1');
  assert.equal(await count('wait'),'2');
  assert.doesNotMatch(await card(lead).innerText(),/继续执行/);
  assert.match(await card(idle).innerText(),/提示登录/);
  session[idle].state='closed';
  checks[idle]={state:'failed',reason:'未选择模型 <img src=x>'};
  session[lead].hint='CLI 正在请求授权，请在角色私聊里核对具体操作。';
  await refresh(p);
  await card(lead).locator('button.studio-prompt').filter({hasText:'请求授权'}).waitFor();
  assert.equal(await count('wait'),'1');
  assert.equal(await card(idle).locator('[data-briefing]').innerText(),'自检失败');
  assert.match(await card(idle).innerText(),/未选择模型 <img src=x>/);
  assert.equal(await card(idle).locator('img').count(),0);
  await card(lead).locator('button.studio-prompt').click();
  await shell.filter({hasText:'角色终端'}).waitFor();
  assert.equal(await shell.getAttribute('data-role-shell'),id);
  assert.match(await p.locator('.role-attention').innerText(),/请求授权/);
  assert.equal(inputs.join(''),'hello中文\r\x03ok');
  session[lead].hint='';
  checks[lead]={state:'sent',reason:'已提供角色说明，等待终端回报'};
  await refresh(p);
  await p.locator('.role-state [data-briefing=sent]').waitFor();
  assert.equal(await p.locator('.role-state [data-briefing]').innerText(),'等待回执');
  checks[lead]={state:'delivered',reason:'已送达终端'};
  await refresh(p);
  await p.locator('.role-state [data-briefing=delivered]').waitFor();
  assert.equal(await p.locator('.role-state [data-briefing]').innerText(),'职责已送达');
  checks[lead]={state:'read',reason:'已获取角色说明'};
  await refresh(p);await p.locator('[data-role-status]').filter({hasText:'已连接'}).waitFor();
  await p.locator('.role-state [data-briefing=read]').waitFor();
  assert.equal(await p.locator('.role-state [data-briefing]').innerText(),'已读取职责');
  assert.equal(await p.locator('.role-attention').count(),0);
  await click(p,'layout','org');
  assert.equal(await card(lead).locator('[data-briefing]').innerText(),'已读取职责');
  assert.equal(await count('busy'),'2');
  assert.equal(await count('wait'),'0');
  await click(p,'layout','chat');
  await shell.filter({hasText:'角色终端'}).waitFor();
  await close.click();
  await p.locator('.role-confirm [data-keep]').click();
  assert.equal(requests.length,2);
  await close.click();
  await p.locator('.role-confirm [data-end]').click();
  await open.waitFor();
  assert.equal(await p.locator('.role-bar [data-briefing]').innerText(),'终端已关闭');
  assert.deepEqual(requests[2],{...scope,op:'close',member:lead,id});
  await noForm();
  assert.equal(inputs.join(''),'hello中文\r\x03ok');

  // After a pause, the director can be queued before any session exists.
  // Selecting an idle role in that window must not open a discussion PTY.
  current.jobs=[{...current.jobs[0],state:'queued',interactive:true}];
  delete current.terminal.briefing;
  session[worker]={...session[lead],member:worker,id:randomUUID(),work:true,state:'closed'};
  await refresh(p);await p.locator('.role-state [data-briefing]').waitFor({state:'detached'});
  await click(p,'talk',worker);
  await p.locator('[data-role-status]').filter({hasText:'后台准备中'}).waitFor();
  assert.equal(await open.count(),0);
  await noForm();
  current.jobs=[];
  delete session[worker];
  current.terminal.briefing=checks;
  for(const state of ['waiting','starting']){
    checks[worker]={state,reason:'后台开工点名'};
    await refresh(p);await p.locator('.role-state [data-briefing='+state+']').waitFor();
    await click(p,'talk','team');await compose(p,'群聊草稿');
    await click(p,'talk',worker);
    await p.locator('.role-status-empty').filter({hasText:'后台开工点名'}).waitFor();
    assert.equal(await open.count(),0);
  }
  assert.equal(requests.length,3);
  // A worker-published PTY attaches without another click or POST.
  session[worker]={...session[lead],member:worker,id:randomUUID(),work:true,state:'live'};
  checks[worker]={state:'read',reason:'已获取角色说明'};
  await refresh(p);await shell.filter({hasText:'角色终端'}).waitFor();
  assert.equal(streams.at(-1).id,session[worker].id);
  assert.equal(await p.locator('.role-place').innerText(),'工程目录');
  await click(p,'talk','team');await click(p,'talk',worker);
  await shell.filter({hasText:'角色终端'}).waitFor();
  assert.equal(streams.at(-1).id,session[worker].id);
  current.readiness[idle]={ready:true};
  await refresh(p);await click(p,'talk',idle);
  await p.locator('.role-status-empty').filter({hasText:'未选择模型'}).waitFor();
  assert.ok(await open.isEnabled());
  await click(p,'talk',lead);
  await p.locator('.role-state [data-briefing=closed]').waitFor();
  assert.equal(await open.innerText(),'重新连接');
  assert.equal(requests.length,3,'点名、失败和用户结束过的工程终端均不由切换私聊隐式新建');
  await open.click();
  await shell.filter({hasText:'角色终端'}).waitFor();
  assert.deepEqual(requests[3],{...scope,member:lead,op:'open',cols:100,rows:28});
});

test('私聊终端 · 真实桌面服务与 PTY 回环，首次私聊启动，换房间再返回仍是原进程',
  {skip:!['win32','linux'].includes(process.platform),timeout:35000},async t=>{
  // Real HTTP/WS, PTY and renderer. The executable is a disposable offline
  // line reader, not a model or an account belonging to the desktop owner.
  const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
  // Close owned PTYs before fixture cleanup, including on assertion failure.
  // Windows keeps RolePty.exe locked while the child is running.
  const children=[];
  t.after(async()=>{for(const {proc} of children){proc.close();await proc.done;}});
  const f=isolated(t),base=require('../../qa/lab.cjs').tmp(t);
  let modulePath=require.resolve('../../agent/role-pty.cjs');
  if(process.platform==='win32'){
    const bin=path.join(base,'support'),app=path.join(bin,'app','agent');
    fs.mkdirSync(app,{recursive:true});
    execFileSync(path.join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),[
      '/nologo','/utf8output','/codepage:65001','/target:winexe','/platform:x64','/optimize+','/warnaserror+',
      '/out:'+path.join(bin,'RolePty.exe'),path.resolve(__dirname,'../../windows/RolePty.cs')
    ],{cwd:base,windowsHide:true,stdio:'pipe'});
    const copy=path.join(app,'role-pty.cjs');fs.copyFileSync(modulePath,copy);modulePath=copy;
  }
  const {spawnTerminal}=require(modulePath);
  const script=[
    'if(!process.stdin.isTTY||!process.stdout.isTTY)process.exit(33);',
    "process.stdin.setRawMode(true);process.stdin.setEncoding('utf8');",
    "console.log('PTY online');console.log('Do you trust the contents of this project?');let input='',index=0;",
    "process.stdin.on('data',s=>{input+=s;let i;",
    "while((i=input.indexOf('\\r'))>=0){console.log('REPLY '+(++index)+' '+input.slice(0,i));input=input.slice(i+1);}});"
  ].join('');
  const driver={...f.driver,terminal:options=>{
    const {dir,cols,rows,onData,request}=options;
    const env={TERM:'xterm-256color',LANG:'C.UTF-8',HOME:dir,TMPDIR:dir};
    if(process.platform==='win32')Object.assign(env,{SystemRoot:process.env.SystemRoot,USERPROFILE:dir,TEMP:dir,TMP:dir});
    const proc=spawnTerminal({exe:process.execPath,args:['-e',script],cwd:dir,env,cols,rows,onData});
    children.push({proc,request});
    return proc;
  }};
  const {tab}=await lab(t,{env:{...f.env,JIEPAI_SIMULATE:'0'},driver});
  const p=await tab('agent',ready());
  await p.locator('[data-connection=live]').waitFor();
  const lead=await p.evaluate(async()=>{
    const api=AgentClient.request,scope=AgentWorkflow.scope(),lib=await api('/global-team');
    const selected=lib.scans.filter(s=>s.ready&&s.channel==='codex').map(s=>s.id);
    const data=await api('/global-team/scan',{selected,expectedRevision:lib.revision,confirmed:true});
    const {roles,teams,defaultTeam}=data,tool=data.scans.find(s=>s.channel==='codex');
    roles.find(r=>r.kind==='director').models=[{tool:tool.id,name:tool.catalog[0]}];
    const saved=await api('/global-team',{config:{roles,teams,defaultTeam,chat:true},expectedRevision:data.revision});
    const roster=await api('/teams/roster?'+new URLSearchParams(scope));
    const team=await api('/global-team/apply',{...scope,team:defaultTeam,expectedRevision:saved.revision,expectedTeam:roster.revision});
    return team.lead;
  });
  // A migrated private conversation can already contain a long transcript.
  // Reading it must neither invoke a model nor start a PTY.
  await p.evaluate(async lead=>{
    for(const channel of [lead,'team']){
      await AgentClient.request('/messages',{...AgentWorkflow.scope(),id:crypto.randomUUID(),channel,
        text:'已有项目资料\n'.repeat(60)+(channel===lead?'私聊末条':'群聊末条'),impact:false,taskId:''});
    }
  },lead);
  const bottom=async text=>{
    await p.waitForFunction(text=>{
      const el=document.querySelector('.ag-log');
      return el&&!el.hidden&&el.textContent.includes(text)&&el.scrollHeight>el.clientHeight+20&&
        Math.abs(el.scrollHeight-el.clientHeight-el.scrollTop)<2;
    },text);
  };
  await p.reload();
  await p.locator('[data-ag=tty-open]:enabled').waitFor();
  assert.equal(await p.locator('#ag-compose').count(),0);
  await click(p,'tty-history');
  await bottom('私聊末条');
  assert.equal(children.length,0);
  await click(p,'talk','team');await compose(p);
  await click(p,'talk',lead);
  const shell=p.locator('[data-role-shell]');
  await shell.filter({hasText:'PTY online'}).waitFor({timeout:10000});
  await terminalOnly(p,lead,['[data-ag=start-work]']);
  await p.locator('[data-role-status]').filter({hasText:'待你核对'}).waitFor();
  assert.match(await p.locator('.role-attention').innerText(),/信任目录/);
  assert.doesNotMatch(await shell.innerText(),/REPLY/);
  assert.equal(children.length,1);
  const {request,proc}=children[0];
  const ctx=await request({type:'context'});
  assert.equal(ctx.mode,'discuss');assert.equal(ctx.work,false);
  assert.equal(ctx.question,undefined,'进入角色私聊不会自动派发任务');
  await p.locator('[data-role-status]').filter({hasText:'已连接'}).waitFor();
  await request({type:'ready',id:randomUUID()});
  const enter=async(text,number)=>{
    await shell.locator('textarea.xterm-helper-textarea').focus();
    await p.keyboard.insertText(text);
    await p.keyboard.press('Enter');
    await shell.filter({hasText:'REPLY '+number+' '+text}).waitFor();
  };
  await enter('中文',1);
  const id=await shell.getAttribute('data-role-shell');
  await click(p,'tty-history');await bottom('私聊末条');
  assert.equal(await p.locator('#ag-compose').count(),0);
  await click(p,'talk','team');await shell.waitFor({state:'detached'});
  await bottom('群聊末条');
  await compose(p);
  assert.equal(await p.locator('[data-ag=tty-open]').count(),0);
  await click(p,'talk',lead);
  await shell.filter({hasText:'REPLY 1 中文'}).waitFor();
  assert.equal(await shell.getAttribute('data-role-shell'),id);
  await enter('same process',2);
  await p.reload();
  await shell.filter({hasText:'REPLY 2 same process'}).waitFor();
  await terminalOnly(p,lead);
  assert.equal(await shell.getAttribute('data-role-shell'),id);
  await enter('after reload',3);
  assert.equal(children.length,1);
  await click(p,'tty-close');await p.locator('.role-confirm [data-end]').click();
  await shell.waitFor({state:'detached'});
  await proc.done;
});

test('私聊终端 · 隔离 HTTPS 主控使用同一套界面，经真实 WSS 断线后续传，群聊不接收终端内容',async t=>{
  const {labHub}=require('../../qa/hub.cjs'),{browser}=require('../../qa/node-ui.cjs');
  const a=await labHub(t,{env:{JIEPAI_SIMULATE:'0',JIEPAI_NOTICES:'0'}});
  const {p}=a.hold(await browser(a.origin,a.tls.ca));
  await p.goto(a.origin+'/');
  await p.locator('[name=secret]').fill(a.secret);
  await p.getByRole('button',{name:'登录'}).click();
  await p.locator('[data-hub-location=example]').waitFor();
  await p.locator('#sidebar [data-action=new-project]').first().click();
  const form=p.locator('#project-form');
  await form.locator('[name=name]').fill('隔离服务端终端');
  await form.locator('[name=studioTeam]').selectOption({index:1});
  await form.locator('[name=studioPrivate]').uncheck();
  await form.locator('[type=submit]').click();
  await p.locator('#ag-root [data-connection=live]').waitFor();
  const lead=await p.locator('.ag-log').getAttribute('data-room');
  assert.ok(await p.evaluate(()=>AgentClient.hub&&!!AgentHosting.here(state.selected)));
  const peer=await p.locator('.ag-peers [data-ag=talk]').evaluateAll(
    (entries,lead)=>entries.map(el=>el.dataset.id).find(id=>id!==lead&&id!=='team'),lead);
  assert.ok(peer);
  // Only replace the downstream worker. Exercise the actual authenticated
  // hub, project, crew snapshots, scoped stream ticket and WSS upgrade.
  const tty=a.store().crew.terminals,sessions=[],inputs=[],id=randomUUID(),peerId=randomUUID();
  let projectKey;
  t.mock.method(tty,'view',key=>{
    projectKey??=key;
    return {available:true,busy:false,sessions:key===projectKey?{
      [lead]:{id,member:lead,state:'live',model:'fixture',work:true,cols:80,rows:24},
      [peer]:{id:peerId,member:peer,state:'live',model:'fixture',work:false,cols:90,rows:30}
    }:{}};
  });
  t.mock.method(tty,'access',(key,requested)=>{
    assert.equal(key,projectKey);
    assert.ok([id,peerId].includes(requested));
  });
  t.mock.method(tty,'attach',(ws,key,requested,after)=>{
    assert.equal(key,projectKey);
    assert.ok([id,peerId].includes(requested));
    sessions.push({ws,after,id:requested});
    ws.send(JSON.stringify({type:'attached',id:requested,cols:80,rows:24,reset:false,through:after+1}));
    const text=requested===peerId?'同伴历史\r\n'.repeat(120)+'同伴末条':after?'断线续传成功':'服务端终端已连接';
    ws.send(JSON.stringify({type:'output',seq:after+1,data:Buffer.from(text+'\r\n').toString('base64')}));
    return {flush(){},command(m){if(m.type==='input')inputs.push(Buffer.from(m.data,'base64').toString());}};
  });
  await p.reload();
  const shell=p.locator('[data-role-shell]');
  await shell.filter({hasText:'服务端终端已连接'}).waitFor();
  await terminalOnly(p,lead);
  await shell.locator('textarea.xterm-helper-textarea').focus();
  await p.keyboard.insertText('甲骨文');
  await waitFor(()=>inputs.join('')==='甲骨文');
  sessions[0].ws.terminate();
  await shell.filter({hasText:'断线续传成功'}).waitFor();
  assert.deepEqual(sessions.map(s=>s.after),[0,1]);
  assert.equal(inputs.join(''),'甲骨文');
  await click(p,'talk',peer);
  await shell.filter({hasText:'同伴末条'}).waitFor();
  await terminalOnly(p,peer);
  assert.equal(await p.locator('[data-ag=start-work]').count(),0);
  assert.equal(await shell.getAttribute('data-role-shell'),peerId);
  assert.doesNotMatch(await shell.innerText(),/服务端终端已连接|断线续传成功/);
  assert.ok(await shell.locator('.role-latest').isHidden());
  // Scroll the actual xterm viewport, then leave via the layout tabs. The
  // new attachment should show the latest row from this same role's PTY.
  await shell.hover();
  await p.mouse.wheel(0,-750);
  await shell.locator('.role-latest').waitFor();
  assert.doesNotMatch(await shell.innerText(),/同伴末条/);
  await click(p,'layout','org');
  await shell.waitFor({state:'detached'});
  await click(p,'layout','chat');
  await shell.filter({hasText:'同伴末条'}).waitFor();
  assert.equal(await shell.getAttribute('data-role-shell'),peerId);
  assert.ok(await shell.locator('.role-latest').isHidden());
  await click(p,'talk','team');
  await shell.waitFor({state:'detached'});
  await compose(p);
  assert.doesNotMatch(await p.locator('.ag-log').innerText(),/服务端终端已连接|断线续传成功/);
  await click(p,'talk',lead);
  await shell.filter({hasText:'服务端终端已连接'}).waitFor();
  assert.deepEqual(sessions.map(s=>s.id),[id,id,peerId,peerId,id]);
  assert.equal(inputs.join(''),'甲骨文');
});
