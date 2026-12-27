'use strict';
// ZTransfer 示例的固定测试器。只把候选配置当作枚举读取，不加载候选脚本。
// 固定测试使用可销毁的数据流。第二轮交叉验证在父进程以独立的回环 TCP 连接重放相同步骤。
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {PassThrough}=require('node:stream');
const {once}=require('node:events');
const {createHash}=require('node:crypto');
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const id='example-001',parts=['Jie','Pai','-示例'].map(s=>Buffer.from(s).toString('base64'));
function config(root,role,field,valid){
  const filename=path.join(root,'src',role+'.cfg'),text=fs.readFileSync(filename,'utf8');
  const strategy=valid.find(value=>text===field+'='+value+'\n');
  assert.ok(strategy,'配置结构越界');
  return strategy;
}
async function streamLink(){
  const up=new PassThrough(),down=new PassThrough();
  up.on('error',()=>{});down.on('error',()=>{});
  return {source:up,destination:up,reply:down,client:down,close(){up.destroy();down.destroy();}};
}
async function tcpLink(){
  const net=require('node:net'),srv=net.createServer();
  srv.listen(0,'127.0.0.1');await once(srv,'listening');
  const connected=once(srv,'connection');
  const client=net.connect({host:'127.0.0.1',port:srv.address().port});
  const [peer]=await connected;srv.close();
  for(const s of [peer,client]){
    s.on('error',()=>{});s.setTimeout(2000,()=>s.destroy());
  }
  return {source:client,client,destination:peer,reply:peer,close(){client.destroy();peer.destroy();}};
}
function read(stream){
  return new Promise((ok,fail)=>{
    let data='';
    function close(){cleanup();fail(Error('disconnected'));}
    function chunk(bytes){
      data+=bytes.toString();
      if(data.endsWith('\n')){cleanup();try{ok(JSON.parse(data));}catch(e){fail(e);}}
    }
    function cleanup(){stream.off('data',chunk);stream.off('close',close);stream.off('end',close);}
    stream.on('data',chunk);stream.once('close',close);stream.once('end',close);
  });
}
async function exercise(root,role,transport='stream'){
  const server=config(root,'server','receiptMode',['volatile','durable']);
  const client=config(root,'client','resumeMode',['restart','last-confirmed','query-remote']);
  return measure(server,client,role,transport);
}
async function measure(server,client,role,transport){
  const ledger=new Map(),sent=[],acks=new Set(),out=[];
  const link=transport==='tcp'?tcpLink:streamLink;
  let c=await link(),cuts=0,queries=0;
  async function exchange(i,lose=false){
    const packet=i<0?{id,op:'query'}:{id,op:'send',index:i,value:parts[i]};
    const request=read(c.destination);
    c.source.write(JSON.stringify(packet)+'\n');
    const msg=await request;
    assert.equal(msg.id,id);
    if(msg.op==='send'){
      sent.push(msg.index);
      if(!ledger.has(msg.index)){
        assert.equal(msg.value,parts[msg.index]);
        out.push(Buffer.from(msg.value,'base64'));ledger.set(msg.index,hash(msg.value));
      }else assert.equal(ledger.get(msg.index),hash(msg.value));
    }else queries++;
    const response=read(c.client);
    if(lose)c.reply.destroy();
    else c.reply.write(JSON.stringify({id,indices:[...ledger.keys()]})+'\n');
    const ack=await response;
    assert.equal(ack.id,id);return ack.indices;
  }
  try{
    await exchange(0);acks.add(0);
    await assert.rejects(exchange(1,true),/^Error: disconnected$/);
    cuts++;c.close();
    // The server has committed fragment 1 but the disconnected client still only knows about 0.
    if(server==='volatile')ledger.clear();
    c=await link();
    if(role==='server'){
      const visible=await exchange(-1);
      return {role,transport,cuts,queries,visible,pass:visible.join(',')==='0,1'};
    }
    const skip=client==='query-remote'?new Set(await exchange(-1)):client==='last-confirmed'?acks:new Set();
    for(let i=0;i<parts.length;i++)if(!skip.has(i))await exchange(i);
    const digest=hash(Buffer.concat(out)),duplicates=sent.length-new Set(sent).size;
    const pass=!duplicates&&digest===hash(Buffer.concat(parts.map(x=>Buffer.from(x,'base64'))))&&queries===1&&ledger.size===3;
    return {role,transport,cuts,queries,sent,digest,duplicates,pass};
  }finally{c.close();}
}
// Standalone, read-only experiment. Only the two single-line sample files under this directory are opened.
async function replay(){
  const seed=path.join(__dirname,'起点');
  const before=await exercise(seed,'server','tcp');
  const server=await measure('durable','restart','server','tcp');
  const failure=await measure('durable','last-confirmed','client','tcp');
  const fixed=await measure('durable','query-remote','client','tcp');
  assert.equal(before.pass,false);assert.deepEqual(before.visible,[]);
  assert.ok(server.pass);assert.deepEqual(server.visible,[0,1]);
  assert.equal(failure.pass,false);assert.deepEqual(failure.sent,[0,1,1,2]);
  assert.equal(failure.duplicates,1);assert.equal(failure.digest,fixed.digest);
  assert.ok(fixed.pass);assert.deepEqual(fixed.sent,[0,1,2]);
  assert.equal(fixed.duplicates,0);assert.equal(fixed.queries,1);
  assert.ok([before,server,failure,fixed].every(x=>x.cuts===1&&x.transport==='tcp'));
  return {name:'ZTransfer · 本机断线实验示例',before,server,failure,fixed};
}
module.exports={exercise,replay};
if(require.main===module&&process.argv[2]==='--replay'){
  replay().then(x=>console.log(JSON.stringify(x,null,2))).catch(e=>{
    console.error('ZTransfer 示例复验失败。请核对起点和本机回环连接。',e.code||e.name);process.exitCode=2;
  });
}else if(require.main===module){
  const role=path.basename(__filename)==='server.cjs'?'server':'client';
  exercise(process.cwd(),role).then(data=>{
    console.log('ZTransfer 示例 '+JSON.stringify(data));
    if(!data.pass)process.exitCode=1;
    else console.log('ZTransfer '+role+' verified');
  }).catch(e=>{console.error('ZTransfer 测试无法核对',e.code||e.name);process.exitCode=2;});
}
