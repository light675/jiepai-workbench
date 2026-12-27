'use strict';
// Temporary TLS hub, temporary browser profiles and synthetic projects only.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {labHub}=require('../../qa/hub.cjs');
const {browser,sign}=require('../../qa/node-ui.cjs');
const {lab,closed,click}=require('../../qa/ui-agent.cjs');

const where=(p,name)=>p.locator('[data-hub-location="'+name+'"]').waitFor();
const locationField=p=>p.locator('#dialog [name=saveLocation]');
const submit=async p=>{await p.locator('#dialog [type=submit]').click();await closed(p);};
async function form(p,name){
  await p.locator('#sidebar [data-action=new-project]').first().click();
  await p.locator('#project-form [name=name]').fill(name);
}
async function enter(t,stubTeam=true){
  const a=await labHub(t);
  const {p}=a.hold(await browser(a.origin,a.tls.ca));
  await p.goto(a.origin+'/');
  await p.locator('[name=secret]').fill(a.secret);
  await p.getByRole('button',{name:'登录'}).click();
  await where(p,'example');
  const calls=[];
  p.on('request',req=>{
    const path=new URL(req.url()).pathname;
    if(req.method()==='POST'&&path.startsWith('/api/agent/hosting/'))
      calls.push({step:path.split('/').at(-1),body:req.postDataJSON()});
  });
  if(stubTeam)await p.evaluate(()=>{
    window.created=[];
    window.JiepaiProjectCreated=async data=>{window.created.push(data);throw Error('模拟默认团队尚不可用');};
  });
  return {p,calls};
}
const snapshot=p=>p.evaluate(()=>({
  id:state.selected,role:currentProject().role,tasks:currentProject().tasks.length,
  count:state.projects.length,marker:AgentHosting.here(state.selected)?.id,
  context:window.JiepaiDesktop.getTestContext(),created:window.created
}));

test('新建 · 甲骨文默认仅托管本次新建的项目，四个职业模板、原件和团队钩子互不干扰',async t=>{
  const {p,calls}=await enter(t);
  const before=await snapshot(p);
  for(const [i,role] of ['general','student','cad','code'].entries()){
    await form(p,'测试项目 '+role);
    assert.equal(await locationField(p).inputValue(),'server');
    await p.locator('#project-form [name=role]').selectOption(role);
    await p.locator('#project-form [name=template]').selectOption('starter');
    if(i===0){
      for(const width of [320,375,768,1366]){
        await p.setViewportSize({width,height:720});
        assert.equal(await p.evaluate(()=>[...document.querySelectorAll('#dialog,.hs-destination,#destination-note')]
          .some(el=>el.scrollWidth>el.clientWidth+2)),false);
      }
    }
    await submit(p);
    await where(p,'active');
    const info=await snapshot(p);
    assert.equal(info.role,role);assert.ok(info.tasks>0);
    assert.equal(info.count,before.count+i+1);
    assert.equal(info.context.projectId,info.id);assert.equal(info.context.expectedRevision,1);
    assert.equal(info.created.length,i+1);
    assert.equal(info.created[i].scope.projectId,info.id);
    assert.equal(info.created[i].location,'server');
    const ops=calls.splice(0);
    assert.deepEqual(ops.map(x=>x.step),['inspect','prepare','activate']);
    for(const {body} of ops){
      assert.equal(body.projectId,info.id);
      assert.ok(!JSON.stringify(body).includes('"projects":'));
      if(body.project)assert.equal(body.project.id,info.id);
    }
    const original=await p.evaluate(()=>new Promise((resolve,reject)=>{
      const item=AgentHosting.here(state.selected),req=indexedDB.open('jiepai-hosting-ledger');
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result,read=db.transaction('records').objectStore('records').get('original:'+item.op);
        read.onsuccess=()=>resolve(read.result.raw===localStorage.getItem(STORAGE_KEY));
        db.close();
      };
    }));
    assert.equal(original,true);
  }
});

