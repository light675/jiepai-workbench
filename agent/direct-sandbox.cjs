'use strict';
// Wrap only verified project calls. A service advertising direct work must
// never fall back to running against the full service filesystem.
const path=require('node:path'),fs=require('node:fs');
// Only the managed service may opt in. Never use a path supplied by a role
// or task. Each service owns its cache. The project only sees one subfolder.
function buildTools(opts,cwd,env,dir){
  const tools='/run/jiepai-sdk',cache='/tmp/jiepai-build';
  const key=require('node:crypto').createHash('sha256').update(cwd+'\n'+
    require('./direct-work.cjs').identity(cwd)).digest('hex');
  const parent=process.env.CACHE_DIRECTORY;
  if(!parent||!path.isAbsolute(parent)||fs.realpathSync(parent)!==parent||
      fs.statSync(parent).uid!==process.getuid())throw Error();
  const host=path.join(parent,key);
  try{fs.mkdirSync(host,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  if(fs.realpathSync(host)!==host||!fs.statSync(host).isDirectory()||fs.statSync(host).uid!==process.getuid())throw Error();
  const sdk=tools+'/harmony',ndk=sdk+'/sdk/default/openharmony/native';
  const hdc=sdk+'/sdk/default/openharmony/toolchains';
  for(const name of ['rust','java','harmony']){
    const source=tools+'/'+name;
    if(fs.realpathSync(source)!==source)throw Error();
    opts.push('--ro-bind',source,source);
  }
  for(const f of ['/rust/bin/cargo','/rust/bin/rustc','/java/bin/java','/harmony/bin/ohpm','/harmony/bin/hvigorw'])
    fs.accessSync(tools+f,fs.constants.X_OK);
  // No developer account config, SDK signing samples or registry tokens.
  for(const f of ['sdk/default/openharmony/toolchains/lib/OpenHarmony.p12',
    'sdk/default/openharmony/native/build-tools/cmake/share/cmake-3.28/Templates/Windows/Windows_TemporaryKey.pfx',
    'tool/node/lib/node_modules/npm/.npmrc'])if(fs.existsSync(sdk+'/'+f))opts.push('--ro-bind','/dev/null',sdk+'/'+f);
  opts.push('--bind',host,cache);
  // Use a disposable compiler home even when the role's HOME contains
  // read-only subscription data. Only the public pnpm program is shared.
  const hm='/tmp/jiepai-harmony',bin='/run/jiepai-build-bin';
  opts.push('--dir',hm,'--dir',bin);
  for(const command of ['hvigorw','ohpm']){
    const file=path.join(dir,'launch-'+command);
    fs.writeFileSync(file,'#!/bin/sh\nexport HOME='+hm+'\nexec '+sdk+'/bin/'+command+' "$@"\n',{flag:'wx',mode:0o700});
    opts.push('--ro-bind',file,bin+'/'+command);
  }
  const pnpm=tools+'/pnpm';
  if(fs.existsSync(pnpm+'/bin/pnpm.cjs')){
    const v=JSON.parse(fs.readFileSync(pnpm+'/package.json','utf8')).version;
    if(!/^\d+\.\d+\.\d+$/.test(v)||fs.realpathSync(pnpm)!==pnpm)throw Error();
    const modules=hm+'/.hvigor/wrapper/tools/'+v+'/node_modules';
    opts.push('--ro-bind',pnpm,modules+'/pnpm','--dir',modules+'/.bin',
      '--symlink','../pnpm/bin/pnpm.cjs',modules+'/.bin/pnpm');
  }
  Object.assign(env,{
    PATH:[bin,tools+'/rust/bin',tools+'/java/bin',sdk+'/bin',hdc,ndk+'/build-tools/cmake/bin',env.PATH].join(':'),
    JAVA_HOME:tools+'/java',DEVECO_SDK_HOME:sdk+'/sdk',HDC_HOME:hdc,OHOS_NDK_HOME:ndk,
    CARGO_HOME:cache+'/cargo',CARGO_BUILD_JOBS:'2',CARGO_NET_RETRY:'2',TMPDIR:'/tmp',
    npm_config_cache:cache+'/npm',GRADLE_USER_HOME:cache+'/gradle',
    GIT_CONFIG_COUNT:'1',GIT_CONFIG_KEY_0:'safe.directory',GIT_CONFIG_VALUE_0:cwd
  });
}
function wrap({exe,args,cwd,env,dir,discussion=false}){
  if(process.platform!=='linux'||process.env.JIEPAI_CREW_WORK!=='1')return {exe,args,cwd,env};
  try{
    const launcher='/usr/bin/bwrap';
    fs.accessSync(launcher,fs.constants.X_OK);
    const root=process.env.JIEPAI_CREW_ROOT||'/run/jiepai-work';
    if(!path.isAbsolute(dir)||dir===path.parse(dir).root||(discussion?cwd!==path.join(dir,'discussion'):!cwd.startsWith(root+'/'))||
      fs.realpathSync(cwd)!==cwd||fs.realpathSync(dir)!==dir)throw Error();
    const opts=['--die-with-parent','--unshare-user','--unshare-pid','--unshare-ipc','--unshare-uts',
      '--proc','/proc','--dev','/dev','--tmpfs','/tmp','--ro-bind','/usr','/usr','--symlink','usr/bin','/bin',
      '--symlink','usr/sbin','/sbin','--symlink','usr/lib','/lib','--dir','/run','--dir','/var/tmp'];
    for(const p of ['/lib64','/etc/alternatives','/etc/ssl','/etc/passwd','/etc/group','/etc/nsswitch.conf','/etc/hosts',
      '/etc/resolv.conf','/etc/localtime','/etc/ld.so.cache','/etc/ca-certificates','/etc/os-release','/etc/mime.types',
      '/opt/jiepai/bin/node',...(path.basename(exe)==='codex'?['codex-code-mode-host','codex-exec-server'].map(f=>path.join(path.dirname(exe),f)):[]),exe])
      if(fs.existsSync(p))opts.push('--ro-bind',p,p);
    opts.push('--bind',dir,dir);
    if(!discussion)opts.push('--bind',cwd,cwd);
    if(!discussion&&process.env.JIEPAI_CREW_SDK==='1')buildTools(opts,cwd,env,dir);
    const home='/run/jiepai-role-home';
    if(env.HOME===home||env.CODEX_HOME===home){
      opts.push('--tmpfs',home);
      const auth=home+(path.basename(exe)==='codex'?'/auth.json':'/.gemini/antigravity-cli/antigravity-oauth-token');
      opts.push('--ro-bind',auth,auth);
    }
    opts.push('--chdir',cwd,'--',exe,...args);
    return {exe:launcher,args:opts,cwd,env};
  }catch{throw Object.assign(Error('工程执行环境不可用'),{reason:'SANDBOX'});}
}
module.exports={wrap};
