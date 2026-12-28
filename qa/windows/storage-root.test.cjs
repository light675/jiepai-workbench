'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {config}=require('../../windows/host.cjs');
const engine=require('../../agent/desktop.cjs');

// Only parse arguments. No desktop process, registry lookup, profile or database.
const appData=path.resolve(__dirname,'never-create-appdata');
const dataRoot=process.platform==='win32'?'E:\\节拍 QA\\独立数据':'/tmp/节拍 QA/独立数据';
const modes=[
  ['app',17644,'Desktop/Main/Service'],
  ['demo',17645,'Desktop/Demo/Service'],
  ['edge',17642,'Agent-17642'],
  ['edge-demo',17643,'Demo-17643']
];

test('省略数据根或传入空值时沿用各入口的旧路径',()=>{
  for(const [mode,port,sub] of modes){
    const old=config(mode,[],appData,engine);
    assert.equal(old.options.port,port);
    if(process.platform==='win32'||!old.edge)
      assert.equal(old.options.dir,path.join(appData,'Jiepai',sub));
    for(const root of [null,undefined])assert.deepEqual(config(mode,[],appData,engine,root),old);
  }
});

test('四种入口直接使用自定义根，保留各自端口、模拟状态和真实用户环境',()=>{
  const keys=['LOCALAPPDATA','APPDATA','USERPROFILE','JIEPAI_DATA_DIR','JIEPAI_REAL','JIEPAI_SIMULATE'];
  const before=keys.map(key=>process.env[key]);
  const parser={parse(args,env){
    assert.equal(env.LOCALAPPDATA,appData);
    return engine.parse(args,env);
  }};
  for(const [mode,port,sub] of modes){
    const old=config(mode,[],appData,engine);
    const current=config(mode,[],appData,parser,dataRoot);
    const dir=path.join(dataRoot,sub);
    assert.deepEqual(current,{...old,options:{...old.options,dir}});
    assert.equal(current.options.port,port);
    const env=engine.environment(current.options);
    assert.equal(env.JIEPAI_DATA_DIR,dir);
    assert.equal(env.JIEPAI_REAL,'0');
    assert.equal(env.JIEPAI_SIMULATE,current.demo?'1':'0');
    assert.deepEqual(config(mode,[],appData,engine),old);
  }
  for(const [i,key] of keys.entries())assert.ok(before[i]===process.env[key],key+' 不应被修改');
});

test('指定数据根只改变存储位置，原授权文件不随根迁移且不能通过授权参数覆盖位置',()=>{
  const flags=['--execution','--engineering','--oracle'];
  const grants=flags.flatMap(flag=>[flag,path.join(appData,flag.slice(2)+'.json')]);
  for(const [mode,,sub] of modes){
    if(mode.endsWith('demo'))assert.throws(()=>config(mode,grants,appData,engine,dataRoot));
    else{
      const old=config(mode,grants,appData,engine);
      const current=config(mode,grants,appData,engine,dataRoot);
      assert.deepEqual(current.options,{...old.options,dir:path.join(dataRoot,sub)});
    }
    for(const flag of ['--data-dir','--data-root'])
      assert.throws(()=>config(mode,[flag,appData],appData,engine,dataRoot));
  }
});

test('显式无效的数据根直接拒绝，避免启动空库或改用原库',()=>{
  const invalid=['',' ','relative','..\\data','E:relative','\\no-drive',
    '\\\\files\\share\\dir','//files/share/dir','\\\\?\\E:\\data','E:\\','E:/','E:\\data\\..',
    path.parse(dataRoot).root,dataRoot+path.sep+'..'+path.sep+'elsewhere',dataRoot+'\n',
    false,0,{},[]];
  if(process.platform==='win32')invalid.push('/no-drive','E:\\data:file','E:\\trailing.','E:\\invalid \\child');
  for(const [mode] of modes)for(const root of invalid)
    assert.throws(()=>config(mode,[],appData,engine,root),mode+' '+JSON.stringify(root));
});
