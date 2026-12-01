import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {createInboxController} from '../../src/lib/requests/inbox-controller.mjs';
import {RequestsStore} from '../../src/lib/requests/store.mjs';
import {InboxRepository} from '../../src/lib/requests/inbox-repository.mjs';
import {matrixIntent} from '../../src/lib/requests/controller.mjs';
import {receiverKey,operationKey} from '../../src/lib/requests/operations.mjs';
const origin='http://127.0.0.1:4318';
const message=(id,body='Please quote window cleaning',sender='@requester:example.test')=>({event_id:'$'+id,sender,type:'m.room.message',origin_server_ts:12345,content:{msgtype:'m.text',body}});
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-inbox-controller-'))),options={setupRoot:root,dataDir:path.join(root,'objects')};
 let app=await HubApplication.open(options);await app.initialize({setup:emptySetup(),resources:emptyResources()});
 let now=Date.now(),next=0,createFailure=null,serviceFault=null,backupAction=async()=>({}),installAction=async()=>{};
 const rooms=new Map([['!existing:example.test',{name:'Existing requests',encrypted:true,events:[]}]]),bindings=new Map([['matrix-one','binding-one'],['matrix-two','binding-two']]),pageFailures=new Map(),policies=new Map(),results=new Map(),plans=new Map(),journal=new Map();
 const effects={inspect:0,pages:0,reviewSoftware:0,install:0,create:0,calls:[],policy:[]};
 const common=instanceId=>({instanceId,endpoint:'https://matrix.example.test',binding:bindings.get(instanceId),accountKey:'account-'+instanceId,userId:'@operator:example.test',deviceId:'PRESERVED',canReceiveEncrypted:true});
 const matrix={
  async inspectIntake(instanceId,roomId){effects.inspect++;const room=roomId?rooms.get(roomId):null;if(roomId&&!room)throw Object.assign(Error('not joined'),{code:'matrix_membership_not_verified'});return {...common(instanceId),...(room?{name:room.name,encrypted:room.encrypted}:{rooms:[...rooms].map(([roomId,r])=>({roomId,name:r.name,encrypted:r.encrypted})),complete:true})};},
  async intakePage(config,cursor){effects.pages++;if(config.binding!==bindings.get(config.instanceId))throw Object.assign(Error('changed'),{code:'intake_account_changed'});if(pageFailures.has(config.roomId))throw Object.assign(Error('keys'),{code:pageFailures.get(config.roomId)});
   const events=rooms.get(config.roomId).events;return cursor===null?{cursor:String(events.length),events:[],more:false}:{cursor:String(events.length),events:events.slice(Number(cursor)),more:false};}
 };
 const provisioner={
  async post(_r,b){
   if(b.operation==='review'){const plan={id:'matrix-plan-'+(++next),binding:common(b.instanceId).binding,args:b.args,expiresAt:now+120000,instanceId:b.instanceId};plans.set(plan.id,plan);return {plan};}
   if(b.operation==='cancel')return {};
   if(b.operation==='apply'){
    effects.create++;const plan=plans.get(b.planId);
    if(createFailure==='unknown'){journal.set(plan.id,{id:plan.id,state:'unknown',binding:plan.binding,args:plan.args,result:{}});throw Object.assign(Error('network lost'),{code:'matrix_outcome_unknown'});}
    const roomId='!created-'+effects.create+':example.test';rooms.set(roomId,{name:plan.args.name,encrypted:plan.args.encryption,events:[]});
    const result={id:plan.id,state:'complete',binding:plan.binding,args:plan.args,result:{roomId}};journal.set(plan.id,result);
    if(createFailure==='lost-ack'){createFailure=null;throw Object.assign(Error('network lost'),{code:'matrix_outcome_unknown'});}return {result};
   }throw Error('unexpected provision operation '+b.operation);
  },
  async get(){return {instances:[...bindings.keys()].map(instanceId=>({instanceId,operations:[...journal.values()].filter(o=>plans.get(o.id).instanceId===instanceId)}))};}
 };
 const admission=(namespace,{legacy=false}={})=>({namespace,subject:'hub-matrix-'+namespace,storeId:'urn:example:service-store',keyId:'b'.repeat(64),policyId:legacy?'receiver-policy.json':'policies/'+namespace+'.json',requestIriBase:'urn:zenith:hub:receiver:'+namespace+':requests:'});
 const service={
  async review(){effects.reviewSoftware++;return {reuse:true,source:'Verified fixture Service',destination:root,downloadBytes:0,requiredFreeBytes:0};},
  async install(){effects.install++;await installAction();return {root:'/fixture/service',python:'/fixture/python'};},
  async admission(namespace,options){return admission(namespace,options);},
  async policy(config){effects.policy.push(structuredClone(config));policies.set(config.id,structuredClone(config));},
  async verifyPolicy(config){const current=policies.get(config.id);if(!current||current.enabled!==config.enabled||current.binding!==config.binding||current.activationId!==config.activationId||JSON.stringify(current.admission)!==JSON.stringify(config.admission))throw Object.assign(Error('policy changed'),{code:'intake_policy_reconciliation_required'});},
  async call(config,command){
   if(command.operation==='request.create'){
    if(!policies.get(config.id)?.enabled||policies.get(config.id).activationId!==config.activationId)throw Object.assign(Error('policy changed'),{code:'intake_policy_reconciliation_required'});
    effects.calls.push(JSON.stringify(command));let result=results.get(command.request_id);
    if(!result){result={schema:'service.result.v1',request_id:command.request_id,operation:command.operation,authority:{subject:'hub-matrix-'+config.id,mode:'verified_call'},service_request:{id:command.resource.id,summary:command.payload.summary,details:command.payload.details,state:'intake',version:1,created_at:'2026-11-30T18:00:00Z',updated_at:'2026-11-30T18:00:00Z'},case:null,audit_event_ids:['fixture-event']};results.set(command.request_id,result);}
    if(serviceFault==='lost-ack'){serviceFault=null;throw Object.assign(Error('lost service ack'),{code:'service_intake_timeout'});}return {result};
   }return {result:{schema:'service.query-result.v1',data:{request_id:command.resource.id,state:'intake'}}};
  }
 };
 const env={ZENITH_HUB_SETUP_DIR:root,ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin};
 const make=()=>createInboxController({env,app,matrix,provisioner,service,clock:()=>now,backup:args=>backupAction(args)});
 let controller=make();
 const request=(csrf,write=true)=>new Request(origin+'/api/requests/inboxes',{headers:{host:'127.0.0.1:4318',...(write?{origin,'content-type':'application/json','x-zenith-csrf':csrf}:{})}});
 const snap=()=>controller.get(request('',false)),csrf=(await snap()).csrf;
 const post=(operation,fields={})=>controller.post(request(csrf),{schema:'zenith.hub-inbox-action.v2',operation,...fields});
 async function room(mode='create',fields={}){const {review}=await post('review-room',{instanceId:'matrix-one',mode,name:'Requests',roomId:mode==='create'?'':'!existing:example.test',encrypted:true,...fields});return post('apply-review',{reviewId:review.id});}
 async function enable(inboxId,fields={}){const {review}=await post('review-enable',{inboxId,instanceId:'matrix-one',includeOwnMessages:false,...fields});const result=await post('apply-review',{reviewId:review.id});await controller.poll();return result;}
 async function reopen(){await controller.close();await app.close();app=await HubApplication.open(options);controller=make();}
 t.after(async()=>{await controller.close();await app.close();await fs.rm(root,{recursive:true,force:true});});
 return {root,get app(){return app;},get controller(){return controller;},snap,post,room,enable,reopen,rooms,bindings,pageFailures,policies,results,plans,journal,effects,setCreateFailure:f=>createFailure=f,setServiceFault:f=>serviceFault=f,setBackup:fn=>backupAction=fn,setInstall:fn=>installAction=fn,admission,advance:ms=>now+=ms};
}
test('GET has no effects; creating a private room and enabling receipt are separately reviewed',async t=>{
 const f=await fixture(t),setup=await f.app.readSetup(),before=await f.app.status();await f.snap();await f.controller.poll();
 assert.deepEqual(f.effects,{inspect:0,pages:0,reviewSoftware:0,install:0,create:0,calls:[],policy:[]});
 const {review}=await f.post('review-room',{instanceId:'matrix-one',mode:'create',name:'Requests',roomId:'',encrypted:true});
 assert.equal(review.kind,'room');assert.ok(review.excluded.includes('Receiving messages'));assert.equal(f.effects.create,0);
 assert.deepEqual([...f.plans.values()][0].args,{name:'Requests',visibility:'private',joinRule:'invite',encryption:true,acknowledgeEncryption:true});
 const room=await f.post('apply-review',{reviewId:review.id});assert.equal(room.inboxes.length,1);assert.equal(room.inboxes[0].enabled,false);assert.equal(f.effects.install,0);assert.equal(f.effects.calls.length,0);
 await f.enable(room.result.inboxId);assert.equal(f.effects.install,1);assert.equal((await f.snap()).inboxes[0].enabled,true);
 assert.deepEqual(await f.app.readSetup(),setup);assert.equal((await f.app.status()).definitionSetId,before.definitionSetId);
});
test('existing room reuse is explicit, uses inspected encryption, and canonical duplicates are rejected',async t=>{
 const f=await fixture(t),r=await f.room('reuse',{encrypted:false});assert.equal(f.effects.create,0);assert.equal(r.inboxes[0].roomId,'!existing:example.test');
 const read=await f.app.repository.applicationState(),binding=read.state.documents.find(d=>d.key.startsWith('requests:room:')).value;assert.equal(binding.encrypted,true);
 await assert.rejects(f.post('review-room',{instanceId:'matrix-two',mode:'reuse',name:'Duplicate',roomId:'!existing:example.test',encrypted:true}),{code:'request_room_already_bound'});
});
test('receivers skip history and own messages; one inbox key failure does not stop another',async t=>{
 const f=await fixture(t),first=await f.room('reuse');f.rooms.get('!existing:example.test').events.push(message('history'));
 await f.enable(first.result.inboxId);assert.equal(f.effects.calls.length,0);
 const second=await f.room('create',{name:'Facilities'});await f.enable(second.result.inboxId);
 const room2=second.inboxes.find(i=>i.id===second.result.inboxId).roomId;
 f.rooms.get('!existing:example.test').events.push(message('blocked'));f.pageFailures.set('!existing:example.test','intake_waiting_for_room_key');
 f.rooms.get(room2).events.push(message('own','Internal note','@operator:example.test'),message('new'));
 await f.controller.poll();const view=await f.snap();assert.equal(view.records.length,1);assert.equal(view.records[0].inboxId,second.result.inboxId);assert.equal(view.records[0].state,'received');
 assert.equal(view.inboxes.find(i=>i.id===first.result.inboxId).error,'intake_waiting_for_room_key');assert.equal(view.inboxes.find(i=>i.id===second.result.inboxId).state,'receiving');
 assert.equal(view.records[0].receipt.case,null);assert.equal(view.records[0].requestCore.type,'https://zenith-research.ca/ontology/terms/Request');
});
test('a lost Service acknowledgement replays the exact durable command once across reopen',async t=>{
 const f=await fixture(t),r=await f.room('reuse');await f.enable(r.result.inboxId);f.setServiceFault('lost-ack');f.rooms.get('!existing:example.test').events.push(message('a'));
 await f.controller.poll();assert.equal((await f.snap()).records[0].state,'pending');assert.equal(f.results.size,1);
 await f.reopen();await f.controller.poll();const v=await f.snap();assert.equal(v.records[0].state,'received');assert.equal(f.results.size,1);assert.equal(f.effects.calls.length,2);assert.equal(f.effects.calls[0],f.effects.calls[1]);
 const read=await f.app.repository.applicationState();assert.equal(read.state.documents.filter(d=>d.key.startsWith('requests:source:')).length,1);
 await f.controller.poll();assert.equal(f.effects.calls.length,2);
});
test('unknown create remains blocked across reopen and cannot be duplicated by a fresh review',async t=>{
 const f=await fixture(t);f.setCreateFailure('unknown');const {review}=await f.post('review-room',{instanceId:'matrix-one',mode:'create',name:'Requests',roomId:'',encrypted:true});
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'matrix_outcome_unknown'});assert.equal(f.effects.create,1);await f.reopen();
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'intake_room_creation_uncertain'});assert.equal(f.effects.create,1);
 const next=await f.post('review-room',{instanceId:'matrix-one',mode:'create',name:'Requests',roomId:'',encrypted:true});
 await assert.rejects(f.post('apply-review',{reviewId:next.review.id}),{code:'intake_room_creation_uncertain'});assert.equal(f.effects.create,1);assert.equal((await f.snap()).inboxes.length,0);
});
test('lost create acknowledgement reconciles only the exact completed generic operation without a second POST',async t=>{
 const f=await fixture(t);f.setCreateFailure('lost-ack');const {review}=await f.post('review-room',{instanceId:'matrix-one',mode:'create',name:'Requests',roomId:'',encrypted:true});
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'matrix_outcome_unknown'});await f.reopen();
 const result=await f.post('apply-review',{reviewId:review.id});assert.equal(f.effects.create,1);assert.equal(result.inboxes.length,1);assert.equal(result.inboxes[0].enabled,false);
});
test('pause revokes receiving; resume uses a fresh activation and retains the same cursor/namespace',async t=>{
 const f=await fixture(t),r=await f.room('reuse');await f.enable(r.result.inboxId);f.rooms.get('!existing:example.test').events.push(message('one'));await f.controller.poll();
 const getReceiver=async()=>{const read=await f.app.repository.applicationState();return read.state.documents.find(d=>d.key===receiverKey(r.result.inboxId)).value;};
 const before=await getReceiver();await f.post('pause',{inboxId:r.result.inboxId});f.rooms.get('!existing:example.test').events.push(message('two'));await f.controller.poll();assert.equal(f.effects.calls.length,1);assert.equal(f.policies.get(before.id).enabled,false);
 await f.enable(r.result.inboxId);await f.controller.poll();const after=await getReceiver();assert.notEqual(after.activationId,before.activationId);assert.equal(after.id,before.id);assert.deepEqual(after.admission,before.admission);assert.equal((await f.snap()).records.length,2);
});
test('expired reviews and foreign origins cannot create rooms or enable receivers',async t=>{
 const f=await fixture(t),{review}=await f.post('review-room',{instanceId:'matrix-one',mode:'create',name:'Requests',roomId:'',encrypted:true});f.advance(120001);
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'intake_review_expired'});assert.equal(f.effects.create,0);
 await assert.rejects(f.controller.post(new Request(origin+'/api/requests/inboxes',{headers:{host:'127.0.0.1:4318',origin:'https://foreign.invalid','content-type':'application/json'}}),{schema:'zenith.hub-inbox-action.v2',operation:'rooms',instanceId:'matrix-one'}),{code:'intake_wrong_origin'});
});
test('pending admissions cannot be replayed under a changed operator binding',async t=>{
 const f=await fixture(t),r=await f.room('reuse');await f.enable(r.result.inboxId);f.setServiceFault('lost-ack');f.rooms.get('!existing:example.test').events.push(message('pending'));await f.controller.poll();
 f.bindings.set('matrix-one','changed-binding');await f.controller.poll();assert.equal(f.effects.calls.length,1);assert.equal((await f.snap()).records[0].state,'pending');await f.post('pause',{inboxId:r.result.inboxId});
 await assert.rejects(f.post('review-enable',{inboxId:r.result.inboxId,instanceId:'matrix-one',includeOwnMessages:false}),{code:'intake_pending_requires_original_operator'});assert.equal(f.effects.calls.length,1);
});

