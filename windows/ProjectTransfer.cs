using System;
using System.IO;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace Jiepai {
    internal sealed partial class DesktopWindow {
        bool forwarding,receiving;
        string Mailbox(bool cloud){
            var id=Program.ShortId((Options.Home+"\n"+opt.Profile).ToUpperInvariant());
            return @"Local\Jiepai.W10.New."+id+(cloud?".cloud":".local");
        }
        bool CurrentPage(CoreWebView2 web,int epoch){
            return !closing&&!ended&&loaded&&opt.Profile!=null&&epoch==serviceEpoch&&Alive(view)&&
                view.CoreWebView2==web&&SafePage(web.Source)&&!offline;
        }
        void ProjectWindow(CoreWebView2 web,int epoch,CoreWebView2NewWindowRequestedEventArgs e){
            e.Handled=true;
            if(!e.IsUserInitiated||!CurrentPage(web,epoch)||!SafePage(e.Uri))return;
            const string start="#jp-create-";
            string hash=new Uri(e.Uri).Fragment;
            if(!hash.StartsWith(start,StringComparison.Ordinal))return;
            string nonce=hash.Substring(start.Length);
            if(!ProjectChannel.IsNonce(nonce))return;
            Queue(()=>SendProject(web,epoch,nonce));
        }
        async void SendProject(CoreWebView2 web,int epoch,string nonce){
            if(forwarding||!CurrentPage(web,epoch))return;
            forwarding=true;
            string result="error";
            try{
                string data=await web.ExecuteScriptAsync("window.JiepaiPeer.take('"+nonce+"')");
                if(!CurrentPage(web,epoch)||String.IsNullOrEmpty(data)||data[0]!='{')return;
                using(var box=ProjectChannel.Send(Mailbox(!opt.Cloud),nonce,data)){
                    StartOther((opt.Cloud?"--profile \"":"--cloud \"")+opt.Profile+"\"");
                    // A sender never retries after a lost confirmation.
                    result="offline";
                    for(int i=0;i<330&&CurrentPage(web,epoch);i++){
                        await Task.Delay(200);
                        int state=box.State;
                        if(state>=2){result=box.Result;break;}
                        if(state==1)result="uncertain";
                        if(i>=200&&state==0)break;
                    }
                }
            }catch(IOException){result="busy";}
            catch{result="error";}
            finally{forwarding=false;}
            try{if(CurrentPage(web,epoch))
                await web.ExecuteScriptAsync("window.JiepaiPeer.finish('"+nonce+"','"+result+"')");}catch{}
        }
        async void AcceptProject(){
            if(receiving||opt.Profile==null||!loaded||!Alive(view)||offline)return;
            var web=view.CoreWebView2;
            int epoch=serviceEpoch;
            if(!CurrentPage(web,epoch))return;
            receiving=true;
            try{
                using(var box=ProjectChannel.Receive(Mailbox(opt.Cloud))){
                    if(box==null)return;
                    string result="uncertain";
                    try{
                        string request="window.JiepaiPeer.receive('"+box.Nonce+"',JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('"+
                            box.Encoded+"'),c=>c.charCodeAt(0)))))";
                        string value=await web.ExecuteScriptAsync(request);
                        if(value=="\"accepted\""){
                            for(int i=0;i<300&&CurrentPage(web,epoch);i++){
                                await Task.Delay(160);
                                if(!CurrentPage(web,epoch))break;
                                value=await web.ExecuteScriptAsync("window.JiepaiPeer.status('"+box.Nonce+"')");
                                if(value!="\"working\"")break;
                            }
                        }
                        if(value=="\"ok\"")result="ok";
                        if(value=="\"pending\"")result="pending";
                        if(value=="\"busy\"")result="busy";
                        if(value=="\"error\"")result="error";
                    }finally{box.Finish(result);}
                }
            }catch{ /* A foreign, stale or invalid request must never be executed. */ }
            finally{receiving=false;}
        }
    }
}
