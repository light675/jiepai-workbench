'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs');
const {parse,environment}=require('../../agent/desktop.cjs');
const {migrations}=require('../../agent/database.cjs');
const {tmp}=require('../../qa/lab.cjs'),{desktop}=require('../../qa/desktop-session.cjs');
const {configFixture}=require('../../qa/real-lab.cjs'),{fixture}=require('../../qa/engineering.cjs');
test('AT-20 · 启动包手册内相对链接可达，验收矩阵包含二十项并能回指源码测试',()=>{
  const {collect}=require('../../qa/pack-desktop.cjs');
  const allowed=new Set(collect().map(f=>f.name)),root=path.resolve(__dirname,'../..');
  for(const name of ['开始使用.md','LICENSE','docs/验收与演示.md','docs/第三方声明与评测.md',
    'docs/部署与设备管理.md','docs/运行与恢复.md','docs/ZTransfer-示例.json','docs/ZTransfer/断线测试.cjs',
    'docs/自动化与通知.md','package-lock.json','node_modules/ws/LICENSE','node_modules/@xterm/xterm/LICENSE']){
    assert.ok(allowed.has(name),name);
  }
  assert.ok(![...allowed].some(k=>/^(?:qa|tests|\.git)\/|\.sqlite$|\.secret$|\.pem$|\.log$|\.zip$/.test(k)));
  let local=0;
  for(const name of allowed){
    if(!name.endsWith('.md'))continue;
    const contents=fs.readFileSync(path.join(root,name),'utf8');
    for(const [,link] of contents.matchAll(/\[[^\n\]]+\]\(([^)\n]+)\)/g)){
      if(/^https?:|^#/.test(link))continue;
      const target=path.posix.join(path.posix.dirname(name),decodeURIComponent(link.split('#')[0]));
      assert.ok(allowed.has(target),name+' 中的本地目标不可达 '+target);
      local++;
    }
  }
  assert.ok(local>=40);
  const matrix=fs.readFileSync(path.join(root,'docs','验收与演示.md'),'utf8');
  const codes=Array.from(matrix.matchAll(/^\| AT-(\d{2}) /gm),m=>Number(m[1]));
  assert.deepEqual(codes,Array.from({length:20},(_,i)=>i+1));
  for(const name of new Set(matrix.match(/v\d+\.[\w.-]+\.cjs/g)))assert.ok(fs.statSync(path.join(__dirname,name)).isFile());
});
test('AT-20 · 桌面端口、数据目录、演练与执行许可分开，环境变量不会擅自启用授权',t=>{
  const base=tmp(t),dir=path.join(base,'用户数据');
  for(const args of [
    ['--demo','--execution',base],['--engineering',base,'--demo'],['--port','17641'],['--port','17643'],
    ['--demo','--port','17642'],['--web','--web'],['--execution'],['--engineering','../private'],
    ['--execution',dir,'--engineering',dir],['--data-dir','//server/share'],['--exec','anything']
  ])assert.throws(()=>parse(args));
  const opts=parse(['--web','--data-dir',dir]),demo=parse(['--demo']);
  assert.equal(opts.port,17642);assert.equal(demo.port,17643);assert.notEqual(opts.dir,demo.dir);
  assert.deepEqual(environment(opts),{JIEPAI_AGENT:'1',JIEPAI_SIMULATE:'0',JIEPAI_REAL:'0',JIEPAI_DATA_DIR:dir});
  const missing=path.join(base,'不存在的许可');
  for(const flag of ['--execution','--engineering'])assert.throws(()=>environment(parse([flag,missing,'--data-dir',dir])));
  assert.equal(fs.existsSync(dir),false);
});
test('AT-20 · 真实启动入口分别检查普通、模拟、仅工程、两项许可和 q 退出',async t=>{
  const cleanup=[],scope={after(fn){cleanup.unshift(fn);}},root=tmp(t);
  const f=configFixture(t),eng=fixture(t,{kind:'snapshot'});
  const execution=f.policyFile,engineering=eng.permitPath;
  try{
    let i=0;
    for(const flags of [{},{demo:true},{engineering},{execution,engineering}]){
      const app=await desktop(scope,path.join(root,'路径 带空格 '+(++i)),flags);
      assert.equal(app.health.version,migrations.length);
      cleanup.shift();await app.stop();
    }
    fs.writeFileSync(execution,JSON.stringify({...f.policy,expiresAt:Date.now()-500}));
    assert.throws(()=>environment(parse(['--execution',execution,'--data-dir',path.join(root,'test')])),{code:'GRANT_EXPIRED'});
    assert.equal(fs.existsSync(path.join(root,'test')),false);
  }finally{for(const fn of cleanup)await fn();}
});
