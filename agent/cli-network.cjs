'use strict';
// Diagnostic text must stay local. Only a fixed reason code and a boolean
// indicating that a request could not have started may leave the driver.
const {setTimeout:delay}=require('node:timers/promises');
const invalidAuth=/(?:^\s*|(?:\bHTTP(?:\/[\d.]+)?|\bstatus(?:[ _-]?code)?|\bcode)["']?[\s:=]+["']?)401\b|\b(?:unauthorized|invalid_grant|invalid_client|invalid_token|token_revoked|refresh_token_reused|refresh_token_invalidated)\b|invalid (?:access |refresh )?(?:api.?key|token)|(?:refresh token|credentials?) (?:is |has been )?(?:revoked|expired|invalid)\b|凭据已撤销/im;
// The client could not reach a service. A reset or a read timeout also
// matches here but does NOT prove a command is safe to run twice.
const offline=/\b(?:ECONN(?:REFUSED|RESET|ABORTED)|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ETIMEDOUT|WSA(?:Recv|Send|ECONNRESET)|UND_ERR_(?:CONNECT_TIMEOUT|HEADERS_TIMEOUT|BODY_TIMEOUT|SOCKET)|os error 100(?:54|60|61))\b|timed?\s*out|(?:connect(?:ion)?|network|socket|request|read|write|handshake|I\/O|stream)[ _-]*timeout|context deadline exceeded|stream disconnected|network error|error sending request|could not (?:resolve host|connect)|connect.{0,15}failed|connection (?:refused|reset|closed|lost|aborted)|unexpected eof|failed to fetch|fetch failed|no such host|HTTP(?:\/[\d.]+)?\s+(?:408|50[234])\b|网络(?:超时|错误)|连接(?:超时|中断|失败)|请求超时/i;
const preconnect=/\b(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|TLS handshake timeout|connection refused|could not resolve host|no such host)\b|dial tcp [^\r\n]{1,160}i\/o timeout/i;
const replayRisk=/"(?:is_?)?retryable"\s*:\s*false|"(?:part|item|content|text|output|tool(?:_use|_calls?)?|step|usage|tokens|partial|response|responseBody|statusCode|http_status|status_code)"\s*:/i;
function beforeSend(event,diagnostic,exit){
  // Only the first and only structured error frame can ever qualify.
  // A process that died without a frame might have already edited a file.
  if(!event||!exit.confirmed||exit.stopReason||exit.signal||exit.error||!Number.isInteger(exit.code))return false;
  const all=JSON.stringify(event)+'\n'+(exit.stderr||'');
  return preconnect.test(diagnostic)&&!replayRisk.test(all)&&
    !/unauthorized|billing|quota|insufficient|rate[_ -]?limit|usage[_ -]?limit|(?:^|\b)(?:401|403|429)\b|invalid_grant|certificate verify failed|self.signed certificate|connection reset|stream disconnected|unexpected eof|额度不足/i.test(all);
}
// Used only for login/catalogue probes and GET requests, never inference.
// Two attempts fit in the 55 s local probe budget even at the 24 s CLI cap.
async function probe(signal,call){
  for(let attempt=0;;attempt++){
    if(signal?.aborted)throw Object.assign(Error('Cancelled'),{reason:'CANCELLED'});
    try{return await call();}
    catch(e){
      if(attempt||!e?.retryProbe||signal?.aborted)throw e;
      try{await delay(800,undefined,{signal});}
      catch{throw Object.assign(Error('Cancelled'),{reason:'CANCELLED'});}
    }
  }
}
module.exports={invalidAuth,offline,beforeSend,probe};
