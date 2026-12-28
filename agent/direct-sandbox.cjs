'use strict';
// Wrap only verified project calls. A service advertising direct work must
// never fall back to running against the full service filesystem.
const path=require('node:path'),fs=require('node:fs');
function wrap({exe,args,cwd,env,dir}){
  if(process.platform!=='linux'||process.env.JIEPAI_CREW_WORK!=='1')return {exe,args,cwd,env};
  try{
    const launcher='/usr/bin/bwrap';
    fs.accessSync(launcher,fs.constants.X_OK);
    const root=process.env.JIEPAI_CREW_ROOT||'/run/jiepai-work';
    if(!path.isAbsolute(dir)||dir===path.parse(dir).root||!cwd.startsWith(root+'/')||
      fs.realpathSync(cwd)!==cwd||fs.realpathSync(dir)!==dir)throw Error();
    const opts=['--die-with-parent','--unshare-user','--unshare-pid','--unshare-ipc','--unshare-uts',
      '--proc','/proc','--dev','/dev','--tmpfs','/tmp','--ro-bind','/usr','/usr','--symlink','usr/bin','/bin',
      '--symlink','usr/sbin','/sbin','--symlink','usr/lib','/lib','--dir','/run','--dir','/var/tmp'];
    for(const p of ['/lib64','/etc/alternatives','/etc/ssl','/etc/passwd','/etc/group','/etc/nsswitch.conf','/etc/hosts',
      '/etc/resolv.conf','/etc/localtime','/etc/ld.so.cache','/etc/ca-certificates','/etc/os-release','/etc/mime.types',
      '/opt/jiepai/bin/node',...(path.basename(exe)==='codex'?['codex-code-mode-host','codex-exec-server'].map(f=>path.join(path.dirname(exe),f)):[]),exe])
      if(fs.existsSync(p))opts.push('--ro-bind',p,p);
    opts.push('--bind',dir,dir,'--bind',cwd,cwd);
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
