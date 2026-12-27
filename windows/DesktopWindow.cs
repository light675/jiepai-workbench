using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace Jiepai {
    internal sealed partial class DesktopWindow : Form {
        readonly Options opt;
        readonly NotifyIcon tray;
        readonly ContextMenuStrip menu;
        readonly ToolStripMenuItem pin;
        readonly Panel cover;
        readonly Label splash;
        readonly Timer startup;
        StreamWriter control;
        int serviceEpoch;
        bool ready,bootCancel,requesting,explicitQuit,closing,ended,reported,shuttingDown,edgeOpen;
        string failure;
        public int Result {get;private set;}

        public DesktopWindow(Options options) {
            opt=options;
            Text=opt.Title;
            Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            AutoScaleMode=AutoScaleMode.Dpi;
            Font=new Font("Microsoft YaHei UI",9F);
            BackColor=Color.White;
            StartPosition=FormStartPosition.Manual;
            var work=Screen.FromPoint(Cursor.Position).WorkingArea;
            MinimumSize=new Size(Math.Min(680,work.Width),Math.Min(460,work.Height));
            var w=Math.Min(1480,Math.Max(860,work.Width*9/10));
            var h=Math.Min(980,Math.Max(620,work.Height*9/10));
            Bounds=new Rectangle(work.Left+Math.Max(0,(work.Width-w)/2),work.Top+Math.Max(0,(work.Height-h)/2),
                Math.Min(work.Width,w),Math.Min(work.Height,h));
            if(!opt.Legacy)RestoreBoundsFromFile();
            cover=new Panel {Dock=DockStyle.Fill,BackColor=Color.FromArgb(247,249,248)};
            var mark=new PictureBox {Image=Icon.ToBitmap(),SizeMode=PictureBoxSizeMode.CenterImage,Width=58,Height=50};
            splash=new Label {Text="正在打开"+opt.Title+"…",Width=460,Height=44,TextAlign=ContentAlignment.TopCenter,
                ForeColor=Color.FromArgb(44,70,64),Font=new Font("Microsoft YaHei UI",10.5F)};
            cover.Controls.Add(mark);cover.Controls.Add(splash);
            cover.Resize+=(s,e)=>{
                mark.Location=new Point((cover.Width-mark.Width)/2,cover.Height/2-45);
                splash.Location=new Point((cover.Width-splash.Width)/2,cover.Height/2+11);
            };
            Controls.Add(cover);
            if(opt.Profile!=null)BuildWorkspaceBar();
            menu=new ContextMenuStrip {Font=Font,ShowImageMargin=true};
            menu.Items.Add("打开"+opt.Title,null,(s,e)=>ActivateExisting());
            pin=new ToolStripMenuItem("关窗后保持后台运行"){CheckOnClick=true};
            menu.Items.Add(pin);
            if(!opt.Legacy)menu.Items.Add("收起到托盘",null,(s,e)=>HideForWork(false));
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(opt.Demo?"打开正式版":"打开模拟演练",null,(s,e)=>StartOther(opt.Demo?"":"--demo"));
            if(opt.Legacy)menu.Items.Add("打开桌面版",null,(s,e)=>StartOther(opt.Demo?"--demo":""));
            else{
                menu.Items.Add("导入与备份…",null,(s,e)=>OpenDataManager());
                var previous=new ToolStripMenuItem("使用旧版 Edge 数据");
                previous.DropDownItems.Add("V10 协作版",null,(s,e)=>StartOther("--edge"));
                previous.DropDownItems.Add("V10 演练版",null,(s,e)=>StartOther("--edge --demo"));
                menu.Items.Add(previous);
            }
            menu.Items.Add("使用说明",null,(s,e)=>HelpPage());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出"+opt.Title,null,(s,e)=>RequestExit(true,false));
            tray=new NotifyIcon {Icon=Icon,Text=opt.Title,ContextMenuStrip=menu,Visible=true};
            tray.DoubleClick+=(s,e)=>ActivateExisting();
            tray.BalloonTipClicked+=(s,e)=>ActivateExisting();
            startup=new Timer {Interval=30000};
            startup.Tick+=(s,e)=>{
                startup.Stop();
                if(ended)return;
                if(opt.Cloud&&!loaded)CloudOffline("甲骨文连接超时，请检查网络。");
                else if(!ready)Abort("服务启动超时。请稍后再试，或检查工作目录是否可写。");
            };
        }

        void RestoreBoundsFromFile(){
            try{
                var parts=File.ReadAllText(Path.Combine(opt.Data,"window.txt")).Split(',');
                var b=new Rectangle(int.Parse(parts[0]),int.Parse(parts[1]),int.Parse(parts[2]),int.Parse(parts[3]));
                if(b.Width<MinimumSize.Width||b.Height<MinimumSize.Height||b.Width>16384||b.Height>16384)return;
                foreach(var screen in Screen.AllScreens){
                    var a=screen.WorkingArea;
                    if(!a.Contains(b.Left+48,b.Top+16))continue;
                    Bounds=new Rectangle(b.X,b.Y,Math.Min(b.Width,a.Width),Math.Min(b.Height,a.Height));
                    if(parts.Length>=5&&parts[4]=="1")WindowState=FormWindowState.Maximized;
                    break;
                }
            }catch{ /* No layout saved yet, or the monitor was unplugged. */ }
        }
        void SaveBoundsToFile(){
            if(opt.Legacy||!ready)return;
            try{
                var b=WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
                if(b.Width<MinimumSize.Width||b.Height<MinimumSize.Height)return;
                Directory.CreateDirectory(opt.Data);
                File.WriteAllText(Path.Combine(opt.Data,"window.txt"),String.Join(",",b.X,b.Y,b.Width,b.Height,
                    WindowState==FormWindowState.Maximized?1:0));
            }catch{ /* A read-only layout must not stop application shutdown. */ }
        }
        [DllImport("user32.dll")] static extern IntPtr GetSystemMenu(IntPtr window,bool reset);
        [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern bool AppendMenu(IntPtr menu,uint flags,UIntPtr id,string label);
        protected override void OnHandleCreated(EventArgs e) {
            base.OnHandleCreated(e);
            if(opt==null||opt.Legacy)return;
            IntPtr sys=GetSystemMenu(Handle,false);
            AppendMenu(sys,0x0800,UIntPtr.Zero,null);
            AppendMenu(sys,0,new UIntPtr(0x3010),"收起到托盘");
            AppendMenu(sys,0,new UIntPtr(0x3020),opt.Demo?"打开正式版":"打开模拟演练");
            AppendMenu(sys,0,new UIntPtr(0x3050),"导入与备份…");
            AppendMenu(sys,0,new UIntPtr(0x3030),"使用旧版 Edge 数据");
            AppendMenu(sys,0,new UIntPtr(0x3040),"使用说明");
        }
        protected override void WndProc(ref Message m){
            if(m.Msg==0x0112&&opt!=null&&!opt.Legacy){
                switch(m.WParam.ToInt64()&0xfff0){
                    case 0x3010:HideForWork(false);return;
                    case 0x3020:StartOther(opt.Demo?"":"--demo");return;
                    case 0x3030:StartOther(opt.Demo?"--edge --demo":"--edge");return;
                    case 0x3040:HelpPage();return;
                    case 0x3050:Queue(OpenDataManager);return;
                }
            }
            base.WndProc(ref m);
        }
        void HelpPage(){
            try{
                string file=Path.Combine(Program.Root,"使用说明.html");
                if(!File.Exists(file))throw new FileNotFoundException();
                Process.Start(new ProcessStartInfo(file){UseShellExecute=true});
            }catch{Program.Error("请在节拍安装目录中打开使用说明.html。");}
        }
        void StartOther(string args){
            try{
                Process.Start(new ProcessStartInfo(Application.ExecutablePath,args){
                    UseShellExecute=false,WorkingDirectory=Program.Root,CreateNoWindow=true
                }).Dispose();
            }catch{Program.Error("无法启动所选窗口。请检查文件是否完整。");}
        }
        public void Queue(Action a) {
            try{if(!IsDisposed&&!Disposing&&IsHandleCreated)BeginInvoke(a);}
            catch(InvalidOperationException){}
        }
        public void ActivateExisting(){
            if(ended||closing)return;
            if(!ready)bootCancel=false;
            if(opt.Legacy){if(ready)OpenEdge();return;}
            if(!Visible)Show();
            if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
            if(ready&&!loaded&&view==null&&!bootCancel&&!recovering)RestoreContent();
            BringToFront();Activate();FocusContent();AcceptProject();
        }
        void HideForWork(bool busy) {
            if(!opt.Legacy)Hide();
            tray.ShowBalloonTip(3500,opt.Title,busy?"工作仍在后台继续。双击托盘图标返回，右键可退出。":"已收起到托盘。双击图标可恢复窗口。",ToolTipIcon.Info);
        }
        void OpenEdge(){
            try{
                string exe=null;
                foreach(string key in new[]{"ProgramFiles(x86)","ProgramFiles","LOCALAPPDATA"}){
                    string folder=Environment.GetEnvironmentVariable(key);
                    if(String.IsNullOrEmpty(folder)||!Path.IsPathRooted(folder))continue;
                    string candidate=Path.Combine(folder,"Microsoft","Edge","Application","msedge.exe");
                    if(File.Exists(candidate)){exe=candidate;break;}
                }
                if(exe==null)throw new FileNotFoundException();
                Send("OPEN");
                Process.Start(new ProcessStartInfo(exe,"--profile-directory=Default --app="+opt.Address){
                    UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Path.GetDirectoryName(exe)
                }).Dispose();
            }catch{
                Program.Error("未能打开系统 Edge。可在原 Edge 配置中手动访问 "+opt.Address+"，或从托盘退出。");
            }
        }

        public void StartAsync(){
            if(ended)return;
            startup.Start();
            int epoch=++serviceEpoch;
            try{
                if(opt.Cloud)ReadCloudProfile();
                control=LocalService.Start(opt,text=>Queue(()=>{if(epoch==serviceEpoch)Signal(text);}),
                    ()=>Queue(()=>{if(epoch==serviceEpoch)ServiceClosed();}));
                if(opt.Cloud)LoginCloud();
                else control.WriteLine(opt.Message());
            }catch{
                if(opt.Cloud)CloudOffline("无法读取甲骨文配置或启动连接，请核对配置与当前 Windows 用户。");
                else Abort("无法启动节拍本机服务。请确认程序已完整解压，并且允许本机运行。");
            }
        }
        void Send(string command){
            if(ended||closing)return;
            try{control.WriteLine(command);}
            catch{
                if(opt.Cloud)CloudOffline("甲骨文连接已断开。");
                else Abort("本机服务连接已中断。请退出后重新打开节拍。");
            }
        }
        void Signal(string line){
            if(ended)return;
            if(opt.Cloud&&CloudSignal(line))return;
            if(line.StartsWith("ERROR ")){
                switch(line.Substring(6)){
                    case "PORT":failure="本机端口 "+opt.Port+" 已被占用。请先退出同一版本的旧窗口，再打开节拍。没有接管或停止其他程序。";break;
                    case "LOCKED":failure="另一个服务正在使用本工作区。请先正常关闭它，再打开节拍。";break;
                    case "PACKAGE":failure="应用文件不完整或已发生变化。请解压可信的完整桌面包，保留现有项目数据。";break;
                    case "CONFIG":failure="启动许可无效或已到期。请检查所选文件，或不带参数重新启动。";break;
                    default:failure="无法启动本机服务。请检查程序目录和本机端口。";break;
                }
                return;
            }
            if(!opt.Cloud&&(line=="READY "+opt.Port+" ONLINE"||line=="READY "+opt.Port+" PERSONAL")){
                ready=true;startup.Stop();
                if(bootCancel){RequestExit(false,false);return;}
                if(opt.Legacy)OpenEdge();else InitializeBrowser();
                return;
            }
            if(line=="EDGE_OPEN"&&opt.Legacy){edgeOpen=true;return;}
            if(line=="EDGE_CLOSED"&&opt.Legacy){
                edgeOpen=false;
                if(!pin.Checked)RequestExit(false,true);
                return;
            }
            if(line=="CLOSING"){
                closing=true;startup.Stop();SaveBoundsToFile();Hide();return;
            }
            if(line.StartsWith("KEEP ")){
                requesting=exitApproved=false;
                // A task may already be running when the user closes the splash screen.
                // Initialize the content on the next activation after a refused close.
                if(bootCancel){
                    bootCancel=false;
                    if(Visible&&!opt.Legacy)RestoreContent();
                }
                switch(line.Substring(5)){
                    case "VISIBLE":return;
                    case "ACTIVE":case "SAVING":
                        if(explicitQuit)Program.Error("仍有任务正在执行或数据正在保存。请等待完成，或先在工作空间停止任务并核对后再退出。");
                        else HideForWork(true);
                        return;
                    case "SCHEDULED":
                        if(!explicitQuit){HideForWork(true);return;}
                        if(Confirm("仍有排程或待处理工作。退出后会停止调度，下次启动将按已有规则处理。确定现在退出吗？")){
                            requesting=true;Send("EXIT");
                        }
                        return;
                    default:Program.Error("暂时无法核对工作状态。请先在「运行监控」中检查，再尝试退出。");return;
                }
            }
        }
        bool Confirm(string message){
            return MessageBox.Show(Visible?this:null,message,opt.Title,MessageBoxButtons.YesNo,
                MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes;
        }
        async void RequestExit(bool fromMenu,bool detached){
            if(requesting||closing||ended)return;
            if(opt.Cloud&&!ready){
                requesting=true;
                if(!await MayLeave()){requesting=false;return;}
                SaveBoundsToFile();
                EndCloudConnection();
                Finish();
                return;
            }
            if(!ready){bootCancel=true;Hide();return;}
            if(!fromMenu&&pin.Checked){HideForWork(false);return;}
            requesting=true;explicitQuit=fromMenu;
            if(opt.Legacy&&edgeOpen&&fromMenu&&!Confirm("旧版 Edge 页面仍在使用本机服务。请先保存修改并关闭对应页面。确定现在停止服务吗？")){
                requesting=false;return;
            }
            if(!opt.Legacy&&!bootCancel){
                bool ok=await MayLeave();
                if(!ok){requesting=false;return;}
            }
            if(opt.Cloud){
                exitApproved=true;
                if(offline){Finish();return;}
            }
            if(!ended&&!closing)Send(detached?"DETACH":"CLOSE");
        }
        protected override void OnFormClosing(FormClosingEventArgs e) {
            if(!ended&&!closing){
                // A plain WM_CLOSE (including some shell close buttons) is reported as
                // TaskManagerClosing by WinForms. Keep the handle alive until the service replies.
                if(e.CloseReason==CloseReason.WindowsShutDown){
                    shuttingDown=true;
                    SaveBoundsToFile();if(ready)Send("EXIT");
                }else{
                    e.Cancel=true;
                    RequestExit(false,false);
                }
            }
            base.OnFormClosing(e);
        }
        protected override void OnFormClosed(FormClosedEventArgs e){
            base.OnFormClosed(e);
            // Our message loop also supports the tray-only Edge mode and has no MainForm.
            // A session shutdown must never depend on BeginInvoke on a destroyed handle.
            Finish();
        }
        void ServiceClosed(){
            if(ended)return;
            if(opt.Cloud&&!closing&&!shuttingDown){
                CloudOffline("与甲骨文的连接已断开。");return;
            }
            if(!closing&&!shuttingDown)Abort(failure??"本机服务已停止。请重新打开节拍，并核对上一次操作。");
            else Finish();
        }
        public void Unhandled(){
            if(!ended&&!reported)Abort("桌面窗口遇到异常。请重新打开节拍，核对未保存的工作。");
        }
        void Abort(string message){
            if(ended||reported)return;
            reported=true;Result=1;startup.Stop();closing=true;
            SaveBoundsToFile();
            if(!shuttingDown)Program.Error(message);
            Finish();
        }
        void Finish(){
            if(ended)return;
            ended=true;closing=true;tray.Visible=false;
            Application.ExitThread();
        }
        protected override void Dispose(bool disposing){
            if(disposing){
                if(themeTimer!=null)themeTimer.Dispose();
                if(testTimer!=null)testTimer.Dispose();
                if(startup!=null)startup.Dispose();
                if(tray!=null){tray.Visible=false;tray.Dispose();}
                if(menu!=null)menu.Dispose();
                try{if(control!=null)control.Dispose();}catch(IOException){}
            }
            base.Dispose(disposing);
        }
    }
}
