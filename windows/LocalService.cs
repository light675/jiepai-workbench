using System;
using System.ComponentModel;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Win32.SafeHandles;

namespace Jiepai {
    // The packaged Node runtime accepts commands only on stdin. DETACHED_PROCESS avoids
    // allocating a Windows console at all. Limit handle inheritance to the three pipe ends.
    internal static class LocalService {
        const uint DetachedProcess=0x8,ExtendedStartupInfoPresent=0x80000;
        const uint UseShowWindow=1,UseStdHandles=0x100;
        static readonly IntPtr HandleList=new IntPtr(0x20002);
        [StructLayout(LayoutKind.Sequential)]
        struct StartupInfoEx {
            public int size;
            public IntPtr reserved,desktop,title;
            public int x,y,width,height,charsX,charsY,fill;
            public uint flags;
            public short show,reservedSize;
            public IntPtr reservedBytes,input,output,error,attributes;
        }
        [StructLayout(LayoutKind.Sequential)]
        struct ProcessInfo {
            public IntPtr process,thread;
            public uint processId,threadId;
        }
        [DllImport("kernel32.dll",SetLastError=true)]
        static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr bytes);
        [DllImport("kernel32.dll",SetLastError=true)]
        static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr key,IntPtr value,IntPtr size,IntPtr previous,IntPtr length);
        [DllImport("kernel32.dll")]
        static extern void DeleteProcThreadAttributeList(IntPtr list);
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern bool CreateProcessW(string app,StringBuilder args,IntPtr pSecurity,IntPtr tSecurity,bool inherit,
            uint flags,IntPtr environment,string cwd,ref StartupInfoEx info,out ProcessInfo result);
        [DllImport("kernel32.dll")]
        static extern uint WaitForSingleObject(SafeWaitHandle process,uint milliseconds);
        [DllImport("kernel32.dll")]
        static extern bool CloseHandle(IntPtr handle);

        static SafeWaitHandle Spawn(Options opt,IntPtr input,IntPtr output,IntPtr error){
            string file=Path.Combine(Program.Bin,"app","runtime","node.exe");
            string entry=opt.Cloud ? Path.Combine(Program.Bin,"oracle","desktop-main.cjs") : Path.Combine(Program.Bin,"host.cjs");
            var cmd=new StringBuilder("\""+file+"\" \""+entry+"\"");
            if(opt.Cloud)cmd.Append(" \"").Append(opt.Profile).Append("\"");
            var info=new StartupInfoEx {size=Marshal.SizeOf(typeof(StartupInfoEx)),flags=UseStdHandles|UseShowWindow,
                input=input,output=output,error=error,show=0};
            IntPtr bytes=IntPtr.Zero,handles=IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref bytes);
            if(bytes.ToInt64()<=0)throw new Win32Exception();
            bool ready=false;
            info.attributes=Marshal.AllocHGlobal(bytes);
            try{
                ready=InitializeProcThreadAttributeList(info.attributes,1,0,ref bytes);
                if(!ready)throw new Win32Exception();
                handles=Marshal.AllocHGlobal(3*IntPtr.Size);
                Marshal.Copy(new[]{input,output,error},0,handles,3);
                if(!UpdateProcThreadAttribute(info.attributes,0,HandleList,handles,new IntPtr(3*IntPtr.Size),IntPtr.Zero,IntPtr.Zero))
                    throw new Win32Exception();
                ProcessInfo result;
                if(!CreateProcessW(file,cmd,IntPtr.Zero,IntPtr.Zero,true,DetachedProcess|ExtendedStartupInfoPresent,
                    IntPtr.Zero,Program.Bin,ref info,out result))throw new Win32Exception();
                CloseHandle(result.thread);
                return new SafeWaitHandle(result.process,true);
            }finally{
                if(ready)DeleteProcThreadAttributeList(info.attributes);
                Marshal.FreeHGlobal(info.attributes);
                if(handles!=IntPtr.Zero)Marshal.FreeHGlobal(handles);
            }
        }

        public static StreamWriter Start(Options opt,Action<string> signal,Action closed){
            AnonymousPipeServerStream input=null,output=null,error=null;
            SafeWaitHandle process=null;
            try{
                input=new AnonymousPipeServerStream(PipeDirection.Out,HandleInheritability.Inheritable);
                output=new AnonymousPipeServerStream(PipeDirection.In,HandleInheritability.Inheritable);
                error=new AnonymousPipeServerStream(PipeDirection.In,HandleInheritability.Inheritable);
                process=Spawn(opt,input.ClientSafePipeHandle.DangerousGetHandle(),
                    output.ClientSafePipeHandle.DangerousGetHandle(),error.ClientSafePipeHandle.DangerousGetHandle());
                input.DisposeLocalCopyOfClientHandle();
                output.DisposeLocalCopyOfClientHandle();
                error.DisposeLocalCopyOfClientHandle();
                var writer=new StreamWriter(input,new UTF8Encoding(false)){AutoFlush=true};
                if(opt.Cloud)writer.NewLine="\n";
                Task.Run(()=>{
                    using(error)try{error.CopyTo(Stream.Null);}catch(IOException){}
                });
                Task.Run(()=>{
                    using(process){
                        try{
                            using(var reader=new StreamReader(output,Encoding.UTF8)){
                                string line;
                                while((line=reader.ReadLine())!=null){
                                    if(line.StartsWith("JP1 ",StringComparison.Ordinal))signal(line.Substring(4));
                                }
                            }
                        }catch(IOException){}
                        WaitForSingleObject(process,0xffffffff);
                    }
                    closed();
                });
                return writer;
            }catch{
                if(input!=null)input.Dispose();
                if(output!=null)output.Dispose();
                if(error!=null)error.Dispose();
                if(process!=null)process.Dispose();
                throw;
            }
        }
    }
}
