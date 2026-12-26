'use strict';
// Node 24 type stripping keeps the runtime independent of a build step.
type Plain = Record<string,unknown>;
type Principal = {owner:string,source:string};
type RuntimeFlags = {enabled:boolean,simulate:boolean,real:boolean};
type Operation = {actor:Principal,flags:RuntimeFlags,body:Plain,url:URL,method:string};
function reject(status:number,code:string,message:string,details?:unknown):never {
  throw Object.assign(Error(message),{status,code,details,expose:true});
}
function ensure(ok:unknown,message='请求参数无效。'):asserts ok {
  if(!ok) reject(400,'INVALID',message);
}
function object(value:unknown,keys:string[]):asserts value is Plain {
  ensure(value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).every(k=>keys.includes(k)),'存在未知字段，已停止提交。');
}
function string(value:unknown,max=240,blank=false):string {
  ensure(typeof value==='string' && (blank || value.trim()) && value.length<=max && !value.includes('\u0000'));
  return value;
}
function uuid(value:unknown):string {
  const v=string(value,36);
  ensure(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v),'缺少有效标识。');
  return v;
}
function integer(value:unknown,min=0,max=Number.MAX_SAFE_INTEGER):number {
  ensure(typeof value==='number' && Number.isSafeInteger(value) && value>=min && value<=max);
  return value;
}
function choice<T extends string>(v:unknown,allowed:readonly T[]):T {
  ensure(typeof v==='string' && allowed.includes(v as T),'选项不在允许范围内。');
  return v as T;
}
function noCredentials(input:unknown) {
  if (/(?:\b(?:token|device[_-]?token|refresh[_-]?token|api[_-]?key|password|passwd|cookie|secret|access[_-]?key)\b["']?\s*[:=]\s*["']?[^\s"'\]}]{4,}|https?:\/\/[^\/\s]+:[^\/\s]+@|\beyJ[A-Za-z0-9_-]{9,}\.[A-Za-z0-9_-]{8,}\.|\bAKIA[A-Z0-9]{16}\b)/i.test(JSON.stringify(input)))
    reject(422,'SENSITIVE','请删除敏感内容后再提交。');
  if (/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_)[\w-]{12,}|(?:api[_ -]?key|password|authorization|access[_ -]?token|密钥|密码)\s*[:=]\s*\S+|\bBearer\s+[\w./+-]{10,})/i.test(JSON.stringify(input)))
    reject(422,'SENSITIVE','输入疑似含凭据，请删除敏感内容后再提交。');
}
module.exports={reject,ensure,object,string,uuid,integer,choice,noCredentials};
