import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {createRequestsController,matrixIntent} from '../../src/lib/requests/controller.mjs';
import {guardProcessInstall} from '../../src/lib/hub/process-example.mjs';
import {RequestsStore,ZN} from '../../src/lib/requests/store.mjs';
const env={ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:'http://127.0.0.1:4318'};
const event=(id,body='Please quote window cleaning',extra={})=>({event_id:'$'+id,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:12345,content:{msgtype:'m.text',body},...extra});
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-intake-')));let app=await HubApplication.open({dataDir:path.join(root,'objects'),setupRoot:root});
 await app.initialize({setup:emptySetup(),resources:emptyResources()});
 let now=Date.now(),events=[],reads=0,calls=0,fault=null,account='binding',head=0;
 const results=new Map(),matrix={
  async inspectIntake(){return {binding:account,accountKey:'account',userId:'@company:example.test',deviceId:'PRESERVED',name:'Requests',rooms:[{roomId:'!requests:example.test',name:'Requests',encrypted:true}],complete:true};},
  async intakePage(config,cursor){reads++;if(fault==='keys')throw Object.assign(Error('keys'),{code:'intake_waiting_for_room_key'});if(config.binding!==account)throw Object.assign(Error('changed'),{code:'intake_account_changed'});return cursor===null?{cursor:String(head),events:[],more:false}:{cursor:String(events.length),events:events.slice(Number(cursor)),more:false};}
 };
 const service={async policy(){},async verifyPolicy(){},async review(){return {reuse:true,source:'Verified fixture',destination:root,downloadBytes:0,requiredFreeBytes:0};},async install(){return {root:'/synthetic/service',python:'/synthetic/python'};},
 async call(config,command){
  calls++;let result=results.get(command.request_id);
  if(!result){result={schema:'service.result.v1',request_id:command.request_id,operation:command.operation,authority:{subject:'hub-matrix-'+config.id,mode:'verified_call'},service_request:{id:command.resource.id,summary:command.payload.summary,details:command.payload.details,state:'intake',version:1,created_at:'2026-11-29T12:00:00Z',updated_at:'2026-11-29T12:00:00Z'},case:null,audit_event_ids:['event']};results.set(command.request_id,result);}
  if(fault==='lost-ack'){fault=null;throw Error('lost acknowledgement');}return {result};
 }};
 const options=()=>({env:{...env,ZENITH_HUB_SETUP_DIR:root},app,matrix,service,clock:()=>now});let controller=createRequestsController(options()),db=new RequestsStore(app);
 const request=(csrf,write=true)=>new Request(env.ZENITH_OPERATOR_ORIGIN+'/api/requests',{headers:{host:'127.0.0.1:4318',...(write?{origin:env.ZENITH_OPERATOR_ORIGIN,'content-type':'application/json','x-zenith-csrf':csrf}:{})}});
 const snapshot=await controller.get(request('',false)),csrf=snapshot.csrf;
 const post=(operation,fields={})=>controller.post(request(csrf),{schema:'zenith.hub-request-action.v1',operation,...fields});
 const enable=async()=>{const {review}=await post('review',{instanceId:'matrix-existing',roomId:'!requests:example.test',includeOwnMessages:false});await post('apply',{reviewId:review.id});
 // Setup starts a baseline poll. Await it before test messages arrive; read latency is not synchronization.
 await controller.poll();};
 t.after(async()=>{await controller.close();await app.close();await fs.rm(root,{recursive:true,force:true});});
 return {root,get app(){return app;},get db(){return db;},get controller(){return controller;},post,enable,results,advance:ms=>{now+=ms;},reopen:async()=>{await controller.close();await app.close();app=await HubApplication.open({dataDir:path.join(root,"objects"),setupRoot:root});db=new RequestsStore(app);controller=createRequestsController(options());},setEvents:v=>{events=v;},setHead:v=>{head=v;},fault:v=>{fault=v;},changeAccount:()=>account='other',calls:()=>calls,reads:()=>reads};
}
test('fresh receiver is opt-in, reuses software, skips history and receives a Request without Runtime or Frank',async t=>{
 const f=await fixture(t),setup=await f.app.readSetup();
 await f.controller.poll();assert.equal(f.reads(),0);assert.equal(f.calls(),0);
 f.setEvents([event('old')]);f.setHead(1);await f.enable();await f.controller.poll();assert.equal(f.calls(),0);
 f.setEvents([event('old'),event('new'),event('own','internal note',{sender:'@company:example.test'})]);
 await f.controller.poll();
 const view=await f.db.read();assert.equal(view.records.length,1);assert.equal(view.records[0].state,'received');assert.equal(view.records[0].receipt.case,null);
 assert.equal(view.records[0].requestCore.type,ZN+'Request');
 assert.equal(view.records[0].objectVersion.objectRevision,1);
 const object=await f.app.repository.getVersion(view.records[0].objectVersion.objectId,1);
 assert.ok(object.jsonldFile.storageKey.endsWith('.jsonld'));assert.ok(object.definitions.length);
 await f.controller.poll();assert.equal(f.calls(),1);assert.deepEqual(await f.app.readSetup(),setup);
});
test('lost acknowledgement and restart retry exact intent once; key failure retains cursor; source edits do not reinterpret requests',async t=>{
 const f=await fixture(t);await f.enable();f.setEvents([event('a')]);f.fault('lost-ack');await f.controller.poll();
 let view=await f.db.read();assert.equal(view.records[0].state,'pending');assert.equal(view.config.cursor,'0');assert.equal(f.results.size,1);
 await f.reopen();await f.controller.poll();view=await f.db.read();assert.equal(view.records[0].state,'received');assert.equal(f.results.size,1);
 const original=structuredClone(view.records[0].objectVersion);
 f.setEvents([event('a'),event('b')]);f.fault('keys');await f.controller.poll();view=await f.db.read();assert.equal(view.config.cursor,'1');assert.equal(view.health.error,'intake_waiting_for_room_key');
 f.fault(null);f.setEvents([event('a'),event('edit','Changed text',{content:{msgtype:'m.text',body:'* Changed text','m.relates_to':{rel_type:'m.replace',event_id:'$a'}}})]);await f.controller.poll();
 view=await f.db.read();assert.equal(view.records.length,1);assert.equal(view.records[0].sourceChanged,true);assert.deepEqual(view.records[0].objectVersion,original);assert.equal(view.records[0].command.payload.details,'Please quote window cleaning');
 await f.post('disable');const calls=f.calls();f.setEvents([event('a'),event('edit'),event('new')]);await f.controller.poll();assert.equal(f.calls(),calls);
});
test('account change fails closed and DB projection tampering cannot manufacture a different request',async t=>{
 const f=await fixture(t);await f.enable();f.setEvents([event('a')]);await f.controller.poll();
 f.changeAccount();f.setEvents([event('a'),event('b')]);await f.controller.poll();
 let view=await f.db.read();assert.equal(view.records.length,1);assert.equal(view.health.error,'intake_account_changed');
 const row=view.records[0];await f.db.update(({put})=>put('requests:record:'+row.id,'application',{...row,requestCore:{...row.requestCore,requestedOutcome:'tampered'}}));
 await assert.rejects(f.db.read(),{code:'request_projection_mismatch'});
});

