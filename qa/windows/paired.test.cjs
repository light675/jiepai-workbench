'use strict';
// Supply the freshly built desktop directory via PAIRED_QA_DESKTOP.
// node --require ./qa/isolated.cjs --test qa/windows/paired.test.cjs
const {test}=require('node:test'),assert=require('node:assert/strict');
const {tmp,service}=require('../lab.cjs'),{labHub}=require('../hub.cjs');
const fs=require('node:fs'),path=require('node:path'),{X509Certificate}=require('node:crypto');
const {execFileSync,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const pkg=process.env.PAIRED_QA_DESKTOP;
test('Windows WebView2 · 单窗口真实点击、用户手势、双向切换、模板保存、服务器托管及反向新建',
  {skip:process.platform!=='win32'||!pkg},async t=>{
  const hub=await labHub(t),local=await service(t);
  const dir=tmp(t),bin=path.resolve(pkg,'support'),refs=[];
  for(const file of ['Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll']){
    fs.copyFileSync(path.join(bin,file),path.join(dir,file),fs.constants.COPYFILE_EXCL);
    if(file.startsWith('Microsoft.'))refs.push('/r:'+file);
  }
  const program=path.join(dir,'PairTest.exe');
  const sources=['Paired.cs','../../windows/ProjectTransfer.cs','../../windows/WorkspaceNavigation.cs'].map(x=>path.resolve(__dirname,x));
  const csc=path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  try{
    execFileSync(csc,['/nologo','/codepage:65001','/utf8output','/target:exe','/platform:x64','/warnaserror+',
      '/r:System.Security.dll',...refs,'/out:PairTest.exe',...sources],{cwd:dir,windowsHide:true,stdio:'pipe'});
  }catch(e){throw Error(e.stdout.toString());}
  await hub.login();
  const hash=new X509Certificate(hub.tls.ca).fingerprint256.replaceAll(':','');
  const child=promisify(execFile)(program,[],{cwd:dir,windowsHide:true,timeout:62000,env:{...process.env,LOCALAPPDATA:dir}});
  child.child.stdin.end([local.origin,hub.origin,hash,hub.cookie(),''].join('\n'));
  let stdout;
  try{({stdout}=await child);}finally{await new Promise(resolve=>setTimeout(resolve,2200));}
  assert.match(stdout,/WORKSPACE_BOTH_WAYS_OK\s+LOCAL_TO_CLOUD_OK\s+CLOUD_TO_LOCAL_OK\s+BOTH_RECEIPTS_OK/);
});
