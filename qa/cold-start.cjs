'use strict';
require('./isolated.cjs');
const {tmp,clean}=require('./lab.cjs');
const {spawn,execFileSync}=require('node:child_process');
const {once}=require('node:events');
const path=require('node:path'),fs=require('node:fs');
const assert=require('node:assert/strict');
const {verify}=require('./release.cjs');
const base=path.resolve(__dirname,'..');
const env={...process.env,JIEPAI_PORT:'0',JIEPAI_AGENT:'1',JIEPAI_SIMULATE:'0',JIEPAI_REAL:'0'};
async function boot(dir){
  const proc=spawn(process.execPath,['edge-server.cjs'],{windowsHide:true,cwd:base,env:{...env,JIEPAI_DATA_DIR:dir},stdio:['ignore','pipe','pipe']});
  let log='',err='';
  proc.stderr.on('data',chunk=>{err+=chunk;});
  const ended=once(proc,'exit');
  const deadline=setTimeout(()=>proc.kill(),20000);
  try{
    const origin=await new Promise((resolve,reject)=>{
      proc.stdout.on('data',chunk=>{
        log+=chunk;
        const url=log.match(/http:\/\/127\.0\.0\.1:\d+\//);
        if (url)resolve(url[0]);
      });
      proc.on('exit',()=>reject(Error('启动失败 '+err)));
      proc.on('error',reject);
    });
    assert.ok(!origin.includes(':17641/'));
    assert.equal(await (await fetch(origin+'health')).text(),'jiepai-edge-workspace');
    const html=await (await fetch(origin)).text();
    const nonce=html.match(/name="jiepai-runtime" content="([\da-f]{64})"/)[1];
    const data=await (await fetch(origin+'api/agent/health',{headers:{'x-jiepai-client':nonce}})).json();
    assert.ok(data.ready);assert.equal(data.configured.real,false);
    return {port:new URL(origin).port,version:data.version};
  }finally{
    clearTimeout(deadline);
    if(proc.exitCode===null)proc.kill('SIGTERM');
    await ended;
  }
}
async function run(){
  const dir=tmp();
  const task=(...args)=>JSON.parse(execFileSync(process.execPath,['agent/maintenance.cjs',...args],{cwd:base,windowsHide:true,encoding:'utf8'}));
  try{
    const a=await boot(dir);
    const file=path.join(dir,'runtime.sqlite');
    assert.ok(fs.existsSync(file));
    const check=task('check',file);
    const backup=task('backup',dir);
    assert.deepEqual(task('verify',backup.file),check);
    const target=path.join(dir,'restored');
    const result=task('restore',backup.file,target);
    assert.deepEqual(task('check',result.file),check);
    const b=await boot(target);
    assert.equal(a.version,b.version);
    console.log(JSON.stringify({assets:verify().length,started:a,restored:b,backupVerified:true,isolated:true}));
  }finally{clean(dir);}
}
run().catch(e=>{console.error(e);process.exitCode=1;});