test('a completed journal with changed reviewed binding or arguments cannot be adopted',async t=>{
 const f=await fixture(t);f.setCreateFailure('lost-ack');const {review}=await f.post('review-room',{instanceId:'matrix-one',mode:'create',name:'Requests',roomId:'',encrypted:true});
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'matrix_outcome_unknown'});await f.reopen();
 const journal=[...f.journal.values()][0],binding=journal.binding,args=journal.args;journal.binding='other-account-binding';
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'intake_room_creation_uncertain'});
 journal.binding=binding;journal.args={...args,name:'Different room'};
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'intake_room_creation_uncertain'});
 assert.equal(f.effects.create,1);assert.equal((await f.snap()).inboxes.length,0);
});

test('a legacy inventory change after review cannot enter an unreviewed migration',async t=>{
 const f=await fixture(t),store=new RequestsStore(f.app),config={id:'a'.repeat(20),instanceId:'matrix-one',roomId:'!existing:example.test',roomName:'Existing requests',binding:'binding-one',accountKey:'account-matrix-one',userId:'@operator:example.test',deviceId:'PRESERVED',includeOwnMessages:false,software:{root:'/fixture/service',python:'/fixture/python'},cursor:'0',enabled:false,enabledAt:'2026-11-30T18:00:00Z'};
 await store.saveConfig(config);f.policies.set(config.id,structuredClone(config));const {review}=await f.post('review-migration');
 await store.pending(matrixIntent(config,message('late-legacy')));
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'intake_migration_source_changed'});
 const view=await store.read();assert.equal(view.migration,null);assert.equal(view.records.length,1);assert.equal(view.records[0].state,'pending');assert.equal((await f.snap()).inboxes.length,0);
});
test('an incomplete activation cannot receive and can be explicitly paused before a fresh review',async t=>{
 const f=await fixture(t),room=await f.room('reuse'),inboxId=room.result.inboxId,namespace='a'.repeat(20),repo=new InboxRepository(f.app);
 const read=await repo.read(),binding=read.state.documents.find(d=>d.key.startsWith('requests:room:')).value,activationId='crashed-activation';
 const receiver={schema:'zenith.hub-inbox-receiver.v2',policyVersion:2,id:namespace,inboxId,homeserverId:binding.homeserverId,roomId:binding.roomId,roomName:binding.roomName,instanceId:'matrix-one',binding:'binding-one',accountKey:'account-matrix-one',userId:'@operator:example.test',deviceId:'PRESERVED',includeOwnMessages:false,software:{root:'/fixture/service',python:'/fixture/python'},cursor:'0',enabled:true,activationId,admission:f.admission(namespace),enabledAt:'2026-11-30T18:00:00Z'};
 await repo.update((read,c)=>{c.document(operationKey('interrupted-enable'),'application',{schema:'zenith.hub-inbox-operation.v2',id:'interrupted-enable',kind:'enable',state:'applying',inboxId,instanceId:'matrix-one',label:'Existing requests',reviewId:'interrupted-enable',createdAt:'2026-11-30T18:00:00Z',activationId});c.document(receiverKey(inboxId),'application',receiver);});
 f.rooms.get(binding.roomId).events.push(message('after-interruption'));await f.controller.start();await f.controller.poll();
 assert.equal(f.effects.calls.length,0);const stalled=(await f.snap()).inboxes[0];assert.equal(stalled.state,'attention');assert.equal(stalled.error,'intake_enable_incomplete');
 await f.post('pause',{inboxId});await f.enable(inboxId);assert.equal((await f.snap()).inboxes[0].enabled,true);assert.equal(f.effects.calls.length,1);
 const current=(await repo.read()).state.documents.find(d=>d.key===receiverKey(inboxId)).value;assert.notEqual(current.activationId,activationId);assert.deepEqual(current.admission,receiver.admission);
});

