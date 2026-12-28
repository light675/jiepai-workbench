'use strict';
// Public GitHub projects only. The controller supplies a scope and the exact
// revision it inspected. Neither a filesystem path nor a command crosses IPC.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {ensure,object,reject}=require('./contracts.cts');
const {folder}=require('./workbox.cjs');
const Import=require('./project-import.cjs');
const {managed}=require('./direct-work.cjs');

function request(value){
  object(value,['scope','url','head']);
  const {scope,url,head}=value;
  ensure(typeof scope==='string'&&/^[0-9a-f]{64}$/.test(scope));
  ensure(typeof head==='string'&&/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(head));
  return {scope,url:Import.github(url),head};
}
const occupied=dir=>!!fs.lstatSync(dir,{throwIfNoEntry:false});
async function checkout({url,head},area,dir){
  if(occupied(dir))return 'exists';
  return Import.clone(url,async(temp,name,actual)=>{
    if(head!==actual)return 'changed';
    folder(temp);
    ensure(folder(area)===path.dirname(dir));
    if(occupied(dir))return 'exists';
    // Windows refuses to rename a directory onto an existing directory.
    // POSIX can replace an empty one, so reserve the name exclusively first.
    if(process.platform!=='win32'){
      fs.mkdirSync(dir,{mode:0o700});
      const marker=fs.lstatSync(dir,{bigint:true});
      try{fs.renameSync(temp,dir);}
      catch(e){
        const current=fs.lstatSync(dir,{bigint:true,throwIfNoEntry:false});
        if(current?.dev===marker.dev&&current.ino===marker.ino)fs.rmdirSync(dir);
        throw e;
      }
    }else fs.renameSync(temp,dir);
    return 'ready';
  },{publicArea:area});
}
async function remote(address,data){
  ensure(path.isAbsolute(address));
  const socket=net.createConnection({path:address});
  try{
    const reply=Import.receive(socket,128,125000);
    socket.write(JSON.stringify(data)+'\n');
    const out=await reply;
    object(out,['status']);
    return out.status;
  }finally{socket.destroy();}
}
async function prepare(state,network){
  let status;
  try{
    const data=request({scope:state.scope,url:state.checkout.url,head:state.checkout.head});
    const area=folder(state.area),dir=path.join(area,network?data.scope:'crew-'+data.scope);
    ensure(state.dir===dir);
    const address=network&&process.env.JIEPAI_CREW_CHECKOUT;
    if(occupied(dir))status='exists';
    else if(address)status=await remote(address,data);
    else{
      ensure(!network||!process.env.JIEPAI_INTAKE_SOCKET);
      status=await checkout(data,area,dir);
    }
    if(status==='ready'){folder(dir);return;}
  }catch{/* Never expose a path, URL, Git diagnostic or socket error. */}
  if(status==='changed')reject(409,'GIT_CHANGED','GitHub 仓库已更新，请刷新工程分析后再开工。');
  if(status==='exists')reject(409,'GIT_EXISTS','工作目录已存在，已保留原文件。请刷新后核对工程。');
  reject(409,'GIT_FETCH','无法准备公开 GitHub 工程，请检查工作端连接。私有仓库请选择已克隆的工程目录。');
}
async function serve(socket){
  let status='failed';
  try{
    const data=request(await Import.receive(socket,768,5000));
    const root=folder(process.env.JIEPAI_CREW_ROOT||'/run/jiepai-work');
    const area=folder(path.join(root,managed));
    status=await checkout(data,area,path.join(area,data.scope));
  }catch{/* Only a bounded status is sent to the controller. */}
  if(!socket.destroyed)socket.end(JSON.stringify({status})+'\n',()=>socket.destroy());
}
module.exports={prepare,serve};
if(require.main===module&&process.platform==='linux'&&process.argv[2]==='--serve'){
  // systemd socket activation (Accept=no). No TCP listener or fallback path.
  if(process.env.LISTEN_PID!==String(process.pid)||process.env.LISTEN_FDS!=='1')process.exitCode=1;
  else{
    const server=net.createServer({allowHalfOpen:true},serve);
    server.maxConnections=4;
    server.on('error',()=>{process.exitCode=1;});
    server.listen({fd:3});
  }
}
