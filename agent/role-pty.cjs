'use strict';
// One helper owns the OS terminal and all its descendants. Its stdout is an
// opaque VT byte stream. Startup arguments and subsequent control frames travel
// on a separate pipe, never through the terminal or a shell.
const path=require('node:path');
const {spawn}=require('node:child_process');

function size(cols,rows){
  if(![cols,rows].every(n=>Number.isSafeInteger(n)&&n>0&&n<=32767))throw RangeError('终端尺寸无效。');
  const b=Buffer.alloc(4);
  b.writeUInt16LE(cols,0);b.writeUInt16LE(rows,2);
  return b;
}
function word(value){
  const b=Buffer.alloc(4);b.writeUInt32LE(value);return b;
}
function startFrame(cols,rows,exe,args){
  const parts=[size(cols,rows),word(1+args.length)];
  for(const a of [exe,...args]){
    if(typeof a!=='string'||a.includes('\0'))throw TypeError('程序参数无效。');
    const bytes=Buffer.from(a);
    parts.push(word(bytes.length),bytes);
  }
  return Buffer.concat(parts);
}
function spawnTerminal({exe,args=[],cwd,env,cols=100,rows=30,onData,onExit}){
  if(!path.isAbsolute(exe)||!path.isAbsolute(cwd)||!Array.isArray(args)||!env||typeof env!=='object')
    throw TypeError('终端程序、目录或环境无效。');
  const init=startFrame(cols,rows,exe,args);
  let command,params;
  if(process.platform==='win32'){
    // Only use the sibling checked by the desktop's embedded component list.
    if(path.basename(path.dirname(__dirname))!=='app')throw Error('请从已构建的桌面版启动交互终端。');
    command=path.resolve(__dirname,'../../RolePty.exe');params=[];
  }else if(process.platform==='linux'){
    command='/usr/bin/python3';params=['-I','-B','-S',path.join(__dirname,'role-pty.py')];
  }else throw Error('此工作端暂不支持交互终端。');
  const child=spawn(command,params,{cwd,env,stdio:['pipe','pipe','ignore'],windowsHide:true,shell:false});
  let closing=false,finished=false,failed=false,resolve,kill;
  const done=new Promise(r=>{resolve=r;});
  function close(){
    if(closing||finished)return;
    closing=true;
    child.stdin.end(Buffer.from([3]));
    // This grace period applies only to an explicit shutdown. It is not a
    // runtime or inactivity timeout. A stuck helper must not orphan the CLI.
    kill=setTimeout(()=>{if(!finished)child.kill();},3000);
    kill.unref();
  }
  child.on('error',()=>{failed=true;});
  child.stdin.on('error',()=>{}); // CLI may exit while the user is typing.
  child.stdout.on('error',()=>{failed=true;close();});
  child.stdout.on('data',data=>{
    try{onData?.(data);}catch{failed=true;close();}
  });
  child.once('close',code=>{
    finished=true;clearTimeout(kill);
    const result=failed||!Number.isInteger(code)||code<0?125:code;
    resolve(result);
    onExit?.(result);
  });
  child.stdin.write(init);
  const live=()=>!closing&&!finished&&child.stdin.writable;
  return {pid:child.pid,done,close,
    write(data){
      if(!Buffer.isBuffer(data))throw TypeError('终端输入应为字节。');
      if(!live())return false;
      // Send large pastes as a sequence of independently drainable writes.
      for(let i=0;i<data.length;i+=16384){
        const bytes=data.subarray(i,i+16384);
        child.stdin.write(Buffer.concat([Buffer.from([1]),word(bytes.length),bytes]));
      }
      return true;
    },
    resize(c,r){
      if(!live())return false;
      child.stdin.write(Buffer.concat([Buffer.from([2]),size(c,r)]));return true;
    }
  };
}
module.exports={spawnTerminal};
