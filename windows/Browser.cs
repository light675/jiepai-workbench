using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Jiepai {
    internal sealed partial class WorkspacePane {
        WebView2 view;
        internal bool loaded;
        bool recovering,initializing,readingTheme,localStartChosen;
        static bool loaderConfigured;
        Timer themeTimer;
        int appliedTheme=-1;
        uint inputStamp;
        int downloads;
        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr hwnd,int attr,ref int value,int size);
        [StructLayout(LayoutKind.Sequential)]
        struct LastInput { public uint size,time; }
        [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput input);
        internal void ReleaseBrowser(){
            loaded=false;
            if(closing&&themeTimer!=null)themeTimer.Stop();
            var old=view;
            view=null;
            if(old!=null){
                Controls.Remove(old);
                old.Dispose();
            }
        }
        void RestoreContent(){
            if(!opt.Legacy&&!loaded&&!initializing&&!recovering)InitializeBrowser();
        }
        void FocusContent(){if(selected&&Visible&&view!=null&&loaded&&!view.IsDisposed)view.Focus();}
        internal async void OpenDataManager(){
            if(ended||closing||requesting||opt.Legacy)return;
            host.ActivateExisting();
            if(!loaded||!Alive(view))return;
            try{
                var core=view.CoreWebView2;
                if(!SafePage(core.Source))return;
                // Reuse the ordinary workspace review dialog and all its import safeguards.
                // A native menu must never replace an open dialog or choose files silently.
                await core.ExecuteScriptAsync("(()=>{if(document.querySelector('dialog[open]'))return;"+
                    "if(location.hash==='#agent')document.querySelector('[data-ag=back]')?.click();"+
                    "if(!document.querySelector('dialog[open]'))document.querySelector('#sidebar [data-action=settings]')?.click()})()");
            }catch{
                if(!ended&&!closing)Program.Error("请在「返回项目」后打开左侧「数据管理」。");
            }
        }
        internal bool SafePage(string uri){
            Uri u;
            return (!opt.Cloud||CloudOriginOnly(uri)) && Uri.TryCreate(uri,UriKind.Absolute,out u) &&
                u.Scheme==(opt.Cloud?"https":"http") && u.Host=="127.0.0.1" &&
                u.Port==opt.Port && u.AbsolutePath=="/" && u.Query.Length==0 && u.UserInfo.Length==0;
        }
        bool Alive(WebView2 current){
            return !closing&&!ended&&view==current&&current!=null&&!current.IsDisposed;
        }
        async void InitializeBrowser(){
            if(ended||closing||initializing)return;
            int epoch=serviceEpoch;
            initializing=true;
            ReleaseBrowser();
            cover.Visible=true;cover.BringToFront();
            WebView2 current=null;
            try{
                string folder=Path.Combine(opt.Data,"WebView");
                Directory.CreateDirectory(folder);
                if(!loaderConfigured){
                    CoreWebView2Environment.SetLoaderDllFolderPath(Program.Bin);
                    loaderConfigured=true;
                }
                var settings=new CoreWebView2EnvironmentOptions(null,"zh-CN",null,false);
                settings.ExclusiveUserDataFolderAccess=true;
                var environment=await CoreWebView2Environment.CreateAsync(null,folder,settings);
                if(ended||closing||epoch!=serviceEpoch)return;
                if(!Path.GetFullPath(environment.UserDataFolder).TrimEnd('\\').Equals(Path.GetFullPath(folder).TrimEnd('\\'),StringComparison.OrdinalIgnoreCase))
                    throw new IOException("Unexpected profile");
                current=new WebView2 {Dock=DockStyle.Fill,DefaultBackgroundColor=cover.BackColor,TabStop=true};
                view=current;Controls.Add(current);cover.BringToFront();
                // Hidden WinForms parents defer handle creation. Give WebView2 a
                // native host without swapping panes or activating the window.
                if(preconnecting&&(Handle==IntPtr.Zero||current.Handle==IntPtr.Zero))throw new InvalidOperationException();
                await current.EnsureCoreWebView2Async(environment);
                if(!Alive(current)||epoch!=serviceEpoch)return;
                current.AllowExternalDrop=false;
                var core=current.CoreWebView2;
                var s=core.Settings;
                s.IsStatusBarEnabled=false;
                s.AreDevToolsEnabled=false;
                s.AreHostObjectsAllowed=false;
                s.IsWebMessageEnabled=false;
                s.IsBuiltInErrorPageEnabled=false;
                s.AreBrowserAcceleratorKeysEnabled=false;
                s.IsSwipeNavigationEnabled=false;
                s.IsPasswordAutosaveEnabled=false;
                s.IsGeneralAutofillEnabled=false;
                if(opt.Cloud){
                    await ConfigureCloudBrowser(core,epoch);
                    if(!Alive(current)||epoch!=serviceEpoch)return;
                }
                core.NavigationStarting+=(sender,e)=>{
                    if(!Alive(current)||epoch!=serviceEpoch&&!offline){e.Cancel=true;return;}
                    // A reload after losing the tunnel must not replace the last readable
                    // document (including its return-to-local menu) with a network error.
                    if(offline&&SafePage(e.Uri)){e.Cancel=true;return;}
                    if(!SafePage(e.Uri)){
                        e.Cancel=true;
                        if(e.IsUserInitiated&&!e.IsRedirected)WorkspaceNavigation(core,epoch,e.Uri);
                    }
                };
                core.FrameNavigationStarting+=(sender,e)=>e.Cancel=true;
                core.NewWindowRequested+=(sender,e)=>ProjectWindow(core,epoch,e);
                core.PermissionRequested+=(sender,e)=>e.State=CoreWebView2PermissionState.Deny;
                core.WindowCloseRequested+=(sender,e)=>Queue(()=>{
                    if(Alive(current)&&selected&&Visible)RequestExit(false,false);
                });
                core.DownloadStarting+=SaveDownload;
                core.ProcessFailed+=(sender,e)=>{
                    if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited||
                       e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)
                        Queue(()=>{if(Alive(current)&&(epoch==serviceEpoch||offline))BrowserError();});
                };
                core.NavigationCompleted+=async(sender,e)=>{
                    if(!Alive(current)||epoch!=serviceEpoch)return;
                    if(!e.IsSuccess){
                        if(e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)
                            Queue(()=>{if(Alive(current)&&epoch==serviceEpoch)BrowserError();});
                        return;
                    }
                    if(!SafePage(core.Source))return;
                    // A hash-only route change has no new HTTP response.
                    if(opt.Cloud&&e.HttpStatusCode!=200&&e.HttpStatusCode!=0){
                        Queue(()=>{if(Alive(current)&&epoch==serviceEpoch)BrowserError();});return;
                    }
                    try{
                        var result=await core.ExecuteScriptAsync("!!(document.getElementById('content') && typeof syncRoute==='function' && typeof hasEdits==='function'"+
                            (opt.Cloud?" && AgentClient.enabled && AgentClient.hub && document.querySelector('meta[name=jiepai-ui]')?.content==='desktop'":"")+")");
                        if(!Alive(current)||epoch!=serviceEpoch)return;
                        if(result!="true"){Queue(()=>{if(Alive(current)&&epoch==serviceEpoch)BrowserError();});return;}
                        if(!opt.Legacy&&!opt.Cloud&&!opt.Demo&&opt.Overview&&!localStartChosen){
                            localStartChosen=true;
                            await core.ExecuteScriptAsync("if(typeof window.JiepaiLocalStart==='function')window.JiepaiLocalStart()");
                            if(!Alive(current)||epoch!=serviceEpoch)return;
                        }
                        if(opt.Profile!=null){
                            var bind=await core.ExecuteScriptAsync(
                                "(()=>{window.JiepaiPeer?.enable();return window.JiepaiWorkspace?.enable("+
                                (opt.Cloud?"true":"false")+")===true})()");
                            if(!Alive(current)||epoch!=serviceEpoch)return;
                            if(bind!="true"){
                                if(opt.Cloud){CloudOffline("本机工作区菜单不可用，请检查桌面版文件。");return;}
                                throw new InvalidDataException("Workspace menu unavailable");
                            }
                        }
                        loaded=true;
                        cover.Visible=false;
                        WorkspaceLoaded();
                        FocusContent();
                        WatchTheme();
                        await SetTitleColor(core);
                    }catch{
                        if(!loaded)Queue(()=>{if(Alive(current)&&epoch==serviceEpoch)BrowserError();});
                    }
                };
                core.Navigate(opt.Address);
            }catch(WebView2RuntimeNotFoundException){
                if(ended||closing||epoch!=serviceEpoch)return;
                if(opt.Cloud)CloudOffline("甲骨文视图无法启动，请核对 WebView2 运行时。");
                else Abort("未检测到 Microsoft Edge WebView2 运行时。请按桌面版使用说明安装微软官方运行时，再重新打开节拍。");
            }catch(Exception e){
                if(ended||closing||epoch!=serviceEpoch)return;
                if(opt.Cloud){CloudOffline("无法验证甲骨文安全连接或打开桌面视图。");return;}
                string code=e.HResult.ToString("X8");
                Abort("无法打开桌面视图（"+code+"）。请检查 WebView2 运行时和本机数据目录。已有工作区会保留。");
            }finally{initializing=false;}
        }
        void WatchTheme(){
            if(themeTimer!=null)return;
            // Keep the title bar in step with in-app appearance changes without a native web bridge.
            // Do not query the page when the user is idle, working elsewhere or in tray mode.
            themeTimer=new Timer {Interval=850};
            themeTimer.Tick+=async(sender,e)=>{
                if(!selected||Form.ActiveForm!=host||host.WindowState==FormWindowState.Minimized||!Visible||!loaded||!Alive(view)||readingTheme)return;
                var last=new LastInput {size=8};
                if(!GetLastInputInfo(ref last)||last.time==inputStamp)return;
                inputStamp=last.time;
                try{await SetTitleColor(view.CoreWebView2);}catch(InvalidOperationException){}
            };
            themeTimer.Start();
        }
        async Task SetTitleColor(CoreWebView2 core){
            if(readingTheme)return;
            readingTheme=true;
            try{
                if(!selected||!loaded||!SafePage(core.Source))return;
                int dark=(await core.ExecuteScriptAsync("document.documentElement.dataset.theme==='dark'"))=="true"?1:0;
                if(!IsDisposed&&!closing&&selected&&dark!=appliedTheme){
                    DwmSetWindowAttribute(host.Handle,20,ref dark,4);
                    appliedTheme=dark;
                }
            }catch{ /* The system title bar still works without dark-theme support. */ }
            finally{readingTheme=false;}
        }
        void BrowserError(){
            if(recovering||closing||ended)return;
            if(opt.Cloud){loaded=false;CloudOffline("无法载入甲骨文界面，请检查连接后重试。");return;}
            recovering=true;loaded=false;
            bool retry=MessageBox.Show(host,"界面与本机服务的连接中断。已保存内容仍会保留。是否重新打开界面？",
                opt.Title,MessageBoxButtons.RetryCancel,MessageBoxIcon.Warning)==DialogResult.Retry;
            recovering=false;
            if(retry)InitializeBrowser();
            else{
                ReleaseBrowser();
                RequestExit(false,false);
            }
        }
        internal async Task<bool> MayLeave(bool reconnect=false){
            if(downloads>0){
                Program.Error("正在导出文件，请等保存完成后再退出。");return false;
            }
            if(preconnecting||!loaded||view==null||view.IsDisposed)return true;
            try{
                var core=view.CoreWebView2;
                if(!SafePage(core.Source))throw new InvalidOperationException();
                var state=await core.ExecuteScriptAsync("typeof hasEdits==='function' && hasEdits()");
                if(state=="false")return true;
                if(!host.Visible)host.ActivateExisting();
                return Confirm((opt.Cloud?"甲骨文":"本地工作区")+(reconnect?"有未保存的修改。要放弃修改并重新连接吗？":"有未保存的修改。要放弃修改并退出吗？"));
            }catch{
                return ended||closing||Confirm(reconnect?"暂时无法核对未保存的表单。仍要重新连接吗？":"暂时无法核对未保存的表单。仍要退出吗？");
            }
        }

        void SaveDownload(object sender,CoreWebView2DownloadStartingEventArgs e) {
            var core=sender as CoreWebView2;
            if(preconnecting||core==null||!SafePage(core.Source)||closing||requesting||
                !e.DownloadOperation.Uri.StartsWith("blob:"+opt.Origin+"/",StringComparison.Ordinal)){
                e.Handled=true;e.Cancel=true;return;
            }
            var deferral=e.GetDeferral();
            downloads++;
            Queue(()=>{
                bool accepted=false;
                try{
                    e.Handled=true;
                    string file=Path.GetFileName(e.ResultFilePath);
                    using(var save=new SaveFileDialog()){
                        save.Title="保存到电脑";
                        save.FileName=file;
                        save.CheckPathExists=true;save.OverwritePrompt=true;save.RestoreDirectory=true;
                        save.Filter="所有文件 (*.*)|*.*";
                        if(save.ShowDialog(host)!=DialogResult.OK)return;
                        if(Program.IsUnder(Program.Root,save.FileName)||Program.IsUnder(opt.Data,save.FileName)||
                           (opt.Profile!=null&&Program.IsUnder(opt.Profile,save.FileName))){
                            Program.Error("请把导出文件保存到文档或其他个人目录，避免放在应用和运行数据目录中。");return;
                        }
                        e.ResultFilePath=save.FileName;
                        var job=e.DownloadOperation;
                        bool done=false;
                        job.StateChanged+=(src,ev)=>{
                            if(done||job.State==CoreWebView2DownloadState.InProgress)return;
                            done=true;downloads--;
                            if(job.State!=CoreWebView2DownloadState.Completed&&!ended)
                                Queue(()=>Program.Error("文件保存未完成。请检查磁盘空间和保存位置，再试一次。"));
                        };
                        accepted=true;
                    }
                }catch{Program.Error("无法创建导出文件。请检查文件名和目标目录。");}
                finally{
                    if(!accepted){e.Cancel=true;downloads--;}
                    deferral.Complete();
                }
            });
        }
    }
}
