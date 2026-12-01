import test from 'node:test';import assert from 'node:assert/strict';
import {visiblePoll} from '../../src/lib/hub/visible-poll.mjs';
test('hidden views pause polling; focus/visibility coalesce and disposal removes scheduling',async()=>{
 const doc=new EventTarget(),win=new EventTarget();doc.hidden=true;let tick,reads=0,now=0,resolve;
 const stop=visiblePoll(()=>{reads++;return new Promise(r=>resolve=r);},{document:doc,window:win,clock:()=>now,schedule:f=>{tick=f;return 1;},cancel:()=>{tick=null;}});
 tick();await Promise.resolve();assert.equal(reads,0);doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));win.dispatchEvent(new Event('focus'));await Promise.resolve();assert.equal(reads,1);
 now=1000;tick();assert.equal(reads,1);resolve();await new Promise(r=>setImmediate(r));now=1500;tick();await Promise.resolve();assert.equal(reads,2);resolve();stop();assert.equal(tick,null);now=2000;win.dispatchEvent(new Event('focus'));assert.equal(reads,2);
});
