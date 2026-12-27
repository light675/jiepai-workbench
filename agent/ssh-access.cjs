'use strict';
// Only locally provisioned, distinct identities. Neither the browser nor a model can supply ssh options.
const fs=require('node:fs'),path=require('node:path');
const {spawn,execFileSync}=require('node:child_process');
const {object,string,uuid,integer,ensure,reject}=require('./contracts.cts');
const {privateFile}=require('./hub.cjs'),W=require('./node-wire.cjs'),F=require('./workbox.cjs');
const {checkedPath}=require('./database.cjs');
const port=x=>integer(x,1024,65535);
function user(name){
  ensure(/^[a-z_][a-z0-9_-]{1,30}$/.test(string(name,31))&&
    !['root','admin','administrator','system','guest','nobody','daemon'].includes(name),'需独立的低权限账号。');return name;
}
function host(v){
  ensure(/^[a-z0-9](?:[a-z0-9.-]{0,248}[a-z0-9])?$/i.test(string(v,250))&&v!=='0.0.0.0'&&!v.includes('..'));
  return v;
}
function read(file){
  const content=privateFile(file,true);
  const data=JSON.parse(content);
  return {data,revision:W.digest(content)};
}
function local(file){
  ensure(path.isAbsolute(string(file,1500))&&!/[%$"\r\n]/.test(file));
  return checkedPath(file);
}
function credentials(x,hostname,p){
  const portNumber=integer(p,1,65535);
  const key=local(x.key),known=local(x.knownHosts);
  const material=privateFile(key,true,16384);
  ensure(material.toString('utf8').startsWith('-----BEGIN OPENSSH PRIVATE KEY-----'),'只能使用独立 OpenSSH 密钥。');
  const data=privateFile(known,false,8192);
  const fields=data.toString('utf8').trim().split(/\s+/);
  const expected=portNumber===22?host(hostname):'['+host(hostname)+']:'+portNumber;
  ensure(fields.length===3&&fields[0]===expected&&fields[1]==='ssh-ed25519'&&
    /^[A-Za-z0-9+/]{68}$/.test(fields[2]),'核对独立主机密钥文件、地址和端口。');
  return {user:user(x.user),key,known,host:hostname,port:portNumber,pin:W.digest(data),id:W.digest(material)};
}
function program(){
  const exe=process.platform==='win32'?path.join(process.env.SystemRoot,'System32','OpenSSH','ssh.exe'):'/usr/bin/ssh';
  const stat=fs.lstatSync(exe);
  ensure(stat.isFile()&&!stat.isSymbolicLink()&&path.relative(fs.realpathSync.native(exe),exe)==='');
  return exe;
}
function args(auth,purpose,forward){
  ensure(auth.pin===W.digest(privateFile(auth.known,false,8192))&&auth.id===W.digest(privateFile(auth.key,true,16384)),
    '本地 SSH 身份或主机公钥变化，须重新配置。');
  const flags=['StrictHostKeyChecking=yes','UserKnownHostsFile="'+auth.known.replaceAll('\\','/')+'"','GlobalKnownHostsFile=none',
    'IdentityAgent=none','IdentitiesOnly=yes','BatchMode=yes','PasswordAuthentication=no','KbdInteractiveAuthentication=no',
    'PreferredAuthentications=publickey','HostKeyAlgorithms=ssh-ed25519','ForwardAgent=no','ForwardX11=no','ConnectTimeout=7',
    'ConnectionAttempts=1','ExitOnForwardFailure=yes','ServerAliveInterval=4','ServerAliveCountMax=2','UpdateHostKeys=no',
    'ControlMaster=no','PermitLocalCommand=no','EscapeChar=none','LogLevel=ERROR'];
  const actions=purpose==='forward'?['-N','-T','-R','127.0.0.1:'+port(forward.listen)+':127.0.0.1:'+integer(forward.target,1,65535)]:
    purpose==='terminal'?['-tt']:['-T'];
  return ['-F','none',...flags.flatMap(x=>['-o',x]),'-i',auth.key,'-p',String(auth.port),...actions,'-l',auth.user,auth.host,
    ...(purpose==='files'?[require('./ssh-gate.cjs').protocol]:[])];
}
function open(auth,purpose,forward){
  const exe=program();
  const env={...Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(SYSTEMROOT|WINDIR|LANG|LC_ALL|HOME|USERPROFILE)$/i.test(k))),
    TERM:'xterm-256color',SSH_ASKPASS_REQUIRE:'never'};
  const cp=spawn(exe,args(auth,purpose,forward),{cwd:path.dirname(auth.key),env,shell:false,windowsHide:true,
    stdio:[purpose==='forward'?'ignore':'pipe','pipe','pipe']});
  cp.stdin?.on('error',()=>{});cp.stderr.resume();
  cp.once('error',()=>{});
  return cp;
}
function stop(cp){
  if(!cp?.pid||cp.exitCode!==null||cp.signalCode!==null)return;
  try{cp.kill();}catch{}
  setTimeout(()=>{
    if(cp.exitCode===null&&cp.signalCode===null)try{cp.kill('SIGKILL');}catch{}
  },750).unref();
}
function tunnelConfig(file){
  const {revision,data:x}=read(file);
  object(x,['user','host','port','key','knownHosts','listen','target','expires','reconnect','startup','loopbackOnly','lowPrivilege']);
  ensure(x.loopbackOnly===true&&x.lowPrivilege===true&&typeof x.startup==='boolean'&&typeof x.reconnect==='boolean');
  const auth=credentials(x,host(x.host),integer(x.port,1,65535));
  ensure(port(x.listen)!==integer(x.target,1,65535)&&x.listen!==x.port);
  return {auth,revision,listen:x.listen,target:x.target,expires:integer(x.expires),startup:x.startup,reconnect:x.reconnect};
}
function consoleConfig(file){
  const {revision,data:x}=read(file);
  object(x,['accessHash','entries']);
  const accessHash=W.checksum(x.accessHash),ports=new Set(),ids=new Set();
  const entries=W.list(x.entries,d=>{
    object(d,['id','fingerprint','listen','user','files','agent','gate','expires','lowPrivilege','loopbackOnly','forcedCommand']);
    ensure(d.lowPrivilege===true&&d.loopbackOnly===true&&d.forcedCommand===true&&!ports.has(port(d.listen)));
    ports.add(d.listen);
    const accounts=new Set();
    const entry={id:uuid(d.id),fingerprint:W.checksum(d.fingerprint),gate:uuid(d.gate),listen:d.listen,expires:integer(d.expires)};
    for(const k of ['user','files','agent']){
      if(k==='agent'&&!d[k])continue;
      object(d[k],['key','user','knownHosts']);
      const profile=credentials(d[k],'127.0.0.1',d.listen);
      ensure(!accounts.has(profile.user)&&!ids.has(profile.id),'用户、文件、Agent 账号与密钥需要分离。');
      accounts.add(profile.user);ids.add(profile.id);
      ensure(!entry.user||profile.pin===entry.user.pin,'同一隧道需要匹配相同主机公钥。');
      entry[k]=profile;
    }
    return entry;
  });
  return {entries,revision,accessHash};
}
function listeners(p){
  port(p);
  if(process.platform==='linux'){
    const values=[];
    for(const file of ['/proc/net/tcp','/proc/net/tcp6']){
      if(!fs.existsSync(file))continue;
      for(const line of fs.readFileSync(file,'ascii').trim().split('\n').slice(1)){
        const f=line.trim().split(/\s+/);
        if(f[3]!=='0A')continue;
        const [ip,num]=f[1].split(':');
        if(parseInt(num,16)===p)values.push(ip==='0100007F'?'loopback':'forbidden');
      }
    }
    return values;
  }
  if(process.platform==='win32'){
    const exe=path.join(process.env.SystemRoot,'System32','netstat.exe');
    const rows=execFileSync(exe,['-a','-n','-o'],{windowsHide:true,encoding:'ascii',timeout:3000,maxBuffer:4*1024*1024}).split(/\r?\n/);
    return rows.map(line=>line.trim().split(/\s+/)).filter(x=>x[0]==='TCP'&&x[1]?.endsWith(':'+p)&&x[3]==='LISTENING')
      .map(x=>x[1]==='127.0.0.1:'+p?'loopback':'forbidden');
  }
  reject(403,'LISTENER','当前操作系统无法核对监听地址。');
}
function listening(p){
  const rows=listeners(p);
  ensure(rows.length===1&&rows[0]==='loopback','转发入口必须只绑定指定 IPv4 回环端口。');
}
module.exports={open,stop,args,read,port,user,host,tunnelConfig,consoleConfig,listeners,listening,program};
