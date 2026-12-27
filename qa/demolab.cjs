'use strict';
// Read only a pinned upstream checkout (or its five inert text copies). Do not execute plugin code.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {trial}=require('../agent/skill.cjs');
const revision='19edd061dae1c4d792928177b7b8a16f0de8e7b6';
const blobs={
  "plugin.json": "680a7e5140aa6d319a0448d99d753822dd436f0a",
  "LICENSE": "57bc88a15a0ee8266c259b2667e64608d3f7e292",
  "skills/gemini-frontend-design/SKILL.md": "a9dbdc92e08e7ba7dfba3f5cc00b077bf662e357",
  "skills/deep-research/SKILL.md": "12ceac692576880a05c5aa8204582cc05139ea2b",
  "skills/research-visuals/SKILL.md": "f16edae055d5102e7825526d1939d4e8c1bcb5c7"
};
const profiles={
  'gemini-frontend-design':{required:['write','browser'],signals:[/browser or screenshot/i,/rendered/i],optional:['image']},
  'deep-research':{required:['agents','network'],signals:[/parallel subagents/i,/search/i],optional:['browser']},
  'research-visuals':{required:['write','browser'],signals:[/standalone HTML/i,/SVG/],optional:['image']}
};
function read(dir,name){
  const file=path.join(dir,name);
  const fallback=/^skills/.test(name)?name.split('/')[1]:name;
  const selected=fs.existsSync(file)?file:path.join(dir,fallback+'.txt');
  assert.ok(fs.lstatSync(selected).isFile()&&fs.lstatSync(selected).size<=100000);
  const data=fs.readFileSync(selected);
  const sha=crypto.createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex');
  assert.equal(sha,blobs[name],'候选版本不匹配 '+name);
  return data.toString('utf8');
}
function assess(dir){
  const info=JSON.parse(read(dir,'plugin.json'));
  assert.equal(info.name,'demolab');assert.equal(info.version,'1.3.0');
  assert.equal(info.license,'Apache-2.0');assert.match(read(dir,'LICENSE'),/Apache License\s+Version 2.0/);
  const rows=Object.entries(profiles).map(([name,p])=>{
    const filename='skills/'+name+'/SKILL.md';
    const content=read(dir,filename);
    for(const pattern of p.signals)assert.match(content,pattern);
    const meta=content.split('---')[1];
    assert.match(meta,/license: Apache-2.0/);assert.match(meta,/version: "1\.0\.0"/);
    const result=trial({content,skill:{version:'1.0.0',rights:['text',...p.required],license:info.license}},
      {task:'ZTransfer 适用性检查',input:'合成示例',expected:name});
    assert.equal(result.passed,false);assert.ok(result.issues.some(x=>x.includes('权限')||x.includes('额外能力')));
    return {name,version:'1.0.0',license:info.license,bytes:Buffer.byteLength(content),blob:blobs[filename],scope:'完整工作流程',
      required:p.required,optional:p.optional,compatible:result.passed,reasons:result.issues,enabled:false};
  });
  return {revision,library:info.version,license:info.license,repository:info.repository,blobs,network:false,
    modelCalled:false,available:['text'],installed:false,rows};
}
if(require.main===module){
  const dir=process.argv[2];assert.ok(dir,'请提供指定版本的只读候选目录');
  console.log(JSON.stringify(assess(path.resolve(dir)),null,2));
}
module.exports={assess};
