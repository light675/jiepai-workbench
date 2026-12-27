// QA only. Link the real workspace navigation and draft relay with two views in one form.
// Source pages come from qa/lab and qa/hub over loopback. No installed user profile.
using System;
using System.IO;
using System.Windows.Forms;
using System.Threading.Tasks;
using System.Security.Cryptography;
using System.Drawing;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Jiepai {
    internal static class Program {
        internal static string Home=AppDomain.CurrentDomain.BaseDirectory;
        [STAThread] static int Main(){
            string a=Console.ReadLine(),b=Console.ReadLine(),pin=Console.ReadLine(),cookie=Console.ReadLine();
            Application.EnableVisualStyles();
            int status=1;
            using(var form=new DesktopWindow(a,b)){
                form.Shown+=async(o,e)=>{
                    try{
                        var handle=form.Handle;
                        await form.local.Open(null,null);
                        form.Display(form.cloud);await form.cloud.Open(pin,cookie);
                        form.Display(form.local);
                        await form.local.CheckSwitch();
                        await form.cloud.CheckSwitch();
                        if(form.Handle!=handle||Application.OpenForms.Count!=1)throw new Exception("new form");
                        Console.WriteLine("WORKSPACE_BOTH_WAYS_OK");
                        await form.local.Check();
                        await form.cloud.Check();
                        if(form.Handle!=handle||form.current!=form.local||Application.OpenForms.Count!=1)throw new Exception("lost pane");
                        Console.WriteLine("BOTH_RECEIPTS_OK");
                        status=0;
                    }catch(Exception ex){Console.Error.WriteLine(ex.GetType().Name+" "+ex.Message);}
                    finally{form.Close();}
                };
                Application.Run(form);
            }
            return status;
        }
    }
    internal sealed class Options {
        public string Profile=Path.Combine(Program.Home,"isolated");
        public string Origin;
        public bool Cloud;
    }
    internal sealed partial class DesktopWindow:Form {
        internal WorkspacePane current,local,cloud;
        internal bool delivering,deliveryStarted;
        internal bool closing=false,ended=false,requesting=false;
        internal DesktopWindow(string a,string b){
            ClientSize=new Size(1280,900);ShowInTaskbar=false;
            StartPosition=FormStartPosition.Manual;Location=new Point(-3000,-3000);
            local=new WorkspacePane(this,a,false);cloud=new WorkspacePane(this,b,true);
            local.other=cloud;cloud.other=local;
            Controls.Add(local);Controls.Add(cloud);Display(local);
        }
        internal void Display(WorkspacePane target){
            current=target;local.Visible=target==local;cloud.Visible=target==cloud;
            target.BringToFront();target.Focus();
        }
        internal WorkspacePane GetWorkspace(bool remote){return remote?cloud:local;}
        internal void ChangeWorkspace(WorkspacePane source,bool remote){
            if(current!=source||deliveryStarted)throw new Exception("unexpected source");
            Display(GetWorkspace(remote));
        }
        protected override bool ShowWithoutActivation {get{return true;}}
    }
    internal sealed partial class WorkspacePane:Panel {
        internal readonly Options opt=new Options();
        readonly string origin;
        readonly DesktopWindow host;
        readonly WebView2 view=new WebView2{Dock=DockStyle.Fill};
        internal WorkspacePane other;
        bool closing=false,ended=false,choosing=false,testing=false,requesting=false,ready=true;
        internal bool loaded,offline=false,stopped=false,reconnecting=false;
        bool selected{get{return host.current==this;}}
        int serviceEpoch=1;
        void CancelTest(){throw new Exception("unexpected command");}
        void SelectTest(){throw new Exception("unexpected command");}
        void RetryCloud(){throw new Exception("unexpected command");}
        internal WorkspacePane(DesktopWindow form,string source,bool cloud){
            origin=source;host=form;
            Uri u=new Uri(origin);
            if(u.Scheme!=(cloud?"https":"http")||u.Host!="127.0.0.1"||u.GetLeftPart(UriPartial.Authority)!=source)
                throw new InvalidDataException();
            opt.Cloud=cloud;opt.Origin=source;
            Dock=DockStyle.Fill;
            Controls.Add(view);
        }
        bool SafePage(string uri){return uri.Split('#')[0]==origin+"/";}
        bool Alive(WebView2 current){return current==view&&!view.IsDisposed;}
        void Queue(Action a){BeginInvoke(a);}
        Task<string> Js(string code){return view.CoreWebView2.ExecuteScriptAsync(code);}
        async Task Wait(string js,string label){
            for(int i=0;i<160;i++){if(await Js(js)=="true")return;await Task.Delay(75);}
            throw new InvalidOperationException(label);
        }
        internal async Task Open(string pin,string ticket){
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Program.Home,opt.Cloud?"hub":"local"));
            await view.EnsureCoreWebView2Async(env);
            var web=view.CoreWebView2;
            web.Settings.AreDevToolsEnabled=false;
            web.Settings.AreHostObjectsAllowed=false;
            web.Settings.IsWebMessageEnabled=false;
            web.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
            web.WebResourceRequested+=(s,e)=>{
                if(!e.Request.Uri.StartsWith(origin+"/",StringComparison.Ordinal))
                    e.Response=env.CreateWebResourceResponse(null,403,"Forbidden","");
            };
            if(opt.Cloud){
                web.ServerCertificateErrorDetected+=(s,e)=>{
                    e.Action=CoreWebView2ServerCertificateErrorAction.Cancel;
                    if(!e.RequestUri.StartsWith(origin+"/",StringComparison.Ordinal))return;
                    using(var c=e.ServerCertificate.ToX509Certificate2())
                    using(var sha=SHA256.Create()){
                        if(BitConverter.ToString(sha.ComputeHash(c.RawData)).Replace("-","")==pin)
                            e.Action=CoreWebView2ServerCertificateErrorAction.AlwaysAllow;
                    }
                };
                string[] kv=ticket.Split(new[]{'='},2);
                var cm=web.CookieManager;
                var ck=cm.CreateCookie(kv[0],kv[1],"127.0.0.1","/");
                ck.IsSecure=true;ck.IsHttpOnly=true;cm.AddOrUpdateCookie(ck);
            }
            web.NavigationStarting+=(s,e)=>{
                if(SafePage(e.Uri))return;
                e.Cancel=true;
                if(e.IsUserInitiated&&!e.IsRedirected)WorkspaceNavigation(web,serviceEpoch,e.Uri);
            };
            web.NewWindowRequested+=(s,e)=>ProjectWindow(web,serviceEpoch,e);
            web.Navigate(origin+"/");
            await Wait("!!(window.JiepaiPeer && window.JiepaiPeer.enable() && document.querySelector('#sidebar [data-action=new-project]'))","peer ready");
            if(opt.Cloud)await Wait("!!document.querySelector('[data-hub-location=example]')","hub ready");
            if(await Js("window.JiepaiWorkspace.enable("+(opt.Cloud?"true":"false")+")")!="true")throw new Exception("workspace menu");
            loaded=true;
        }
        async Task PressControl(string selector){
            var web=view.CoreWebView2;
            string coords=await Js("(()=>{const r=document.querySelector('"+selector+"').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
            var pair=coords.Trim('[',']').Split(',');
            foreach(var kind in new[]{"mousePressed","mouseReleased"}){
                await web.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent","{\"type\":\""+kind+"\",\"x\":"+pair[0]+",\"y\":"+pair[1]+",\"button\":\"left\",\"clickCount\":1}");
            }
        }
        internal async Task CheckSwitch(){
            if(!selected)throw new Exception("wrong start");
            var key=opt.Cloud?"local":"cloud";
            await Wait("!!document.querySelector('#workspace-switch')","switch missing");
            await Js("window.workspaceStamp=42");
            await PressControl("#workspace-switch");
            await Wait("!document.querySelector('#workspace-menu').hidden","menu not shown");
            await PressControl("#workspace-menu [data-workspace="+key+"]");
            for(int n=0;n<60&&selected;n++)await Task.Delay(50);
            if(selected||host.current!=other||!other.Visible)throw new Exception("workspace click "+key);
            if(await Js("window.workspaceStamp")!="42")throw new Exception("document reloaded");
            if(await Js("location.search!==''")!="false")throw new Exception("navigation");
        }
        internal async Task Check(){

            var name=opt.Cloud?"独立本机样例":"隔离服务器样例";
            var count=await Js("state.projects.length");
            var prior=await other.Js("state.projects.length");
            if(await Js("(()=>{document.querySelector('#sidebar [data-action=new-project]').click();"+
                "const f=document.querySelector('#project-form'),d=f.elements.saveLocation;"+
                "if(!d.hasAttribute('data-paired')||d.value!=='"+(opt.Cloud?"server":"local")+"')return false;"+
                "d.value='"+(opt.Cloud?"local":"server")+"';f.elements.name.value='"+name+"';f.elements.template.value='starter';"+
                "f.querySelector('[type=submit]').scrollIntoView();return true;})()")!="true")throw new InvalidOperationException("defaults");
            await Task.Delay(360);
            await PressControl("#project-form [type=submit]");
            await Wait("!document.querySelector('dialog[open]')","source receipt");
            if(host.delivering||host.current!=other||await Js("state.projects.length")!=count)throw new InvalidOperationException("source changed");
            await other.Wait("state.projects.length==="+prior+"+1 && currentProject().name==='"+name+"' && currentProject().tasks.length>0"+
                (opt.Cloud?"":" && !!AgentHosting.here(state.selected)?.id"),"destination");
            if(Application.OpenForms.Count!=1)throw new InvalidOperationException("extra window");
            Console.WriteLine(opt.Cloud?"CLOUD_TO_LOCAL_OK":"LOCAL_TO_CLOUD_OK");
        }
    }
}
