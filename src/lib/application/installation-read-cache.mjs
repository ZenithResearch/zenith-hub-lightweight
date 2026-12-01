/** Owner-local byte-verification reuse. Never issues inspection proof or write authority. */
import {checkWitness} from '../objects/file-witness.mjs';
import {timeEntry} from './entry-timing.mjs';
export function createInstallationReadCache({verify,clock=Date.now,maxEntries=8,maxBytes=4*1024**2,deepAfter=15*60*1000,schedule=setTimeout,cancel=clearTimeout}={}){
 const entries=new Map(),pending=new Map(),timers=new Set();let epoch=0,closed=false;
 const copy=v=>structuredClone(v);
 const check=value=>timeEntry('filesystem.installationMetadata',()=>checkWitness(value.witness));
 async function scan(key,software,release){
  if(pending.has(key))return copy(await pending.get(key));
  const generation=epoch,work=(async()=>{
   let facts=await timeEntry('scan.navigationContent',()=>verify(software,{release,captureWitness:true}));
   if(facts.state==='present'&&facts.witness){await check(facts);facts={...facts,contentVerifiedAt:new Date(clock()).toISOString()};if(!closed&&generation===epoch){const value=copy(facts);const bytes=Buffer.byteLength(JSON.stringify(value));entries.delete(key);if(bytes<=maxBytes){entries.set(key,{value,bytes,at:clock()});while(entries.size>maxEntries||[...entries.values()].reduce((n,e)=>n+e.bytes,0)>maxBytes)entries.delete(entries.keys().next().value);}}}
   else entries.delete(key);
   return facts;
  })();pending.set(key,work);try{return copy(await work);}finally{if(pending.get(key)===work)pending.delete(key);}
 }
 return {
  async read(key,software,release,{fresh=false}={}){
   if(closed)throw Error('installation_cache_closed');
   const prior=entries.get(key);
   if(prior&&!fresh){
    try{await check(prior.value);}catch{entries.delete(key);return scan(key,software,release);}
    entries.delete(key);entries.set(key,prior);
    // Deep checks are bounded background work, never a timer-driven navigation prerequisite.
    if(clock()-prior.at>=deepAfter&&!prior.scheduled){prior.scheduled=true;const timer=schedule(()=>{timers.delete(timer);if(!closed)void scan(key,software,release).catch(()=>{entries.delete(key);});},0);timer?.unref?.();timers.add(timer);}
    return copy(prior.value);
   }
   return scan(key,software,release);
  },
  close(){closed=true;epoch++;entries.clear();for(const t of timers)cancel(t);timers.clear();},
  status(){return {entries:entries.size,bytes:[...entries.values()].reduce((n,e)=>n+e.bytes,0),pending:pending.size};}
 };
}
