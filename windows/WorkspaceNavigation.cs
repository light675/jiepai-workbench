using Microsoft.Web.WebView2.Core;

namespace Jiepai {
    internal sealed partial class WorkspacePane {
        // Four constant, top-level, user-initiated links. Cancel them before they reach
        // HTTP. There is no web message handler, command parser or second app instance.
        void WorkspaceNavigation(CoreWebView2 web,int epoch,string url){
            if(opt.Profile==null||!selected||!loaded||!Visible||requesting||closing||ended||
               !Alive(view)||view.CoreWebView2!=web||!SafePage(web.Source)||epoch!=serviceEpoch&&!offline)return;
            string root=opt.Origin+"/?jp-workspace=";
            if(url!=root+"local"&&url!=root+"cloud"&&url!=root+"windows"&&url!=root+"retry")return;
            Queue(()=>{
                if(!selected||!loaded||!Visible||requesting||closing||ended||!Alive(view)||
                   view.CoreWebView2!=web||!SafePage(web.Source)||epoch!=serviceEpoch&&!offline)return;
                if(url==root+"local"||url==root+"cloud"){
                    host.ChangeWorkspace(this,url==root+"cloud");return;
                }
                if(!opt.Cloud||host.delivering)return;
                if(url==root+"retry"){if(offline)RetryCloud();return;}
                if(offline||!ready||choosing)return;
                if(testing)CancelTest();else SelectTest();
            });
        }
    }
}
