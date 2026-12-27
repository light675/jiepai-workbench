'use strict';
// Run the actual desktop entry point without touching the user's Edge profile or personal port.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawn}=require('node:child_process'),{setTimeout:pause}=require('node:timers/promises');
const {port}=require('./hub.cjs');
async function desktop(t,dir,options={}){
  const root=options.portable||path.resolve(__dirname,'..');
  const runtime=options.portable?path.join(root,'runtime','node.exe'):process.execPath;
  if(options.portable)require('../agent/integrity.cjs').check(root);
  assert.ok(path.isAbsolute(dir)&&!fs.existsSync(dir)&&path.isAbsolute(root));
  let n;do{n=await port();}while([17641,17642,17643].includes(n));
  const origin='http://127.0.0.1:'+n;
  const args=['agent/desktop.cjs','--web','--port',String(n),'--data-dir',dir];
  if(options.demo)args.push('--demo');
  if(options.execution)args.push('--execution',options.execution);
  if(options.engineering)args.push('--engineering',options.engineering);
  if(options.oracle)args.push('--oracle',options.oracle);
  const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^JIEPAI_|^NODE_/i.test(k)));
  Object.assign(env,{JIEPAI_REAL:'1',JIEPAI_EXEC_CONFIG:path.join(dir,'ignored'),JIEPAI_ENGINE_CONFIG:path.join(dir,'ignored'),
    JIEPAI_AGENT:'0',JIEPAI_SIMULATE:'1',NODE_DISABLE_COMPILE_CACHE:'1'});
  const p=spawn(runtime,args,{cwd:root,shell:false,windowsHide:true,env});
  let output='',closed=false,failed=false;
  p.on('close',()=>closed=true);p.on('error',()=>failed=true);p.stdin.on('error',()=>{});
  p.stdout.setEncoding('utf8');p.stdout.on('data',s=>output+=s);p.stderr.resume();
  async function stop(){
    if(!closed){
      p.stdin.write('q\n');
      for(let i=0;i<150&&!closed;i++)await pause(60);
      if(!closed){
        p.kill('SIGINT');
        for(let i=0;i<80&&!closed;i++)await pause(50);
        throw Error(output.includes('本机服务已停止')?'服务已停止，进程未退出。':
          output.includes('仍有')?'检查到在途作业，未直接退出。':'未能按约定正常停止桌面服务。');
      }
    }
    assert.equal(p.exitCode,0);
  }
  t.after(stop);
  for(let i=0;i<250&&!closed&&!failed&&!output.includes(origin+'/#overview');i++)await pause(60);
  assert.ok(!closed&&!failed&&output.includes(origin+'/#overview'),'桌面入口启动失败');
  assert.ok(fs.existsSync(path.join(dir,'runtime.sqlite')));
  const html=await (await fetch(origin+'/',{headers:{connection:'close'}})).text();
  const marker=html.match(/name="jiepai-runtime" content="([a-f0-9]{64})"/)?.[1];
  assert.ok(marker);
  const health=await (await fetch(origin+'/api/agent/health',{headers:{'x-jiepai-client':marker,connection:'close'}})).json();
  assert.ok(health.ready);
  assert.deepEqual(health.configured,{enabled:true,real:!!options.execution,simulate:!!options.demo});
  assert.equal(!!health.engineering,!!options.engineering);
  return {health,origin,stop};
}
module.exports={desktop};
