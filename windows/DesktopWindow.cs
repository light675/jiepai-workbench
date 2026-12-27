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
        WorkspacePane current,local,cloud;
        internal bool bootCancel,requesting,closing,ended,shuttingDown,edgeOpen;
        bool explicitQuit,reported;
        internal bool delivering,deliveryStarted;
        internal WorkspacePane Current {get{return current;}}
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
            current=GetWorkspace(opt.Cloud);
            menu=new ContextMenuStrip {Font=Font,ShowImageMargin=true};
            menu.Items.Add("打开"+AppTitle,null,(s,e)=>ActivateExisting());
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
            menu.Items.Add("退出"+AppTitle,null,(s,e)=>RequestExit(true,false));
            tray=new NotifyIcon {Icon=Icon,Text=AppTitle,ContextMenuStrip=menu,Visible=true};
            tray.DoubleClick+=(s,e)=>ActivateExisting();
            tray.BalloonTipClicked+=(s,e)=>ActivateExisting();
        }
        string AppTitle {get{return opt.Profile!=null?"节拍":opt.Title;}}
        WorkspacePane GetWorkspace(bool remote){
            var pane=remote?cloud:local;
            if(pane!=null)return pane;
            Options args=opt;
            if(remote!=opt.Cloud){
                if(opt.Profile==null)throw new InvalidOperationException();
                args=new Options(new string[]{remote?"--cloud":"--profile",opt.Profile});
            }
            pane=new WorkspacePane(this,args){Visible=false};
            if(remote)cloud=pane;else local=pane;
            Controls.Add(pane);
            return pane;
        }
        public void StartAsync(){
            if(ended||closing)return;
            current.Visible=true;
            current.EnterWorkspace();
        }
        // Never display the remote pane or change the selected project just to
        // warm the connection. A real click can win the race and start it first.
        internal void WorkspaceReady(WorkspacePane pane){
            if(opt.Profile==null||ended||closing)return;
            UpdateRemoteState();
            if(pane!=local||opt.Cloud||cloud!=null||opt.Demo||opt.Legacy)return;
            Queue(()=>{
                if(ended||closing||requesting||shuttingDown||bootCancel||cloud!=null||
                   current!=local||!local.loaded)return;
                try{GetWorkspace(true).Preconnect();}
                catch{local.ShowRemoteState("offline");}
            });
        }
        internal void UpdateRemoteState(){
            if(ended||closing||local==null||!local.loaded||opt.Profile==null)return;
            local.ShowRemoteState(cloud!=null&&cloud.offline?"offline":
                cloud!=null&&cloud.ready&&cloud.loaded?"ready":"connecting");
        }
        void Display(WorkspacePane target){
            if(ended||closing)return;
            var old=current;
            current=target;
            Text=current.opt.Title;
            current.Visible=true;
            current.BringToFront();
            if(old!=target)old.Visible=false;
            current.EnterWorkspace();
        }
        internal void ChangeWorkspace(WorkspacePane source,bool remote){
            if(ended||closing||requesting||opt.Profile==null||current!=source||source.choosing||
                source.reconnecting||deliveryStarted||opt.Legacy||opt.Demo)return;
            if(delivering&&current.opt.Cloud==remote)return;
            Display(GetWorkspace(remote));
        }
        void OpenDataManager(){current.OpenDataManager();}
        internal void EdgeClosed(){
            edgeOpen=false;
            if(!pin.Checked)RequestExit(false,true);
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
            if(opt.Legacy||!current.started)return;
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
            bootCancel=false;
            if(opt.Legacy){if(current.ready)OpenEdge();return;}
            if(!Visible)Show();
            if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
            BringToFront();Activate();
            if(current.started)current.EnterWorkspace();
        }
        void HideForWork(bool busy) {
            if(!opt.Legacy)Hide();
            tray.ShowBalloonTip(3500,opt.Title,busy?"工作仍在后台继续。双击托盘图标返回，右键可退出。":"已收起到托盘。双击图标可恢复窗口。",ToolTipIcon.Info);
        }
        internal void OpenEdge(){
            try{
                string exe=null;
                foreach(string key in new[]{"ProgramFiles(x86)","ProgramFiles","LOCALAPPDATA"}){
                    string folder=Environment.GetEnvironmentVariable(key);
                    if(String.IsNullOrEmpty(folder)||!Path.IsPathRooted(folder))continue;
                    string candidate=Path.Combine(folder,"Microsoft","Edge","Application","msedge.exe");
                    if(File.Exists(candidate)){exe=candidate;break;}
                }
                if(exe==null)throw new FileNotFoundException();
                current.Send("OPEN");
                Process.Start(new ProcessStartInfo(exe,"--profile-directory=Default --app="+opt.Address){
                    UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Path.GetDirectoryName(exe)
                }).Dispose();
            }catch{
                Program.Error("未能打开系统 Edge。可在原 Edge 配置中手动访问 "+opt.Address+"，或从托盘退出。");
            }
        }

        internal void Keep(string reason){
            requesting=false;
            if(bootCancel){
                bootCancel=false;
                if(Visible&&!opt.Legacy)current.EnterWorkspace();
            }
            switch(reason){
                case "VISIBLE":return;
                case "ACTIVE":case "SAVING":
                    if(explicitQuit)Program.Error("仍有任务正在执行或数据正在保存。请等待完成，或先在工作区停止任务并核对后再退出。");
                    else HideForWork(true);
                    return;
                case "SCHEDULED":
                    if(!explicitQuit){HideForWork(true);return;}
                    if(Confirm("仍有排程或待处理工作。退出后会停止调度，下次启动将按已有规则处理。确定现在退出吗？")){
                        requesting=true;local.Send("EXIT");
                    }
                    return;
                default:Program.Error("暂时无法核对工作状态。请先在「运行监控」中检查，再尝试退出。");return;
            }
        }
        internal bool Confirm(string message){
            return MessageBox.Show(Visible?this:null,message,Text,MessageBoxButtons.YesNo,
                MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)==DialogResult.Yes;
        }
        internal async void RequestExit(bool fromMenu,bool detached){
            if(requesting||closing||ended)return;
            if(!fromMenu&&pin.Checked){HideForWork(false);return;}
            explicitQuit=fromMenu;
            if(delivering||cloud!=null&&(cloud.testing||cloud.choosing||cloud.reconnecting)){
                Keep("ACTIVE");return;
            }
            if(local!=null&&local.started&&!local.ready&&!local.stopped){
                bootCancel=true;Hide();return;
            }
            requesting=true;
            if(opt.Legacy&&edgeOpen&&fromMenu&&!Confirm("旧版 Edge 页面仍在使用本机服务。请先保存修改并关闭对应页面。确定现在停止服务吗？")){
                requesting=false;return;
            }
            // Check both tabs before stopping either service. A hidden editor can still have a draft.
            if(!opt.Legacy&&!bootCancel){
                var first=current;
                var other=current==local?cloud:local;
                foreach(var pane in new[]{first,other}){
                    if(pane!=null&&!await pane.MayLeave()){
                        requesting=false;
                        if(!closing&&!ended){Display(pane);ActivateExisting();}
                        return;
                    }
                    if(ended||closing)return;
                }
            }
            // Let the local scheduler veto closing before logging out of the server.
            if(local!=null&&local.ready&&!local.stopped)local.Send(detached?"DETACH":"CLOSE");
            else StartClosing(null);
        }
        internal void StartClosing(WorkspacePane first){
            if(ended||closing)return;
            SaveBoundsToFile();closing=true;Hide();
            // Only after the local service accepts shutdown. A veto or tray
            // minimize keeps both documents and their editors alive.
            if(local!=null)local.ReleaseBrowser();
            if(cloud!=null)cloud.ReleaseBrowser();
            if(cloud!=null&&cloud!=first&&cloud.started&&!cloud.stopped)cloud.Send("EXIT");
            CheckClosed();
        }
        internal void CheckClosed(){
            if(ended||!closing&&!shuttingDown)return;
            if(local!=null&&local.started&&!local.stopped)return;
            if(cloud!=null&&cloud.started&&!cloud.stopped)return;
            Finish();
        }
        protected override void OnFormClosing(FormClosingEventArgs e) {
            if(!ended&&!closing){
                if(e.CloseReason==CloseReason.WindowsShutDown){
                    shuttingDown=true;SaveBoundsToFile();
                    if(local!=null&&local.ready)local.Send("EXIT");
                    if(cloud!=null&&cloud.started)cloud.Send("EXIT");
                }else{
                    e.Cancel=true;
                    RequestExit(false,false);
                }
            }else if(!ended&&closing&&e.CloseReason!=CloseReason.WindowsShutDown)e.Cancel=true;
            base.OnFormClosing(e);
        }
        protected override void OnFormClosed(FormClosedEventArgs e){
            base.OnFormClosed(e);Finish();
        }
        public void Unhandled(){
            if(!ended&&!reported)Abort("桌面窗口遇到异常。请重新打开节拍，核对未保存的工作。");
        }
        internal void Abort(string message){
            if(ended||reported)return;
            reported=true;Result=1;closing=true;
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
                if(tray!=null){tray.Visible=false;tray.Dispose();}
                if(menu!=null)menu.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
