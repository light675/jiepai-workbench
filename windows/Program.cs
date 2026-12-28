using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Collections.Generic;
using System.Diagnostics;
using System.Web.Script.Serialization;
using Microsoft.Win32;

[assembly: AssemblyTitle("节拍")]
[assembly: AssemblyProduct("节拍项目工作台")]
[assembly: AssemblyCopyright("Copyright © 2026 light675")]
[assembly: AssemblyDescription("节拍 · Windows 桌面工作台")]
[assembly: AssemblyVersion("11.6.5.0")]
[assembly: AssemblyFileVersion("11.6.5.0")]

namespace Jiepai {
    internal sealed class DataRootException : IOException {
        internal DataRootException(Exception cause) : base(
            "节拍数据目录不可用。请检查本机磁盘、目录权限及 .jiepai-root 标记。为保护已有数据，本次未启动，也未切换到其他目录。",cause){}
    }
    internal sealed class Options {
        public bool Demo, Legacy, Cloud, Overview=true;
        public readonly string Profile;
        internal const string CloudOrigin="https://127.0.0.1:17646";
        public readonly List<string> Grants = new List<string>();
        public string Mode { get { return Cloud ? "cloud" : (Legacy ? (Demo ? "edge-demo" : "edge") : (Demo ? "demo" : "app")); } }
        public string Title { get { return "节拍" + (Cloud ? " · 甲骨文" : Profile!=null ? " · 本机" : "") + (Demo ? " · 模拟演练" : "") + (Legacy ? " · 旧版 Edge" : ""); } }
        public int Port { get { return Cloud ? 17646 : (Legacy ? 17642 : 17644) + (Demo ? 1 : 0); } }
        public string Origin { get { return Cloud ? CloudOrigin : "http://127.0.0.1:" + Port; } }
        public string Address { get { return Origin + "/#" + (Overview ? "overview" : "agent"); } }
        public string Data { get { return Path.Combine(DataRoot??Path.Combine(Home,"Jiepai"),"Desktop",
            Cloud ? "Oracle-"+Program.ShortId(Profile.ToUpperInvariant()) : Demo ? "Demo" : "Main"); } }
        // The paired window can create the other workspace later. Both must
        // use the same disk even if the registry is edited while we are open.
        static readonly Lazy<string> selectedRoot=new Lazy<string>(ReadDataRoot);
        public readonly string DataRoot;
        public static string Home {
            get {
                string p=Environment.GetEnvironmentVariable("LOCALAPPDATA");
                if (String.IsNullOrWhiteSpace(p)) p=Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                if (!Path.IsPathRooted(p) || p.StartsWith(@"\\") || p.Length<4 || p[1]!=':') throw new IOException();
                return Path.GetFullPath(p);
            }
        }
        static string ReadDataRoot(){
            string id=Program.ShortId(Home.ToUpperInvariant()),name="DataRoot-"+id;
            using(var key=Registry.CurrentUser.OpenSubKey(@"Software\Jiepai\Desktop",false)){
                if(key==null||!Array.Exists(key.GetValueNames(),n=>String.Equals(n,name,StringComparison.OrdinalIgnoreCase)))return null;
                if(key.GetValueKind(name)!=RegistryValueKind.String)throw new InvalidDataException();
                return ValidateDataRoot(key.GetValue(name,null,RegistryValueOptions.DoNotExpandEnvironmentNames) as string,id);
            }
        }
        internal static string ValidateDataRoot(string raw,string id){
            if(String.IsNullOrEmpty(raw)||raw.Length<4||raw[1]!=':'||(raw[2]!='\\'&&raw[2]!='/')||
                !((raw[0]>='A'&&raw[0]<='Z')||(raw[0]>='a'&&raw[0]<='z')))throw new InvalidDataException();
            foreach(string part in raw.Substring(3).Split('\\','/')){
                if(part.EndsWith(".",StringComparison.Ordinal)||part.EndsWith(" ",StringComparison.Ordinal)||
                   part.IndexOfAny(Path.GetInvalidFileNameChars())>=0)throw new InvalidDataException();
            }
            string path=Path.GetFullPath(raw).TrimEnd('\\','/');
            if(path.Length<4)throw new InvalidDataException();
            var drive=new DriveInfo(Path.GetPathRoot(path));
            if(drive.DriveType!=DriveType.Fixed&&drive.DriveType!=DriveType.Removable&&drive.DriveType!=DriveType.Ram)
                throw new InvalidDataException();
            for(var dir=new DirectoryInfo(path);dir!=null;dir=dir.Parent){
                if(!dir.Exists||(dir.Attributes&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException();
            }
            var marker=new FileInfo(Path.Combine(path,".jiepai-root"));
            if(!marker.Exists||(marker.Attributes&FileAttributes.ReparsePoint)!=0||marker.Length<24||marker.Length>29)
                throw new InvalidDataException();
            string content=File.ReadAllText(marker.FullName,new UTF8Encoding(false,true)).TrimEnd('\r','\n');
            if(content!=id||!File.Exists(Path.Combine(path,@"Desktop\Main\Service\runtime.sqlite")))
                throw new InvalidDataException();
            return path;
        }
        public Options(string[] args) {
            var seen=new HashSet<string>();
            for(int i=0;i<args.Length;i++){
                string s=args[i];
                if (!seen.Add(s)) throw new ArgumentException();
                switch(s){
                    case "--demo": Demo=true;break;
                    case "--edge": Legacy=true;break;
                    case "--project": Overview=true;break;
                    case "--agent": Overview=false;break;
                    case "--cloud": case "--profile":
                        if(Profile!=null||++i>=args.Length)throw new ArgumentException();
                        string p=args[i];
                        if(p.Length<4 || p[1]!=':' || (p[2]!='\\'&&p[2]!='/') || !Char.IsLetter(p[0]) ||
                           p.IndexOfAny(new[]{'\n','\r','\0','"'})>=0 || p.IndexOf(':',2)>=0)throw new ArgumentException();
                        Profile=Path.GetFullPath(p).TrimEnd('\\','/');
                        if(Profile.Length<4)throw new ArgumentException();
                        Cloud=s=="--cloud";
                        break;
                    case "--execution": case "--engineering": case "--oracle":
                        if(++i>=args.Length || !Path.IsPathRooted(args[i]) || args[i].StartsWith(@"\\") || args[i].IndexOfAny(new[]{'\n','\r','\0'})>=0)throw new ArgumentException();
                        Grants.Add(s);Grants.Add(args[i]);break;
                    default:throw new ArgumentException();
                }
            }
            if((Demo||Cloud)&&Grants.Count!=0 || Profile!=null&&(Demo||Legacy) ||
               seen.Contains("--agent")&&seen.Contains("--project"))throw new ArgumentException();
            try{DataRoot=selectedRoot.Value;}
            catch(Exception ex){throw new DataRootException(ex);}
        }
        public string Message(){
            // Both initial local entry and later switches use the same private profile.
            string personal=!Cloud && Profile!=null && !Grants.Contains("--execution")
                ? Path.Combine(Profile,"local","execution.json") : null;
            var request=new Dictionary<string,object>{{"mode",Mode},{"grants",Grants.ToArray()},{"personal",personal}};
            if(DataRoot!=null)request["dataRoot"]=DataRoot;
            return new JavaScriptSerializer().Serialize(request);
        }
    }
    internal static class Program {
        public static readonly string Root=AppDomain.CurrentDomain.BaseDirectory;
        public static readonly string Bin=Path.Combine(Root,"support");
        [DllImport("shell32.dll",CharSet=CharSet.Unicode)]
        static extern int SetCurrentProcessExplicitAppUserModelID(string appId);
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]
        static extern bool SetDllDirectory(string directory);

        public static void Error(string text) {
            MessageBox.Show(text,"节拍",MessageBoxButtons.OK,MessageBoxIcon.Warning);
        }
        internal static bool IsUnder(string folder,string p) {
            string f=Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar);
            string name=Path.GetFullPath(p);
            return name.Equals(f,StringComparison.OrdinalIgnoreCase) || name.StartsWith(f+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase);
        }
        internal static string ShortId(string value){
            using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(value))).Replace("-","").Substring(0,24);
        }
        // Verify all files that may run before the immutable V10 inventory is checked by the service.
        internal static void CheckComponents(bool cloud){
            var self=Assembly.GetExecutingAssembly();
            bool cloudEntry=false,node=false,pty=false;
            using(var s=new StreamReader(self.GetManifestResourceStream("components.sha256"),Encoding.UTF8))
            using(var hash=SHA256.Create()){
                string line;
                while((line=s.ReadLine())!=null){
                    if(line.Length<67||line.Substring(64,2)!="  ")throw new InvalidDataException();
                    string file=Path.Combine(Bin,line.Substring(66));
                    if(!IsUnder(Bin,file) || (File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0)throw new InvalidDataException();
                    string full=Path.GetFullPath(file);
                    if(full.Equals(Path.Combine(Bin,"oracle","desktop-main.cjs"),StringComparison.OrdinalIgnoreCase))cloudEntry=true;
                    if(full.Equals(Path.Combine(Bin,"app","runtime","node.exe"),StringComparison.OrdinalIgnoreCase))node=true;
                    if(full.Equals(Path.Combine(Bin,"RolePty.exe"),StringComparison.OrdinalIgnoreCase))pty=true;
                    using(var f=File.OpenRead(file))
                        if(!String.Equals(BitConverter.ToString(hash.ComputeHash(f)).Replace("-",""),line.Substring(0,64),StringComparison.OrdinalIgnoreCase))
                            throw new InvalidDataException();
                }
            }
            if(!node || !pty || (cloud&&!cloudEntry))throw new InvalidDataException();
        }
        internal static Assembly Resolve(object sender, ResolveEventArgs e) {
            string name=new AssemblyName(e.Name).Name;
            if(name!="Microsoft.Web.WebView2.Core" && name!="Microsoft.Web.WebView2.WinForms")return null;
            return Assembly.LoadFrom(Path.Combine(Bin,name+".dll"));
        }
        internal static void Scrub() {
            foreach(string key in Environment.GetEnvironmentVariables().Keys) {
                string k=key.ToUpperInvariant();
                if(k.StartsWith("WEBVIEW2_")||k.StartsWith("JIEPAI_")||k.StartsWith("NODE_")||k.StartsWith("ELECTRON_"))
                    Environment.SetEnvironmentVariable(key,null);
            }
            Environment.SetEnvironmentVariable("NODE_DISABLE_COMPILE_CACHE","1");
        }

        [STAThread]
        static int Main(string[] args){
            try{
                SetDllDirectory("");
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Options o;
                try{o=new Options(args);}catch(DataRootException ex){
                    Error(ex.Message);
                    return 1;
                }catch(ArgumentException){
                    Error("启动参数不正确。可以直接双击节拍，演练模式不能载入执行、工程或通知许可。");
                    return 2;
                }
                Scrub();
                // Paired entry points share a single window. Mode still selects the right service.
                string appMode=o.Profile!=null?"app":o.Mode;
                SetCurrentProcessExplicitAppUserModelID("Light675.Jiepai."+appMode);
                string name=@"Local\Jiepai.W10."+ShortId(Options.Home.ToUpperInvariant())+"."+appMode;
                bool owns;
                using(var activate=new EventWaitHandle(false,EventResetMode.AutoReset,name+".activate"))
                using(var mutex=new Mutex(true,name,out owns)){
                    if(!owns){
                        activate.Set();
                        if(o.Grants.Count>0) Error("这个工作空间已打开，未更换现有权限。需要更换许可时，请先退出正在运行的节拍。");
                        return 0;
                    }
                    try{
                        try{CheckComponents(o.Profile!=null);}catch{
                            Error("程序文件缺失或与发布版本不一致。请在新的空目录完整解压桌面包，保留已有数据。");
                            return 3;
                        }
                        AppDomain.CurrentDomain.AssemblyResolve+=Resolve;
                        return Run(o,activate);
                    }finally{mutex.ReleaseMutex();}
                }
            }catch(Exception){
                Error("节拍无法启动。请检查应用目录、用户数据目录和 WebView2 运行时，或使用原来的入口。");
                return 1;
            }
        }
        [MethodImpl(MethodImplOptions.NoInlining)]
        static int Run(Options o,EventWaitHandle activate){
            using(var window=new DesktopWindow(o)){
                IntPtr h=window.Handle;
                var sub=ThreadPool.RegisterWaitForSingleObject(activate,(s,timeout)=>window.Queue(window.ActivateExisting),null,-1,false);
                try{
                    Application.ThreadException+=(s,e)=>window.Unhandled();
                    if(!o.Legacy)window.Show();
                    window.Queue(window.StartAsync);
                    Application.Run();
                    return window.Result;
                }finally{sub.Unregister(null);}
            }
        }
    }
}
