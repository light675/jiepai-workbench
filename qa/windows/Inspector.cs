// Lab-only companion. Load the actual packaged Windows assembly in a disposable copy.
// The shipping build does not reference this test or open a debugging port.
using System;
using System.IO;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Threading.Tasks;
using System.Text;
using System.Reflection;
using System.Diagnostics;
using System.Web.Script.Serialization;

class DesktopProof {
    const BindingFlags Flags=BindingFlags.Instance|BindingFlags.NonPublic|BindingFlags.Public;
    static Form win;
    static dynamic core;
    static string stage,output,user;
    static List<string> events=new List<string>();
    static bool passed,started;
    static Exception failure;
    static readonly JavaScriptSerializer json=new JavaScriptSerializer();
    static string dialog="none";
    static int approvedDialogs,exportDialogs;
    static System.Windows.Forms.Timer tick;
    static Stopwatch clock=Stopwatch.StartNew();
    [DllImport("user32.dll")] static extern bool EnumThreadWindows(int id,EnumCallback callback,IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr h,EnumCallback callback,IntPtr data);
    [DllImport("kernel32.dll")] static extern int GetCurrentThreadId();
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder s,int len);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int len);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool SetWindowText(IntPtr h,string text);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
    delegate bool EnumCallback(IntPtr h,IntPtr d);
    static string Text(IntPtr h,bool cls=false){
        var b=new StringBuilder(768);
        if(cls)GetClassName(h,b,b.Capacity);else GetWindowText(h,b,b.Capacity);
        return b.ToString();
    }
    static void CheckModals(){
        if(dialog=="winapp"){
            Form own=null;
            foreach(Form form in Application.OpenForms)if(form.Text=="Windows 测试"&&form.Visible){own=form;break;}
            if(own!=null){
                bool fixture=false,task=false,sample=false;
                Button ok=null;
                foreach(Control c in own.Controls){
                    if(c.Text.Contains("本机联调 · 隔离样例"))fixture=true;
                    if(c.Text.Contains("WindowsSmoke")&&c.Text.Contains("隔离样例"))sample=true;
                    if(c is ComboBox&&((ComboBox)c).Items.Count==1&&c.Text.Contains("核对 Windows 内置程序"))task=true;
                    if(c is Button&&c.Text=="确认测试")ok=(Button)c;
                }
                dialog="none";
                if(fixture&&task&&sample&&ok!=null){approvedDialogs++;ok.PerformClick();}
                else{failure=new Exception("不是隔离样例，拒绝测试");own.Close();}
            }
        }
        EnumThreadWindows(GetCurrentThreadId(),(h,data)=>{
            if(!IsWindowVisible(h)||Text(h,true)!="#32770")return true;
            string heading=Text(h);
            if(heading=="保存到电脑"&&dialog=="save"){
                var location=Path.Combine(user,"桌面导出.json");
                IntPtr edit=IntPtr.Zero;
                EnumChildWindows(h,(c,d)=>{if(IsWindowVisible(c)&&Text(c,true)=="Edit")edit=c;return true;},IntPtr.Zero);
                if(edit!=IntPtr.Zero&&SetWindowText(edit,location)&&Text(edit)==location&&!File.Exists(location)){
                    exportDialogs++;dialog="saving";
                    PostMessage(h,0x111,(IntPtr)1,IntPtr.Zero);
                }
            }else if(heading=="保存到电脑"&&dialog=="saving"){
                return true;
            }else{
                string body="";
                EnumChildWindows(h,(c,d)=>{if(Text(c,true)=="Static")body+=Text(c);return true;},IntPtr.Zero);
                if(dialog=="dirty"&&body.Contains("未保存")){
                    dialog="none";approvedDialogs++;
                    PostMessage(h,0x111,(IntPtr)7,IntPtr.Zero);
                }else if(dialog=="idle"&&body.Contains("仍有任务")){
                    dialog="none";PostMessage(h,0x111,(IntPtr)1,IntPtr.Zero);
                }else if(heading.StartsWith("节拍")){
                    if(failure==null)failure=new Exception("Unexpected desktop prompt "+body.Substring(0,Math.Min(60,body.Length)));
                    PostMessage(h,0x10,IntPtr.Zero,IntPtr.Zero);
                }
            }
            return true;
        },IntPtr.Zero);
    }
    static void Need(bool ok,string operation){
        if(!ok)throw new Exception(operation);
    }
    static object Field(string key){return win.GetType().GetField(key,Flags).GetValue(win);}
    static void Mark(string s){events.Add(s);File.AppendAllText(output+".steps",clock.ElapsedMilliseconds+" "+s+"\n");}
    static async Task<string> Js(string js){
        string response=await core.ExecuteScriptAsync(js);
        return response;
    }
    static async Task Expect(string test,string description){
        string r=await Js("!!("+test+")");
        Need(r=="true",description+" got "+r);
    }
    static async Task Until(string test,string description,int wait=8000){
        long at=clock.ElapsedMilliseconds;
        while(clock.ElapsedMilliseconds-at<wait){
            if(failure!=null)throw failure;
            if(await Js("!!("+test+")")=="true")return;
            await Task.Delay(80);
        }
        throw new Exception("timeout "+description);
    }
    static async Task Click(string selector){
        string q="document.querySelector("+json.Serialize(selector)+")";
        await Until(q+"&&!"+q+".disabled",selector);
        await Js(q+".click()");
    }
    static async Task Fill(string selector,string value){
        await Js("(()=>{const el=document.querySelector("+json.Serialize(selector)+");el.value="+json.Serialize(value)+";el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))})()");
    }
    static async Task Shot(string name){
        await Task.Delay(200);
        Type fmt=((object)core).GetType().Assembly.GetType("Microsoft.Web.WebView2.Core.CoreWebView2CapturePreviewImageFormat");
        dynamic png=Enum.Parse(fmt,"Png");
        using(var f=File.Open(output+"-"+name+".png",FileMode.CreateNew,FileAccess.Write)){
            Task operation=core.CapturePreviewAsync(png,f);
            await operation;
        }
    }
    static async Task ImportCopy(string filename,bool edge){
        string payload=json.Serialize(File.ReadAllText(Path.Combine(user,filename)));
        PostMessage(win.Handle,0x112,(IntPtr)0x3050,IntPtr.Zero);
        await Until("!!document.querySelector('#dialog[open] .backup-home')","desktop data management");
        await Js("(()=>{const f=document.getElementById('import-file'),t=new DataTransfer();"+
            "t.items.add(new File(["+payload+"],"+json.Serialize(filename)+",{type:'application/json'}));"+
            "f.files=t.files;f.dispatchEvent(new Event('change',{bubbles:true}))})()");
        await Until("!!document.querySelector('#backup-project')","backup preview");
        string before=await Js("JSON.stringify(state.projects)");
        await Click("#dialog [data-action=copy-import]");
        await Until("!document.getElementById('dialog').open && currentProject().name.includes('副本')","import copy");
        await Expect("JSON.stringify(state.projects.slice(0,-1))==="+before,"prior projects changed");
        await Expect("(()=>{const w=JSON.parse("+payload+"),p=w.projects.find(p=>p.id===w.selected),q=currentProject();"+
            "return q.id!==p.id&&q.name.startsWith(p.name)&&JSON.stringify({...q,id:p.id,name:p.name})===JSON.stringify(p)})()","fields lost in transfer");
        if(edge)Mark("实际 Edge 下载备份经标题栏菜单导入，除副本名和 ID 外各字段一致");
        else Mark("用桌面版导出的备份添加副本，保留原项目和任务");
    }
    static async Task Body(){
        dynamic view=Field("view");core=view.CoreWebView2;
        bool demo=stage=="busy",cloud=stage.StartsWith("cloud");
        int port=demo?17645:17644;
        Need(((string)core.Source)==(cloud?"https://127.0.0.1:17646/#overview":"http://127.0.0.1:"+port+"/#overview"),"unexpected entry");
        Need(((string)core.Environment.UserDataFolder).StartsWith(user,StringComparison.OrdinalIgnoreCase),"profile is not isolated");
        Need(!core.Settings.IsWebMessageEnabled&&!core.Settings.AreHostObjectsAllowed&&!core.Settings.AreDevToolsEnabled,"host bridge must be disabled");
        await Until("location.hash==='#overview'&&!!document.querySelector('#content .overview-grid')&&document.querySelector('#content h1')?.textContent===currentProject().name&&document.querySelector('#navigation a[href=\"#overview\"]')?.innerText.includes('项目概览')","overview");
        if(stage=="create")await Shot("overview");
        Mark("启动直接显示项目概览");
        if(cloud){await Cloud();return;}
        await Click("#navigation a[href='#agent']");
        await Until("document.querySelector('.ag-link-status')?.textContent==='"+(demo?"本机已连接":"本机执行关闭")+"'","ready");
        Mark("真实桌面版 WebView2 就绪 "+core.Environment.BrowserVersionString);
        if(stage=="reopen"){
            await Expect("currentProject().name==='桌面重开验收'&&currentProject().role==='student'&&currentProject().tasks.length===1&&currentProject().tasks[0].title==='隔离桌面任务'","persistence");
            await Expect("document.documentElement.dataset.theme==='dark'&&document.documentElement.dataset.accent==='blue'","theme did not persist");
            await Shot("reopened");
            Mark("跨进程恢复项目、职业、任务和夜间主题");
            Need((int)Field("appliedTheme")==1,"native title bar did not follow stored theme");
            await ImportCopy("桌面导出.json",false);
            await Expect("currentProject().tasks[0].title==='隔离桌面任务'&&state.projects.filter(p=>p.name==='桌面重开验收'&&p.id!==currentProject().id).length===1","original missing after import");
            if(File.Exists(Path.Combine(user,"旧版普通-验收.json")))await ImportCopy("旧版普通-验收.json",true);
            return;
        }
        await Expect("localStorage.getItem(STORAGE_KEY)===null","fresh personal workspace");
        if(demo){await Demo();return;}
        await Shot("start");
        await Click("[data-ag=sample]");
        await Click("[data-ag=layout][data-id=board]");
        await Until("document.querySelectorAll('.ag-board .ag-tile').length===6","board");
        await Click("[data-ag=layout][data-id=org]");
        await Until("document.querySelectorAll('.ag-node').length===7","organization");
        await Click("[data-ag=sample]");
        await Click("[data-ag=back]");
        await Until("location.hash==='#overview'","personal");
        Mark("工作台、看板、组织图与返回个人项目");
        await Click("#sidebar [data-action=new-project]");
        await Fill("#project-form [name=name]","桌面重开验收");
        await Fill("#project-form [name=role]","student");
        await Fill("#project-form [name=template]","empty");
        await Expect("hasEdits()","dirty local project");
        PostMessage(win.Handle,0x112,(IntPtr)0x3050,IntPtr.Zero);
        await Task.Delay(175);
        await Expect("!!document.querySelector('#dialog[open] #project-form')&&hasEdits()","native menu replaced a draft");
        dialog="dirty";
        PostMessage(win.Handle,0x10,IntPtr.Zero,IntPtr.Zero);
        for(int i=0;i<80&&(approvedDialogs==0||(bool)Field("requesting"));i++)await Task.Delay(80);
        Need(approvedDialogs==1&&win.Visible&&!(bool)Field("requesting"),"unsaved prompt");
        await Expect("document.querySelector('#project-form [name=name]').value==='桌面重开验收'","draft survived");
        Mark("关窗提示未保存修改，选择保留后表单仍在");
        await Click("#project-form [type=submit]");
        await Until("!document.querySelector('#dialog').open&&currentProject().name==='桌面重开验收'","create project");
        await Click("#navigation a[href='#tasks']");
        await Until("location.hash==='#tasks'","task list");
        await Click("button[data-action=record][data-kind=tasks]:not([data-id])");
        await Until("!!document.querySelector('#record-form [name=title]')","new task editor");
        await Fill("#record-form [name=title]","隔离桌面任务");
        await Click("#record-form [type=submit]");
        await Until("currentProject().tasks.length===1&&!document.querySelector('#dialog').open","new task");
        await Js("setAppearance({mode:'dark',accent:'blue'})");
        await Until("document.documentElement.dataset.theme==='dark'","theme");
        Mark("新建项目和任务并保存夜间蓝色");
        await Shot("tasks");
        await Click("#sidebar [data-action=settings]");
        dialog="save";
        await Click("#dialog [data-action=export]");
        var backup=Path.Combine(user,"桌面导出.json");
        for(int i=0;i<105&&(!File.Exists(backup)||(int)Field("downloads")!=0);i++)await Task.Delay(80);
        Need(exportDialogs==1&&File.Exists(backup)&&File.ReadAllText(backup).Contains("隔离桌面任务"),"save file dialog or backup");
        dialog="none";Mark("原生另存为对话框导出真实 JSON");
        await Js("document.getElementById('dialog').close()");
        await Js("location.href='data:text/plain,test-only'");
        await Task.Delay(280);
        Need(((string)core.Source).StartsWith("http://127.0.0.1:"+port+"/"),"unexpected navigation");
        Mark("阻止工作台切换到非应用页面");
    }
    static async Task Cloud(){
        Need(win.Text.Contains("甲骨文"),"workspace title");
        await Expect("AgentClient.hub&&!!document.querySelector('meta[name=jiepai-hub]')&&!document.cookie.includes('__Host-jp-')","trusted login");
        await Until("!!document.querySelector('[data-hub-location]')","hosting status");
        Need(((ToolStripButton)Field("testButton")).Enabled,"test entry");
        Mark("独立 HTTPS 主控登录，项目概览和辅助设备入口可用");
        if(stage=="cloud"){
            await Expect("localStorage.getItem(STORAGE_KEY)===null","not an isolated WebView");
            await Shot("entry");
            await Click("#sidebar [data-action=new-project]");
            await Fill("#project-form [name=name]","本机联调 · 隔离样例");
            await Fill("#project-form [name=template]","empty");
            await Click("#project-form [type=submit]");
            await Until("!document.querySelector('#dialog').open&&currentProject().name==='本机联调 · 隔离样例'","cloud fixture");
            await Click("#navigation a[href='#tasks']");
            await Click("button[data-action=record][data-kind=tasks]:not([data-id])");
            await Until("!!document.querySelector('#record-form [name=title]')","new task form");
            await Fill("#record-form [name=title]","核对 Windows 内置程序");
            await Click("#record-form [type=submit]");
            await Until("currentProject().tasks.length===1&&!document.querySelector('#dialog').open","new task saved");
            await Click("#navigation a[href='#overview']");
            await Until("document.querySelector('[data-hub-location=personal]')&&JiepaiDesktop.getTestContext().error","unhosted");
            Mark("托管前仅在隔离浏览器保存，拒绝生成测试上下文");
            await Click("#content [data-action=hub-hosting]");
            await Click("#ag-coop [data-co=inspect]");
            await Click("#ag-coop[data-screen=hostInspect] [name=checked]");
            await Click("#ag-coop [type=submit]");
            await Until("!!document.querySelector('#ag-coop [data-co=abort]')","prepared",16000);
            await Click("#ag-coop [name=checked]");
            await Click("#ag-coop [type=submit]");
            await Until("!document.getElementById('dialog').open","active",18000);
            if(await Js("location.hash==='#agent'")=="true")await Click("[data-ag=back]");
            await Until("!!document.querySelector('[data-hub-location=active]')","hosted UI",15000);
            Mark("用真实界面核对并激活服务器主本");
        }
        await Until("JiepaiDesktop.getTestContext()?.tasks?.length===1&&currentProject().name==='本机联调 · 隔离样例'&&currentProject().tasks[0].title==='核对 Windows 内置程序'","cloud host",15000);
        if(stage=="cloud"){
            await Shot("hosted");
            dialog="winapp";
            ((ToolStripButton)Field("testButton")).PerformClick();
            for(int n=0;n<530;n++){
                await Task.Delay(95);
                if(failure!=null)throw failure;
                if(approvedDialogs==1&&!(bool)Field("testing")&&!(bool)Field("choosing"))break;
            }
            var status=(ToolStripLabel)Field("workspaceStatus");
            Need(approvedDialogs==1&&status.Text.Contains("6/6"),"native test "+status.Text);
            Mark("仅确认当前样例任务，反向连接完成 6 项 WinForms 测试");
        }
        await Click("#content [data-action=windows-history]");
        await Until("!!document.querySelector('#dialog .hs-history .hs-ok')","test receipt",14000);
        await Expect("document.querySelectorAll('.hs-history li').length===1&&document.querySelector('.hs-history').innerText.includes('核对 Windows 内置程序')","history");
        await Shot("receipt");
        await Js("document.getElementById('dialog').close()");
        Mark("核对服务器测试历史，仅一份结果，未改动任务");
        await Click("#navigation a[href='#agent']");
        await Until("!!document.querySelector('.ag-link-status')","agent on cloud");
        await Shot("agent");
        Mark("侧栏可以打开 Agent 协作");
    }
    static async Task Demo(){
        // This fixture is the unmodified, bundled training example and has no real grants.
        string path=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"support","app","docs","ZTransfer-示例.json");
        string fixture=json.Serialize(File.ReadAllText(path));
        await Js("localStorage.setItem(STORAGE_KEY,"+fixture+");true");
        core.Reload();
        await Task.Delay(880);
        await Until("currentProject().name.includes('ZTransfer')&&document.querySelector('.ag-link-status')?.textContent==='本机已连接'","example");
        await Click(".ag-task-list [data-ag=task][data-id=b]");
        await Click(".ag-details [data-ag=preview]");
        await Until("!!document.querySelector('#ag-dispatch [name=scenario]')","dispatch");
        await Fill("#ag-dispatch [name=scenario]","delay");
        await Click("#ag-dispatch [type=submit]");
        await Until("!document.querySelector('#dialog').open&&document.body.innerText.includes('执行中')","delayed work");
        Mark("演练入口已启动 30 秒模拟委派");
        PostMessage(win.Handle,0x10,IntPtr.Zero,IntPtr.Zero);
        for(int i=0;i<30&&win.Visible;i++)await Task.Delay(100);
        Need(!win.Visible&&!(bool)Field("closing")&&!(bool)Field("ended"),"busy app must survive");
        Mark("执行中关窗保留同一个服务和托盘入口");
        await Task.Delay(31000);
        win.GetType().GetMethod("ActivateExisting",Flags).Invoke(win,null);
        await Until("!!document.querySelector('[data-ag=progress]')","simulation finished",6500);
        Need(win.Visible,"show app after simulation");
        Mark("无主窗口时继续完成，恢复后等待人工验收");
        await Shot("busy");
    }
    static async void Run(){
        try{
            await Body();
            if(failure!=null)throw failure;
            passed=true;
            Mark("关闭桌面工作台");
            PostMessage(win.Handle,0x112,(IntPtr)0xF060,IntPtr.Zero);
            return;
        }catch(Exception err){
            failure=err;Mark("检查失败 "+err.Message);
        }
        try{
            if(core!=null)await Js("document.getElementById('dialog')?.close()");
            win.GetType().GetMethod("RequestExit",Flags).Invoke(win,new object[]{true,false});
        }catch{Application.ExitThread();}
    }
    static void Watch(object sender,EventArgs e){
        CheckModals();
        if(stage.StartsWith("cloud")&&win!=null&&!started&&(bool)Field("offline")){
            failure=new Exception("cloud offline "+((ToolStripLabel)Field("workspaceStatus")).Text);
            Application.ExitThread();return;
        }
        if(clock.ElapsedMilliseconds>(stage.StartsWith("cloud")?118000:75000)){
            if(failure==null)failure=new Exception("lab timed out");
            Application.ExitThread();return;
        }
        if(started)return;
        if(win==null){
            foreach(Form current in Application.OpenForms)if(current.GetType().Name=="DesktopWindow"){win=current;break;}
        }
        if(win==null||!(bool)Field("loaded"))return;
        started=true;Run();
    }
    [STAThread]
    static int Main(string[] args){
        stage=args[0];output=args[1];user=Environment.GetEnvironmentVariable("LOCALAPPDATA");
        Need(user.Contains(@"\桌面版开发\临时\")&&File.Exists(Path.Combine(user,"qa-scope")),"test profile missing");
        Need(stage=="create"||stage=="reopen"||stage=="busy"||stage=="cloud"||stage=="cloud-reopen","unknown step");
        var app=Assembly.LoadFrom(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"节拍.exe"));
        var entry=app.GetType("Jiepai.Program").GetMethod("Main",BindingFlags.Static|BindingFlags.NonPublic);
        tick=new System.Windows.Forms.Timer {Interval=85};
        tick.Tick+=Watch;
        Application.Idle+=(s,e)=>{if(!tick.Enabled)tick.Start();};
        int result=-1;
        try{
            result=(int)entry.Invoke(null,new object[]{stage.StartsWith("cloud")?new[]{"--cloud",args[2]}:stage=="busy"?new[]{"--demo"}:new string[0]});
        }catch(Exception e){failure=e.GetBaseException();}
        tick.Stop();tick.Dispose();
        var final=new {stage=stage,passed=passed&&failure==null&&result==0,events=events,elapsedMs=clock.ElapsedMilliseconds,
            result=result,error=failure==null?null:failure.Message,stack=failure==null?null:failure.StackTrace};
        File.WriteAllText(output,json.Serialize(final),new UTF8Encoding(false));
        return final.passed?0:1;
    }
}
