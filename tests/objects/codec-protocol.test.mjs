import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {awaitCodec} from '../../src/lib/objects/codec-protocol.mjs';
class Worker extends EventEmitter {terminated=0;terminate(){this.terminated++;return Promise.resolve();}}
test('worker startup time cannot consume or renew the dataset processing budget',async()=>{
 const worker=new Worker(),result=awaitCodec(worker,{startupMs:200,processingMs:20});
 await new Promise(r=>setTimeout(r,30));worker.emit('message',{ready:true});worker.emit('message',{ok:true,result:{accepted:true}});
 assert.deepEqual(await result,{accepted:true});assert.equal(worker.terminated,1);
 const duplicate=new Worker(),rejected=awaitCodec(duplicate,{startupMs:200,processingMs:20});
 duplicate.emit('message',{ready:true});duplicate.emit('message',{ready:true});
 await assert.rejects(rejected,{code:'jsonld_processing_failed'});assert.equal(duplicate.terminated,1);
});
test('startup and processing timeouts fail closed with distinct errors',async()=>{
 const startup=new Worker();await assert.rejects(awaitCodec(startup,{startupMs:5,processingMs:5}),{code:'jsonld_worker_unavailable',status:503});assert.equal(startup.terminated,1);
 const processing=new Worker(),result=awaitCodec(processing,{startupMs:100,processingMs:5});processing.emit('message',{ready:true});
 await assert.rejects(result,{code:'jsonld_processing_limit',status:422});assert.equal(processing.terminated,1);
});
test('uninitialized workers cannot return accepted dataset results',async()=>{
 const worker=new Worker(),result=awaitCodec(worker,{startupMs:100});worker.emit('message',{ok:true,result:'uninitialized'});
 await assert.rejects(result,{code:'jsonld_worker_unavailable'});assert.equal(worker.terminated,1);
});
