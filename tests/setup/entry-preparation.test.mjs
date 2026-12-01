import test from 'node:test';
import assert from 'node:assert/strict';
import {createEntryPreparation} from '../../src/lib/setup/entry-preparation.mjs';
import {saveWarmRequests,takeWarmRequests} from '../../src/lib/setup/requests-warm.mjs';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function fixture(overrides={}){let state,timer;const calls=[];const c=createEntryPreparation({prepare:async()=>{calls.push('prepare');return {ready:true,entryTicket:'ticket',validUntil:new Date(30000).toISOString()};},check:async(_,consume)=>{calls.push(consume?'consume':'check');},warm:async()=>{calls.push('warm');},register:async()=>calls.push('register'),navigate:()=>calls.push('navigate'),publish:s=>state=s,now:()=>1000,schedule:f=>{timer=f;return 1;},cancel:()=>{timer=null;},...overrides});return {c,calls,state:()=>state,tick:()=>timer?.()};}
test('Continue waits for preparation AND destination warming; clicking only consumes and navigates',async()=>{
 const gate=deferred(),f=fixture({warm:()=>gate.promise});const work=f.c.start();await Promise.resolve();assert.equal(f.state().phase,'warming');assert.ok(!f.calls.includes('navigate'));gate.resolve();await work;assert.equal(f.state().phase,'ready');
 await f.c.continue();assert.deepEqual(f.calls,['prepare','check','consume','navigate']);
});
test('expired or changed evidence returns to preparation, never hidden reinspection on click',async()=>{
 let changed=false;const f=fixture({check:async(_,consume)=>{if(changed&&consume)throw Error('changed');}});await f.c.start();changed=true;await f.c.continue();await Promise.resolve();assert.equal(f.calls.filter(c=>c==='prepare').length,2);assert.ok(!f.calls.includes('navigate'));
});
test('registration is explicit, never part of read-only preparation',async()=>{
 let first=true;const f=fixture({prepare:async()=>first?{registrationRequired:true}:{ready:true,entryTicket:'ticket',validUntil:new Date(30000).toISOString()},register:async()=>{first=false;f.calls.push('register');}});await f.c.start();assert.equal(f.state().phase,'registration-required');assert.deepEqual(f.calls,[]);await f.c.continue();assert.equal(f.state().phase,'ready');assert.deepEqual(f.calls,['register','warm','check']);assert.ok(!f.calls.includes('navigate'));
});
test('stale completions and unmounted controllers cannot restore ready',async()=>{
 const old=deferred(),f=fixture({prepare:()=>old.promise});const work=f.c.start();f.c.dispose();old.resolve({ready:true,entryTicket:'ticket'});await work;assert.equal(f.state().phase,'preparing');assert.deepEqual(f.calls,[]);
});
test('failed preparation has an explicit retry and never navigates',async()=>{let fail=true;const f=fixture({prepare:async()=>{if(fail)throw Error('offline');return {ready:true,entryTicket:'ticket',validUntil:new Date(30000).toISOString()};}});await f.c.start();assert.equal(f.state().phase,'error');fail=false;await f.c.start();assert.equal(f.state().phase,'ready');assert.ok(!f.calls.includes('navigate'));});
test('warmed Requests data is one-use, bounded and never survives expiry',()=>{saveWarmRequests({requests:[]},100);assert.deepEqual(takeWarmRequests(101),{requests:[]});assert.equal(takeWarmRequests(102),null);saveWarmRequests({requests:[]},100);assert.equal(takeWarmRequests(30100),null);});
test('focus recheck uses the prepared fence and does not repeat expensive preparation',async()=>{const f=fixture();await f.c.start();await f.c.recheck();assert.deepEqual(f.calls,['prepare','warm','check','check']);assert.equal(f.state().phase,'ready');});
test('renewable navigation checks stay ready for two minutes without another preparation or warm',async()=>{
 let now=1000;const f=fixture({now:()=>now,check:async()=>({validUntil:new Date(now+30000).toISOString()})});await f.c.start();for(let i=0;i<41;i++){now+=3000;await f.tick();}assert.equal(f.calls.filter(c=>c==='prepare').length,1);assert.equal(f.calls.filter(c=>c==='warm').length,1);assert.equal(f.state().phase,'ready');await f.c.continue();assert.ok(f.calls.includes('navigate'));
});
test('hidden welcome skips fences and an explicit recheck asks for fresh content',async()=>{
 let visible=true,checks=0,fresh=false;const f=fixture({visible:()=>visible,check:async()=>{checks++;},prepare:async options=>{fresh=options.fresh;return {ready:true,entryTicket:'ticket',validUntil:new Date(30000).toISOString()};}});await f.c.start();visible=false;await f.tick();assert.equal(checks,1);visible=true;await f.c.recheck({fresh:true});assert.equal(fresh,true);
});