test('migration retains existing command, cursor and namespace, and receiving remains a separate review',async t=>{
 const f=await fixture(t),store=new RequestsStore(f.app),config={id:'a'.repeat(20),instanceId:'matrix-one',roomId:'!existing:example.test',roomName:'Existing requests',binding:'binding-one',accountKey:'account-matrix-one',userId:'@operator:example.test',deviceId:'PRESERVED',includeOwnMessages:false,software:{root:'/fixture/service',python:'/fixture/python'},cursor:'0',enabled:false,enabledAt:'2026-11-30T18:00:00Z'};
 await store.saveConfig(config);f.policies.set(config.id,structuredClone(config));const pending=matrixIntent(config,message('legacy-pending'));await store.pending(pending);
 let backups=0;f.setBackup(async()=>{backups++;return {};});const {review}=await f.post('review-migration'),result=await f.post('apply-review',{reviewId:review.id});
 assert.equal(backups,1);assert.equal(f.effects.create,0);assert.equal(f.effects.install,0);assert.equal(f.effects.calls.length,0);assert.equal(result.inboxes[0].enabled,false);assert.equal(result.legacy.required,false);
 const migrated=await store.read();assert.deepEqual(migrated.config,config);assert.deepEqual(migrated.records[0],pending);assert.equal(migrated.migration.admission.namespace,config.id);
 await f.enable(result.result.inboxId);const final=await store.read();assert.equal(final.records[0].state,'received');assert.equal(f.effects.calls[0],JSON.stringify(pending.command));assert.deepEqual(final.config,config);
 const receiver=(await f.app.repository.applicationState()).state.documents.find(d=>d.key===receiverKey(result.result.inboxId)).value;assert.equal(receiver.id,config.id);assert.equal(receiver.admission.policyId,'receiver-policy.json');
});
test('a late legacy write after backup cannot slip into the cutover commit',async t=>{
 const f=await fixture(t),store=new RequestsStore(f.app),config={id:'a'.repeat(20),instanceId:'matrix-one',roomId:'!existing:example.test',roomName:'Existing requests',binding:'binding-one',accountKey:'account-matrix-one',userId:'@operator:example.test',deviceId:'PRESERVED',includeOwnMessages:false,software:{root:'/fixture/service',python:'/fixture/python'},cursor:'0',enabled:false,enabledAt:'2026-11-30T18:00:00Z'};
 await store.saveConfig(config);f.policies.set(config.id,structuredClone(config));const {review}=await f.post('review-migration');
 f.setBackup(async()=>{await store.pending(matrixIntent(config,message('after-backup')));return {};});
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'intake_migration_source_changed'});
 const final=await store.read();assert.equal(final.migration,null);assert.equal(final.records.length,1);assert.equal((await f.snap()).inboxes.length,0);
});

