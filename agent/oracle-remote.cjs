'use strict';
// This program is sent verbatim to the already authenticated SSH endpoint. The entire
// variable request travels over stdin. Never put the message, recipient or secret on argv.
function existingQQBot(){
  const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
  const {spawnSync}=require('node:child_process');
  const os=require('node:os'),fingerprint=x=>crypto.createHash('sha256').update(x).digest('hex');
  const valid=x=>{if(!x)throw Error('contract');};
  const reply=x=>process.stdout.write(JSON.stringify(x));
  let launched=false;
  try{
    const data=JSON.parse(fs.readFileSync(0,'utf8'));
    valid(data&&['inspect','send'].includes(data.op)&&/^[0-9a-f]{64}$/.test(data.challenge));
    const dir=path.join(os.homedir(),'.dsh','profiles','qqbot');
    const sender=path.join(dir,'qqbot_send.mjs');
    const mode=(name,folder=false)=>{
      const s=fs.lstatSync(name);
      valid(s.uid===process.getuid()&&s.uid!==0&&!s.isSymbolicLink()&&(s.mode&0o077)===0&&
        (folder?s.isDirectory():s.isFile()&&s.nlink===1&&s.size<=262144));
    };
    mode(dir,true);valid(fs.realpathSync(dir)===dir);
    const loader=require('node:module').createRequire(sender);
    const sdk=path.join(dir,'node_modules','@tencent-connect','qqbot-nodejs');
    const yaml=path.join(dir,'node_modules','js-yaml');
    const read=name=>fs.readFileSync(name,'utf8');
    const contract=()=>{
      mode(sender);
      const file=path.join(dir,'cordis.patch.yml');mode(file);
      const source=fingerprint(fs.readFileSync(sender));
      const version=JSON.parse(read(path.join(sdk,'package.json'))).version;
      valid(source==='cf69d615dd3d48f8cc31c38d65ad595be0a21406e186a57a3c420ade2ba96b31'&&version==='1.1.0');
      valid(fingerprint(fs.readFileSync(path.join(sdk,'package.json')))==='6f93592ffc5d8a51372c6659ce9e63249f1a89d02cfcaa85485b9f2d430eb69e');
      valid(fingerprint(fs.readFileSync(path.join(sdk,'dist','index.js')))==='11884604e801496427033845d80f90337cbce8d682bc1d955b5aae597979cd0b');
      valid(fingerprint(fs.readFileSync(path.join(yaml,'package.json')))==='ac45cef1b096171fdc6e35805928607f3e20fb435f212b86d665feecb861abc6');
      valid(fingerprint(fs.readFileSync(path.join(yaml,'index.js')))==='e85d524fcd45466669dfc37618284e0c53ccaaf3f4bef1e23cd25ec6c43120bc');
      const rows=loader('js-yaml').load(read(file));
      valid(Array.isArray(rows));
      const plugins=rows.filter(x=>x?.id==='im-qqbot');
      valid(plugins.length===1&&plugins[0].disabled!==true&&plugins[0].enabled!==false);
      const cfg=plugins[0].config,a=cfg?.access;
      valid(cfg?.appId&&cfg.appSecret&&a?.groupMode==='disabled'&&a.c2cMode==='allowlist'&&
        Array.isArray(a.c2cAllow)&&a.c2cAllow.length===1);
      const dest=a.c2cAllow[0];
      valid(typeof dest==='string'&&dest.trim()&&!/[\s*]/.test(dest));
      return {contract:fingerprint(JSON.stringify([source,version,'single-c2c',3500])),
        binding:fingerprint(JSON.stringify([data.challenge,cfg.appId,dest]))};
    };
    const before=contract();
    if(data.op==='inspect'){
      reply({state:'checked',...before});return;
    }
    valid(before.contract===data.contract&&before.binding===data.binding&&Date.now()<data.expires);
    valid(typeof data.text==='string'&&data.text===data.text.trim()&&data.text.length>0&&data.text.length<=3500&&
      /^【节拍】[^\r\n]+\n[^\r\n]+$/u.test(data.text)&&fingerprint(data.text)===data.textHash);
    valid(/^[a-f0-9]{64}$/.test(data.requestId)&&/^[a-f0-9]{64}$/.test(data.digest));
    launched=true;
    const result=spawnSync(process.execPath,[sender],{cwd:dir,env:{HOME:os.homedir(),PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},
      input:data.text,encoding:'utf8',timeout:16000,maxBuffer:32768,stdio:['pipe','pipe','pipe'],shell:false});
    valid(!result.error&&result.status===0);
    const ack=JSON.parse(result.stdout.trim());
    valid(ack.ok===true&&ack.chunks===1&&Object.keys(ack).length===2);
    const after=contract();
    valid(before.contract===after.contract&&before.binding===after.binding);
    reply({state:'accepted',requestId:data.requestId,digest:data.digest,textHash:data.textHash,
      contract:after.contract,ok:true,chunks:1,at:Date.now()});
  }catch{reply({state:launched?'unknown':'blocked'});}
}
const source='('+existingQQBot.toString()+')()';
const command="/usr/bin/node -e '"+source.replaceAll("'","'\\''")+"'";
module.exports={command};
