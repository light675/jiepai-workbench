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
    internal sealed partial class DesktopWindow {
        ToolStrip workspaceBar;
        ToolStripButton localButton,cloudButton,testButton;
        ToolStripLabel workspaceStatus;
        Timer testTimer;
        bool offline,testing,cancelling,choosing,exitApproved;
        string fingerprint,session;

        void BuildWorkspaceBar(){
            workspaceBar=new ToolStrip {
                Dock=DockStyle.Top,GripStyle=ToolStripGripStyle.Hidden,RenderMode=ToolStripRenderMode.System,
                Font=Font,Padding=new Padding(8,3,8,3),CanOverflow=true,TabStop=true,AccessibleName="工作位置"
            };
            localButton=new ToolStripButton("本机"){Checked=!opt.Cloud,ToolTipText="打开本机工作台，项目数据独立保存"};
            cloudButton=new ToolStripButton("甲骨文"){Checked=opt.Cloud,ToolTipText="打开甲骨文工作台"};
            testButton=new ToolStripButton("Windows 测试"){Enabled=false,ToolTipText="在甲骨文托管的项目中选择任务，确认后运行本机隔离样例"};
            workspaceStatus=new ToolStripLabel(opt.Cloud?"正在连接…":"正在启动…"){Margin=new Padding(12,0,6,0)};
            localButton.Click+=(s,e)=>{if(opt.Cloud)StartOther("--profile \""+opt.Profile+"\"");else FocusContent();};
            cloudButton.Click+=(s,e)=>{
                if(!opt.Cloud)StartOther("--cloud \""+opt.Profile+"\"");
                else if(offline)RetryCloud();
                else FocusContent();
            };
            testButton.Click+=(s,e)=>{if(testing)CancelTest();else SelectTest();};
            workspaceBar.Items.AddRange(new ToolStripItem[]{
                localButton,cloudButton,new ToolStripSeparator(),testButton,workspaceStatus
            });
            Controls.Add(workspaceBar);
            workspaceBar.SendToBack();
            ApplyWorkspaceTheme(false);
            testTimer=new Timer {Interval=40000};
            testTimer.Tick+=(s,e)=>CancelTest();
        }
        void ApplyWorkspaceTheme(bool dark){
            if(workspaceBar==null)return;
            workspaceBar.BackColor=dark?Color.FromArgb(27,32,38):Color.FromArgb(246,248,250);
            workspaceBar.ForeColor=dark?Color.WhiteSmoke:Color.FromArgb(35,49,57);
            workspaceStatus.ForeColor=dark?Color.FromArgb(180,201,206):Color.FromArgb(72,98,103);
            foreach(var b in new[]{localButton,cloudButton,testButton}){
                b.ForeColor=b.Checked?Color.FromArgb(18,84,101):workspaceBar.ForeColor;
            }
        }
        void WorkspaceLoaded(){
            if(workspaceBar==null)return;
            startup.Stop();
            if(!testing){
                workspaceStatus.Text=opt.Cloud?"甲骨文已连接":"本机工作区";
                testButton.Enabled=opt.Cloud&&!choosing;
            }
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
            if(line=="CLOSING"||line.StartsWith("KEEP ",StringComparison.Ordinal))return false;
            if(offline||closing)return true;
            if(line.StartsWith("SESSION ",StringComparison.Ordinal)){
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
                workspaceStatus.Text="正在验证安全连接…";
                InitializeBrowser();
            }else if(line.StartsWith("TEST ",StringComparison.Ordinal)){
                if(testing)TestSignal(line);
            }else if(line.StartsWith("ERROR ",StringComparison.Ordinal)){
                CloudOffline(line=="ERROR PORT"?"甲骨文连接端口 17646 已被占用。":"无法连接甲骨文，请检查网络和连接配置。");
            }
            return true;
        }
        void EndCloudConnection(){
            serviceEpoch++;
            session=fingerprint=null;
            if(testTimer!=null)testTimer.Stop();
            var pipe=control;
            control=null;
            if(pipe!=null){
                try{
                    if(testing)pipe.WriteLine("CANCELTEST");
                    pipe.WriteLine("EXIT");
                }catch(IOException){}catch(ObjectDisposedException){}
                try{pipe.Dispose();}catch(IOException){}
            }
            testing=cancelling=false;
        }
        void CloudOffline(string message){
            if(ended||closing||offline)return;
            offline=true;
            startup.Stop();
            EndCloudConnection();
            // A disconnect can arrive while the user is still reviewing a form.
            if(exitApproved||shuttingDown){Finish();return;}
            ready=false;
            testButton.Enabled=false;testButton.Text="Windows 测试";
            cloudButton.Text="重试甲骨文";
            workspaceStatus.Text="未连接";
            workspaceStatus.ToolTipText=message;
            // Keep a previously loaded document available to copy unsaved text.
            // Its network handlers are invalidated by the service epoch.
            if(loaded){
                workspaceStatus.Text="已断开，请保留未保存的内容";
                return;
            }
            splash.Text=message+"\n可点击上方「本机」继续工作，或重试连接。";
            cover.Visible=true;
            cover.BringToFront();
        }
        async void RetryCloud(){
            if(!offline||initializing||requesting||closing||ended)return;
            requesting=true;
            bool leave=await MayLeave(true);
            requesting=false;
            if(!leave||closing||ended)return;
            loaded=false;
            offline=false;
            cloudButton.Text="甲骨文";
            workspaceStatus.Text="正在连接…";
            workspaceStatus.ToolTipText="";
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
        async Task ConfigureCloudBrowser(CoreWebView2 core,int epoch){
            string expected=fingerprint;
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
            core.WebResourceRequested+=(sender,e)=>{
                if(epoch==serviceEpoch&&!ended&&!closing&&CloudOriginOnly(e.Request.Uri))return;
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
            return opt.Cloud&&epoch==serviceEpoch&&ready&&!offline&&!requesting&&loaded&&Alive(view)&&
                CloudOriginOnly(view.CoreWebView2.Source)&&SafePage(view.CoreWebView2.Source);
        }
        string PickTask(TestContext ctx){
            using(var form=new Form()){
                form.SuspendLayout();
                form.Text="Windows 测试";
                form.Font=Font;
                form.AutoScaleDimensions=new SizeF(96,96);
                form.AutoScaleMode=AutoScaleMode.Dpi;
                form.FormBorderStyle=FormBorderStyle.FixedDialog;
                form.StartPosition=FormStartPosition.CenterParent;
                form.MinimizeBox=form.MaximizeBox=form.ShowInTaskbar=false;
                form.ClientSize=new Size(474,223);
                var heading=new Label{Text="项目  ·  "+LabelText(ctx.name,80),UseMnemonic=false,AutoEllipsis=true};
                heading.SetBounds(18,17,438,24);
                var caption=new Label{Text="选择关联任务"};
                caption.SetBounds(18,47,438,21);
                var list=new ComboBox {DropDownStyle=ComboBoxStyle.DropDownList,AccessibleName="选择关联任务",MaxDropDownItems=10};
                list.SetBounds(18,70,438,28);
                list.DropDownWidth=Math.Min(730,Screen.FromControl(this).WorkingArea.Width-56);
                list.BeginUpdate();
                foreach(var task in ctx.tasks){
                    if(task==null||!IsId(task.id)||String.IsNullOrWhiteSpace(task.title))throw new InvalidDataException();
                    list.Items.Add((list.Items.Count+1)+"  "+LabelText(task.title,120));
                }
                list.EndUpdate();
                list.SelectedIndex=0;
                var note=new Label{Text="只在本机运行内置 WindowsSmoke 隔离样例，最长 40 秒。\n测试结果将回传甲骨文并关联到所选任务。"};
                note.SetBounds(18,112,438,54);
                var ok=new Button{Text="确认测试",DialogResult=DialogResult.OK};
                ok.SetBounds(354,174,102,32);
                var cancel=new Button{Text="取消",DialogResult=DialogResult.Cancel};
                cancel.SetBounds(254,174,90,32);
                form.Controls.AddRange(new Control[]{heading,caption,list,note,cancel,ok});
                form.AcceptButton=cancel;form.CancelButton=cancel;
                form.ResumeLayout(true);
                if(form.ShowDialog(this)!=DialogResult.OK||list.SelectedIndex<0)return null;
                return ctx.tasks[list.SelectedIndex].id;
            }
        }
        async void SelectTest(){
            if(choosing||testing)return;
            int epoch=serviceEpoch;
            choosing=true;
            testButton.Enabled=false;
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
                if(ctx.tasks==null||ctx.tasks.Length==0){Program.Error("请先在托管项目中添加可测试的任务。");return;}
                string taskId=PickTask(ctx);
                if(taskId==null||!CanTest(epoch))return;
                var request=new {ctx.instance,ctx.generation,ctx.projectId,taskId,ctx.hostId,ctx.expectedRevision,ctx.digest};
                string command="WINAPP "+Convert.ToBase64String(Encoding.UTF8.GetBytes(json.Serialize(request)));
                testing=true;cancelling=false;
                testButton.Text="取消测试";
                testButton.Enabled=true;
                workspaceStatus.Text="准备 Windows 测试…";
                testTimer.Start();
                Send(command);
            }catch{
                if(!ended&&!closing&&!offline)Program.Error("无法核对当前任务。请确认项目已在甲骨文托管，刷新后重试。");
            }finally{
                choosing=false;
                if(!ended&&!closing&&!offline&&!testing)testButton.Enabled=ready&&loaded;
            }
        }
        void CancelTest(){
            if(!testing||cancelling)return;
            testTimer.Stop();cancelling=true;testButton.Enabled=false;
            workspaceStatus.Text="正在取消测试…";
            Send("CANCELTEST");
        }
        void TestSignal(string line){
            if(line=="TEST OPEN"){
                if(!cancelling)workspaceStatus.Text="WindowsSmoke 测试中 · 最长 40 秒";
                return;
            }
            bool passed=line=="TEST PASS 6";
            if(!passed&&!line.StartsWith("TEST FAIL ",StringComparison.Ordinal))return;
            string reason=passed?"":line.Substring(10);
            testTimer.Stop();
            workspaceStatus.Text=passed?"Windows 测试通过 · 6/6":cancelling?"已取消测试":
                reason=="TIMEOUT"?"测试超时":"测试未通过"+(Regex.IsMatch(reason,@"\A[A-Z_]{1,40}\z")?" · "+reason:"");
            testButton.Text="Windows 测试";
            testButton.Enabled=ready&&loaded&&!offline;
            testing=cancelling=false;
        }
    }
}
