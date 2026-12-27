using System;
using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace Jiepai {
    internal sealed partial class WorkspacePane {
        bool CurrentPage(CoreWebView2 web,int epoch){
            return !closing&&!ended&&loaded&&opt.Profile!=null&&epoch==serviceEpoch&&Alive(view)&&
                view.CoreWebView2==web&&SafePage(web.Source)&&!offline;
        }
        // Legacy create forms signal a user gesture with a nonce. This request is always
        // consumed here. The draft is fetched once and does not leave the owning process.
        void ProjectWindow(CoreWebView2 web,int epoch,CoreWebView2NewWindowRequestedEventArgs e){
            e.Handled=true;
            if(!e.IsUserInitiated||!selected||!Visible||requesting||!CurrentPage(web,epoch)||!SafePage(e.Uri))return;
            const string start="#jp-create-";
            string hash=new Uri(e.Uri).Fragment;
            if(!hash.StartsWith(start,StringComparison.Ordinal))return;
            string nonce=hash.Substring(start.Length);
            if(!Regex.IsMatch(nonce,@"\A[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\z"))return;
            Queue(()=>SendProject(web,epoch,nonce));
        }
        async void SendProject(CoreWebView2 web,int epoch,string nonce){
            if(!CurrentPage(web,epoch))return;
            string result="busy";
            bool owned=!host.delivering&&!requesting&&selected;
            if(owned)host.delivering=true;
            try{
                if(owned){
                    string data=await web.ExecuteScriptAsync("window.JiepaiPeer.take('"+nonce+"')");
                    if(CurrentPage(web,epoch)&&selected&&!String.IsNullOrEmpty(data)&&data[0]=='{'&&Encoding.UTF8.GetByteCount(data)<=2*1024*1024){
                        result=await host.Deliver(this,nonce,Convert.ToBase64String(Encoding.UTF8.GetBytes(data)));
                    }else result="error";
                }
            }catch{result=host.deliveryStarted?"uncertain":"error";}
            finally{
                if(owned){host.deliveryStarted=false;host.delivering=false;}
            }
            try{
                if(CurrentPage(web,epoch))await web.ExecuteScriptAsync("window.JiepaiPeer.finish('"+nonce+"','"+result+"')");
            }catch{ /* No second delivery on a lost acknowledgement. */ }
        }
        internal async Task<string> ReceiveProject(string nonce,string encoded,Stopwatch clock){
            int epoch=serviceEpoch;
            if(!selected||offline||!loaded||!Alive(view))return "offline";
            var web=view.CoreWebView2;
            if(!CurrentPage(web,epoch))return "error";
            // Encode the JSON as an inert string. The destination repeats schema, ID,
            // secret, draft and concurrent-editor checks before it can write anything.
            string request="window.JiepaiPeer.receive('"+nonce+"',JSON.parse(new TextDecoder().decode(Uint8Array.from(atob('"+
                encoded+"'),c=>c.charCodeAt(0)))))";
            string value=await web.ExecuteScriptAsync(request);
            if(value=="\"accepted\""){
                while(clock.ElapsedMilliseconds<66000&&CurrentPage(web,epoch)){
                    await Task.Delay(150);
                    if(!CurrentPage(web,epoch))break;
                    value=await web.ExecuteScriptAsync("window.JiepaiPeer.status('"+nonce+"')");
                    if(value!="\"working\"")break;
                }
            }
            switch(value){
                case "\"ok\"":return "ok";
                case "\"pending\"":return "pending";
                case "\"busy\"":return "busy";
                case "\"error\"":return "error";
                default:return "uncertain";
            }
        }
    }

    internal sealed partial class DesktopWindow {
        internal async Task<string> Deliver(WorkspacePane source,string nonce,string encoded){
            if(ended||closing||requesting||source!=current||!delivering)return "busy";
            var target=GetWorkspace(!source.opt.Cloud);
            if(target.offline||target.reconnecting)return "offline";
            string result="error";
            var clock=Stopwatch.StartNew();
            try{
                Display(target);
                while(!target.loaded&&!target.offline&&!target.stopped&&current==target&&
                      !closing&&!ended&&clock.ElapsedMilliseconds<35000)await Task.Delay(110);
                if(current!=target||closing||ended||target.offline||!target.loaded||source.offline)
                    return result="offline";
                deliveryStarted=true;
                result=await target.ReceiveProject(nonce,encoded,clock);
                return result;
            }finally{
                // A failed transfer returns to the original form. Neither pane is navigated away.
                if(result!="ok"&&result!="pending"&&current==target&&!closing&&!ended)Display(source);
            }
        }
    }
}
