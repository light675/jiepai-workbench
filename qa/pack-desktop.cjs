'use strict';
// Only copy the release allowlist and pinned runtime files. Build.ps1 checks the Git revision.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {verify}=require('./release.cjs'),{inventory,check}=require('../agent/integrity.cjs');
const {hash}=require('../agent/database.cjs');
const root=path.resolve(__dirname,'..');
const metadata={
  node:'24.16.0',nodeHash:'b3094d0b49f9ad602262a9921551737bb97637c05dd357a06ae98188d7290aa3',
  licenseHash:'4573185d56580da2b890ba34a85a409257640f1c5632eade4300137266194d18',
  modules:[
    {name:'ws',version:'8.23.4',digest:'fac4eba6931425fe20fc5bbb6bce30a7daaa4123959d6a5a7256dea504d7fbb7'},
    {name:'@xterm/xterm',version:'6.0.0',digest:'f2142abe9565308ad4888c11fbbdddd3967b4ae71421065a7c821e40b8e7484e'}
  ]
};
const allowed=(pkg,name)=>pkg==='ws'?/^(LICENSE|package\.json|index\.js|lib\/[\w-]+\.js)$/.test(name):
  /^(LICENSE|package\.json|lib\/xterm\.js|css\/xterm\.css)$/.test(name);
function collect(){
  const list=verify().filter(x=>!['Start-Jiepai-Edge.ps1','package.json','README.md'].includes(x.name));
  for(const m of metadata.modules){
    const location='node_modules/'+m.name,folder=path.join(root,location);
    assert.ok(fs.lstatSync(folder).isDirectory());
    const set=inventory(folder).filter(x=>allowed(m.name,x.name));
    assert.equal(hash(JSON.stringify(set)),m.digest,'运行依赖与核准版本不一致 '+m.name);
    for(const file of set)list.push({...file,name:location+'/'+file.name});
  }
  return list.map(f=>({...f,from:path.join(root,f.name)}));
}
function pack(target,license,commit,mode='--release'){
  assert.ok(mode==='--snapshot'||mode==='--release');
  assert.ok(path.isAbsolute(target)&&path.isAbsolute(license)&&/^[a-f0-9]{40}$/.test(commit)&&!/^0+$/.test(commit));
  target=path.resolve(target);
  const parent=fs.realpathSync.native(path.dirname(target));
  assert.equal(path.relative(parent,path.dirname(target)),'');
  assert.ok(!fs.existsSync(target)&&!target.toLowerCase().startsWith(root.toLowerCase()+path.sep));
  assert.equal(process.platform,'win32');assert.equal(process.arch,'x64');
  assert.equal(process.versions.node,metadata.node);
  const sources=collect().concat([
    {name:'runtime/node.exe',sha256:metadata.nodeHash,from:process.execPath},
    {name:'runtime/LICENSE',sha256:metadata.licenseHash,from:license}
  ]);
  const prepared=sources.map(x=>{
    assert.ok(fs.lstatSync(x.from).isFile());
    const bytes=fs.readFileSync(x.from);
    assert.equal(hash(bytes),x.sha256,x.name);
    return {name:x.name,data:/\.cmd$/.test(x.name)?Buffer.from(bytes.toString('utf8').replace(/\r?\n/g,'\r\n')):bytes};
  });
  fs.mkdirSync(target);
  for(const {name,data} of prepared){
    const file=path.join(target,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data,{flag:'wx'});
  }
  const files=inventory(target);
  assert.equal(files.length,sources.length);
  const report={format:1,version:'11.1.0',system:'win32-x64',commit,snapshot:mode==='--snapshot',dependencies:metadata,files};
  fs.writeFileSync(path.join(target,'release-manifest.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  return check(target);
}
module.exports={metadata,pack,collect};
if(require.main===module)console.log(JSON.stringify(pack(...process.argv.slice(2))));
