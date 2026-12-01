import test from 'node:test';
import assert from 'node:assert/strict';
import {createStatusReader} from '../../src/lib/hub/status-reader.mjs';
const snapshot=(revision=1)=>({schema:'zenith.hub-overview.v1',revision,resources:[{key:'retained'}]});
const response=value=>({ok:true,json:async()=>value});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('overlapping page reads share one request while caller cancellation stays isolated',async()=>{
 const next=deferred();let calls=0;const reader=createStatusReader({fetcher:()=>{calls++;return next.promise;}}),abort=new AbortController();
 const first=reader.read('/api/hub',{signal:abort.signal}),second=reader.read('/api/hub');abort.abort();
 await assert.rejects(first,{name:'AbortError'});next.resolve(response(snapshot()));
 assert.equal((await second).revision,1);assert.equal(calls,1);
 const cached=reader.peek('/api/hub');cached.resources[0].key='mutated';assert.equal(reader.peek('/api/hub').resources[0].key,'retained');
 const third=await reader.read('/api/hub');third.resources.length=0;assert.equal(calls,1);assert.equal(reader.peek('/api/hub').resources.length,1);
});
test('retained display state expires, failures retry, and incompatible responses are never retained',async()=>{
 let now=0,calls=0;const reader=createStatusReader({clock:()=>now,fetcher:async()=>{calls++;if(calls===2)throw Error('offline');return response(calls===3?{schema:'wrong'}:snapshot(calls));}});
 await reader.read('/api/hub');now=1001;await assert.rejects(reader.read('/api/hub'),/offline/);
 assert.equal(reader.peek('/api/hub').revision,1);await assert.rejects(reader.read('/api/hub'),/incompatible_status/);
 assert.equal(reader.peek('/api/hub').revision,1);now=30001;assert.equal(reader.peek('/api/hub'),null);
 assert.equal((await reader.read('/api/hub')).revision,4);
});
test('mutation invalidation cannot be overwritten or cleared by an earlier read',async()=>{
 const old=deferred(),fresh=deferred();let calls=0;const reader=createStatusReader({fetcher:()=>++calls===1?old.promise:fresh.promise});
 const first=reader.read('/api/hub');reader.invalidate();const second=reader.read('/api/hub');
 old.resolve(response(snapshot(1)));await first;assert.equal(reader.peek('/api/hub'),null);
 const third=reader.read('/api/hub');assert.equal(calls,2);
 fresh.resolve(response(snapshot(2)));assert.equal((await second).revision,2);assert.equal((await third).revision,2);
 assert.equal(reader.peek('/api/hub').revision,2);reader.invalidate();assert.equal(reader.peek('/api/hub'),null);
});
test('status reads time out and do not cache or coalesce action requests',async()=>{
 const reader=createStatusReader({timeout:5,fetcher:(_url,{signal})=>new Promise((_,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});})});
 const keepAlive=setTimeout(()=>{},50);
 try{await assert.rejects(reader.read('/api/setup'),{name:'TimeoutError'});}finally{clearTimeout(keepAlive);}
 assert.equal(reader.peek('/api/setup'),null);
 assert.throws(()=>reader.peek('/api/matrix'),/unsupported_status_read/);
 await assert.rejects(async()=>reader.read('/api/hub?operation=apply'),/unsupported_status_read/);
});