test('explicit room adoption preserves the original uncertain create and allows later independent inboxes',async t=>{
 const f=await fixture(t);f.setCreateFailure('unknown');const {review}=await f.post('review-room',{instanceId:'matrix-one',mode:'create',name:'Requests',roomId:'',encrypted:true});
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'matrix_outcome_unknown'});
 const original=(await f.app.repository.applicationState()).state.documents.find(d=>d.key===operationKey(review.id)).value;assert.equal(original.state,'unknown');
 f.setCreateFailure(null);const recovery=await f.post('review-room',{instanceId:'matrix-one',mode:'reuse',name:'Requests',roomId:'!existing:example.test',encrypted:true,recoveryOperationId:original.id});
 const result=await f.post('apply-review',{reviewId:recovery.review.id});assert.equal(f.effects.create,1);assert.equal(result.result.inboxId,original.inboxId);
 const read=await f.app.repository.applicationState(),prior=read.state.documents.find(d=>d.key===operationKey(original.id)).value,adopted=read.state.documents.find(d=>d.key===operationKey(recovery.review.id)).value,binding=read.state.documents.find(d=>d.key.startsWith('requests:room:')).value;
 assert.equal(prior.state,'unknown');assert.equal(adopted.state,'complete');assert.equal(adopted.recoveryOperationId,prior.id);assert.equal(binding.provisionOperationId,adopted.id);
 const shown=result.operations.find(o=>o.id===prior.id);assert.equal(shown.state,'recovered');assert.equal(shown.recoveredBy,adopted.id);
 f.rooms.set('!other:example.test',{name:'Other',encrypted:true,events:[]});await assert.rejects(f.post('review-room',{instanceId:'matrix-one',mode:'reuse',name:'Requests',roomId:'!other:example.test',encrypted:true,recoveryOperationId:original.id}),{code:'intake_recovery_changed'});
 const next=await f.room('create',{name:'Facilities'});assert.equal(next.inboxes.length,2);assert.equal(f.effects.create,2);
});

