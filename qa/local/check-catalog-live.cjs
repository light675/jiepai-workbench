'use strict';
// Explicit read-only CLI inventory test. The installed executable's path and
// signature are the only settings used. No vendor login data or project copy.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const P=require('../../agent/permit.cjs'),{tmp,clean}=require('../lab.cjs');
const {setup}=require('../../agent/local-policy.cjs'),{cli}=require('../../agent/cli.cjs');
const Tools=require('../../agent/global-tools.cjs');
async function main(){
  const [flag,file]=process.argv.slice(2);
  assert.equal(flag,'--catalog-only');
  const base=tmp(),dir=path.join(base,'private'),storage=path.join(base,'probe');
  try{
    const original=P.config(file,storage);
    const program=original.resources.find(r=>r.id==='opencode-free'&&r.mode==='read'&&r.channel==='opencode');
    assert.ok(program?.binaryHash);
    P.executable(program.exe,'opencode',program.binaryHash);
    const pwsh=(args,env={})=>execFileSync('pwsh.exe',['-NoProfile','-NonInteractive',...args],{
      shell:false,windowsHide:true,encoding:'utf8',timeout:95000,stdio:['ignore','pipe','pipe'],env:{...process.env,...env}
    });
    pwsh(['-Command',[
      '$ErrorActionPreference="Stop"',
      '$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User',
      '$acl=[Security.AccessControl.DirectorySecurity]::new()',
      '$acl.SetOwner($sid)',
      '$acl.SetAccessRuleProtection($true,$false)',
      '$acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid,"FullControl","ContainerInherit, ObjectInherit","None","Allow"))',
      '[IO.FileSystemAclExtensions]::Create([IO.DirectoryInfo]::new($env:ISOLATED_CATALOG_ROOT),$acl)'
    ].join(';')],{ISOLATED_CATALOG_ROOT:dir});
    const root=path.join(dir,'workspaces'),profileFile=path.join(dir,'free.json'),grant=path.join(dir,'execution.json');
    fs.mkdirSync(root);fs.mkdirSync(storage);
    fs.writeFileSync(profileFile,'{"freeOnly":true,"providers":{}}',{flag:'wx'});
    const resource={id:'opencode-free',channel:'opencode',model:'@role',provider:'OpenCode',alias:'测试',mode:'read',
      exe:program.exe,binaryHash:program.binaryHash,profileFile,terms:'role',endpoint:'',timeoutSec:60};
    const {permit}=P.issue({spaces:true,root,label:'测试',files:['README.md'],write:[],resources:[resource]},15);
    fs.writeFileSync(grant,JSON.stringify(permit),{flag:'wx'});
    const ps=path.resolve(__dirname,'../../ops/local/Initialize-Execution.ps1');
    const invoke=mode=>JSON.parse(pwsh(['-File',ps,'-Directory',dir,mode,'-AsJson']));
    const before=invoke('-CheckCatalog');
    assert.equal(before.enabled,false);
    const upgrade=invoke('-UpgradeCatalog');
    assert.equal(upgrade.enabled,true);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,upgrade.backup))),permit);
    assert.equal(invoke('-CheckCatalog').enabled,true);
    const store={folder:storage},driver=cli(),policy=setup(store,{real:true},grant,driver);
    try{
      const req={store,local:{policy,driver}};
      const sources=Tools.tools(req).filter(x=>x.ready);
      const rows=await Tools.scan(req,{scans:[]},sources.map(s=>s.id));
      const a=rows.find(x=>x.adapter==='opencode-free'),b=rows.find(x=>x.adapter==='opencode-catalog');
      const result={inspected:before.models,free:a.catalog.length,full:b.catalog.length,
        providers:new Set(b.catalog.map(x=>x.split('/')[0])).size};
      console.log(JSON.stringify(result));
      assert.ok(result.free>0&&result.full>0&&result.providers>0);
      assert.equal(Object.hasOwn(b,'available'),false);
      assert.deepEqual(fs.readdirSync(root),[]);
    }finally{policy.close();}
  }finally{clean(base);}
}
main().catch(e=>{console.error('独立目录验收未通过，步骤 '+(e.stack?.match(/check-catalog-live\.cjs:(\d+):/)?.[1]||'未知'));process.exitCode=1;});