test('新建 · 本机与离线不托管，云窗口仅本机不初始化服务器团队，重连不补传',async t=>{
  const {tab}=await lab(t),local=await tab('overview');
  await local.evaluate(()=>{window.created=[];window.JiepaiProjectCreated=d=>window.created.push(d);});
  await form(local,'本机入口');
  assert.equal(await locationField(local).inputValue(),'local');
  assert.equal(await locationField(local).isDisabled(),true);
  await submit(local);
  const result=await snapshot(local);
  assert.equal(result.created[0].location,'local');assert.equal(result.marker,undefined);
  const {p,calls}=await enter(t);
  await form(p,'只在当前入口');
  await locationField(p).selectOption('local');
  await submit(p);await where(p,'personal');
  await p.context().setOffline(true);
  await p.waitForFunction(()=>!navigator.onLine);
  await form(p,'网络中断');
  assert.equal(await locationField(p).inputValue(),'local');
  assert.equal(await locationField(p).isDisabled(),true);
  await submit(p);
  await p.context().setOffline(false);
  await p.waitForFunction(()=>navigator.onLine);
  await p.evaluate(()=>AgentHosting.refresh(true));
  await where(p,'personal');
  assert.deepEqual((await snapshot(p)).created,[]);assert.deepEqual(calls,[]);
});

test('新建 · 预检断线、预备回执丢失与激活回执丢失都保留本机副本，核对前不报告成功',async t=>{
  const {p,calls}=await enter(t);
  for(const step of ['inspect','prepare','activate']){
    await p.evaluate(step=>{
      window.created=[];
      window.JiepaiProjectCreated=d=>window.created.push(d);
      const original=window.fetch;
      window.fetch=async (url,opts)=>{
        if(url!=='/api/agent/hosting/'+step)return original(url,opts);
        window.fetch=original;
        if(step!=='inspect')await original(url,opts);
        throw Error('模拟连接中断');
      };
    },step);
    const before=await snapshot(p);
    await form(p,'回执测试 '+step);
    await submit(p);
    assert.match(await p.locator('#toast').innerText(),/本机已保留副本.*尚未确认/);
    const pending=await snapshot(p);
    assert.equal(pending.count,before.count+1);assert.ok(pending.context.error);
    assert.deepEqual(pending.created,[]);
    await p.reload();
    if(step==='inspect'){
      await where(p,'personal');
      assert.deepEqual(calls,[]);
    }else if(step==='prepare'){
      await where(p,'pending');
      await p.locator('[data-action=hub-hosting]').click();
      await p.locator('[data-co=abort]').waitFor();
      await sign(p);await closed(p);await click(p,'back');await where(p,'active');
    }else await where(p,'active');
    const after=await snapshot(p);
    assert.equal(after.id,pending.id);assert.equal(after.count,pending.count);
    if(step!=='inspect')assert.equal(after.context.expectedRevision,1);
    assert.deepEqual(calls.splice(0).map(x=>x.step),step==='inspect'?[]:['inspect','prepare','activate']);
  }
});

test('新建 · 手动表单转 AI 草稿保留保存位置，重新生成与确认只提交最后一次选择',async t=>{
  const {p,calls}=await enter(t);
  const address=new URL(p.url()).origin;
  await p.route('**/api/plan',async route=>{
    const {start}=route.request().postDataJSON();
    await route.fulfill({json:{plan:{name:'模拟草稿',description:'只使用隔离数据',
      tasks:[{title:'第一节',phase:'学习',after:0,start,due:start,subtasks:['练习一']}]}}});
  });
  await form(p,'复习提纲');
  await locationField(p).selectOption('local');
  await p.locator('#dialog [data-action=planner][data-mode=project]').click();
  await p.locator('#planner-form [name=address]').fill(address);
  await p.locator('#planner-form [name=model]').fill('fixture');
  await p.locator('#planner-form [type=submit]').click();
  await p.locator('#planner-preview').waitFor();
  assert.equal(await locationField(p).inputValue(),'local');
  await locationField(p).selectOption('server');
  await p.locator('[data-plan=back]').click();
  await p.locator('#planner-form [type=submit]').click();
  await p.locator('#planner-preview').waitFor();
  assert.equal(await locationField(p).inputValue(),'server');
  assert.deepEqual(calls,[]);
  await p.evaluate(()=>{
    const f=document.querySelector('#planner-preview');
    f.requestSubmit();f.requestSubmit();
  });
  await closed(p);
  const after=await snapshot(p);
  assert.equal(after.context.expectedRevision,1);
  assert.equal(after.created.length,1);
  assert.equal(after.tasks,2);
  assert.deepEqual(calls.map(x=>x.step),['inspect','prepare','activate']);
});

