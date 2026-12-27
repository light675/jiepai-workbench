'use strict';
// Build from reviewed sources and pinned JS dependencies. Never package a deployed server.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
const hash=f=>crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const run=(file,args,cwd=root)=>execFileSync(file,args,{cwd,windowsHide:true,encoding:'utf8'}).trim();
const wrappers=['bootstrap.sh','setup.sh','client.cjs','contract.cjs','enroll.cjs','worker-profile.cjs','jiepai-hub.service',
  'jiepai-worker.service','jiepai-intake.socket','jiepai-intake@.service','install-relay.sh','jiepai-relay.socket','jiepai-relay@.service','sshd-test.conf',
  'Initialize-Desktop.ps1','Trust-TestRelay.ps1','Pair-Desktop.ps1','pair.cjs','tunnel.cjs',
  'role-profile.cjs','jiepai-role-cli.service.in','README.md'];
function build(out,snapshot){
  assert.ok(path.isAbsolute(out)&&!fs.existsSync(out)&&!path.resolve(out).toLowerCase().startsWith(root.toLowerCase()+path.sep));
  const commit=run('git',['rev-parse','HEAD']);
  assert.match(commit,/^[a-f0-9]{40}$/);
  if(!snapshot)assert.equal(run('git',['status','--porcelain','--untracked-files=all']),'');
  const name='Jiepai-Server-11.2.0-Ubuntu-arm64',dst=path.join(out,name),core=path.join(out,'core');
  fs.mkdirSync(out,{mode:0o700});fs.mkdirSync(dst,{mode:0o700});fs.mkdirSync(core,{mode:0o700});
  const sources=require('../pack-desktop.cjs').collect().filter(f=>/^(?:agent|dist|node_modules)\//.test(f.name)||
    ['LICENSE','package-lock.json','edge-server.cjs','ai-service.cjs','docs/ws-LICENSE.txt','docs/xterm-LICENSE.txt'].includes(f.name));
  for(const item of sources){
    const target=path.join(core,item.name);
    assert.equal(hash(item.from),item.sha256);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(item.from,target,fs.constants.COPYFILE_EXCL);
  }
  const packed=path.join(dst,'core.tar.gz');
  run('tar',['-czf',packed,'agent','dist','node_modules','ai-service.cjs','edge-server.cjs','LICENSE',
    'package-lock.json','docs/ws-LICENSE.txt','docs/xterm-LICENSE.txt'],core);
  for(const name of wrappers){
    const src=path.join(root,'ops/oracle',name);
    assert.ok(fs.lstatSync(src).isFile());
    fs.writeFileSync(path.join(dst,name),fs.readFileSync(src,'utf8').replace(/\r\n/g,'\n'),{flag:'wx'});
  }
  fs.copyFileSync(path.join(root,'LICENSE'),path.join(dst,'LICENSE'));
  fs.writeFileSync(path.join(dst,'revision.txt'),commit+(snapshot?' snapshot':'')+'\n',{flag:'wx'});
  const digests=fs.readdirSync(dst).sort().map(f=>hash(path.join(dst,f))+'  '+f);
  fs.writeFileSync(path.join(dst,'SHA256SUMS'),digests.join('\n')+'\n',{flag:'wx'});
  const archive=path.join(out,name+'.tar.gz');
  run('tar',['-czf',archive,name],out);
  return {commit,snapshot,archive,sha256:hash(archive),core:hash(packed),files:sources.length};
}
if(require.main===module)console.log(JSON.stringify(build(process.argv[2],process.argv[3]==='--snapshot'),null,2));
module.exports={build};
