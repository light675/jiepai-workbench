using System;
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
    internal sealed partial class WorkspacePane {
        Timer testTimer;
        internal bool offline,testing,cancelling,choosing,windowsLinked;
        string windowsProject="";
        internal string statusText="";
        string fingerprint,session;
        TaskCompletionSource<bool> cloudLogin;
        Task<long> verifiedAt;
        Task<byte[][]> pageAssets;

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
            if(!testing)SetStatus("ready",opt.Cloud?"甲骨文已连接":"本机工作区");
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
            session=null;
            verifiedAt=null;
            pageAssets=null;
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
            if(line=="VERIFY"){
                if(ready||session!=null||verifiedAt!=null){
                    CloudOffline("甲骨文连接状态异常，请重新连接。");return true;
                }
                splash.Text="正在验证安全连接…";
                verifiedAt=VerifyEndpoint(fingerprint);
            }else if(line.StartsWith("ASSETS ",StringComparison.Ordinal)){
                if(!ready&&session==null&&pageAssets==null&&Regex.IsMatch(line,@"\AASSETS [a-f0-9]{64} [a-f0-9]{64} [a-f0-9]{64}\z")){
                    var digests=line.Split(' ');
                    pageAssets=Task.Run(()=>MatchPageAssets(digests));
                }
            }else if(line.StartsWith("SESSION ",StringComparison.Ordinal)){
                var parts=line.Split(' ');
                if(ready||session!=null||parts.Length!=3||parts[1]!=fingerprint||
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
                TestSignal(line);
            }else if(line.StartsWith("ERROR ",StringComparison.Ordinal)){
                CloudOffline(line=="ERROR PORT"?"甲骨文连接端口 17646 已被占用。":"无法连接甲骨文，请检查网络和连接配置。");
            }
            return true;
        }
        void EndCloudConnection(){
            serviceEpoch++;
            session=fingerprint=null;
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
        void CloudOffline(string message){
            if(ended||closing)return;
            if(!offline){
                offline=true;
                startup.Stop();
                EndCloudConnection();
                // A disconnect can arrive while the user is still reviewing a form.
                ready=false;
                retry.Visible=true;
                SetStatus("offline",message);
            }
            // If the renderer later exits too, expose the native recovery controls.
            // A still-readable offline view keeps its draft and always offers a way back.
            if(loaded&&Alive(view))return;
            splash.Text=message+"\n可以返回本地工作区，或重新连接。";
            cover.Visible=true;cover.BringToFront();
        }
        async void RetryCloud(){
            if(!offline||initializing||requesting||closing||ended||!selected||host.delivering)return;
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
        // The authenticated hub supplies hashes only. Never accept paths, HTML, data
        // from a project, cookies or API responses through this optimisation.
        static byte[][] MatchPageAssets(string[] digests){
            try{
                string dist=Path.Combine(Program.Bin,"app","dist");
                string html=File.ReadAllText(Path.Combine(dist,"index.html"),Encoding.UTF8);
                var result=new byte[3][];
                using(var sha=SHA256.Create()){
                    for(int i=0;i<3;i++){
                        byte[] bytes;
                        if(i==2)bytes=File.ReadAllBytes(Path.Combine(dist,"data.js"));
                        else {
                            string pattern=i==0?@"<script defer src=""([a-zA-Z0-9_-]+\.js)""></script>":
                                @"<link rel=""stylesheet"" href=""([a-zA-Z0-9_-]+\.css)"">";
                            var content=new StringBuilder();
                            foreach(Match item in Regex.Matches(html,pattern)){
                                if(content.Length>0)content.Append(i==0?"\n;\n":"\n");
                                content.Append(File.ReadAllText(Path.Combine(dist,item.Groups[1].Value),Encoding.UTF8));
                            }
                            bytes=Encoding.UTF8.GetBytes(content.ToString());
                        }
                        string digest=BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
                        if(bytes.Length>0&&digest==digests[i+1])result[i]=bytes;
                    }
                }
                return result;
            }catch{return null;} // Incomplete or different desktop versions use HTTPS.
        }
        async Task ConfigureCloudBrowser(CoreWebView2 core,int epoch){
            // Only the blank, isolated renderer may start before login. Neither a
            // session cookie nor a navigation is possible until both checks finish.
            var gate=cloudLogin;
            if(gate==null||!(await gate.Task)||epoch!=serviceEpoch||ended||closing)
                throw new InvalidDataException();
            string expected=fingerprint;
            if(!ready||session==null||expected==null)throw new InvalidDataException();
            long stamp=await (verifiedAt??VerifyEndpoint(expected));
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
                if(epoch!=serviceEpoch||ended||closing||!CloudOriginOnly(e.RequestUri)||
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
            var verifiedAssets=pageAssets;
            core.WebResourceRequested+=(sender,e)=>{
                if(epoch==serviceEpoch&&!ended&&!closing&&CloudOriginOnly(e.Request.Uri)){
                    if(ready&&!offline&&e.Request.Method=="GET"&&verifiedAssets!=null&&
                        verifiedAssets.Status==TaskStatus.RanToCompletion&&verifiedAssets.Result!=null){
                        string uri=e.Request.Uri;
                        int index=uri==Options.CloudOrigin+"/hub/workspace.js"?0:
                            uri==Options.CloudOrigin+"/hub/workspace.css"?1:uri==Options.CloudOrigin+"/data.js"?2:-1;
                        if(index>=0&&verifiedAssets.Result[index]!=null){
                            var stream=new MemoryStream(verifiedAssets.Result[index],false);
                            string type=index==1?"text/css":"text/javascript";
                            e.Response=core.Environment.CreateWebResourceResponse(stream,200,"OK",
                                "Content-Type: "+type+"; charset=utf-8\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff");
                        }
                    }
                    return;
                }
                e.Response=core.Environment.CreateWebResourceResponse(null,403,"Forbidden","Cache-Control: no-store");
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
