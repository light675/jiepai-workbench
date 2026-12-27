// QA only. Link the real ProjectTransfer + ProjectChannel with two isolated WebViews.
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
        internal static string ShortId(string ignored){return Session;}
        internal static readonly string Session=Guid.NewGuid().ToString("N");
        internal static string Home=AppDomain.CurrentDomain.BaseDirectory;
        [STAThread] static int Main(){
            string a=Console.ReadLine(),b=Console.ReadLine(),pin=Console.ReadLine(),cookie=Console.ReadLine();
            Application.EnableVisualStyles();
            int status=1;
            using(var first=new DesktopWindow(a,false))
            using(var second=new DesktopWindow(b,true)){
                first.other=second;second.other=first;
                first.Shown+=async(o,e)=>{
                    try{
                        second.Show();
                        await first.Open(null,null);
                        await second.Open(pin,cookie);
                        await first.Check();
                        await second.Check();
                        Console.WriteLine("BOTH_RECEIPTS_OK");
                        status=0;
                    }catch(Exception ex){Console.Error.WriteLine(ex.GetType().Name+" "+ex.Message);}
                    finally{second.Close();first.Close();}
                };
                Application.Run(first);
            }
            return status;
        }
    }
    internal sealed class Options {
        public static string Home=Program.Home;
        public string Profile=Path.Combine(Home,"isolated");
        public bool Cloud;
    }
    internal sealed partial class DesktopWindow:Form {
        readonly Options opt=new Options();
        readonly string origin;
        readonly WebView2 view=new WebView2{Dock=DockStyle.Fill};
        internal DesktopWindow other;
        bool closing=false,ended=false,offline=false,loaded;
        int serviceEpoch=1,sends;
        internal DesktopWindow(string source,bool cloud) {
            origin=source;
            Uri u=new Uri(origin);
            if(u.Scheme!=(cloud?"https":"http")||u.Host!="127.0.0.1"||u.GetLeftPart(UriPartial.Authority)!=source)
                throw new InvalidDataException();
            opt.Cloud=cloud;
            ClientSize=new Size(1180,820);ShowInTaskbar=false;
            StartPosition=FormStartPosition.Manual;Location=new Point(-3000,-3000);
            Controls.Add(view);
        }
        protected override bool ShowWithoutActivation {get{return true;}}
        bool SafePage(string uri){return uri.Split('#')[0]==origin+"/";}
        bool Alive(WebView2 current){return current==view&&!view.IsDisposed;}
        void Queue(Action a){BeginInvoke(a);}
        void StartOther(string args){
            if(args!=(opt.Cloud?"--profile \"":"--cloud \"")+opt.Profile+"\"")throw new InvalidDataException();
            sends++;other.AcceptProject();
        }
        Task<string> Js(string code){return view.CoreWebView2.ExecuteScriptAsync(code);}
        async Task Wait(string js,string label){
            for(int i=0;i<160;i++){if(await Js(js)=="true")return;await Task.Delay(75);}
            throw new InvalidOperationException(label);
        }
        internal async Task Open(string pin,string ticket){
            var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Options.Home,opt.Cloud?"hub":"local"));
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
            web.NewWindowRequested+=(s,e)=>ProjectWindow(web,serviceEpoch,e);
            web.Navigate(origin+"/");
            await Wait("!!(window.JiepaiPeer && window.JiepaiPeer.enable() && document.querySelector('#sidebar [data-action=new-project]'))","peer ready");
            if(opt.Cloud)await Wait("!!document.querySelector('[data-hub-location=example]')","hub ready");
            loaded=true;
        }
        internal async Task Check(){
            var web=view.CoreWebView2;
            var name=opt.Cloud?"独立本机样例":"隔离服务器样例";
            var count=await Js("state.projects.length");
            var prior=await other.Js("state.projects.length");
            if(await Js("(()=>{document.querySelector('#sidebar [data-action=new-project]').click();"+
                "const f=document.querySelector('#project-form'),d=f.elements.saveLocation;"+
                "if(!d.hasAttribute('data-paired')||d.value!=='"+(opt.Cloud?"server":"local")+"')return false;"+
                "d.value='"+(opt.Cloud?"local":"server")+"';f.elements.name.value='"+name+"';f.elements.template.value='starter';"+
                "f.querySelector('[type=submit]').scrollIntoView();return true;})()")!="true")throw new InvalidOperationException("defaults");
            await Task.Delay(360);
            string coords=await Js("(()=>{const r=document.querySelector('#project-form [type=submit]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
            var pair=coords.Trim('[',']').Split(',');
            foreach(var kind in new[]{"mousePressed","mouseReleased"}){
                await web.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent","{\"type\":\""+kind+"\",\"x\":"+pair[0]+",\"y\":"+pair[1]+",\"button\":\"left\",\"clickCount\":1}");
            }
            await Wait("!document.querySelector('dialog[open]')","source receipt");
            if(forwarding||sends!=1||await Js("state.projects.length")!=count)throw new InvalidOperationException("source changed");
            await other.Wait("state.projects.length==="+prior+"+1 && currentProject().name==='"+name+"' && currentProject().tasks.length>0"+
                (opt.Cloud?"":" && !!AgentHosting.here(state.selected)?.id"),"destination");
            if(ProjectChannel.Receive(Mailbox(!opt.Cloud))!=null)throw new InvalidOperationException("orphaned transfer");
            Console.WriteLine(opt.Cloud?"CLOUD_TO_LOCAL_OK":"LOCAL_TO_CLOUD_OK");
        }
    }
}
