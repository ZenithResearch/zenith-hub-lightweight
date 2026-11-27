/** One delivery consumer per credential. Discovery never advances a second cursor. */
import {createHash} from 'node:crypto';
const key=Symbol.for('zenith.hub.matrix.sync-owners.v1'),owners=globalThis[key] ||= new Map();
const id=(base,token)=>createHash('sha256').update(base+'\0'+token).digest('hex');
export function registerSyncOwner(base,token,sync){
 const k=id(base,token),before=owners.get(k),ready=before?.reading?.catch(()=>{})||Promise.resolve();
 const entry={sync,ready};owners.set(k,entry);
 return {ready,release:()=>{if(owners.get(k)===entry)owners.delete(k);}};
}
export async function matrixSyncView(base,token,read){
 const k=id(base,token),entry=owners.get(k);
 if(entry?.sync){await entry.ready;return entry.sync();}
 if(entry?.reading)return entry.reading;
 const initial={reading:Promise.resolve().then(read)};owners.set(k,initial);
 try{return await initial.reading;}finally{if(owners.get(k)===initial)owners.delete(k);}
}
