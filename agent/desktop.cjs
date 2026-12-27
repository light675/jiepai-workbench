'use strict';
// Single foreground service for the unpacked Windows directory or the source tree.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {spawn}=require('node:child_process');
const {createInterface}=require('node:readline');
const root=path.resolve(__dirname,'..');
const host='127.0.0.1';
const key=value=>/^\d{1,5}$/.test(value);
const usage='node agent/desktop.cjs [--web] [--demo] [--port 17642] [--data-dir <绝对目录>] [--execution <本机执行许可>] [--engineering <工程许可>] [--oracle <通知许可>]';
function location(value){
  if(typeof value!=='string'||!path.isAbsolute(value)||/^\\\\|^\/\//.test(value)||
    process.platform==='win32'&&!/^[a-z]:[\\/]/i.test(value)||/[\x00-\x1F]/.test(value))
    throw Error('请提供本机绝对路径。');
  return path.resolve(value);
}
function parse(args,env=process.env){
  const options={},seen=new Set();
  for(let i=0;i<args.length;i++){
    const arg=args[i];
    if(!['--web','--demo','--port','--data-dir','--execution','--engineering','--oracle'].includes(arg)||seen.has(arg))throw Error(usage);
    seen.add(arg);
    switch(arg){
      case '--web':options.web=true;break;
      case '--demo':options.demo=true;break;
      case '--port':{
        const number=args[++i];
        if(!key(number)||Number(number)<1024||Number(number)>65535||Number(number)===17641)
          throw Error('请选择 1024 至 65535 的独立端口。17641 留给原个人版。');
        options.port=Number(number);break;
      }
      case '--data-dir':options.dir=location(args[++i]);break;
      case '--execution':options.execution=location(args[++i]);break;
      case '--engineering':options.engineering=location(args[++i]);break;
      case '--oracle':options.oracle=location(args[++i]);break;
    }
  }
  options.port??=options.demo?17643:17642;
  if(options.demo&&(options.execution||options.engineering||options.oracle))throw Error('演练模式不能启用真实执行、工程或通知授权。');
  if(options.execution&&options.engineering&&!path.relative(options.execution,options.engineering))
    throw Error('本机执行许可和工程许可需要分别签发。');
  if(options.demo&&options.port===17642||!options.demo&&options.port===17643)throw Error('请为演练和普通模式选择各自的独立端口。');
  const home=process.platform==='win32'?env.LOCALAPPDATA||os.homedir():env.XDG_DATA_HOME||path.join(os.homedir(),'.local','share');
  options.dir??=path.resolve(home,'Jiepai',(options.demo?'Demo-':'Agent-')+options.port);
  return options;
}
function environment(options){
  // Never inherit a CLI grant, network profile, special tester or old database from the parent shell.
  const env={JIEPAI_AGENT:'1',JIEPAI_SIMULATE:options.demo?'1':'0',JIEPAI_REAL:'0',JIEPAI_DATA_DIR:options.dir};
  if(options.execution){
    require('./permit.cjs').config(options.execution,options.dir);
    env.JIEPAI_REAL='1';
    env.JIEPAI_EXEC_CONFIG=options.execution;
  }
  if(options.engineering){
    require('./engineering-permit.cjs').read(options.engineering,options.dir);
    env.JIEPAI_ENGINE_CONFIG=options.engineering;
  }
  if(options.oracle){
    if(!require('./oracle-bot.cjs').open(options.oracle,options.dir))throw Error('请检查已有 Bot 的独立通知许可和期限。');
    env.JIEPAI_ORACLE_CONFIG=options.oracle;
  }
  return env;
}
function edge(env=process.env){
  if(process.platform!=='win32')return;
  for(const base of [env['ProgramFiles(x86)'],env.ProgramFiles,env.LOCALAPPDATA].filter(Boolean)){
    if(!path.isAbsolute(base))continue;
    const exe=path.join(base,'Microsoft','Edge','Application','msedge.exe');
    if(fs.statSync(exe,{throwIfNoEntry:false})?.isFile())return exe;
  }
}
function openWindow(url){
  const executable=edge();
  const failed=()=>console.log('未打开 Edge，请手动在电脑浏览器访问上方地址。');
  if(!executable){failed();return;}
  const browser=spawn(executable,['--profile-directory=Default','--app='+url],{shell:false,detached:true,stdio:'ignore'});
  browser.once('error',failed);
  browser.unref();
}
function main(argv){
  if(argv.length===1&&argv[0]==='--help'){console.log(usage);return;}
  const options=parse(argv);
  if(Number(process.versions.node.split('.')[0])<24)throw Error('请使用包内运行时，或安装 Node.js 24 后再启动。');
  const index=path.join(root,'release-manifest.json');
  if(fs.existsSync(index)||path.relative(root,path.dirname(process.execPath))==='runtime')
    require('./integrity.cjs').check(root);
  process.env.JIEPAI_PORT=String(options.port);
  const env=environment(options);
  const {createServer}=require('../edge-server.cjs'),server=createServer({dir:options.dir,env});
  const url='http://'+host+':'+options.port+'/#overview';
  let lines,closing=false;
  function stop(){
    if(closing)return;
    closing=true;lines?.close();process.stdin.pause();
    // An attached supervisor can keep the stdin pipe open after sending q.
    // The web server and its own cleanup now determine the process lifetime.
    process.stdin.unref?.();
    if(!server.listening)return;
    server.close(()=>console.log('节拍本机服务已停止。'));
    server.closeIdleConnections();
  }
  server.once('error',error=>{
    console.error(error.code==='EADDRINUSE'?'端口已占用，未连接或停止其他程序。请先检查已有节拍窗口，或指定空闲端口。':'无法开启本机服务。请检查运行环境和端口。');
    process.exitCode=1;stop();
  });
  server.listen(options.port,host,()=>{
    const status=server.runtime.health();
    console.log('节拍 · '+(options.demo?'模拟演练':'本机协作')+'  '+url);
    console.log('数据目录  '+options.dir);
    if(!status.ready)console.error('协作库不可用。'+status.reason+' 个人界面仍可用。');
    else{
      console.log('运行库 v'+status.version+' · '+(options.execution?'已载入本机执行许可':'Agent 真实执行关闭')+' · '+
        (options.engineering?'已载入工程许可':'工程许可关闭')+' · '+(options.demo?'模拟执行已启用':'模拟执行关闭'));
      if(options.execution||options.engineering)console.log('首次使用需在所选项目中输入对应的授权码。有效期内重启仍可使用已绑定权限。');
      if(status.accessReset)console.log('主控身份已改变。请先核实旧执行，检查挂起工单和失效的设备及授权。');
      if(options.oracle)console.log('已载入已有 Bot 通知许可。请核对全局连接和项目目标的用途、期限与投递记录。');
    }
    console.log('此地址与原个人版分开保存。关闭浏览器后服务仍在线。');
    console.log('输入 q 并回车可安全停止服务。请保留此窗口，直至本机工作完成。');
    lines=createInterface({input:process.stdin,terminal:false});
    lines.on('line',line=>{
      if(line.trim().toLowerCase()!=='q')return;
      const busy=server.runtime.monitor()?.pending||0;
      if(busy){
        console.log('仍有 '+busy+' 项资源被占用，请先在工作空间停止或核对。需要中断整个服务时按 Ctrl+C。');
        return;
      }
      stop();
    });
    if(!options.web)openWindow(url);
  });
  process.once('SIGTERM',stop);process.once('SIGINT',stop);
}
module.exports={main,parse,edge,environment};
if(require.main===module){
  try{main(process.argv.slice(2));}
  catch(e){
    console.error(e.expose||!e.code?e.message:'启动组件不可用，请检查文件完整性、权限和运行时。');
    process.exitCode=1;
  }
}
