/** Short-lived, in-memory display snapshots. Mutations never use this cache as authority. */
export function createStatusReader({fetcher=globalThis.fetch,clock=Date.now,maxAge=1000,retention=30000,timeout=20000}={}){
 const entries=new Map();
 const allowed=new Set(['/api/hub','/api/setup']);
 const entry=url=>{if(!allowed.has(url))throw Error('unsupported_status_read');if(!entries.has(url))entries.set(url,{pending:null,value:null,at:0,epoch:0});return entries.get(url);};
 const copy=value=>value===null?null:structuredClone(value);
 function peek(url){const e=entry(url);return e.value&&clock()-e.at<retention?copy(e.value):null;}
 function read(url,{signal,force=false}={}){
  if(signal?.aborted)return Promise.reject(signal.reason);
  const e=entry(url);
  if(!e.pending){
   if(!force&&e.value&&clock()-e.at<maxAge)return Promise.resolve(copy(e.value));
   const epoch=e.epoch;
   const pending=(async()=>{
    const response=await fetcher(url,{cache:'no-store',signal:AbortSignal.timeout(timeout)});
    if(!response.ok)throw Error('status_unavailable');
    const value=await response.json(),schema=url==='/api/hub'?'zenith.hub-overview.v1':'zenith.hub-setup.v1';
    if(value?.schema!==schema)throw Error('incompatible_status');
    if(e.epoch===epoch){e.value=copy(value);e.at=clock();}return value;
   })().finally(()=>{if(e.pending===pending)e.pending=null;});
   e.pending=pending;
  }
  // Leaving one page must not cancel a read still needed by the shared HUD or next page.
  const pending=e.pending;
  return new Promise((resolve,reject)=>{
   const aborted=()=>{cleanup();reject(signal.reason);},cleanup=()=>signal?.removeEventListener('abort',aborted);
   signal?.addEventListener('abort',aborted,{once:true});
   pending.then(value=>{cleanup();if(!signal?.aborted)resolve(copy(value));},error=>{cleanup();reject(error);});
  });
 }
 function invalidate(){for(const e of entries.values()){e.epoch++;e.value=null;e.at=0;e.pending=null;}}
 return {read,peek,invalidate};
}
export const hubStatusReader=createStatusReader();
