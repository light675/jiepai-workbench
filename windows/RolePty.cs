using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32.SafeHandles;

namespace Jiepai {
    // This windowless helper owns one ConPTY. Only its pipes, never the
    // desktop application's handles, are available to the interactive CLI.
    internal static class RolePty {
        [StructLayout(LayoutKind.Sequential)]
        struct Coord { public short x,y; }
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
        struct ProcessInfo { public IntPtr process,thread; public uint pid,tid; }
        [StructLayout(LayoutKind.Sequential)]
        struct Limits {
            public long processTime,jobTime;
            public uint flags;
            public UIntPtr minWorkingSet,maxWorkingSet;
            public uint activeProcesses;
            public UIntPtr affinity;
            public uint priority,scheduling;
            public ulong reads,writes,other,readBytes,writeBytes,otherBytes;
            public UIntPtr processMemory,jobMemory,peakProcessMemory,peakJobMemory;
        }

        const string Kernel="kernel32.dll";
        [DllImport(Kernel)] static extern bool CreatePipe(out SafeFileHandle read,out SafeFileHandle write,IntPtr security,uint size);
        [DllImport(Kernel)] static extern int CreatePseudoConsole(Coord size,SafeFileHandle input,SafeFileHandle output,uint flags,out IntPtr pc);
        [DllImport(Kernel)] static extern int ResizePseudoConsole(IntPtr pc,Coord size);
        [DllImport(Kernel)] static extern void ClosePseudoConsole(IntPtr pc);
        [DllImport(Kernel)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
        [DllImport(Kernel)] static extern bool UpdateProcThreadAttribute(IntPtr list,uint flags,IntPtr key,IntPtr value,IntPtr size,IntPtr previous,IntPtr length);
        [DllImport(Kernel)] static extern void DeleteProcThreadAttributeList(IntPtr list);
        [DllImport(Kernel,CharSet=CharSet.Unicode)]
        static extern bool CreateProcessW(string exe,StringBuilder args,IntPtr pSecurity,IntPtr tSecurity,bool inherit,
            uint flags,IntPtr environment,string cwd,ref StartupInfoEx info,out ProcessInfo result);
        [DllImport(Kernel)] static extern IntPtr CreateJobObjectW(IntPtr security,IntPtr name);
        [DllImport(Kernel)] static extern bool SetInformationJobObject(IntPtr job,int kind,ref Limits info,int length);
        [DllImport(Kernel)] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
        [DllImport(Kernel)] static extern bool TerminateJobObject(IntPtr job,uint code);
        [DllImport(Kernel)] static extern bool TerminateProcess(IntPtr process,uint code);
        [DllImport(Kernel)] static extern uint ResumeThread(IntPtr thread);
        [DllImport(Kernel)] static extern uint WaitForSingleObject(IntPtr process,uint ms);
        [DllImport(Kernel)] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
        [DllImport(Kernel)] static extern bool CloseHandle(IntPtr handle);
        [DllImport(Kernel)] static extern bool SetStdHandle(int which,IntPtr handle);

        static readonly object Gate=new object();
        static IntPtr pc,job;
        static readonly Encoding Utf8=new UTF8Encoding(false,true);
        static void Require(bool ok){ if(!ok)throw new IOException(); }
        static Coord Size(BinaryReader r){
            var c=new Coord{x=r.ReadInt16(),y=r.ReadInt16()};
            Require(c.x>0&&c.y>0);return c;
        }
        static byte[] Bytes(BinaryReader r){
            int n=r.ReadInt32();
            var bytes=r.ReadBytes(n);
            Require(bytes.Length==n);
            return bytes;
        }
        // Windows CreateProcessW takes a command line, not argv. Quote each
        // argument for the CRT, including empty arguments and trailing slashes.
        static void Append(StringBuilder line,string value){
            if(line.Length>0)line.Append(' ');
            line.Append('"');
            int slashes=0;
            foreach(char c in value){
                if(c=='\\'){slashes++;continue;}
                line.Append('\\',c=='"'?slashes*2+1:slashes);
                line.Append(c);slashes=0;
            }
            line.Append('\\',slashes*2).Append('"');
        }
        static IntPtr Launch(string exe,StringBuilder line){
            var attr=new StartupInfoEx{size=Marshal.SizeOf(typeof(StartupInfoEx))};
            IntPtr bytes=IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero,1,0,ref bytes);
            Require(bytes!=IntPtr.Zero);
            attr.attributes=Marshal.AllocHGlobal(bytes);
            bool ready=false;
            try{
                ready=InitializeProcThreadAttributeList(attr.attributes,1,0,ref bytes);
                Require(ready);
                Require(UpdateProcThreadAttribute(attr.attributes,0,new IntPtr(0x20016),pc,new IntPtr(IntPtr.Size),IntPtr.Zero,IntPtr.Zero));
                ProcessInfo child;
                // EXTENDED_STARTUPINFO_PRESENT | CREATE_SUSPENDED. Assign the
                // job before the child can create a process of its own.
                Require(CreateProcessW(exe,line,IntPtr.Zero,IntPtr.Zero,false,0x80004,IntPtr.Zero,null,ref attr,out child));
                try{
                    Require(AssignProcessToJobObject(job,child.process));
                    Require(ResumeThread(child.thread)!=UInt32.MaxValue);
                    return child.process;
                }catch{
                    TerminateProcess(child.process,125);CloseHandle(child.process);throw;
                }finally{CloseHandle(child.thread);}
            }finally{
                if(ready)DeleteProcThreadAttributeList(attr.attributes);
                Marshal.FreeHGlobal(attr.attributes);
            }
        }
        static void Stop(){
            lock(Gate)if(job!=IntPtr.Zero)TerminateJobObject(job,130);
        }
        static void PumpInput(BinaryReader r,SafeFileHandle writer){
            try{
                using(var input=new FileStream(writer,FileAccess.Write)){
                    for(;;){
                        int op=r.ReadByte();
                        if(op==1){
                            byte[] b=Bytes(r);
                            input.Write(b,0,b.Length);input.Flush();
                        }else if(op==2){
                            Coord c=Size(r);
                            lock(Gate){
                                if(pc==IntPtr.Zero)return;
                                Require(ResizePseudoConsole(pc,c)==0);
                            }
                        }else return;
                    }
                }
            }catch(IOException){}
            finally{Stop();}
        }
        static void PumpOutput(SafeFileHandle reader,Stream target){
            try{
                using(var source=new FileStream(reader,FileAccess.Read))
                using(target){
                    source.CopyTo(target);
                    target.Flush();
                }
            }catch(IOException){Stop();}
        }
        static int Main(){
            try{
                var r=new BinaryReader(Console.OpenStandardInput());
                var size=Size(r);
                int count=r.ReadInt32();
                Require(count>0);
                string exe=Utf8.GetString(Bytes(r));
                var line=new StringBuilder();
                Append(line,exe);
                for(int i=1;i<count;i++)Append(line,Utf8.GetString(Bytes(r)));
                job=CreateJobObjectW(IntPtr.Zero,IntPtr.Zero);
                Require(job!=IntPtr.Zero);
                var limits=new Limits{flags=0x2000}; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                Require(SetInformationJobObject(job,9,ref limits,Marshal.SizeOf(typeof(Limits))));
                SafeFileHandle readInput,writeInput,readOutput,writeOutput;
                Require(CreatePipe(out readInput,out writeInput,IntPtr.Zero,0));
                Require(CreatePipe(out readOutput,out writeOutput,IntPtr.Zero,0));
                using(readInput)using(writeOutput)
                    Require(CreatePseudoConsole(size,readInput,writeOutput,0,out pc)==0);
                var stdout=Console.OpenStandardOutput();
                // A console child can inherit redirected standard handles
                // despite bInheritHandles=false. Never let the CLI read the
                // control pipe directly or bypass ConPTY for its output.
                for(int key=-10;key>=-12;key--)Require(SetStdHandle(key,IntPtr.Zero));
                var output=new Thread(()=>PumpOutput(readOutput,stdout)){IsBackground=true};
                output.Start();
                var process=Launch(exe,line);
                var input=new Thread(()=>PumpInput(r,writeInput)){IsBackground=true};
                input.Start();
                Require(WaitForSingleObject(process,UInt32.MaxValue)==0);
                uint code;
                Require(GetExitCodeProcess(process,out code));
                CloseHandle(process);
                IntPtr terminal;
                lock(Gate){
                    CloseHandle(job);job=IntPtr.Zero;
                    terminal=pc;pc=IntPtr.Zero;
                }
                // Closing ConPTY can block while it paints its final screen.
                // The output pump must keep draining until EOF.
                ClosePseudoConsole(terminal);
                output.Join();
                return unchecked((int)code);
            }catch{
                // Avoid diagnostics containing the user's command line.
                return 125;
            }
        }
    }
}
