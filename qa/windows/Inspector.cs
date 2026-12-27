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
using System.Net.NetworkInformation;
using System.Web.Script.Serialization;

class DesktopProof {
    const BindingFlags Flags=BindingFlags.Instance|BindingFlags.NonPublic|BindingFlags.Public;
    static Form win;
    static dynamic core;
    static bool workspace,allowCloud;
    static long localShownAt,cloudWarmMs;
    static long lastAudit;
    static IntPtr initialWindow;
    static int initialPid;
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
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
    delegate bool EnumCallback(IntPtr h,IntPtr d);
    static string Text(IntPtr h,bool cls=false){
        var b=new StringBuilder(768);
        if(cls)GetClassName(h,b,b.Capacity);else GetWindowText(h,b,b.Capacity);
        return b.ToString();
    }
    static void CheckModals(){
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
                    if(failure==null)failure=new Exception("Unexpected desktop prompt");
                    PostMessage(h,0x10,IntPtr.Zero,IntPtr.Zero);
                }
            }
            return true;
        },IntPtr.Zero);
    }
    static void Need(bool ok,string operation){
        if(!ok)throw new Exception(operation);
    }
    static string Diagnostic(Exception error){
        if(error==null)return null;
        // File, WebView and connection errors may carry a profile path or
        // authentication material. Only our fixed test assertions carry text.
        if(!workspace||error.GetType()==typeof(Exception))return error.Message;
        return error.GetType().Name;
    }
    static object Field(object owner,string key){
        Need(owner!=null,"Missing owner for "+key);
        var field=owner.GetType().GetField(key,Flags);
        Need(field!=null,"Missing desktop field "+key);
        return field.GetValue(owner);
    }
    static object Field(string key){
        switch(key){
            case "current":case "local":case "cloud":case "requesting":case "closing":case "ended":
                return Field(win,key);
            default:return Field(Field(win,"current"),key);
        }
    }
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
    // WebView2's in-process CDP transport does not open a listening socket or
    // enable DevTools, script messages or host objects. The browser itself must
    // create the trusted link activation seen by the host's navigation guard.
    static async Task Mouse(string selector){
        string q="document.querySelector("+json.Serialize(selector)+")";
        if((selector=="#workspace-switch"||selector.StartsWith("#navigation "))&&
            await Js("!!(document.querySelector('.menu-toggle')?.getClientRects().length&&!document.querySelector('#sidebar')?.classList.contains('is-open'))")=="true")
            await Mouse(".menu-toggle");
        await Until(q+"&&"+q+".getClientRects().length&&!"+q+".disabled&&!"+q+".inert","visible "+selector);
        await Js(q+".scrollIntoView({block:'nearest',inline:'nearest'})");
        await Task.Delay(90);
        var point=json.Deserialize<Dictionary<string,double>>(await Js(
            "(()=>{const el="+q+",b=el.getBoundingClientRect(),x=b.left+b.width/2,y=b.top+b.height/2;"+
            "if(!el.contains(document.elementFromPoint(x,y)))return null;"+
            "window.__jpInspectorGesture=false;el.addEventListener('click',e=>{window.__jpInspectorGesture=e.isTrusted&&navigator.userActivation.isActive},{capture:true,once:true});"+
            "return {x,y}})()"));
        Need(point!=null,"obscured "+selector);
        // Retry replaces the original WebView. Witness its trusted navigation
        // on the old core before disposal, not by evaluating a new document.
        TaskCompletionSource<bool> retry=null;
        if(workspace&&selector=="#workspace-menu [data-workspace=retry]"){
            retry=new TaskCompletionSource<bool>();
            object old=core;
            var nav=old.GetType().GetEvent("NavigationStarting");
            Action<object,object> observe=(sender,args)=>{
                dynamic e=args;
                if(e.Uri=="https://127.0.0.1:17646/?jp-workspace=retry")
                    retry.TrySetResult(e.IsUserInitiated&&!e.IsRedirected);
            };
            nav.AddEventHandler(old,Delegate.CreateDelegate(nav.EventHandlerType,observe.Target,observe.Method));
        }
        foreach(var type in new[]{"mouseMoved","mousePressed","mouseReleased"}){
            string message=json.Serialize(new {type=type,x=point["x"],y=point["y"],button=type=="mouseMoved"?"none":"left",
                buttons=type=="mousePressed"?1:0,clickCount=type=="mouseMoved"?0:1});
            if(workspace&&type=="mouseReleased"&&selector.StartsWith("#workspace-menu [data-workspace="))
                Mark("选择工作区 "+selector.Substring(selector.IndexOf('=')+1).TrimEnd(']'));
            Task done=core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",message);
            await done;
        }
        if(retry!=null){
            await Task.WhenAny(retry.Task,Task.Delay(3000));
            Need(retry.Task.IsCompleted&&retry.Task.Result,"untrusted retry navigation");
            return;
        }
        await Expect("window.__jpInspectorGesture===true","untrusted gesture "+selector);
        await Js("delete window.__jpInspectorGesture");
    }
    static bool Listening(int port){
        foreach(var ep in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners())if(ep.Port==port)return true;
        return false;
    }
    static void AuditWindow(){
        Need(win!=null&&win.IsHandleCreated&&!win.IsDisposed&&win.Handle==initialWindow,"window handle changed");
        int pid;
        Need(GetWindowThreadProcessId(initialWindow,out pid)!=0&&pid==initialPid,"desktop pid changed");
        int windows=0;
        foreach(Form form in Application.OpenForms)if(form.GetType().Name=="DesktopWindow")windows++;
        Need(windows==1,"unexpected DesktopWindow count");
        // Ignore Windows WebView2 and Node subprocesses, and other installations.
        string root=AppDomain.CurrentDomain.BaseDirectory;
        int count=0;
        foreach(string name in new[]{"Lab","节拍"})foreach(var process in Process.GetProcessesByName(name)){
            using(process){
                string image;
                try{image=process.MainModule.FileName;}catch(System.ComponentModel.Win32Exception){continue;}
                catch(InvalidOperationException){continue;}
                if(String.Equals(image,Path.Combine(root,name+".exe"),StringComparison.OrdinalIgnoreCase))count++;
            }
        }
        Need(count==1,"extra packaged desktop process");
        if(!allowCloud){
            object cloud=Field("cloud");
            Need(Object.ReferenceEquals(Field("current"),Field("local"))&&((Control)Field("local")).Visible,
                "background connection replaced local workspace");
            Need(cloud==null||!((Control)cloud).Visible,"cloud visible before a menu gesture");
        }
    }
    static void UsePane(bool cloud){
        object current=Field("current");
        Need(current is Panel&&current.GetType().Name=="WorkspacePane"&&((Panel)current).Visible,"active workspace panel");
        Need(Object.ReferenceEquals(current,Field(cloud?"cloud":"local"))&&(bool)Field(Field("opt"),"Cloud")==cloud,
            "wrong active workspace");
        dynamic browser=Field("view");core=browser.CoreWebView2;
        string folder=Path.GetFullPath((string)core.Environment.UserDataFolder);
        Need(folder.StartsWith(Path.GetFullPath(user).TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase),"profile is not isolated");
        Need(!core.Settings.IsWebMessageEnabled&&!core.Settings.AreHostObjectsAllowed&&!core.Settings.AreDevToolsEnabled,"host bridge must be disabled");
        string prefix=cloud?"https://127.0.0.1:17646/":"http://127.0.0.1:17644/";
        Need(((string)core.Source).StartsWith(prefix,StringComparison.Ordinal),"unexpected pane origin");
    }
    static async Task MenuItem(string item){
        await Mouse("#workspace-switch");
        await Until("!document.querySelector('#workspace-menu').hidden&&document.querySelector('#workspace-switch').getAttribute('aria-expanded')==='true'","workspace menu");
        if(workspace&&!allowCloud&&item=="cloud"){AuditWindow();allowCloud=true;}
        await Mouse("#workspace-menu [data-workspace="+item+"]");
    }
    static async Task SwitchTo(bool cloud,bool first){
        object prior=Field("current");
        await MenuItem(cloud?"cloud":"local");
        long until=clock.ElapsedMilliseconds+(first?55000:9000);
        while(clock.ElapsedMilliseconds<until){
            if(failure!=null)throw failure;
            object target=Field(cloud?"cloud":"local");
            if(target!=null){
                Need(!(bool)Field(target,"offline"),"workspace service offline");
                if(Object.ReferenceEquals(target,Field("current"))&&(bool)Field(target,"loaded")&&((Control)target).Visible){
                    UsePane(cloud);
                    await Until("document.querySelector('#workspace-switch')?.dataset.cloud==='"+(cloud?"true":"false")+"'","menu workspace label");
                    Need(!((Control)prior).Visible,"previous pane still visible");
                    Need(Listening(17644)&&Listening(17646),"workspace services not both running");
                    Mark(cloud?"甲骨文界面可用":"本机界面可用");
                    AuditWindow();return;
                }
            }
            await Task.Delay(80);
        }
        throw new Exception("timeout switching workspace");
    }
    static async Task<object> WaitForPreconnect(bool startedOnly){
        long deadline=clock.ElapsedMilliseconds+35000;
        while(clock.ElapsedMilliseconds<deadline){
            if(failure!=null)throw failure;
            object pane=Field("cloud");
            if(pane!=null&&(bool)Field(pane,"started")){
                Need(!(bool)Field(pane,"offline"),"background cloud offline");
                if(startedOnly||((bool)Field(pane,"ready")&&(bool)Field(pane,"loaded"))){
                    AuditWindow();
                    return pane;
                }
            }
            await Task.Delay(50);
        }
        throw new Exception("timeout waiting for background cloud");
    }
    static async Task Workspace(){
        UsePane(false);AuditWindow();
        await Until("document.querySelector('#workspace-switch')?.dataset.cloud==='false'&&activeRole()==='general'","local general entry");
        await Expect("!AgentClient.hub&&!document.querySelector('#workspaceBar')&&document.querySelector('#workspace-menu').hidden","unexpected local interface");
        Need(win.GetType().GetField("workspaceBar",Flags)==null&&Field("current").GetType().GetField("workspaceBar",Flags)==null,"old native toolbar");
        Mark("本机通用项目概览，甲骨文未占用前台");
        if(stage=="workspace-offline"){
            await Until("document.querySelector('#workspace-menu').dataset.remote==='offline'","missing profile state");
            Need(!Listening(17646)&&Listening(17644),"unexpected tunnel");
            await Mouse("#navigation a[href='#tasks']");
            await Until("location.hash==='#tasks'&&view==='tasks'&&!AgentClient.hub","local usable offline");
            AuditWindow();
            Mark("连接配置不可用时本机任务页仍可操作，无弹窗或隧道");
            return;
        }
        if(stage=="workspace-early"){
            object pending=await WaitForPreconnect(true);
            object pipe=Field(pending,"control");
            Need(pipe!=null&&!(bool)Field(pending,"activated"),"background connection already activated");
            await SwitchTo(true,true);
            Need(Object.ReferenceEquals(pending,Field("cloud"))&&Object.ReferenceEquals(pipe,Field("control"))&&
                (bool)Field("activated"),"early switch started a second service");
            await Expect("AgentClient.hub&&location.hash==='#overview'","early switch failed");
            Mark("预连接期间点击，复用同一进程管道并激活一次");
            return;
        }
        const string preference="JSON.parse(localStorage.getItem(APPEARANCE_KEY))?.mode==='dark'&&document.documentElement.dataset.accent==='blue'";
        if(stage=="workspace-reopen"){
            await Expect(preference,"local appearance not saved across restart");
            await WaitForPreconnect(true);
            Mark("重启默认本机概览，保留外观，后台连接启动后直接退出");
            return;
        }
        Need(Listening(17644),"missing local service");
        object localView=Field("view");
        string localProfile=(string)core.Environment.UserDataFolder;
        // A preference in the disposable local profile is the only saved change.
        await Js("setAppearance({mode:'dark',accent:'blue'})");
        await Until(preference,"local preference");
        await Mouse("#navigation a[href='#tasks']");
        await Until("location.hash==='#tasks'&&view==='tasks'","local task view");
        string localStamp=await Js("performance.timeOrigin");
        Need(!String.IsNullOrEmpty(localStamp)&&localStamp!="null","local page identity");
        Mark("隔离本机保存外观并进入任务页，未新增项目或任务");
        object warmed=await WaitForPreconnect(false);
        object warmedView=Field(warmed,"view"),warmedPipe=Field(warmed,"control");
        Need(!(bool)Field(warmed,"activated"),"warm-up must not activate auxiliary work");
        Need(warmedView!=null&&warmedPipe!=null&&Listening(17646),"background connection missing");
        await Until("document.querySelector('#workspace-menu')?.dataset.remote==='ready'","remote ready indicator");
        cloudWarmMs=clock.ElapsedMilliseconds-localShownAt;
        Mark("甲骨文后台预连接就绪");
        await Expect("document.querySelector('#workspace-menu').dataset.state==='ready'&&location.hash==='#tasks'&&!AgentClient.hub","local pane interrupted");
        dynamic warmedCore=((dynamic)warmedView).CoreWebView2;
        string warmedStamp=await warmedCore.ExecuteScriptAsync("performance.timeOrigin");
        await SwitchTo(true,true);
        await Until("AgentClient.hub&&document.querySelector('meta[name=jiepai-hub]')?.content==='authenticated'&&location.hash==='#overview'","authenticated cloud overview",12000);
        await Expect("!document.cookie.includes('__Host-jp-')","session cookie visible to script");
        object cloudView=Field("view");
        string cloudStamp=await Js("performance.timeOrigin");
        Need(Object.ReferenceEquals(warmed,Field("current"))&&Object.ReferenceEquals(cloudView,warmedView)&&
            Object.ReferenceEquals(warmedPipe,Field("control"))&&warmedStamp==cloudStamp,"preconnected session replaced");
        Mark("首次切换复用后台会话、浏览器及已加载页面");
        Need((bool)Field("activated"),"explicit switch did not activate cloud");
        Need(!String.IsNullOrEmpty(cloudStamp)&&cloudStamp!="null"&&!Object.ReferenceEquals(localView,cloudView)&&
             !String.Equals((string)core.Environment.UserDataFolder,localProfile,StringComparison.OrdinalIgnoreCase),"workspace profiles not isolated");
        Mark("真实菜单切入已登录甲骨文，两个浏览器目录独立，未触发云端写入或测试");
        for(int i=0;i<2;i++){
            await SwitchTo(false,false);
            Need(Object.ReferenceEquals(localView,Field("view"))&&await Js("performance.timeOrigin")==localStamp,"local pane reloaded");
            await Expect("location.hash==='#tasks'&&view==='tasks'&&activeRole()==='general'&&"+preference,"local state lost");
            if(i==1)break;
            Mark("回到原本机任务页，已保存偏好与页面状态保持");
            await SwitchTo(true,false);
            Need(Object.ReferenceEquals(cloudView,Field("view"))&&await Js("performance.timeOrigin")==cloudStamp,"cloud pane reloaded");
            await Expect("AgentClient.hub&&location.hash==='#overview'","cloud session lost");
            Mark("再次进入甲骨文复用同一已登录页面");
        }
        AuditWindow();
        Mark("两次往返期间保持原进程、唯一桌面窗体和窗口句柄");
        await SwitchTo(true,false);
        // Close only the disposable client's input pipe. The real server stays up.
        ((StreamWriter)Field("control")).Dispose();
        await Until("document.querySelector('#workspace-menu').dataset.state==='offline'","offline menu",15000);
        Need(!Listening(17646)&&(bool)Field("offline"),"client connection still open");
        core.Reload();
        await Task.Delay(650);
        await Expect("document.querySelector('#workspace-menu')?.dataset.state==='offline'","offline reload lost menu");
        await MenuItem("local");
        for(int i=0;i<80&&!Object.ReferenceEquals(Field("current"),Field("local"));i++)await Task.Delay(75);
        UsePane(false);AuditWindow();
        Need(Object.ReferenceEquals(localView,Field("view"))&&await Js("performance.timeOrigin")==localStamp,"local pane lost on disconnect");
        await Expect("location.hash==='#tasks'&&view==='tasks'&&"+preference,"offline return lost local state");
        Mark("仅断开隔离客户端，断线刷新仍可从菜单返回本机原页面");
        await MenuItem("cloud");
        for(int i=0;i<80&&!Object.ReferenceEquals(Field("current"),Field("cloud"));i++)await Task.Delay(75);
        UsePane(true);AuditWindow();
        await MenuItem("retry");
        for(int i=0;i<450;i++){
            if(!(bool)Field("offline")&&(bool)Field("loaded")&&!Object.ReferenceEquals(cloudView,Field("view")))break;
            await Task.Delay(100);
        }
        Need(!(bool)Field("offline")&&(bool)Field("loaded")&&!Object.ReferenceEquals(cloudView,Field("view")),"cloud retry failed");
        UsePane(true);AuditWindow();
        await Until("AgentClient.hub&&document.querySelector('meta[name=jiepai-hub]')?.content==='authenticated'","cloud retry not authenticated");
        await SwitchTo(false,false);
        Mark("用同一窗体菜单重连甲骨文并再次返回本机");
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
        if(!cloud&&!demo)await Expect("activeRole()==='general'","local default general view");
        if(stage=="create")await Shot("overview");
        localShownAt=clock.ElapsedMilliseconds;
        Mark("启动直接显示项目概览");
        if(workspace){await Workspace();return;}
        if(cloud){await Cloud();return;}
        await Click("#navigation a[href='#agent']");
        await Until("document.querySelector('.ag-link-status')?.textContent==='"+(demo?"本机已连接":"本机执行关闭")+"'","ready");
        Mark("真实桌面版 WebView2 就绪 "+core.Environment.BrowserVersionString);
        if(stage=="reopen"){
            // A 10.5 launch can show General temporarily without changing the saved selection.
            await Expect("(()=>{const w=JSON.parse(localStorage.getItem(STORAGE_KEY)),p=w.projects.find(x=>x.id===w.selected);"+
                "return p.name==='桌面重开验收'&&p.role==='student'&&p.tasks.length===1&&p.tasks[0].title==='隔离桌面任务'})()","persistence");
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
        await Click(".ag-chat [data-ag=tasks]");
        await Click("[data-ag=sample]");
        await Until("document.querySelectorAll('.ag-task-list .ag-task').length===6","sample tasks");
        await Click("[data-ag=layout][data-id=org]");
        await Until("document.querySelectorAll('.ag-node').length===7&&document.querySelectorAll('.studio-wires path').length===6","organization");
        await Click("[data-ag=sample]");
        await Click("[data-ag=back]");
        await Until("location.hash==='#overview'","personal");
        Mark("工作台、样例任务、团队运行图与返回个人项目");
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
        await Until("document.querySelector('#workspace-menu [data-workspace=windows]')&&!document.querySelector('#workspaceBar')","test menu entry");
        Mark("独立 HTTPS 主控登录，项目概览和辅助设备入口可用");
        if(stage=="cloud"){
            await Expect("localStorage.getItem(STORAGE_KEY)===null","not an isolated WebView");
            await Shot("entry");
            await Click("#sidebar [data-action=new-project]");
            await Fill("#project-form [name=name]","本机联调 · 隔离样例");
            await Expect("document.querySelector('#project-form [name=saveLocation]').value==='server'&&!!JiepaiDesktop.getTestContext().error","sample has no active host");
            Mark("核实样例未激活，测试上下文不可用。保存位置默认为甲骨文");
            await Fill("#project-form [name=template]","empty");
            await Click("#project-form [type=submit]");
            await Until("!document.querySelector('#dialog').open&&currentProject().name==='本机联调 · 隔离样例'","cloud fixture",24000);
            await Click("#navigation a[href='#tasks']");
            await Click("button[data-action=record][data-kind=tasks]:not([data-id])");
            await Until("!!document.querySelector('#record-form [name=title]')","new task form");
            await Fill("#record-form [name=title]","核对 Windows 内置程序");
            await Click("#record-form [type=submit]");
            await Until("currentProject().tasks.length===1&&!document.querySelector('#dialog').open","new task saved",16000);
            await Click("#navigation a[href='#overview']");
            Mark("隔离样例和关联任务已保存。核对服务器最新修订");
            await Until("!!document.querySelector('[data-hub-location=active]')","hosted UI",15000);
            Mark("用真实界面核对并激活服务器主本");
        }
        await Until("JiepaiDesktop.getTestContext()?.tasks?.length===1&&currentProject().name==='本机联调 · 隔离样例'&&currentProject().tasks[0].title==='核对 Windows 内置程序'","cloud host",15000);
        if(stage=="cloud"){
            await Shot("hosted");
            await Click("#content [data-action=windows-history]");
            await Until("!!document.querySelector('[name=smokeTask]')","manual smoke request");
            await Click("#dialog .hs-results .ps-version button");
            await Until("!document.querySelector('dialog[open]')","sample queued");
            await MenuItem("windows");
            await Until("document.querySelector('[data-workspace=windows]').getAttribute('aria-checked')==='true'","Windows enabled");
            for(int n=0;n<530;n++){
                await Task.Delay(95);
                if(failure!=null)throw failure;
                if(((string)Field("statusText")).Contains("6/6"))break;
            }
            var status=(string)Field("statusText");
            Need(status!=null&&status.Contains("6/6"),"native test did not pass "+(status??"no status"));
            await MenuItem("windows");
            await Until("document.querySelector('[data-workspace=windows]').getAttribute('aria-checked')==='false'","Windows disabled");
            Mark("仅确认当前样例任务，反向连接完成 6 项 WinForms 测试");
        }
        await Click("#content [data-action=windows-history]");
        await Until("!!document.querySelector('#dialog .hs-history .hs-ok')","test receipt",14000);
        await Expect("document.querySelectorAll('.hs-history li').length===1&&document.querySelector('.hs-history').innerText.includes('核对 Windows 内置程序')","history");
        await Shot("receipt");
        await Js("document.getElementById('dialog').close()");
        Mark("核对服务器测试历史，仅一份结果，未改动任务");
        await Click("#navigation a[href='#agent']");
        await Until("document.querySelector('.ag-link-status')?.textContent==='主控已连接'&&!!document.querySelector('[data-ag=team]')","agent on cloud",24000);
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
        await Click(".ag-chat [data-ag=tasks]");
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
            failure=err;Mark("检查失败 "+Diagnostic(err));
        }
        try{
            if(core!=null)await Js("document.getElementById('dialog')?.close()");
            win.GetType().GetMethod("RequestExit",Flags).Invoke(win,new object[]{true,false});
        }catch{Application.ExitThread();}
    }
    static void Watch(object sender,EventArgs e){
        CheckModals();
        if(stage.StartsWith("cloud")&&win!=null&&!started&&Field("current")!=null&&(bool)Field("offline")){
            failure=new Exception("cloud offline");
            Application.ExitThread();return;
        }
        if(clock.ElapsedMilliseconds>(stage.StartsWith("cloud")||workspace?118000:75000)){
            if(failure==null)failure=new Exception("lab timed out");
            Application.ExitThread();return;
        }
        if(started){
            if(workspace&&!passed&&failure==null&&clock.ElapsedMilliseconds-lastAudit>350){
                lastAudit=clock.ElapsedMilliseconds;
                try{AuditWindow();}catch(Exception e1){failure=e1;}
            }
            return;
        }
        if(win==null){
            foreach(Form current in Application.OpenForms)if(current.GetType().Name=="DesktopWindow"){win=current;break;}
        }
        if(win==null||!win.Visible||!win.IsHandleCreated||Field("current")==null||!(bool)Field("loaded"))return;
        initialWindow=win.Handle;
        using(var app=Process.GetCurrentProcess())initialPid=app.Id;
        started=true;Run();
    }
    [STAThread]
    static int Main(string[] args){
        stage=args[0];output=args[1];user=Environment.GetEnvironmentVariable("LOCALAPPDATA");
        workspace=stage=="workspace"||stage=="workspace-reopen"||stage=="workspace-offline"||stage=="workspace-early";
        Need((user.Contains(@"\桌面版开发\临时\")||user.Contains(@"\节拍工程\验收临时105\"))&&File.Exists(Path.Combine(user,"qa-scope")),"test profile missing");
        Need(workspace||stage=="create"||stage=="reopen"||stage=="busy"||stage=="cloud"||stage=="cloud-reopen","unknown step");
        var app=Assembly.LoadFrom(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"节拍.exe"));
        var entry=app.GetType("Jiepai.Program").GetMethod("Main",BindingFlags.Static|BindingFlags.NonPublic);
        tick=new System.Windows.Forms.Timer {Interval=85};
        tick.Tick+=Watch;
        Application.Idle+=(s,e)=>{if(!tick.Enabled)tick.Start();};
        int result=-1;
        try{
            result=(int)entry.Invoke(null,new object[]{workspace?new[]{"--profile",args[2]}:
                stage.StartsWith("cloud")?new[]{"--cloud",args[2]}:stage=="busy"?new[]{"--demo"}:new string[0]});
        }catch(Exception e){failure=e.GetBaseException();}
        tick.Stop();tick.Dispose();
        var final=new {stage=stage,passed=passed&&failure==null&&result==0,events=events,elapsedMs=clock.ElapsedMilliseconds,
            localOverviewMs=workspace?localShownAt:0,backgroundReadyAfterLocalMs=cloudWarmMs,
            result=result,error=Diagnostic(failure),stack=workspace||failure==null?null:failure.StackTrace};
        File.WriteAllText(output,json.Serialize(final),new UTF8Encoding(false));
        return final.passed?0:1;
    }
}