test('review expiry, duplicate Apply and foreign-origin requests cannot broaden the receiver',async t=>{
 const f=await fixture(t);
 const fields={instanceId:'matrix-existing',roomId:'!requests:example.test',includeOwnMessages:false};
 const first=await f.post('review',fields);f.advance(300001);
 await assert.rejects(f.post('apply',{reviewId:first.review.id}),{code:'intake_review_expired'});
 assert.equal((await f.db.read()).config,null);
 const second=await f.post('review',fields);
 const results=await Promise.allSettled([f.post('apply',{reviewId:second.review.id}),f.post('apply',{reviewId:second.review.id})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 await assert.rejects(f.controller.post(new Request(env.ZENITH_OPERATOR_ORIGIN+'/api/requests',{headers:{host:'127.0.0.1:4318',origin:'https://foreign.invalid','content-type':'application/json'}}),{schema:'zenith.hub-request-action.v1',operation:'disable'}),{code:'intake_wrong_origin'});
 assert.equal((await f.db.read()).config.enabled,true);
});

test('generic Service installation cannot duplicate a retained intake installation',async()=>{
 let discovery=0;await assert.rejects(guardProcessInstall({},'service-management','install',async()=>{discovery++;return {candidates:[],errors:[]};},async()=>({software:{root:'/fixture/intake/software'}})),{code:'existing_process_reuse_required'});
 assert.equal(discovery,0);
 await guardProcessInstall({},'service-management','connect',async()=>{throw Error('No installation inspection for external connection');});
});

test('request summaries preserve Unicode characters at the length boundary',()=>{
 const config={id:'a'.repeat(20),accountKey:'account',roomId:'!requests:example.test',userId:'@company:example.test'};
 const value=matrixIntent(config,event('unicode','a'.repeat(199)+'😀 trailing'));
 assert.equal(Array.from(value.command.payload.summary).length,200);assert.ok(value.command.payload.summary.endsWith('😀'));assert.equal(value.command.payload.summary.isWellFormed(),true);
});
