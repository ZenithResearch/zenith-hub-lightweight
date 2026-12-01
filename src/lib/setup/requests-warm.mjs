// One-use, short-lived in-memory page data. Normal server checks still own every action.
let warmed,timer;
export function saveWarmRequests(value,now=Date.now()){
 clearTimeout(timer);warmed={value,at:now};
 timer=setTimeout(()=>{warmed=undefined;timer=undefined;},30000);timer.unref?.();
}
export function takeWarmRequests(now=Date.now()){
 const prior=warmed;warmed=undefined;clearTimeout(timer);timer=undefined;
 return prior&&now-prior.at>=0&&now-prior.at<30000?prior.value:null;
}