test('新建 · 提交前登录失效不继续发送，双击不重复创建，重新打开文档不补传',async t=>{
  const {p,calls}=await enter(t);
  const before=await snapshot(p);
  await form(p,'失效时的本机副本');
  await p.evaluate(()=>{
    window.dispatchEvent(new Event('jiepai-session-expired'));
    const f=document.querySelector('#project-form');
    f.requestSubmit();f.requestSubmit();
  });
  await closed(p);
  await where(p,'personal');
  assert.equal((await snapshot(p)).count,before.count+1);
  await form(p,'下一次创建');
  assert.equal(await locationField(p).inputValue(),'local');
  assert.equal(await locationField(p).isDisabled(),true);
  await p.keyboard.press('Escape');
  await p.locator('#discard-edits [data-discard]').click();
  await closed(p);
  await p.reload();await where(p,'personal');
  assert.deepEqual(calls,[]);
});

test('新建 · 全局团队仅在服务器成功启用后继承，选择仅本机不向服务器初始化',async t=>{
  const {p}=await enter(t,false),writes=[];
  p.on('request',req=>{
    const path=new URL(req.url()).pathname;
    if(req.method()==='POST'&&['/api/agent/hosting/activate','/api/agent/teams/defaults'].includes(path))
      writes.push([path,req.postDataJSON()]);
  });
  await form(p,'仅本机未授权');
  await locationField(p).selectOption('local');
  await submit(p);
  assert.deepEqual(writes,[]);
  await form(p,'继承全局团队');
  await submit(p);await where(p,'active');
  assert.deepEqual(writes.map(([path])=>path),['/api/agent/hosting/activate','/api/agent/teams/defaults']);
  assert.equal(writes[1][1].action,'initialize');
  assert.equal(writes[1][1].projectId,(await snapshot(p)).id);
});

