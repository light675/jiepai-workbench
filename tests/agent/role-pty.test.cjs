'use strict';
// Only run the bundled node binary in a disposable directory. No login,
// provider, model, workspace, network access or user shell is involved.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {stripVTControlCharacters}=require('node:util');
const {setTimeout:delay}=require('node:timers/promises');
const win=process.platform==='win32';
const options={timeout:35000,skip:!win&&process.platform!=='linux'};

function fixture(t){
  const base=path.resolve(process.env.JIEPAI_QA_ROOT||os.tmpdir());
  fs.mkdirSync(base,{recursive:true});
  const cwd=fs.mkdtempSync(path.join(base,'jiepai-pty-'));
  t.after(()=>{
    assert.equal(path.dirname(cwd),base);
    assert.match(path.basename(cwd),/^jiepai-pty-[\w-]{6}$/);
    assert.ok(!fs.lstatSync(cwd).isSymbolicLink());
    fs.rmSync(cwd,{recursive:true,force:true,maxRetries:6});
  });
  const env={TERM:'xterm-256color',LANG:'C.UTF-8',HOME:cwd,TMPDIR:cwd,JP_CHECK:'same-environment'};
  let modulePath=path.resolve(__dirname,'../../agent/role-pty.cjs');
  if(win){
    const bin=path.join(cwd,'support'),app=path.join(bin,'app/agent');
    fs.mkdirSync(app,{recursive:true});
    Object.assign(env,{SystemRoot:process.env.SystemRoot,TEMP:cwd,TMP:cwd,USERPROFILE:cwd});
    const csc=path.join(env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
    execFileSync(csc,['/nologo','/utf8output','/codepage:65001','/target:winexe','/platform:x64',
      '/optimize+','/warnaserror+','/out:'+path.join(bin,'RolePty.exe'),path.resolve(__dirname,'../../windows/RolePty.cs')],
      {cwd,windowsHide:true,stdio:'pipe'});
    const copy=path.join(app,'role-pty.cjs');
    fs.copyFileSync(modulePath,copy);
    modulePath=copy;
  }
  const {spawnTerminal}=require(modulePath);
  return (program,args=[])=>{
    const chunks=[],exits=[];
    const proc=spawnTerminal({exe:process.execPath,args:['-e',program,'--',...args],cwd,env,cols:90,rows:27,
      onData:b=>chunks.push(b),onExit:code=>exits.push(code)});
    t.after(async()=>{proc.close();await proc.done;});
    async function expect(match){
      const until=Date.now()+8000;
      while(true){
        const output=stripVTControlCharacters(Buffer.concat(chunks).toString('utf8'));
        const found=match.exec(output);
        if(found)return found;
        if(exits.length||Date.now()>=until)
          assert.fail('PTY did not produce '+match+' (exit '+exits.join()+'; '+JSON.stringify(output.slice(-300))+')');
        await delay(10);
      }
    }
    return {proc,exits,expect};
  };
}

test('角色交互终端 · 真实 TTY、参数隔离、中文输入、缩放、多轮收发和最终退出码',options,async t=>{
  const run=fixture(t);
  const special=['','中文 参数','a"b','ends\\','a\\\\"b','%PATH% $USER & | > ^ <'];
  const program=[
    "if(!process.stdin.isTTY||!process.stdout.isTTY||!process.stderr.isTTY)process.exit(41);",
    "if(process.env.JP_CHECK!=='same-environment'||process.cwd()!==process.env.HOME)process.exit(42);",
    "if(JSON.stringify(process.argv.slice(1))!=="+JSON.stringify(JSON.stringify(special))+")process.exit(43);",
    "process.stdin.setRawMode(true);process.stdin.setEncoding('utf8');",
    "const size=()=>console.log('SIZE='+process.stdout.columns+'x'+process.stdout.rows);",
    "process.stdout.on('resize',size);size();",
    "let text='';process.stdin.on('data',s=>{text+=s;let i;",
    "while((i=text.indexOf('\\r'))>=0){const line=text.slice(0,i);text=text.slice(i+1);",
    "if(line==='end')return process.stdout.write('FINISHED\\r\\n',()=>process.exit(17));",
    "console.log('READ='+line);}});"
  ].join('');
  const {proc,exits,expect}=run(program,special);
  assert.ok(proc.pid>0);
  await expect(/SIZE=90x27/);
  assert.throws(()=>proc.resize(-1,30));
  assert.throws(()=>proc.write('not a buffer'));
  proc.write(Buffer.from('你好节拍\r'));
  await expect(/READ=你好节拍/);
  assert.equal(proc.resize(73,19),true);
  await expect(/SIZE=73x19/);
  proc.write(Buffer.from('next\r'));
  await expect(/READ=next/);
  assert.deepEqual(exits,[]);
  proc.write(Buffer.from('end\r'));
  assert.equal(await proc.done,17);
  await expect(/FINISHED/);
  assert.deepEqual(exits,[17]);
  assert.equal(proc.write(Buffer.from('later')),false);
  proc.close();
});

test('角色交互终端 · 主动关闭结束子进程，重复关闭不重发退出事件',options,async t=>{
  const run=fixture(t);
  const {proc,exits,expect}=run("console.log('ACTIVE='+process.pid+'!');setInterval(()=>{},1000);");
  const child=Number((await expect(/ACTIVE=(\d+)!/))[1]);
  assert.notEqual(proc.pid,child);
  proc.close();proc.close();
  const code=await proc.done;
  assert.notEqual(code,0);
  assert.deepEqual(exits,[code]);
  assert.throws(()=>process.kill(child,0),{code:'ESRCH'});
});
