'use strict';
// Optional coarse hints only. Never collect keystrokes, titles, process names, or a precise activity timestamp.
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process');
const {ensure,object,integer}=require('./contracts.cts');
const unknown=()=>({idle:null,ac:null,battery:null});
const idleMinutes=5;
function parse(data){
  if(data==null)return unknown();
  object(data,['idle','ac','battery']);
  for(const k of ['idle','ac'])ensure(typeof data[k]==='boolean'||data[k]===null);
  return {idle:data.idle,ac:data.ac,battery:data.battery===null?null:integer(data.battery,0,100)};
}
const windows=String.raw`
$ErrorActionPreference='Stop'
$power=$null
$idle=$null
$battery=$null
try{
 Add-Type -AssemblyName System.Windows.Forms
 $state=[System.Windows.Forms.SystemInformation]::PowerStatus
 if($state.PowerLineStatus -eq 'Online'){$power=$true}
 if($state.PowerLineStatus -eq 'Offline'){$power=$false}
 if($state.BatteryChargeStatus -notin 'NoSystemBattery','Unknown' -and $state.BatteryLifePercent -ge 0 -and $state.BatteryLifePercent -le 1){
   $battery=[int]([Math]::Floor(100*$state.BatteryLifePercent))
 }
}catch{}
try{
 if([System.Diagnostics.Process]::GetCurrentProcess().SessionId -gt 0){
 Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class JiepaiActivity {
 [StructLayout(LayoutKind.Sequential)] private struct LastInput { public uint Size; public uint Ticks; }
 [DllImport("user32.dll")] private static extern bool GetLastInputInfo(ref LastInput value);
 public static bool? IsIdle() {
   LastInput value=new LastInput{Size=(uint)Marshal.SizeOf(typeof(LastInput))};
   if(!GetLastInputInfo(ref value))return null;
   var elapsed=unchecked((uint)Environment.TickCount-value.Ticks);
   if(elapsed>2147483647u)return null;
   return elapsed>=300000u;
 }
}
'@
 $idle=[JiepaiActivity]::IsIdle()
 }
}catch{}
@{idle=$idle;ac=$power;battery=$battery}|ConvertTo-Json -Compress
`;
async function linuxPower(dir='/sys/class/power_supply'){
  const entries=await fs.promises.readdir(dir),out=unknown();
  const files=async(n,k)=>(await fs.promises.readFile(path.join(dir,n,k),'ascii')).trim();
  const powers=[],batteries=[];
  for(const entry of entries.slice(0,64)){
    try{
      const type=await files(entry,'type');
      if(['Mains','USB','USB_C','USB_PD'].includes(type)){
        const val=await files(entry,'online');if(/^[01]$/.test(val))powers.push(val==='1');
      }else if(type==='Battery'){
        let scope='';try{scope=await files(entry,'scope');}catch{}
        if(scope==='Device')continue;
        const level=await files(entry,'capacity');if(/^\d{1,3}$/.test(level)&&Number(level)<=100)batteries.push(Number(level));
      }
    }catch{}
  }
  if(powers.length)out.ac=powers.includes(true);
  if(batteries.length)out.battery=Math.min(...batteries);
  return out;
}
function start(enabled=false){
  let snapshot=unknown(),at=0,cp,closed=false,timer;
  const record=data=>{
    if(closed)return;
    try{snapshot=parse(data);at=Date.now();}catch{at=0;}
  };
  function sample(){
    if(cp||closed)return;
    if(process.platform==='win32'){
      const base=process.env.SystemRoot;
      if(!base||!path.isAbsolute(base))return;
      const executable=path.join(base,'System32','WindowsPowerShell','v1.0','powershell.exe');
      cp=execFile(executable,['-NonInteractive','-NoProfile','-Command',windows],
        {windowsHide:true,timeout:9000,maxBuffer:4096,cwd:base,env:Object.fromEntries(Object.entries(process.env)
          .filter(([k])=>/^(windir|systemroot|temp|tmp|userprofile|path|programfiles|localappdata)$/i.test(k)))},(err,stdout)=>{
          cp=null;
          try{record(err?null:JSON.parse(stdout));}catch{record(null);}
        });
    }else if(process.platform==='linux')linuxPower().then(record,()=>record(null));
  }
  if(enabled){sample();timer=setInterval(sample,30000).unref();}
  return {read:()=>!closed&&Date.now()-at<=75000?{...snapshot}:unknown(),
    close(){closed=true;clearInterval(timer);if(cp)cp.kill();}};
}
module.exports={start,parse,unknown,linuxPower,idleMinutes};