// Two different, isolated Edge processes. Stand in for WebView2's interception
// and relay just the nonce + one new project, never a whole storage snapshot.
async function pair(t){
  const {tab}=await lab(t),local=await tab('overview');
  const {p:cloud,calls}=await enter(t);
  for(const p of [local,cloud]){
    assert.equal(await p.evaluate(()=>{
      window.opened=[];
      window.open=(url,target)=>{
        window.opened.push({url,target,active:navigator.userActivation.isActive});
        return null; // The native host handles the popup.
      };
      return JiepaiPeer.enable();
    }),true);
  }
  return {local,cloud,calls};
}
const rawWorkspace=p=>p.evaluate(()=>[state.selected,localStorage.getItem(STORAGE_KEY),localStorage.getItem(ProjectAccess.sourceKey)]);
async function handoff(p){
  await p.locator('#dialog [type=submit]').click();
  const [call,...extra]=await p.evaluate(()=>window.opened.splice(0));
  assert.equal(extra.length,0);
  assert.equal(call?.active,true);
  assert.equal(call.target,'_blank');
  assert.match(call.url,/^\/#jp-create-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  const nonce=call.url.slice('/#jp-create-'.length);
  assert.equal(await p.locator('#dialog [type=submit]').isDisabled(),true);
  assert.equal(await p.evaluate(n=>JiepaiPeer.finish(n,'ok'),nonce),false);
  assert.equal(await p.evaluate(()=>JiepaiPeer.take(crypto.randomUUID())),null);
  const project=await p.evaluate(n=>JiepaiPeer.take(n),nonce);
  assert.equal(await p.evaluate(n=>JiepaiPeer.take(n),nonce),null);
  assert.deepEqual(Object.keys(project).sort(),['id','name','description','role','start','due','tasks','requirements','defects'].sort());
  return {nonce,project};
}
const receive=(p,x)=>p.evaluate(({nonce,project})=>JiepaiPeer.receive(nonce,project),x);
async function result(p,x){
  assert.equal(await receive(p,x),'accepted');
  await p.waitForFunction(n=>JiepaiPeer.status(n)!=='working',x.nonce);
  return p.evaluate(n=>JiepaiPeer.status(n),x.nonce);
}
const finish=(p,{nonce},status)=>p.evaluate(([n,s])=>JiepaiPeer.finish(n,s),[nonce,status]);

test('桌面交接 · 本机和甲骨文双向新建，只改变所选工作区，重复回执和重复项目均不写入',async t=>{
  const {local,cloud,calls}=await pair(t);
  for(const [source,target,role,destination] of [[local,cloud,'student','server'],[cloud,local,'cad','local']]){
    const before=await rawWorkspace(source),prior=await snapshot(target);
    await form(source,'跨窗口新建 '+role);
    assert.equal(await locationField(source).inputValue(),source===local?'local':'server');
    await locationField(source).selectOption(destination);
    await source.locator('#project-form [name=role]').selectOption(role);
    await source.locator('#project-form [name=template]').selectOption('starter');
    const x=await handoff(source);
    assert.ok(x.project.tasks.length>1);
    assert.equal(await result(target,x),'ok');
    assert.equal(await finish(source,x,'ok'),true);
    await closed(source);
    assert.equal(await finish(source,x,'ok'),false);
    assert.deepEqual(await rawWorkspace(source),before);
    assert.equal(await receive(target,x),'error');
    assert.equal(await receive(target,{...x,nonce:crypto.randomUUID()}),'error');
    const after=await snapshot(target);
    assert.equal(after.id,x.project.id);
    assert.equal(after.count,prior.count+1);
    assert.equal(after.role,role);
    assert.equal(after.tasks,x.project.tasks.length);
    if(target===cloud){
      assert.equal(after.context.projectId,x.project.id);
      assert.deepEqual(calls.splice(0).map(c=>c.step),['inspect','prepare','activate']);
    }else{
      assert.equal(after.marker,undefined);
      assert.deepEqual(calls,[]);
    }
  }
});

test('桌面交接 · 目标草稿、写入失败和离线均保留源端；回执不明阻止重复创建',async t=>{
  const {local,cloud}=await pair(t);
  const original=await rawWorkspace(local);
  await form(cloud,'保留当前草稿');
  await form(local,'独立项目');
  await locationField(local).selectOption('server');
  const first=await handoff(local);
  assert.equal(await receive(cloud,first),'busy');
  assert.equal(await finish(local,first,'busy'),true);
  assert.equal(await cloud.locator('#project-form [name=name]').inputValue(),'保留当前草稿');
  await cloud.keyboard.press('Escape');await cloud.locator('#discard-edits [data-discard]').click();
  await closed(cloud);
  const second=await handoff(local);
  await cloud.evaluate(()=>{
    const set=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){
      if(k===STORAGE_KEY){Storage.prototype.setItem=set;throw new Error('写入故障');}
      return set.call(this,k,v);
    };
  });
  assert.equal(await result(cloud,second),'error');
  assert.equal(await finish(local,second,'error'),true);
  assert.equal(await local.locator('#project-form [name=name]').inputValue(),'独立项目');
  const third=await handoff(local);
  assert.equal(await finish(local,third,'offline'),true);
  const last=await handoff(local);
  assert.equal(await finish(local,last,'uncertain'),true);
  await local.locator('[data-peer-check]').waitFor();
  assert.equal(await local.locator('#dialog [type=submit]').isDisabled(),true);
  await local.locator('[data-peer-check] button').click();
  const retry=await handoff(local);
  assert.equal(retry.project.id,last.project.id);
  assert.notEqual(retry.nonce,last.nonce);
  await cloud.route('**/api/agent/hosting/inspect',r=>r.abort());
  assert.equal(await result(cloud,retry),'pending');
  assert.equal(await finish(local,retry,'pending'),true);
  await closed(local);
  assert.deepEqual(await rawWorkspace(local),original);
  assert.equal((await snapshot(cloud)).id,last.project.id);
  await local.context().setOffline(true);
  await local.waitForFunction(()=>!navigator.onLine);
  await form(local,'离线新建');
  assert.equal(await locationField(local).isDisabled(),true);
  assert.equal(await locationField(local).inputValue(),'local');
});

