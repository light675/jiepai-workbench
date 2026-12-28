using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace Jiepai {
    // The trusted package supplies every byte of the desktop presentation. The
    // only substitution from the authenticated hub is a fixed-format nonce.
    internal sealed class DesktopPage {
        const string Token="name=\"jiepai-runtime\" content=\"off\"";
        internal const string Headers="Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n"+
            "Cross-Origin-Resource-Policy: same-origin\r\nContent-Security-Policy: default-src 'self'; img-src 'self' data:; "+
            "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'; "+
            "connect-src 'self' wss://127.0.0.1:17646";
        sealed class FileEntry {
            public string name {get;set;}
            public string sha256 {get;set;}
        }
        sealed class Package {
            public FileEntry[] files {get;set;}
        }
        readonly Dictionary<string,byte[]> files=new Dictionary<string,byte[]>(StringComparer.Ordinal);
        static string Digest(byte[] data){
            using(var hash=SHA256.Create())return BitConverter.ToString(hash.ComputeHash(data)).Replace("-","").ToLowerInvariant();
        }
        static byte[] Read(string root,string relative,string digest){
            var info=new FileInfo(Path.Combine(root,relative));
            if(!info.Exists||info.Length<1||info.Length>16777216||(info.Attributes&FileAttributes.ReparsePoint)!=0)
                throw new InvalidDataException();
            byte[] content=File.ReadAllBytes(info.FullName);
            if(!String.Equals(Digest(content),digest,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException();
            return content;
        }
        internal static DesktopPage Load(string app){
            string digest=null;
            using(var input=new StreamReader(typeof(DesktopPage).Assembly.GetManifestResourceStream("components.sha256"),Encoding.UTF8)){
                string line;
                while((line=input.ReadLine())!=null){
                    if(line.Length>=67&&line.Substring(66).Replace('\\','/')=="app/release-manifest.json")digest=line.Substring(0,64);
                }
            }
            var utf8=new UTF8Encoding(false,true);
            var manifest=utf8.GetString(Read(app,"release-manifest.json",digest));
            var list=new JavaScriptSerializer().Deserialize<Package>(manifest).files;
            var trusted=new Dictionary<string,string>(StringComparer.Ordinal);
            const string xjs="node_modules/@xterm/xterm/lib/xterm.js",xcss="node_modules/@xterm/xterm/css/xterm.css";
            foreach(var item in list)if(item.name.StartsWith("dist/",StringComparison.Ordinal)||item.name==xjs||item.name==xcss)trusted.Add(item.name,item.sha256);
            Func<string,byte[]> asset=name=>{
                string file=name=="xterm.js"?xjs:name=="xterm.css"?xcss:"dist/"+name;
                return Read(app,file,trusted[file]);
            };
            var page=new DesktopPage();
            string html=utf8.GetString(asset("index.html"));
            if(!html.Contains(Token)||!html.Contains("<head>")||!html.Contains("<script src=\"data.js\"></script>"))
                throw new InvalidDataException();
            // Preserve the shipped script and stylesheet order, with just three
            // in-memory subresource loads instead of dozens of WebView callbacks.
            for(int i=0;i<2;i++){
                string pattern=i==0?@"<script defer src=""([a-zA-Z0-9_-]+\.js)""></script>":
                    @"<link rel=""stylesheet"" href=""([a-zA-Z0-9_-]+\.css)"">";
                string route=i==0?"/hub/workspace.js":"/hub/workspace.css";
                var content=new StringBuilder();
                html=Regex.Replace(html,pattern,match=>{
                    bool first=content.Length==0;
                    if(!first)content.Append(i==0?"\n;\n":"\n");
                    content.Append(utf8.GetString(asset(match.Groups[1].Value)));
                    if(!first)return "";
                    return i==0?"<script defer src=\""+route+"\"></script>":"<link rel=\"stylesheet\" href=\""+route+"\">";
                });
                if(content.Length==0)throw new InvalidDataException();
                page.files.Add(route,utf8.GetBytes(content.ToString()));
            }
            page.files.Add("/data.js",asset("data.js"));
            page.files.Add("/",utf8.GetBytes(html.Replace("<head>","<head><meta name=\"jiepai-hub\" content=\"authenticated\">"+
                "<meta name=\"jiepai-ui\" content=\"desktop\">")));
            return page;
        }
        internal void Bind(string nonce){
            if(!Regex.IsMatch(nonce??"",@"\A[a-f0-9]{64}\z"))throw new InvalidDataException();
            string html=Encoding.UTF8.GetString(files["/"]);
            if(!html.Contains(Token))throw new InvalidDataException();
            files["/"]=Encoding.UTF8.GetBytes(html.Replace(Token,"name=\"jiepai-runtime\" content=\""+nonce+"\""));
        }
        internal bool Get(string route,out byte[] data,out string type){
            type=route=="/"?"text/html":route.EndsWith(".css",StringComparison.Ordinal)?"text/css":"text/javascript";
            return files.TryGetValue(route,out data);
        }
        internal static bool Api(string method,string route){
            return (method=="GET"||method=="POST")&&route.StartsWith("/api/agent/",StringComparison.Ordinal)||
                method=="GET"&&route=="/hub/sessions"||method=="POST"&&(route=="/hub/logout"||route=="/hub/revoke");
        }
    }

    internal sealed partial class WorkspacePane {
        Timer testTimer;
        Timer warmRetry;
        int warmAttempts,linkGeneration;
        bool linkDown;
        static readonly int[] warmBackoff={1000,3000,7000,15000,30000};
        internal bool offline,testing,cancelling,choosing,windowsLinked;
        string windowsProject="";
        internal string statusText="";
        string fingerprint,session,bootstrapNonce;
        TaskCompletionSource<bool> cloudLogin;
        Task<long> verifiedAt;
        Task<DesktopPage> pageAssets;

        async void SetStatus(string state,string message){
            statusText=message;
            if(opt.Profile==null||!loaded||!Alive(view))return;
            try{
                var core=view.CoreWebView2;
                if(!SafePage(core.Source))return;
                var enc=new JavaScriptSerializer();
                await core.ExecuteScriptAsync("window.JiepaiWorkspace?.status("+enc.Serialize(state)+","+enc.Serialize(message)+","+enc.Serialize(windowsLinked?windowsProject:"")+")");
            }catch{ /* A closed view has no status line. */ }
        }
        void WorkspaceLoaded(){
            startup.Stop();
            if(opt.Cloud){
                if(linkDown)return;
                warmAttempts=0;
            }
            if(!testing)SetStatus("ready",opt.Cloud?"甲骨文已连接":"本机工作区");
            ActivateCloud();
            host.WorkspaceReady(this);
        }
        internal async void ShowRemoteState(string state){
            if(opt.Cloud||opt.Profile==null||!loaded||!Alive(view))return;
            try{
                var core=view.CoreWebView2;
                if(SafePage(core.Source))
                    await core.ExecuteScriptAsync("window.JiepaiWorkspace?.remote?.("+new JavaScriptSerializer().Serialize(state)+")");
            }catch{ /* A recreated local document will request the current state again. */ }
        }

        sealed class ProfileSettings {
            public int version {get;set;}
            public string origin {get;set;}
            public string certificate {get;set;}
        }
        static string ConfigFile(string directory,string name){
            var file=new FileInfo(Path.Combine(directory,name));
            if(!file.Exists||file.Length<1||file.Length>65536||
                (file.Attributes&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException();
            return file.FullName;
        }
        void ReadCloudProfile(){
            string path=ConfigFile(opt.Profile,"connection.json");
            var settings=new JavaScriptSerializer().Deserialize<ProfileSettings>(File.ReadAllText(path,Encoding.UTF8));
            if(settings==null||settings.version!=1||settings.origin!=Options.CloudOrigin||
               !Regex.IsMatch(settings.certificate??"",@"\A[A-F0-9]{64}\z"))throw new InvalidDataException();
            fingerprint=settings.certificate;
            session=bootstrapNonce=null;
            verifiedAt=null;
            pageAssets=Task.Run(()=>DesktopPage.Load(Path.Combine(Program.Bin,"app")));
            cloudLogin=new TaskCompletionSource<bool>();
        }
        void LoginCloud(){
            byte[] encrypted=File.ReadAllBytes(ConfigFile(opt.Profile,"access.dpapi"));
            byte[] key=ProtectedData.Unprotect(encrypted,null,DataProtectionScope.CurrentUser);
            try{
                if(key.Length!=64)throw new InvalidDataException();
                foreach(byte b in key)if(!(b>='a'&&b<='f'||b>='0'&&b<='9'))throw new InvalidDataException();
                // No key in argv, environment, managed strings or diagnostics.
                control.Write("LOGIN ");
                control.BaseStream.Write(key,0,key.Length);
                control.WriteLine();
            }finally{Array.Clear(key,0,key.Length);}
        }
        bool CloudSignal(string line){
            if(offline||closing)return true;
            if(line=="LINK WAIT"){
                // Keep the current document and every open conversation. No API
                // requests reach a replacement listener until both pins pass.
                if(!loaded){CloudOffline("甲骨文连接中断，正在重试。",true);return true;}
                linkGeneration++;
                linkDown=true;ready=false;activated=false;
                testing=cancelling=windowsLinked=false;
                testTimer.Stop();
                SetStatus("starting","甲骨文网络中断，正在恢复原会话。未发送的内容已保留。");
                host.UpdateRemoteState();
            }else if(line=="LINK OK"){
                if(linkDown)VerifyReconnected(serviceEpoch,linkGeneration);
            }else if(line=="VERIFY"){
                if(ready||session!=null||verifiedAt!=null){
                    CloudOffline("甲骨文连接状态异常，请重新连接。");return true;
                }
                splash.Text="正在验证安全连接…";
                verifiedAt=VerifyEndpoint(fingerprint);
            }else if(line.StartsWith("BOOT ",StringComparison.Ordinal)){
                if(ready||session!=null||bootstrapNonce!=null||verifiedAt==null||!Regex.IsMatch(line,@"\ABOOT 2 [a-f0-9]{64}\z")){
                    CloudOffline("甲骨文认证信息不完整，请核对桌面版和主控版本。");return true;
                }
                bootstrapNonce=line.Substring(7);
            }else if(line.StartsWith("SESSION ",StringComparison.Ordinal)){
                var parts=line.Split(' ');
                if(ready||bootstrapNonce==null||session!=null||parts.Length!=3||parts[1]!=fingerprint||
                   !Regex.IsMatch(parts[2],@"\A__Host-jp-[a-f0-9]{12}=[a-f0-9]{64}\z")){
                    CloudOffline("甲骨文会话与本机配置不匹配。");return true;
                }
                session=parts[2];
            }else if(line.StartsWith("READY ",StringComparison.Ordinal)){
                if(ready||session==null||line!="READY "+Options.CloudOrigin+"/#overview"){
                    CloudOffline("甲骨文服务地址或会话无效。");return true;
                }
                ready=true;
                splash.Text="正在打开甲骨文项目…";
                cloudLogin.TrySetResult(true);
            }else if(line.StartsWith("TEST ",StringComparison.Ordinal)){
                if(!linkDown)TestSignal(line);
            }else if(line.StartsWith("ERROR ",StringComparison.Ordinal)){
                CloudOffline(line=="ERROR PORT"?"甲骨文连接端口 17646 已被占用。":
                    line=="ERROR SSH_TRUST"?"甲骨文 SSH 主机验证失败，请核对主机指纹。":
                    line=="ERROR SSH_AUTH"?"甲骨文 SSH 登录失败，请检查本机登录配置。":
                    line=="ERROR SESSION"?"甲骨文会话未通过验证，请重新连接。":
                    line=="ERROR RETRY_LIMIT"?"网络暂未恢复，已保留当前页面。请检查网络后重试。":
                    line=="ERROR UPGRADE"?"甲骨文主控与桌面版协议不匹配，请更新为配套版本。":
                    line=="ERROR PACKAGE"?"本机界面文件不完整，请重新解压可信的完整桌面包。":
                    "无法连接甲骨文，请检查网络和连接配置。",line=="ERROR NETWORK");
            }
            return true;
        }
        async void VerifyReconnected(int epoch,int generation){
            long stamp=await VerifyEndpoint(fingerprint);
            if(epoch!=serviceEpoch||generation!=linkGeneration||!linkDown||offline||closing||ended)return;
            if(stamp==0){CloudOffline("无法验证重新连接的甲骨文服务。");return;}
            linkDown=false;ready=true;
            SetStatus("ready","甲骨文连接已恢复。请核对断线时的操作结果。");
            ActivateCloud();
            host.UpdateRemoteState();
        }
        void EndCloudConnection(){
            serviceEpoch++;
            session=fingerprint=bootstrapNonce=null;
            verifiedAt=null;
            pageAssets=null;
            if(cloudLogin!=null)cloudLogin.TrySetResult(false);
            if(testTimer!=null)testTimer.Stop();
            var pipe=control;
            control=null;
            if(pipe!=null){
                try{
                    if(testing||windowsLinked)pipe.WriteLine("CANCELTEST");
                    pipe.WriteLine("EXIT");
                }catch(IOException){}catch(ObjectDisposedException){}
                try{pipe.Dispose();}catch(IOException){}
            }
            testing=cancelling=windowsLinked=false;
            stopped=true;
        }
        // A warm connection has no user document yet. Only retry known network
        // failures here. An open page must never be replaced by a timer.
        void ScheduleWarmRetry(){
            if(warmAttempts>=warmBackoff.Length||loaded||closing||ended)return;
            if(warmRetry==null){
                warmRetry=new Timer();
                warmRetry.Tick+=(s,e)=>{
                    if(ended||closing||host.shuttingDown||!offline||loaded){warmRetry.Stop();return;}
                    if(initializing||requesting||host.delivering||choosing||host.bootCancel)return;
                    warmRetry.Stop();
                    offline=false;retry.Visible=false;
                    splash.Text="正在重新连接甲骨文…";
                    StartAsync();
                };
            }
            warmRetry.Interval=warmBackoff[warmAttempts++];
            warmRetry.Start();
        }
        void CloudOffline(string message,bool network=false){
            if(ended||closing)return;
            if(!offline){
                offline=true;
                linkDown=false;
                startup.Stop();
                EndCloudConnection();
                // A disconnect can arrive while the user is still reviewing a form.
                ready=false;
                retry.Visible=true;
                SetStatus("offline",message);
                host.UpdateRemoteState();
                if(network&&!loaded)ScheduleWarmRetry();
            }
            // If the renderer later exits too, expose the native recovery controls.
            // A still-readable offline view keeps its draft and always offers a way back.
            if(loaded&&Alive(view))return;
            splash.Text=message+(warmRetry!=null&&warmRetry.Enabled?
                "\n将在 "+(warmRetry.Interval/1000)+" 秒后重试，也可返回本地工作区。":"\n可以返回本地工作区，或重新连接。");
            cover.Visible=true;cover.BringToFront();
        }
        async void RetryCloud(){
            if(!offline||initializing||requesting||closing||ended||!selected||host.delivering)return;
            if(warmRetry!=null)warmRetry.Stop();
            warmAttempts=0;
            reconnecting=true;
            bool leave=await MayLeave(true);
            reconnecting=false;
            if(!leave||closing||ended||!selected)return;
            loaded=false;offline=false;retry.Visible=false;
            splash.Text="正在重新连接甲骨文…";
            cover.Visible=true;cover.BringToFront();
            StartAsync();
        }
        static bool CloudOriginOnly(string address){
            Uri uri;
            return address!=null&&address.StartsWith(Options.CloudOrigin+"/",StringComparison.Ordinal)&&
                Uri.TryCreate(address,UriKind.Absolute,out uri)&&uri.Scheme==Uri.UriSchemeHttps&&
                uri.Host=="127.0.0.1"&&uri.Port==17646&&uri.UserInfo.Length==0;
        }
        const string CloudStream="wss://127.0.0.1:17646/api/agent/stream";
        static bool Pinned(X509Certificate2 cert,string expected){
            if(cert==null||expected==null)return false;
            DateTime now=DateTime.UtcNow;
            if(cert.NotBefore.ToUniversalTime()>now||cert.NotAfter.ToUniversalTime()<=now||
               cert.Subject!=cert.Issuer)return false;
            using(var hash=SHA256.Create())
                return BitConverter.ToString(hash.ComputeHash(cert.RawData)).Replace("-","")==expected;
        }
        // Certificate-error events are not raised for already trusted chains. Verify
        // the loopback endpoint before installing a credential in the WebView.
        static void CheckEndpoint(string expected){
            using(var client=new TcpClient(AddressFamily.InterNetwork)){
                client.ReceiveTimeout=6000;client.SendTimeout=6000;
                client.Connect(IPAddress.Loopback,17646);
                using(var tls=new SslStream(client.GetStream(),false,(sender,certificate,chain,errors)=>{
                    if(certificate==null||(errors&~SslPolicyErrors.RemoteCertificateChainErrors)!=SslPolicyErrors.None)return false;
                    using(var leaf=new X509Certificate2(certificate))return Pinned(leaf,expected);
                })){
                    tls.AuthenticateAsClient("127.0.0.1",null,SslProtocols.Tls12,false);
                }
            }
        }
        static Task<long> VerifyEndpoint(string expected){
            return Task.Run(()=>{
                try{CheckEndpoint(expected);return System.Diagnostics.Stopwatch.GetTimestamp();}
                catch{return 0L;}
            });
        }
        async Task ConfigureCloudBrowser(CoreWebView2 core,int epoch){
            // Only the blank, isolated renderer may start before login. Neither a
            // session cookie nor a navigation is possible until both checks finish.
            var gate=cloudLogin;
            if(gate==null||!(await gate.Task)||epoch!=serviceEpoch||ended||closing)
                throw new InvalidDataException();
            string expected=fingerprint;
            if(!ready||session==null||expected==null||bootstrapNonce==null||verifiedAt==null)throw new InvalidDataException();
            var local=await pageAssets;
            if(epoch!=serviceEpoch||ended||closing)return;
            local.Bind(bootstrapNonce);
            bootstrapNonce=null;
            long stamp=await verifiedAt;
            if(stamp==0)throw new InvalidDataException();
            if(epoch!=serviceEpoch||ended||closing)return;
            // Revalidate after a slow login, renderer start or machine suspend.
            if(System.Diagnostics.Stopwatch.GetTimestamp()-stamp>2L*System.Diagnostics.Stopwatch.Frequency)
                await Task.Run(()=>CheckEndpoint(expected));
            if(epoch!=serviceEpoch||ended||closing)return;
            await core.ClearServerCertificateErrorActionsAsync();
            if(epoch!=serviceEpoch||ended||closing)return;
            core.ServerCertificateErrorDetected+=(sender,e)=>{
                e.Action=CoreWebView2ServerCertificateErrorAction.Cancel;
                // WebView2 reports WSS separately from HTTPS, including its own
                // certificate event. Only the exact agent socket shares this pin.
                if(epoch!=serviceEpoch||ended||closing||(!CloudOriginOnly(e.RequestUri)&&e.RequestUri!=CloudStream)||
                   e.ErrorStatus!=CoreWebView2WebErrorStatus.CertificateIsInvalid)return;
                try{
                    using(var leaf=e.ServerCertificate.ToX509Certificate2()){
                        if(Pinned(leaf,expected))e.Action=CoreWebView2ServerCertificateErrorAction.AlwaysAllow;
                    }
                }catch{ /* Default-deny any unverifiable certificate. */ }
            };
            // Host cookies do not distinguish ports. Reject requests to every
            // other origin, including other HTTPS services on this machine.
            core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested+=(sender,e)=>{
                string uri=e.Request.Uri,method=e.Request.Method;
                if(epoch==serviceEpoch&&!ended&&!closing&&ready&&!offline){
                    if(uri==CloudStream&&method=="GET")return;
                    if(CloudOriginOnly(uri)){
                        string route=uri.Substring(Options.CloudOrigin.Length).Split('#')[0];
                        byte[] bytes;
                        string type;
                        if(method=="GET"&&local.Get(route,out bytes,out type)){
                            e.Response=core.Environment.CreateWebResourceResponse(new MemoryStream(bytes,false),200,"OK",
                                "Content-Type: "+type+"; charset=utf-8\r\n"+DesktopPage.Headers);
                            return;
                        }
                        // A missed file, redirect, invalid path or navigation is
                        // never a reason to load code or markup from the hub.
                        // Background overview may only read data and subscribe to updates.
                        bool readOnly=method=="GET"||route=="/api/agent/host-snapshot"||route=="/api/agent/stream-ticket";
                        if((!preconnecting||readOnly)&&DesktopPage.Api(method,route)&&(e.ResourceContext==CoreWebView2WebResourceContext.Fetch||
                            e.ResourceContext==CoreWebView2WebResourceContext.XmlHttpRequest||route=="/api/agent/stream"))return;
                    }
                }
                e.Response=core.Environment.CreateWebResourceResponse(null,403,"Forbidden","Cache-Control: no-store");
            };
            core.WebResourceResponseReceived+=(sender,e)=>{
                if(epoch!=serviceEpoch||ended||closing||offline||e.Response==null||!CloudOriginOnly(e.Request.Uri))return;
                bool loggedOut=e.Request.Uri==Options.CloudOrigin+"/hub/logout"&&e.Response.StatusCode==200;
                if(!loggedOut&&e.Response.StatusCode!=401)return;
                Queue(()=>{
                    if(epoch!=serviceEpoch||ended||closing||offline)return;
                    if(loggedOut)loaded=false;
                    CloudOffline(loggedOut?"已退出甲骨文工作区。":"甲骨文会话已过期，请重新连接。");
                });
            };
            var manager=core.CookieManager;
            var existing=await manager.GetCookiesAsync(Options.CloudOrigin+"/");
            if(epoch!=serviceEpoch||ended||closing)return;
            foreach(var k in existing)if(k.Name.StartsWith("__Host-jp-",StringComparison.Ordinal))manager.DeleteCookie(k);
            var pair=session.Split('=');
            var cookie=manager.CreateCookie(pair[0],pair[1],"127.0.0.1","/");
            cookie.IsSecure=true;
            cookie.IsHttpOnly=true;
            cookie.SameSite=CoreWebView2CookieSameSiteKind.Strict;
            manager.AddOrUpdateCookie(cookie);
            session=null;
            var cookies=await manager.GetCookiesAsync(Options.CloudOrigin+"/");
            if(epoch!=serviceEpoch||ended||closing)return;
            foreach(var k in cookies){
                if(k.Name==pair[0]&&k.Value==pair[1]&&k.IsSecure&&k.IsHttpOnly&&k.IsSession&&
                   k.SameSite==CoreWebView2CookieSameSiteKind.Strict&&k.Domain=="127.0.0.1"&&k.Path=="/")return;
            }
            throw new InvalidDataException();
        }

        sealed class SmokeTask {
            public string id {get;set;}
            public string title {get;set;}
        }
        sealed class TestContext {
            public string error {get;set;}
            public string name {get;set;}
            public string instance {get;set;}
            public string generation {get;set;}
            public string projectId {get;set;}
            public string hostId {get;set;}
            public long expectedRevision {get;set;}
            public string digest {get;set;}
            public SmokeTask[] tasks {get;set;}
        }
        static bool IsId(string value){
            return !String.IsNullOrWhiteSpace(value)&&value.Length<=512&&!Regex.IsMatch(value,@"[\x00-\x1f]");
        }
        static bool IsUuid(string value){
            return Regex.IsMatch(value??"",@"\A[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\z");
        }
        static string LabelText(string text,int limit){
            string line=Regex.Replace(text??"",@"[\x00-\x1f\u202a-\u202e\u2066-\u2069]"," ").Trim();
            return line.Length<=limit?line:line.Substring(0,limit)+"…";
        }
        bool CanTest(int epoch){
            return opt.Cloud&&selected&&Visible&&epoch==serviceEpoch&&ready&&!offline&&!requesting&&loaded&&Alive(view)&&
                CloudOriginOnly(view.CoreWebView2.Source)&&SafePage(view.CoreWebView2.Source);
        }
        async void SelectTest(){
            if(choosing||testing)return;
            if(windowsLinked){CancelTest();return;}
            int epoch=serviceEpoch;
            choosing=true;
            try{
                if(!CanTest(epoch))return;
                // This is strictly a native, user-initiated read. No WebMessage,
                // host object, command text or executable path is exposed.
                var core=view.CoreWebView2;
                string reply=await core.ExecuteScriptAsync(
                    "(()=>{if(location.origin!=='https://127.0.0.1:17646'||location.pathname!=='/'||location.search)return null;"+
                    "if(document.querySelector('dialog[open]'))return {error:'请先保存或关闭当前窗口中的表单。'};"+
                    "return window.JiepaiDesktop?.getTestContext?.()||null;})()");
                if(!CanTest(epoch))return;
                var json=new JavaScriptSerializer {MaxJsonLength=2097152,RecursionLimit=10};
                var ctx=json.Deserialize<TestContext>(reply);
                if(ctx==null)throw new InvalidDataException();
                if(!String.IsNullOrWhiteSpace(ctx.error)){Program.Error(LabelText(ctx.error,160));return;}
                if(!IsUuid(ctx.instance)||!IsUuid(ctx.generation)||!IsUuid(ctx.hostId)||!IsId(ctx.projectId)||
                   !Regex.IsMatch(ctx.digest??"",@"\A[a-f0-9]{64}\z")||ctx.expectedRevision<=0||
                   ctx.expectedRevision>9007199254740991L||String.IsNullOrWhiteSpace(ctx.name))throw new InvalidDataException();
                windowsProject=LabelText(ctx.name,46);
                var request=new {ctx.instance,ctx.generation,ctx.projectId,taskId="WindowsSmoke",ctx.hostId,ctx.expectedRevision,ctx.digest};
                string command="WINLINK "+Convert.ToBase64String(Encoding.UTF8.GetBytes(json.Serialize(request)));
                Send(command);
            }catch{
                if(!ended&&!closing&&!offline)Program.Error("无法核对当前任务。请确认当前项目保存在甲骨文，刷新后重试。");
            }finally{
                choosing=false;
            }
        }
        void CancelTest(){
            if((!testing&&!windowsLinked)||cancelling)return;
            testTimer.Stop();cancelling=true;
            SetStatus("cancelling","正在取消测试…");
            Send("CANCELTEST");
        }
        void TestSignal(string line){
            if(line=="TEST ON"){
                windowsLinked=true;
                SetStatus("ready","Windows 测试已开启 · "+windowsProject);return;
            }
            if(line=="TEST OFF"){
                windowsLinked=false;
                if(!testing){
                    cancelling=false;SetStatus("ready","Windows 测试已关闭");
                }
                return;
            }
            if(line=="TEST START"){
                testing=true;testTimer.Start();return;
            }
            if(line=="TEST OPEN"){
                if(!cancelling)SetStatus("testing","WindowsSmoke 测试中 · 最长 40 秒");
                return;
            }
            bool passed=line=="TEST PASS 6";
            if(!passed&&!line.StartsWith("TEST FAIL ",StringComparison.Ordinal))return;
            string reason=passed?"":line.Substring(10);
            testTimer.Stop();
            string status=passed?"Windows 测试通过 · 6/6":cancelling?"已取消测试":
                reason=="TIMEOUT"?"测试超时":"测试未通过"+(Regex.IsMatch(reason,@"\A[A-Z_]{1,40}\z")?" · "+reason:"");
            testing=cancelling=false;
            SetStatus("ready",status);
        }
    }
}
