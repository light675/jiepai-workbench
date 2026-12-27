'use strict';
// Read an allowlisted source as data only. No eval, include or dynamic tool argument.
const fs=require('node:fs');
const source=fs.readFileSync('sum.js','utf8');
const signature='function sum(a,b) { return a + b; }';
if(source.trim()!==signature)throw Error('Unrecognized example');
const original=fs.statSync('sum.js',{bigint:true});
let samples=0;
const timer=setInterval(()=>{
  const now=fs.statSync('sum.js',{bigint:true});
  if(now.ino!==original.ino||now.mtimeNs!==original.mtimeNs||fs.readFileSync('sum.js','utf8')!==source)
    throw Error('Workspace changed');
  if(++samples!==16)return;
  clearInterval(timer);
  console.log(JSON.stringify({summary:'甲骨文执行端已核对样例表达式，连续 8 秒抽查 16 次，内容、文件标识和修改时间一致。未执行样例代码。',
    file:'sum.js',evidence:signature,edits:[]}));
},500);