test('桌面交接 · 目标拒绝工作区、配置、凭据、既有工作记录和重复任务 ID',async t=>{
  const {local,cloud,calls}=await pair(t);
  const before=await rawWorkspace(cloud);
  await form(local,'新建校验');
  await locationField(local).selectOption('server');
  await local.locator('#project-form [name=template]').selectOption('starter');
  const {nonce,project}=await handoff(local);
  const task=project.tasks[0];
  const invalid=[{projects:[project]}, {...project,config:{}}, {...project,credential:'test'},
    {...project,description:'api_key=only-a-test'}, {...project,requirements:[{id:'R'}]},
    {...project,tasks:[{...task,status:'done'}]}, {...project,tasks:[{...task,progressLog:[{}]}]},
    {...project,tasks:[{...task,auth:'test'}]}, {...project,tasks:[task,{...task,number:2}]}];
  for(const bad of invalid)assert.equal(await receive(cloud,{nonce:crypto.randomUUID(),project:bad}),'error');
  assert.equal(await receive(cloud,{nonce:'invalid',project}),'error');
  assert.deepEqual(await rawWorkspace(cloud),before);assert.deepEqual(calls,[]);
  assert.equal(await finish(local,{nonce},'error'),true);
});

test('桌面交接 · AI 跨窗口仅传确认的草稿，不带配置或密钥，超长必须在源端停止',async t=>{
  const {local,cloud}=await pair(t);
  const key='fixture-opaque-credential';
  const before=await rawWorkspace(local);
  await local.route('**/api/plan',async route=>{
    const {start}=route.request().postDataJSON();
    await route.fulfill({json:{plan:{name:'草稿项目',description:key,
      tasks:[{title:'接口验收',phase:'测试',after:0,start,due:start,subtasks:['验证输入']}]}}});
  });
  await form(local,'仅供生成的目标');
  await locationField(local).selectOption('server');
  await local.locator('#dialog [data-action=planner][data-mode=project]').click();
  await local.locator('#planner-form [name=address]').fill(new URL(local.url()).origin);
  await local.locator('#planner-form [name=model]').fill('fixture-role-model');
  await local.locator('#planner-form [name=credential]').fill(key);
  await local.locator('#planner-form [type=submit]').click();
  await local.locator('#planner-preview').waitFor();
  assert.equal(await locationField(local).inputValue(),'server');
  await local.locator('#planner-preview [type=submit]').click();
  assert.match(await local.locator('#planner-preview .form-error').innerText(),/密钥/);
  assert.deepEqual(await local.evaluate(()=>window.opened),[]);
  await local.locator('#planner-preview [name=description]').evaluate(el=>{el.value='超'.repeat(90000);});
  await local.locator('#planner-preview [type=submit]').click();
  assert.match(await local.locator('#planner-preview .form-error').innerText(),/256 KiB.*目标工作区/);
  assert.deepEqual(await local.evaluate(()=>window.opened),[]);
  await local.locator('#planner-preview [name=description]').fill('保留这条项目说明');
  const x=await handoff(local);
  assert.doesNotMatch(JSON.stringify(x.project),/fixture-role-model|fixture-opaque-credential|仅供生成的目标|127\.0\.0\.1/);
  assert.equal(x.project.description,'保留这条项目说明');
  assert.equal(x.project.tasks[1].parent,x.project.tasks[0].id);
  assert.equal(await result(cloud,x),'ok');
  assert.equal(await finish(local,x,'ok'),true);await closed(local);
  assert.deepEqual(await rawWorkspace(local),before);
});

test('桌面交接 · 75 秒超时即失效，迟到的取件和回执不能关闭原表单',async t=>{
  const {local}=await pair(t);
  const before=await rawWorkspace(local);
  await form(local,'超时草稿');
  await locationField(local).selectOption('server');
  await local.evaluate(()=>{
    const schedule=window.setTimeout;
    window.setTimeout=(fn,delay,...args)=>schedule(fn,delay===75000?5:delay,...args);
  });
  await local.locator('#project-form [type=submit]').click();
  await local.locator('[data-peer-check]').waitFor();
  const nonce=await local.evaluate(()=>window.opened[0].url.slice('/#jp-create-'.length));
  assert.equal(await local.evaluate(n=>JiepaiPeer.take(n),nonce),null);
  assert.equal(await finish(local,{nonce},'ok'),false);
  assert.equal(await local.locator('#project-form [name=name]').inputValue(),'超时草稿');
  assert.deepEqual(await rawWorkspace(local),before);
});
