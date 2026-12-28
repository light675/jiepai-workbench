'use strict';
// Stand-alone helper copied into a single PTY's scratch directory. Keep the
// address and capability in the process environment, never in a command line.
const net=require('node:net'),{randomUUID}=require('node:crypto');
async function main(){
  const {JIEPAI_MAIL_ADDR:address,JIEPAI_MAIL_NONCE:nonce}=process.env;
  if(!address||!nonce)throw Error();
  if(process.platform!=='win32')process.chdir(__dirname);
  let input='';
  process.stdin.setEncoding('utf8');
  for await(const part of process.stdin){
    input+=part;
    if(input.length>131072)throw Error();
  }
  const packet=JSON.parse(input.trim());
  if(!packet||typeof packet!=='object'||Array.isArray(packet))throw Error();
  if(!['context','list','read'].includes(packet.type)&&packet.id===undefined)packet.id=randomUUID();
  const local=/^loopback:([0-9]{1,5})$/.exec(address);
  const socket=net.createConnection(local?{host:'127.0.0.1',port:Number(local[1])}:address);
  socket.setEncoding('utf8');
  let output='';
  // Windows named pipes do not implement socket half-close.
  socket.once('connect',()=>socket.write(JSON.stringify({nonce,packet})+'\n'));
  socket.on('data',part=>{output+=part;});
  const unknown=()=>{
    process.exitCode=1;
    process.stderr.write(JSON.stringify({error:'未收到回执。请先检查消息，重试时沿用同一 id。',id:packet.id})+'\n');
  };
  socket.once('error',unknown);
  socket.once('end',()=>{
    try{
      const response=JSON.parse(output);
      if(!response.ok)process.exitCode=1;
      process.stdout.write(JSON.stringify(response.ok?response.value:{error:response.error,id:packet.id})+'\n');
    }catch{unknown();}
  });
}
main().catch(()=>{
  process.stderr.write('请在当前角色终端中用标准输入传入一份 JSON。\n');
  process.exitCode=1;
});