test('a paused config change by another owner after backup cannot cross the reviewed cutover CAS',async t=>{
 const f=await fixture(t),store=new RequestsStore(f.app),config={id:'a'.repeat(20),instanceId:'matrix-one',roomId:'!existing:example.test',roomName:'Existing requests',binding:'binding-one',accountKey:'account-matrix-one',userId:'@operator:example.test',deviceId:'PRESERVED',includeOwnMessages:false,software:{root:'/fixture/service',python:'/fixture/python'},cursor:'reviewed-cursor',enabled:false,enabledAt:'2026-11-30T18:00:00Z'};
 await store.saveConfig(config);f.policies.set(config.id,structuredClone(config));
 const {review}=await f.post('review-migration');let backups=0;
 f.setBackup(async()=>{
  backups++;
  const peer=await HubApplication.open({setupRoot:f.root,dataDir:path.join(f.root,'objects')});
  try{await new RequestsStore(peer).saveConfig({...config,cursor:'changed-after-backup',includeOwnMessages:true});}finally{await peer.close();}
  return {};
 });
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'intake_migration_source_changed'});
 assert.equal(backups,1);const final=await store.read();
 assert.equal(final.migration,null);assert.equal(final.config.cursor,'changed-after-backup');assert.equal(final.config.includeOwnMessages,true);assert.equal(final.records.length,0);assert.equal((await f.snap()).inboxes.length,0);
 const read=await f.app.repository.applicationState();
 assert.equal(read.state.documents.filter(d=>d.key.startsWith('requests:source:')).length,0);
 assert.equal(read.state.documents.filter(d=>d.key.startsWith('requests:operation:')&&d.value.kind==='migration'&&d.value.state==='complete').length,0);
});

