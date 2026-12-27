'use strict';
const http=require('node:http'),{randomBytes,randomUUID}=require('node:crypto');
const {once}=require('node:events');
const {digest}=require('./notice-content.cjs');
const modes=['online','offline','transient','refused','lost','timeout'];
// Private ephemeral receiver. No URL or identity supplied by a project is ever contacted.
function create(store){
  let server,address,opening,closed=false;
  const endpoint='/simulation/'+randomBytes(32).toString('hex');
  function receive(input){
    const {requestId,digest:sum,message,mode,attempt}=input;
    if(!modes.includes(mode)||digest(message)!==sum||!/^[a-f0-9]{64}$/.test(requestId))throw Error('SIMULATION_ONLY');
    if(mode==='offline'||mode==='transient'&&attempt<2)return {state:'not-accepted',retryable:true,reason:'unavailable'};
    if(mode==='refused')return {state:'not-accepted',retryable:false,reason:'refused'};
    const {db}=store;
    const row=store.write(()=>{
      const found=db.prepare('SELECT * FROM notice_simulator WHERE delivery_key=?').get(requestId);
      if(found){
        if(found.digest!==sum||found.recipient!==message.targetRef)throw Error('KEY_CHANGED');
        return found;
      }
      const at=Date.now(),receipt='sim-'+randomUUID();
      db.prepare('INSERT INTO notice_simulator VALUES(?,?,?,?,?,1)').run(requestId,sum,message.targetRef,receipt,at);
      return {receipt,observed:at};
    });
    return {state:'accepted',receiptId:row.receipt,digest:sum,at:row.observed};
  }
  async function listen(){
    const s=server=http.createServer({maxHeaderSize:2048,requestTimeout:2500,headersTimeout:2000},async(req,res)=>{
      if(closed||req.socket.remoteAddress!=='127.0.0.1'||req.method!=='POST'||req.url!==endpoint||
        req.headers['content-type']!=='application/json'||!Number.isInteger(+req.headers['content-length'])||+req.headers['content-length']>8192)
        return res.writeHead(404).end();
      try{
        const parts=[];let size=0;
        for await(const b of req){size+=b.length;if(size>8192)throw Error('TOO_BIG');parts.push(b);}
        if(closed)return res.destroy();
        const input=JSON.parse(Buffer.concat(parts).toString('utf8')),result=receive(input);
        if(input.mode==='lost')return res.destroy();
        if(input.mode==='timeout')return;
        res.writeHead(200,{'Content-Type':'application/json','Connection':'close'}).end(JSON.stringify(result));
      }catch{res.writeHead(400).end();}
    });
    s.on('clientError',(_,socket)=>socket.destroy());
    s.listen(0,'127.0.0.1');await once(s,'listening');
    if(closed){s.close();throw Error('OFF');}
    address=s.address().port;
    return address;
  }
  async function deliver(input,signal){
    if(closed||signal.aborted)return {state:'unknown'};
    if(!address){
      try{opening??=listen();await opening;}
      catch{opening=null;return {state:'not-accepted',retryable:true,reason:'unavailable'};}
    }
    if(signal.aborted||closed)return {state:'unknown'};
    return new Promise(resolve=>{
      const body=Buffer.from(JSON.stringify(input));
      const fail=()=>resolve({state:'unknown'});
      const call=http.request({host:'127.0.0.1',port:address,path:endpoint,method:'POST',signal,agent:false,
        headers:{'content-type':'application/json','content-length':body.length,connection:'close'}},res=>{
        const parts=[];
        res.on('error',fail).on('data',x=>parts.push(x)).on('end',()=>{
          if(res.statusCode!==200)return fail();
          try{resolve(JSON.parse(Buffer.concat(parts).toString('utf8')));}catch{fail();}
        });
      });
      call.once('error',fail);call.end(body);
    });
  }
  async function reconcile(input){
    const row=store.db.prepare('SELECT * FROM notice_simulator WHERE delivery_key=?').get(input.requestId);
    if(!row||row.digest!==input.digest)return {state:'unknown'};
    return {state:'accepted',receiptId:row.receipt,digest:row.digest,at:row.observed};
  }
  return {deliver,reconcile,close(){closed=true;server?.closeAllConnections();server?.close();}};
}
module.exports={create,modes};
