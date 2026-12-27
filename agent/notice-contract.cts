'use strict';
// These types describe the internal boundary. Neither the Oracle protocol nor its authentication scheme is assumed.
type Message={
  eventId:string,projectId:string,targetRef:string,kind:string,title:string,summary:string,occurredAt:string
};
type Receipt={state:'accepted',receiptId:string,digest:string,at:number}|
  {state:'not-accepted',retryable:boolean,reason:'unavailable'|'rate'|'refused',after?:number}|
  {state:'unknown'};
type Envelope={requestId:string,digest:string,message:Message};
type ApprovedOracle={
  contract:'oracle-existing-bot',profile:string,targets:ReadonlyMap<string,'project'|'test'>,vaultAlias:string,
  contractDigest:string,authorityDigest:string,validUntil:number,maximumCharacters:number,
  validate:()=>boolean,
  deliver:(input:Envelope,signal:AbortSignal)=>Promise<Receipt>,
  reconcile?:(input:Pick<Envelope,'requestId'|'digest'>,signal:AbortSignal)=>Promise<Receipt>
};
const unavailable='甲骨文 QQ Bot 实机联调待完成';
const missing=[
  '现有 Bot 入口和协议的授权文档','鉴权和凭据引用的配置方式','报文、目标标识、长度与限流规则',
  '已批准的测试目标及授权时限','接收回执、失败语义和重复请求处理能力'
];
function ready(driver:ApprovedOracle|undefined,config:{profile:string,credentialRef:string,authorityDigest?:string},now:number){
  if(!driver||driver.contract!=='oracle-existing-bot'||!config.profile||!config.credentialRef)return false;
  try{
    return config.profile===driver.profile&&config.credentialRef==='vault:'+driver.vaultAlias&&config.authorityDigest===driver.authorityDigest&&
      [driver.contractDigest,driver.authorityDigest].every(s=>/^[0-9a-f]{64}$/.test(s))&&
      driver.validUntil>now&&driver.targets instanceof Map&&Number.isSafeInteger(driver.maximumCharacters)&&
      driver.maximumCharacters>0&&typeof driver.deliver==='function'&&driver.validate()===true;
  }catch{return false;}
}
module.exports={unavailable,missing,ready};
