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
  if(!['context','list','read','plan-list'].includes(packet.type)&&packet.id===undefined)packet.id=randomUUID();
  const local=/^loopback:([0-9]{1,5})$/.exec(address);
  const connect=()=>net.createConnection(local?{host:'127.0.0.1',port:Number(local[1])}:address);
  const socket=connect();
  // The command has actually written the briefing. Report transport delivery
  // only. This is not the model's ready signal and never completes a job.
  const received=id=>{
    try{
      const ack=connect();
      ack.setTimeout(2500,()=>ack.destroy());
      ack.once('error',()=>ack.destroy());
      ack.once('connect',()=>ack.write(JSON.stringify({nonce,packet:{type:'briefing-received',id}})+'\n'));
      ack.resume();
    }catch{}
  };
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
      const value=response.ok?response.value:{error:response.error,id:packet.id};
      const receipt=packet.type==='context'&&value?.roleBriefing&&value.briefingReceipt;
      if(receipt)delete value.briefingReceipt;
      process.stdout.write(JSON.stringify(value)+'\n',err=>{if(!err&&receipt)received(receipt);});
    }catch{unknown();}
  });
}
main().catch(()=>{
  process.stderr.write('请在当前角色终端中用标准输入传入一份 JSON。\n');
  process.exitCode=1;
});
