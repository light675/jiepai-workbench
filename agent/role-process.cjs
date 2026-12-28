'use strict';
// A verified model executable owns this PTY. There is no command interpreter
// between the broker and the executable. Messages never become keystrokes.
const fs=require('node:fs'),path=require('node:path');
const {ensure}=require('./contracts.cts');
const {openMailbox}=require('./role-mail.cjs');
const {spawnTerminal}=require('./role-pty.cjs');
const {wrap}=require('./direct-sandbox.cjs');
const wakeup='节拍有新的消息或任务。请再次读取节拍 context，处理最新指令并回报。';
// cwd comes from the checked project grant (or this process's empty mailbox
// scratch directory). Never use a path supplied by a chat message or agent.
function trustedFolder(cwd){
  ensure(typeof cwd==='string'&&path.isAbsolute(cwd)&&!/^\\\\|[\x00-\x1f\x7f]/.test(cwd));
  const real=fs.realpathSync.native(cwd);
  ensure(path.relative(real,cwd)===''&&real!==path.parse(real).root&&fs.lstatSync(real).isDirectory());
  return real;
}
function argsFor(resource,model,work,prompt,cwd){
  if(resource.channel==='codex'){
    // For discussion the workspace is a fresh, empty scratch directory. The
    // model needs to launch the mailbox helper there, never in the project.
    const opts=['--no-daemon','--model',model,'--sandbox','workspace-write',
      '--ask-for-approval',work?'never':'on-request','--no-alt-screen',
      '-c','check_for_update_on_startup=false'];
    if(process.platform==='win32')opts.push('-c','windows.sandbox=unelevated');
    if(work&&(process.platform==='win32'||process.env.JIEPAI_CREW_NETWORK==='1'))opts.push('-c','sandbox_workspace_write.network_access=true');
    if(resource.effort&&resource.effort!=='default')opts.push('-c','model_reasoning_effort='+JSON.stringify(resource.effort));
    if(cwd)opts.push('-c','projects={'+JSON.stringify(trustedFolder(cwd))+'={trust_level="trusted"}}');
    if(prompt)opts.push('--',prompt);
    return opts;
  }
  if(resource.channel==='agy'){
    const args=['--no-server','--sandbox','--model',model,'--mode',work?'auto':'plan'];
    if(cwd){
      const allow=work?['command(*)']:['command(jiepai-context)','command(jiepai-ready)','command(jiepai-list)','command(jiepai-team)'];
      // Apply to this role process only, without sending keystrokes or
      // approving unrelated tools in the user's normal CLI profile.
      const settings={trustedWorkspaces:[trustedFolder(cwd)],permissions:{allow},toolPermission:'proceed-in-sandbox'};
      args.push('--settings',JSON.stringify(settings));
    }
    if(prompt)args.push('--prompt-interactive',prompt);
    return args;
  }
  ensure(resource.channel==='opencode');
  return ['mini','--standalone','--model',model,...prompt?['--prompt',prompt]:[]];
}
function privateDir(base){
  const parent=fs.realpathSync(base);
  const dir=fs.mkdtempSync(path.join(parent,'role-'));
  const ino=fs.lstatSync(dir).ino;
  return {dir,remove(){
    try{
      if(path.dirname(dir)===parent&&/^role-[a-zA-Z0-9]{6}$/.test(path.basename(dir))&&
        fs.realpathSync(dir)===dir&&fs.lstatSync(dir).ino===ino)fs.rmSync(dir,{recursive:true,force:true,maxRetries:2});
    }catch{}
  }};
}
async function open(driver,base,options){
  const temp=privateDir(base);
  try{
    const child=await driver.terminal({...options,dir:temp.dir});
    child.done.then(temp.remove,temp.remove);
    return child;
  }catch(e){temp.remove();throw e;}
}
async function launch({exe,actual,resource,workDir,dir,env,cols,rows,onData,request,initial,signal}){
  const mail=await openMailbox({dir,request,
    loopback:process.platform==='win32'&&resource.channel==='codex'&&!!workDir,
    shortcuts:resource.channel==='agy'||resource.channel==='opencode'&&!workDir});
  try{
    signal?.throwIfAborted();
    const work=!!workDir, cwd=workDir||path.join(dir,'discussion');
    if(!work)fs.mkdirSync(cwd,{mode:0o700});
    delete env.NO_COLOR;
    Object.assign(env,mail.env,{TERM:'xterm-256color',COLORTERM:'truecolor'});
    const p=Object.keys(env).find(x=>x.toUpperCase()==='PATH')||'PATH';
    env[p]=dir+path.delimiter+(env[p]||'');
    if(resource.channel==='opencode'&&!work){
      // The non-interactive chat driver forbids all command tools. In the
      // interactive scratch directory the mailbox must be reachable too.
      const cfg=JSON.parse(env.OPENCODE_CONFIG_CONTENT||fs.readFileSync(env.OPENCODE_CONFIG,'utf8'));
      const rules=cfg.permissions||[];
      for(const action of ['bash','shell']){
        rules.push({action,resource:'*',effect:'ask'});
        for(const command of [mail.contextCommand,mail.readyCommand,'jiepai-list','jiepai-team']){
          rules.push({action,resource:command,effect:'allow'});
          if(process.platform==='win32')rules.push({action,resource:command+'.cmd',effect:'allow'});
        }
      }
      cfg.permissions=rules;
      fs.writeFileSync(env.OPENCODE_CONFIG,JSON.stringify(cfg),{mode:0o600});
      delete env.OPENCODE_CONFIG_CONTENT;
    }
    const prompt=initial?mail.instructions:'';
    const args=argsFor(resource,actual,work,prompt,cwd);
    const spec=wrap({exe,args,cwd,env,dir,discussion:!work});
    let child,tail='',injection=false;
    const output=data=>{
      // Non-attached TUIs also query cursor position on startup. Only respond
      // to terminal protocol queries, never confirm a program dialog.
      const vt=tail+data.toString('latin1');
      tail=vt.slice(-3);
      if(vt.includes('\x1b[6n'))child?.write(Buffer.from('\x1b[1;1R'));
      onData(data);
    };
    child=spawnTerminal({...spec,cols,rows,onData:output});
    const cancel=()=>child.close();
    signal?.addEventListener('abort',cancel,{once:true});
    child.done.finally(()=>{signal?.removeEventListener('abort',cancel);mail.close();});
    return {...child,wake(first=false){
      if(injection)return false;
      injection=true;
      const text=first?mail.instructions:wakeup;
      // Only fixed local instructions. No job text or output is typed into a TUI.
      const sent=child.write(Buffer.from('\x1b[200~'+text+'\x1b[201~'));
      setTimeout(()=>{if(sent)child.write(Buffer.from('\r'));injection=false;},120).unref();
      return sent;
    }};
  }catch(e){mail.close();throw e;}
}
module.exports={launch,open,argsFor};
