'use strict';
const {hash}=require('./database.cjs');
const {string,object,ensure,choice}=require('./contracts.cts');
const {safeText}=require('./workbox.cjs');

// A text skill is data. It cannot obtain file handles or load additional tools.
const variables=['task','goal','input','acceptance'];
const rights=['text','read','write','network','browser','shell','image','agents'];
function metadata(value){
  object(value,['version','license','rights','channels','models']);
  const distinct=(list,select,max)=>{ensure(Array.isArray(list)&&list.length<=max);return [...new Set(list.map(select))];};
  const chosen=distinct(value.rights,x=>choice(x,rights),rights.length);
  const channels=distinct(value.channels,x=>choice(x,['mock','opencode','codex']),3);
  const models=distinct(value.models||[],x=>string(x,180),24);
  ensure(chosen.includes('text')&&channels.length>0,'至少需要文本权限和一个执行器。');
  return {version:string(value.version,80),license:string(value.license,180),rights:chosen,channels,models};
}
function check(doc){
  const {skill}=doc,issues=[];
  if(!skill)issues.push('缺少技能声明');
  if(skill?.rights.some(x=>x!=='text'))issues.push('本机仅提供纯文本沙箱，所需的额外能力尚未开放');
  if(/^(?:unknown|none|未核对|未知|待核实|无)$/i.test(skill?.license.trim()))issues.push('需明确许可');
  if(/(?:<script\b|javascript:|data:text\/html|(?:^|\n)\x60\x60\x60(?:sh|bash|cmd|python|powershell|js|javascript)\b)/i.test(doc.content))
    issues.push('包含活动内容或脚本，需另行评估');
  const stripped=doc.content.replace(/\{\{[a-z]+\}\}/g,name=>{
    if(!variables.includes(name.slice(2,-2)))issues.push('模板包含未知变量 '+name.slice(0,80));
    return '';
  });
  if(/\{\{|\}\}/.test(stripped))issues.push('模板语法错误');
  if(Buffer.byteLength(doc.content)>24000)issues.push('技能超出文本上限');
  return [...new Set(issues)].slice(0,10);
}
function expand(doc,vars){
  const content=doc.content.replace(/\{\{([a-z]+)\}\}/g,(_,k)=>String(vars[k]??''));
  ensure(Buffer.byteLength(content)<=36000,'技能展开后超过限制。');
  return safeText(content);
}
function trial(doc,test){
  object(test,['task','input','goal','acceptance','expected']);
  const vars=Object.fromEntries(variables.map(k=>[k,safeText(string(test[k]||'',1500,true))]));
  const expected=safeText(string(test.expected,500));
  ensure(vars.task&&vars.input,'请给出合成任务及样例输入。');
  const issues=check(doc);
  let result='';
  if(!issues.length){
    result=expand(doc,vars);
    if(!result.includes(expected))issues.push('结果中没有出现指定的预期片段');
  }
  return {passed:!issues.length,issues,result,evidence:{runtime:'jiepai-text/1',sample:vars,
    expected,output:hash(result),bytes:Buffer.byteLength(result),network:false,tools:[],modelCalled:false}};
}
function usable(doc,channel,model){
  const s=doc.skill;
  return check(doc).length===0&&s.channels.includes(channel)&&(!s.models.length||s.models.includes(model));
}
module.exports={metadata,check,expand,trial,usable};
