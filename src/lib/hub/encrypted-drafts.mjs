/** Tab-scoped encrypted drafts only. No credentials, timelines or Matrix encryption keys. */
const prefix='zenith.hub.encrypted-draft.v1:',ttl=86400000,maxBytes=256000;
const clean=value=>Object.fromEntries(Object.entries(value&&typeof value==='object'&&!Array.isArray(value)?value:{}).slice(-100).filter(([k,v])=>k.length<=3000&&typeof v==='string'&&v.length<=4000&&v.trim()));
const b64=bytes=>btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
const bytes=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
export function createEncryptedDrafts({storage,key,crypto=globalThis.crypto,clock=Date.now}={}){
 const queue=new Map();
 const name=async scope=>prefix+b64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(scope))));
 return {
  async read(scope){
   try{const raw=storage.getItem(await name(scope));if(!raw||raw.length>maxBytes)return {};const v=JSON.parse(raw);if(v.schema!=='zenith.hub-encrypted-draft.v1'||!Number.isFinite(v.savedAt)||clock()-v.savedAt<0||clock()-v.savedAt>ttl)return {};
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(v.iv),additionalData:new TextEncoder().encode(scope+'|'+v.savedAt)},await key(),bytes(v.ciphertext));return clean(JSON.parse(new TextDecoder().decode(plain)));
   }catch(error){throw new Error('draft_cache_unavailable',{cause:error});}
  },
  write(scope,value){
   const snapshot=clean(value),prior=queue.get(scope)||Promise.resolve();
   const work=prior.catch(()=>{}).then(async()=>{const id=await name(scope);if(!Object.keys(snapshot).length){storage.removeItem(id);return;}const plain=new TextEncoder().encode(JSON.stringify(snapshot));if(plain.byteLength>128000){storage.removeItem(id);throw Error('draft_cache_too_large');}const savedAt=clock(),iv=crypto.getRandomValues(new Uint8Array(12)),ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(scope+'|'+savedAt)},await key(),plain);const raw=JSON.stringify({schema:'zenith.hub-encrypted-draft.v1',savedAt,iv:b64(iv),ciphertext:b64(new Uint8Array(ciphertext))});if(raw.length<=maxBytes)storage.setItem(id,raw);});
   queue.set(scope,work);const clear=()=>{if(queue.get(scope)===work)queue.delete(scope);};work.then(clear,clear);return work;
  }
 };
}
let browserCache;
async function browserKey(){
 // One dedicated, non-exportable browser-origin key; tab payloads stay in sessionStorage.
 const id='draft-v1';
 const generated=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 return new Promise((resolve,reject)=>{const open=indexedDB.open('zenith-hub-draft-keys',1);open.onupgradeneeded=()=>open.result.createObjectStore('keys');open.onerror=()=>reject(open.error);open.onsuccess=()=>{const db=open.result,tx=db.transaction('keys','readwrite'),store=tx.objectStore('keys'),request=store.get(id);let result;request.onsuccess=()=>{result=request.result;if(!result){result=generated;store.put(result,id);}};tx.oncomplete=()=>{db.close();resolve(result);};tx.onerror=()=>{db.close();reject(tx.error);};};});
}
export function browserEncryptedDrafts(){
 if(!browserCache){let cachedKey;browserCache=createEncryptedDrafts({storage:sessionStorage,key:()=>cachedKey ||= browserKey()});}return browserCache;
}
