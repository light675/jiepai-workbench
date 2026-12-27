using System;
using System.IO;
using System.IO.MemoryMappedFiles;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Jiepai {
    // One short-lived, user-protected draft per profile and destination. No disk file,
    // browser credential, process argument or network listener carries project data.
    internal sealed class ProjectChannel : IDisposable {
        const int Offset=16, Maximum=2*1024*1024;
        readonly MemoryMappedFile map;
        readonly MemoryMappedViewAccessor view;
        readonly byte[] entropy;
        public string Nonce {get;private set;}
        public string Encoded {get;private set;}
        public int State {get{return view.ReadInt32(0);}}
        static readonly string[] results={"waiting","working","ok","pending","busy","error","uncertain"};
        public string Result {get{int n=State;return n>=2&&n<results.Length?results[n]:"uncertain";}}
        public static bool IsNonce(string n){
            return n!=null&&Regex.IsMatch(n,@"\A[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\z");
        }
        ProjectChannel(string name,bool create){
            entropy=Encoding.UTF8.GetBytes(name);
            map=create?MemoryMappedFile.CreateNew(name,Maximum+Offset):MemoryMappedFile.OpenExisting(name);
            try{view=map.CreateViewAccessor(0,Maximum+Offset,MemoryMappedFileAccess.ReadWrite);}
            catch{map.Dispose();throw;}
        }
        public static ProjectChannel Send(string name,string nonce,string json){
            if(!IsNonce(nonce)||String.IsNullOrEmpty(json)||json[0]!='{'||json.Length>Maximum)throw new InvalidDataException();
            var channel=new ProjectChannel(name,true);
            try{
                var bytes=Encoding.UTF8.GetBytes(nonce+"\n"+DateTime.UtcNow.Ticks+"\n"+json);
                if(bytes.Length>Maximum-2048)throw new InvalidDataException();
                var cipher=ProtectedData.Protect(bytes,channel.entropy,DataProtectionScope.CurrentUser);
                if(cipher.Length>Maximum)throw new InvalidDataException();
                channel.view.WriteArray(Offset,cipher,0,cipher.Length);
                channel.view.Write(4,cipher.Length);
                return channel;
            }catch{channel.Dispose();throw;}
        }
        public static ProjectChannel Receive(string name){
            ProjectChannel c;
            try{c=new ProjectChannel(name,false);}catch(FileNotFoundException){return null;}
            try{
                int n=c.view.ReadInt32(4);
                if(c.State!=0||n<=0||n>Maximum){c.Dispose();return null;}
                var cipher=new byte[n];
                if(c.view.ReadArray(Offset,cipher,0,n)!=n)throw new InvalidDataException();
                var bytes=ProtectedData.Unprotect(cipher,c.entropy,DataProtectionScope.CurrentUser);
                if(bytes.Length>Maximum)throw new InvalidDataException();
                var parts=new UTF8Encoding(false,true).GetString(bytes).Split(new[]{'\n'},3);
                long stamp,now=DateTime.UtcNow.Ticks;
                if(parts.Length!=3||!IsNonce(parts[0])||!Int64.TryParse(parts[1],out stamp)||
                    stamp>now||stamp<now-TimeSpan.TicksPerSecond*40||!parts[2].StartsWith("{",StringComparison.Ordinal))
                    throw new InvalidDataException();
                c.Nonce=parts[0];
                c.Encoded=Convert.ToBase64String(Encoding.UTF8.GetBytes(parts[2]));
                // Only the destination's single UI thread opens this mailbox.
                c.view.Write(0,1);
                return c;
            }catch{c.Dispose();throw;}
        }
        public void Finish(string result){
            int n=Array.IndexOf(results,result);
            view.Write(0,n>=2?n:6);
        }
        public void Dispose(){view.Dispose();map.Dispose();}
    }
}
