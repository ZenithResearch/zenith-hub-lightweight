import test from 'node:test';import assert from 'node:assert/strict';
import {entryNow,entryMeasure,entryDuration,traceEntry} from '../../src/lib/application/entry-timing.mjs';
test('numeric read totals survive bounded detail truncation and stay operation-local',async()=>{
 const r=await traceEntry(async()=>{for(let i=0;i<500;i++)entryDuration('repository.fixtureHash',entryNow(),{bytes:3,secret:'never retain strings',invalid:-1});});
 assert.equal(r.timings.stages.length,256);assert.equal(r.timings.totals['repository.fixtureHash'].count,500);assert.equal(r.timings.totals['repository.fixtureHash'].bytes,1500);assert.ok(!JSON.stringify(r.timings).includes('never retain strings'));
 const separate=await traceEntry(async()=>entryMeasure('repository.fixtureMiss',entryNow()));assert.equal(separate.timings.totals['repository.fixtureHash'],undefined);
});
