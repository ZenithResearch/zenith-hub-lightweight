/** Visibility-aware scheduling only; the shared reader owns cancellation and coalescing. */
export function visiblePoll(read,{interval=15000,document:doc=globalThis.document,window:win=globalThis.window,schedule=setInterval,cancel=clearInterval,clock=Date.now}={}){
 let disposed=false,pending=false,last=-Infinity;
 const refresh=()=>{if(disposed||doc.hidden||pending||clock()-last<500)return;last=clock();pending=true;Promise.resolve().then(read).catch(()=>{}).finally(()=>{pending=false;});};
 const timer=schedule(refresh,interval);doc.addEventListener('visibilitychange',refresh);win.addEventListener('focus',refresh);refresh();
 return ()=>{disposed=true;cancel(timer);doc.removeEventListener('visibilitychange',refresh);win.removeEventListener('focus',refresh);};
}
