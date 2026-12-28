'use strict';
// Child process only. Do not run a user's login script, install packages, read
// account profiles or copy the full host environment into a project command.
const fs=require('node:fs'),path=require('node:path');
function local(value){
  return typeof value==='string'&&/^[a-z]:[\\/]/i.test(value)&&!/[;"\r\n\0]/.test(value);
}
function valid(target,file){
  if(!local(target))return false;
  try{
    const st=fs.lstatSync(target);
    return !st.isSymbolicLink()&&(file?st.isFile():st.isDirectory())&&
      path.relative(fs.realpathSync.native(target),path.resolve(target))==='';
  }catch{return false;}
}
function first(roots,...files){
  return roots.filter(local).find(root=>files.every(f=>valid(path.join(root,f),true)));
}
function versions(dir){
  try{
    return fs.readdirSync(dir).filter(name=>/^\d+(?:\.\d+){1,4}$/.test(name))
      .sort((a,b)=>b.localeCompare(a,'en',{numeric:true})).map(name=>path.join(dir,name));
  }catch{return [];}
}
function configure(env,dir,source=process.env){
  const paths=[],add=(root,exe)=>{if(local(root)&&valid(path.join(root,exe),true))paths.push(root);};
  const pf=[source['ProgramFiles(x86)'],source.ProgramFiles,source.ProgramW6432].filter(local);
  const homes=[source.DEVECO_STUDIO_HOME,source.DEVECO_SDK_HOME&&path.dirname(source.DEVECO_SDK_HOME),
    ...pf.flatMap(p=>[path.join(p,'Huawei','DevEco Studio'),path.join(p,'DevEco Studio')]),
    ...[path.parse(__dirname).root,'E:\\','D:\\','C:\\'].map(root=>path.join(root,'DevEco Studio'))];
  const studio=first(homes,'tools/ohpm/bin/ohpm.bat','tools/hvigor/bin/hvigorw.bat','sdk/default/sdk-pkg.json');
  const java=first([source.JAVA_HOME,studio&&path.join(studio,'jbr')],'bin/javac.exe','bin/java.exe');
  // Huawei batch entry points need Windows_NT for delayed expansion.
  env.OS='Windows_NT';
  if(java){env.JAVA_HOME=java;add(path.join(java,'bin'),'java.exe');}
  if(studio){
    env.DEVECO_SDK_HOME=path.join(studio,'sdk');
    const oh=path.join(studio,'sdk','default','openharmony');
    for(const tool of ['ohpm','hvigor'])add(path.join(studio,'tools',tool,'bin'),tool==='hvigor'?'hvigorw.bat':'ohpm.bat');
    const hdc=path.join(oh,'toolchains'),ndk=path.join(oh,'native');
    if(valid(path.join(hdc,'hdc.exe'),true)){env.HDC_HOME=hdc;paths.push(hdc);}
    if(valid(ndk,false))env.OHOS_NDK_HOME=ndk;
  }
  const rust=first([source.RUSTUP_HOME,local(source.USERPROFILE)&&path.join(source.USERPROFILE,'.rustup')].filter(local)
    .map(root=>path.join(root,'toolchains','stable-x86_64-pc-windows-msvc','bin')),'rustc.exe','cargo.exe');
  if(rust){
    // Use the installed binaries, not the rustup proxy pointing at a fake CLI
    // home; registry caches and dependency downloads stay in the job directory.
    paths.push(rust);
    env.CARGO_HOME=path.join(dir,'cargo');
  }
  const vsHomes=[source.VSINSTALLDIR,...pf.flatMap(p=>['2022','18'].flatMap(v=>
    ['BuildTools','Community','Professional','Enterprise'].map(n=>path.join(p,'Microsoft Visual Studio',v,n))))];
  const vs=first(vsHomes,'MSBuild/Current/Bin/MSBuild.exe');
  if(vs){
    add(path.join(vs,'MSBuild','Current','Bin'),'MSBuild.exe');
    const cmake=path.join(vs,'Common7','IDE','CommonExtensions','Microsoft','CMake');
    add(path.join(cmake,'CMake','bin'),'cmake.exe');
    add(path.join(cmake,'Ninja'),'ninja.exe');
    const vc=first(versions(path.join(vs,'VC','Tools','MSVC')),'bin/Hostx64/x64/cl.exe','bin/Hostx64/x64/link.exe');
    const kits=pf.map(p=>path.join(p,'Windows Kits','10'));
    const sdk=first(kits.flatMap(k=>versions(path.join(k,'Lib'))),'um/x64/kernel32.lib','ucrt/x64/ucrt.lib');
    if(vc&&sdk){
      const root=path.dirname(path.dirname(sdk)),version=path.basename(sdk);
      add(path.join(vc,'bin','Hostx64','x64'),'cl.exe');
      add(path.join(root,'bin',version,'x64'),'rc.exe');
      const include=['ucrt','shared','um','winrt','cppwinrt'].map(k=>path.join(root,'Include',version,k));
      env.INCLUDE=[path.join(vc,'include'),...include].filter(p=>valid(p,false)).join(';');
      env.LIB=[path.join(vc,'lib','x64'),path.join(sdk,'ucrt','x64'),path.join(sdk,'um','x64')].filter(p=>valid(p,false)).join(';');
    }
  }
  if(studio)add(path.join(studio,'sdk','default','openharmony','native','build-tools','cmake','bin'),'cmake.exe');
  const key=Object.keys(env).find(name=>name.toUpperCase()==='PATH')||'PATH';
  const original=(env[key]||'').split(';').filter(Boolean);
  // Restricted Windows tokens can fail to acquire Schannel credentials.
  // Use Git for Windows' own authenticated TLS implementation when present.
  // Keep certificate verification on, and never change a user's Git config.
  const git=first([...paths,...original],'git.exe');
  if(git){
    const root=path.basename(git).toLowerCase()==='cmd'?path.dirname(git):path.dirname(path.dirname(git));
    if(valid(path.join(root,'mingw64','bin','libcurl-openssl-4.dll'),true)){
      env.GIT_CONFIG_COUNT='2';
      env.GIT_CONFIG_KEY_0='http.sslBackend';env.GIT_CONFIG_VALUE_0='openssl';
      env.GIT_CONFIG_KEY_1='http.sslVerify';env.GIT_CONFIG_VALUE_1='true';
    }
  }
  // Prefer the working system Node version. DevEco also ships one as fallback.
  if(studio&&valid(path.join(studio,'tools','node','node.exe'),true))original.push(path.join(studio,'tools','node'));
  env[key]=[...new Set([...paths,...original])].join(';');
}
module.exports={configure};
