using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

namespace Jiepai {
    // Each work location owns its browser, service pipe, storage profile and connection lifetime.
    // The form, tray icon, window position and close decision are shared.
    internal sealed partial class WorkspacePane : Panel {
        internal readonly DesktopWindow host;
        internal readonly Options opt;
        readonly Panel cover;
        readonly Label splash;
        readonly FlowLayoutPanel recovery;
        readonly Button retry;
        readonly Timer startup;
        StreamWriter control;
        int serviceEpoch;
        internal bool ready,started,stopped,reconnecting;
        bool preconnecting,activated;
        string failure;
        bool ended {get{return host.ended||IsDisposed;}}
        bool closing {get{return host.closing;}}
        bool requesting {get{return host.requesting||reconnecting;}}
        bool selected {get{return host.Current==this;}}
        internal WorkspacePane(DesktopWindow window,Options options) {
            host=window;opt=options;
            Dock=DockStyle.Fill;
            BackColor=Color.White;
            cover=new Panel {Dock=DockStyle.Fill,BackColor=Color.FromArgb(247,249,248)};
            var mark=new PictureBox {Image=host.Icon.ToBitmap(),SizeMode=PictureBoxSizeMode.CenterImage,Width=58,Height=50};
            splash=new Label {Text=opt.Cloud?"正在连接甲骨文…":"正在打开"+opt.Title+"…",Width=460,Height=68,
                TextAlign=ContentAlignment.TopCenter,ForeColor=Color.FromArgb(44,70,64),Font=new Font("Microsoft YaHei UI",10.5F)};
            cover.Controls.Add(mark);cover.Controls.Add(splash);
            cover.Resize+=(s,e)=>{
                mark.Location=new Point((cover.Width-mark.Width)/2,cover.Height/2-65);
                splash.Location=new Point((cover.Width-splash.Width)/2,cover.Height/2-5);
            };
            if(opt.Cloud){
                recovery=new FlowLayoutPanel{Dock=DockStyle.Bottom,Height=58,Padding=new Padding(14,2,0,0)};
                var back=new Button{Text="返回本地工作区",AutoSize=true,Padding=new Padding(12,6,12,6)};
                retry=new Button{Text="重试甲骨文",Visible=false,AutoSize=true,Padding=back.Padding};
                back.Click+=(s,e)=>host.ChangeWorkspace(this,false);
                retry.Click+=(s,e)=>RetryCloud();
                recovery.Controls.Add(back);recovery.Controls.Add(retry);
                cover.Controls.Add(recovery);
                testTimer=new Timer {Interval=40000};
                testTimer.Tick+=(s,e)=>CancelTest();
            }
            Controls.Add(cover);
            startup=new Timer {Interval=30000};
            startup.Tick+=(s,e)=>{
                startup.Stop();
                if(ended||closing)return;
                if(opt.Cloud&&!loaded)CloudOffline("甲骨文连接超时，请检查网络。",!ready);
                else if(!ready)Abort("服务启动超时。请稍后再试，或检查工作目录是否可写。");
            };
        }
        void Queue(Action a){host.Queue(()=>{if(!IsDisposed&&!Disposing)a();});}
        void Abort(string message){host.Abort(message);}
        bool Confirm(string message){return host.Confirm(message);}
        void RequestExit(bool fromMenu,bool detached){host.RequestExit(fromMenu,detached);}
        internal void Preconnect(){
            if(!opt.Cloud||selected||started||ended||closing||requesting)return;
            preconnecting=true;
            StartAsync();
        }
        void ActivateCloud(){
            if(!opt.Cloud||!selected||preconnecting||!loaded||!ready||offline||stopped||
               closing||ended||activated||control==null)return;
            activated=true;
            Send("ACTIVATE");
        }
        internal void EnterWorkspace(){
            if(ended||closing)return;
            bool firstVisit=preconnecting;
            preconnecting=false;
            if(firstVisit&&offline&&warmRetry!=null&&warmRetry.Enabled&&!initializing&&!loaded){RetryCloud();return;}
            if(!started)StartAsync();
            else if(ready&&!loaded&&view==null&&!offline)RestoreContent();
            if(loaded){
                ActivateCloud();
                appliedTheme=-1;
                FocusContent();
                RefreshTitle();
            }
        }
        async void RefreshTitle(){
            if(Alive(view)&&loaded&&selected)await SetTitleColor(view.CoreWebView2);
        }
        void StartAsync(){
            if(ended||closing)return;
            started=true;stopped=false;activated=false;
            if(opt.Cloud)host.UpdateRemoteState();
            startup.Start();
            int epoch=++serviceEpoch;
            try{
                if(opt.Cloud)ReadCloudProfile();
                control=LocalService.Start(opt,text=>Queue(()=>{if(epoch==serviceEpoch)Signal(text);}),
                    ()=>Queue(()=>{if(epoch==serviceEpoch)ServiceClosed();}));
                if(opt.Cloud){
                    LoginCloud();
                    InitializeBrowser();
                }
                else control.WriteLine(opt.Message());
            }catch{
                if(opt.Cloud)CloudOffline("无法读取甲骨文配置或启动连接，请核对配置与当前 Windows 用户。");
                else Abort("无法启动节拍本机服务。请确认程序已完整解压，并且允许本机运行。");
            }
        }
        internal void Send(string command){
            if(ended||stopped)return;
            try{control.WriteLine(command);}
            catch{
                if(closing){stopped=true;host.CheckClosed();}
                else if(opt.Cloud)CloudOffline("甲骨文连接已断开。");
                else Abort("本机服务连接已中断。请退出后重新打开节拍。");
            }
        }
        void Signal(string line){
            if(ended||stopped)return;
            if(line=="CLOSING"){startup.Stop();host.StartClosing(this);return;}
            if(line.StartsWith("KEEP ",StringComparison.Ordinal)){host.Keep(line.Substring(5));return;}
            if(closing)return;
            if(opt.Cloud){CloudSignal(line);return;}
            if(line.StartsWith("ERROR ",StringComparison.Ordinal)){
                switch(line.Substring(6)){
                    case "PORT":failure="本机端口 "+opt.Port+" 已被占用。请先退出同一版本的旧窗口，再打开节拍。没有接管或停止其他程序。";break;
                    case "LOCKED":failure="另一个服务正在使用本工作区。请先正常关闭它，再打开节拍。";break;
                    case "PACKAGE":failure="应用文件不完整或已发生变化。请解压可信的完整桌面包，保留现有项目数据。";break;
                    case "CONFIG":failure="启动许可无效或已到期。请检查所选文件，或不带参数重新启动。";break;
                    default:failure="无法启动本机服务。请检查程序目录和本机端口。";break;
                }
                return;
            }
            if(line=="READY "+opt.Port+" ONLINE"||line=="READY "+opt.Port+" PERSONAL"){
                ready=true;startup.Stop();
                if(host.bootCancel){RequestExit(false,false);return;}
                if(opt.Legacy)host.OpenEdge();else InitializeBrowser();
                return;
            }
            if(line=="EDGE_OPEN"&&opt.Legacy){host.edgeOpen=true;return;}
            if(line=="EDGE_CLOSED"&&opt.Legacy)host.EdgeClosed();
        }
        void ServiceClosed(){
            if(ended)return;
            stopped=true;startup.Stop();
            if(closing||host.shuttingDown){host.CheckClosed();return;}
            if(opt.Cloud){CloudOffline("与甲骨文的连接已断开。");return;}
            Abort(failure??"本机服务已停止。请重新打开节拍，并核对上一次操作。");
        }
        protected override void Dispose(bool disposing){
            if(disposing){
                if(cloudLogin!=null)cloudLogin.TrySetResult(false);
                if(themeTimer!=null)themeTimer.Dispose();
                if(testTimer!=null)testTimer.Dispose();
                if(warmRetry!=null)warmRetry.Dispose();
                if(startup!=null)startup.Dispose();
                try{if(control!=null)control.Dispose();}catch(IOException){}
            }
            base.Dispose(disposing);
        }
    }
}
