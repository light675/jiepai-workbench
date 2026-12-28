// QA only. The disposable HTTPS controller and login pipe are supplied by the
// test. No installed profile, application launch, DPAPI, SSH or external host.
using System;
using System.IO;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace Jiepai {
    internal static class ShellProbe {
        [STAThread] public static int Main(){
            string pin=Console.ReadLine(),cookie=Console.ReadLine(),nonce=Console.ReadLine();
            Application.EnableVisualStyles();
            var opt=new Options(new[]{"--cloud",Path.Combine(Program.Root,"profile")});
            int result=1;
            using(var app=new DesktopWindow(opt)){
                app.ShowInTaskbar=false;app.Location=new Point(-4500,-4500);
                app.Shown+=async(sender,e)=>{
                    try{
                        await app.Current.Probe(pin,cookie,nonce);
                        result=0;Console.WriteLine("LOCAL_UI_AND_PINNED_API_OK");
                    }catch(Exception err){Console.Error.WriteLine(err.GetType().Name+" "+err.Message);}
                    finally{app.StartClosing(null);}
                };
                Application.Run(app);
            }
            return result;
        }
    }
    internal sealed partial class WorkspacePane {
        internal async Task Probe(string pin,string cookie,string nonce){
            Visible=true;
            ReadCloudProfile();
            CloudSignal("VERIFY");
            CloudSignal("BOOT 2 "+nonce);
            CloudSignal("SESSION "+pin+" "+cookie);
            CloudSignal("READY "+Options.CloudOrigin+"/#overview");
            InitializeBrowser();
            for(int i=0;i<320&&!loaded&&!offline;i++)await Task.Delay(50);
            if(!loaded||offline)throw new Exception("Startup failed. "+statusText);
            var core=view.CoreWebView2;
            if(await core.ExecuteScriptAsync("AgentClient.hub && AgentClient.enabled && location.hash==='#overview' && "+
                "!document.cookie.includes('__Host-jp-') && document.querySelector('meta[name=jiepai-ui]').content==='desktop' && "+
                "getComputedStyle(document.body).margin==='0px'")!="true")throw new Exception("Local document failed.");
            await core.ExecuteScriptAsync("window.probe='pending';(async()=>{try{"+
                "const h=await AgentClient.request('/health');"+
                "const missing=await fetch('/not-in-package.js');"+
                "const loggedIn=await fetch('/hub/sessions',{cache:'no-store'});"+
                "ProjectAccess.identity(true);const {ticket}=await AgentClient.request('/stream-ticket',{workspace:true});"+
                "const ws=new WebSocket('wss://'+location.host+'/api/agent/stream');"+
                "ws.onopen=()=>ws.send(JSON.stringify({ticket,after:0}));"+
                "ws.onerror=()=>window.probe='ws-error';"+
                "ws.onmessage=({data})=>{ws.close();window.probe=h.hub&&h.ready&&missing.status===403&&loggedIn.ok&&"+
                "JSON.parse(data).type==='hosting-revisions'?'ready':'bad'};"+
                "}catch(e){window.probe=e.code||e.name}})()");
            for(int i=0;i<100;i++){
                string value=await core.ExecuteScriptAsync("window.probe");
                if(value=="\"ready\"")break;
                if(i==99||value!="\"pending\"")throw new Exception("API check failed "+value);
                await Task.Delay(60);
            }
            // Transport repair preserves the complete JS context and does not
            // render a new page or let any request through the disconnected tab.
            await core.ExecuteScriptAsync("window.linkProbe=document.createElement('textarea');"+
                "linkProbe.value='unsent';document.body.append(linkProbe)");
            CloudSignal("LINK WAIT");
            if(ready||!loaded||!linkDown||offline)throw new Exception("No repair gate.");
            await core.ExecuteScriptAsync("window.writeTest=0;fetch('/api/agent/never-send',{method:'POST'})"+
                ".then(r=>window.writeTest=r.status)");
            for(int n=0;n<50&&await core.ExecuteScriptAsync("window.writeTest")=="0";n++)await Task.Delay(20);
            if(await core.ExecuteScriptAsync("window.writeTest")!="403")throw new Exception("Offline write escaped.");
            CloudSignal("LINK OK");
            for(int n=0;n<90&&linkDown;n++)await Task.Delay(50);
            if(!ready||offline||!loaded||linkDown||core!=view.CoreWebView2||
               await core.ExecuteScriptAsync("linkProbe.isConnected && linkProbe.value==='unsent'")!="true")
                throw new Exception("Lost document on link recovery.");
            await core.ExecuteScriptAsync("window.linkReady=false;AgentClient.request('/health').then(h=>window.linkReady=h.ready)");
            for(int n=0;n<50&&await core.ExecuteScriptAsync("window.linkReady")!="true";n++)await Task.Delay(30);
            if(await core.ExecuteScriptAsync("window.linkReady")!="true")throw new Exception("Session was not preserved.");
            // A bad desktop asset must fail closed, even after a successful load.
            string app=Path.Combine(Program.Bin,"app");
            File.AppendAllText(Path.Combine(app,"dist","data.js")," ");
            try{DesktopPage.Load(app);}catch(InvalidDataException){return;}
            throw new Exception("Modified asset accepted.");
        }
    }
}
