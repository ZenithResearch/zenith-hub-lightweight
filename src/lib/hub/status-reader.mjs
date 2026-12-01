/** Bounded process-memory display snapshots. Never an admission or mutation cache. */
export function createStatusReader({fetcher=(...args)=>globalThis.fetch(...args),clock=Date.now,maxAge=1000,retention=300000,timeout=20000,maxBytes=16*1024**2}={}){
 const entries=new Map(),listeners=new Set();
 const schemas=new Map([['/api/hub','zenith.hub-overview.v1'],['/api/setup','zenith.hub-setup.v1'],['/api/setup?view=welcome','zenith.hub-setup.v1'],['/api/matrix','zenith.hub-matrix.v1'],['/api/requests/inboxes','zenith.hub-inboxes.v2']]);
 const entry=url=>{if(!schemas.has(url))throw Error('unsupported_status_read');if(!entries.has(url))entries.set(url,{pending:null,value:null,at:0,epoch:0,scope:null});return entries.get(url);};
 const copy=value=>value===null?null:structuredClone(value);
 const changed=(reason,urls)=>{for(const listener of listeners){try{listener({reason,urls});}catch{/* A subscriber cannot break another consumer. */}}};
 function invalidate(urls=[...entries.keys()],reason='configuration'){
  for(const url of urls){const e=entry(url);e.epoch++;e.value=null;e.at=0;e.pending=null;}
  changed(reason,urls);
 }
 function peek(url){const e=entry(url),age=clock()-e.at;return e.value&&age>=0&&age<retention?copy(e.value):null;}
 function read(url,{signal,force=false}={}){
  if(signal?.aborted)return Promise.reject(signal.reason);
  const e=entry(url);
  if(!e.pending){
   if(!force&&e.value&&clock()-e.at>=0&&clock()-e.at<maxAge){const epoch=e.epoch;return Promise.resolve().then(()=>{if(e.epoch!==epoch)throw Error('status_superseded');return copy(e.value);});}
   const epoch=e.epoch;
   const pending=(async()=>{
    const response=await fetcher(url,{cache:'no-store',signal:AbortSignal.timeout(timeout)});
    if(!response.ok)throw Error('status_unavailable');
    const value=await response.json();if(value?.schema!==schemas.get(url))throw Error('incompatible_status');
    if(e.epoch!==epoch)throw Error('status_superseded');
    const scope=JSON.stringify([value.root||null,value.csrf||null]);
    if(e.scope&&e.scope!==scope){invalidate(undefined,'session');}
    e.scope=scope;
    // Bounds apply to retained display only. A valid oversize response is returned without retention.
    if(JSON.stringify(value).length*2<=maxBytes){e.value=copy(value);e.at=clock();}
    return {value,epoch:e.epoch};
   })().finally(()=>{if(e.pending===pending)e.pending=null;});
   e.pending=pending;
  }
  const pending=e.pending;
  return new Promise((resolve,reject)=>{
   const aborted=()=>{cleanup();reject(signal.reason);},cleanup=()=>signal?.removeEventListener('abort',aborted);
   signal?.addEventListener('abort',aborted,{once:true});
   pending.then(result=>{cleanup();if(!signal?.aborted){if(result.epoch!==e.epoch)reject(Error('status_superseded'));else resolve(copy(result.value));}},error=>{cleanup();reject(error);});
  });
 }
 return {read,peek,invalidate,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);}};
}
export const hubStatusReader=createStatusReader();