test('losing resume CAS cannot revoke a concurrent winner using the retained receiver namespace',async t=>{
 const f=await fixture(t),room=await f.room('reuse'),inboxId=room.result.inboxId;
 await f.enable(inboxId);await f.post('pause',{inboxId});
 const {review}=await f.post('review-enable',{inboxId,instanceId:'matrix-one',includeOwnMessages:false}),policyWrites=f.effects.policy.length;
 let winner;
 f.setInstall(async()=>{
  const peer=await HubApplication.open({setupRoot:f.root,dataDir:path.join(f.root,'objects')});
  try{
   const repo=new InboxRepository(peer);
   await repo.update((read,c)=>{
    const before=read.state.documents.find(d=>d.key===receiverKey(inboxId)).value;
    winner={...before,enabled:true,activationId:'concurrent-winner',enabledAt:'2026-11-30T19:00:00Z'};
    c.document(receiverKey(inboxId),'application',winner);
    c.document(operationKey('concurrent-winner-enable'),'application',{schema:'zenith.hub-inbox-operation.v2',id:'concurrent-winner-enable',kind:'enable',state:'complete',inboxId,instanceId:winner.instanceId,label:winner.roomName,reviewId:'concurrent-winner-enable',createdAt:'2026-11-30T19:00:00Z',activationId:winner.activationId});
   });
   // Simulate the other owner's successfully published private policy after its receiver CAS.
   f.policies.set(winner.id,structuredClone(winner));
  }finally{await peer.close();}
 });
 await assert.rejects(f.post('apply-review',{reviewId:review.id}),{code:'intake_review_changed'});
 const read=await f.app.repository.applicationState(),current=read.state.documents.find(d=>d.key===receiverKey(inboxId)).value;
 assert.deepEqual(current,winner);assert.deepEqual(f.policies.get(winner.id),winner);
 assert.equal(f.effects.policy.length,policyWrites,'the loser published no cleanup policy');
 assert.equal(read.state.documents.find(d=>d.key===operationKey(review.id)).value.state,'failed');
 f.rooms.get(winner.roomId).events.push(message('winner-still-receives'));await f.controller.poll();
 assert.equal((await f.snap()).records[0].state,'received');assert.equal(f.effects.calls.length,1);
});
