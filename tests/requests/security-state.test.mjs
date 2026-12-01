import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {InboxRepository} from '../../src/lib/requests/inbox-repository.mjs';
import {createInboxController} from '../../src/lib/requests/inbox-controller.mjs';
import {receiverKey} from '../../src/lib/requests/operations.mjs';
const origin='http://127.0.0.1:4318';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const timeout=ms=>new Promise(resolve=>setTimeout(()=>resolve('timeout'),ms));
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-intake-security-'))),app=await HubApplication.open({setupRoot:root,dataDir:path.join(root,'objects')});await app.initialize({setup:emptySetup(),resources:emptyResources()});
 const policies=new Map(),effects={calls:0},rooms=new Map([['!one:example.test',{name:'Requests',encrypted:true}],['!two:example.test',{name:'Facilities',encrypted:true}]]);
 let policyHook=async()=>{},inspectHook=async()=>{},provisionPost=async()=>{throw Error('No create expected');},serviceCall=async()=>{throw Error('No fixture message should be received');};
 const common={endpoint:'https://matrix.example.test',binding:'binding',accountKey:'account',userId:'@operator:example.test',deviceId:'PRESERVED',canReceiveEncrypted:true};
 const matrix={async inspectIntake(instanceId,roomId){await inspectHook(instanceId,roomId);return {...common,instanceId,...(roomId?rooms.get(roomId):{rooms:[...rooms].map(([roomId,r])=>({roomId,...r})),complete:true})};},async intakePage(config,cursor){const events=rooms.get(config.roomId).events||[];return cursor===null?{cursor:String(events.length),events:[],more:false}:{cursor:String(events.length),events:events.slice(Number(cursor)),more:false};}};
 const service={async review(){return {reuse:true,source:'Fixture',destination:'/fixture/service',downloadBytes:0,requiredFreeBytes:0};},async install(){return {root:'/fixture/service',python:'/fixture/python'};},
  async admission(id){return {namespace:id,subject:'hub-matrix-'+id,storeId:'urn:fixture:service-store',keyId:'b'.repeat(64),policyId:'policies/'+id+'.json',requestIriBase:'urn:zenith:hub:receiver:'+id+':requests:'};},
  async policy(config){await policyHook(config);policies.set(config.id,structuredClone(config));},
  async verifyPolicy(config){const policy=policies.get(config.id);if(!policy||!policy.enabled||policy.activationId!==config.activationId)throw Object.assign(Error('policy mismatch'),{code:'intake_policy_reconciliation_required'});},
  async call(config,command){effects.calls++;return serviceCall(config,command);}};
 const env={ZENITH_HUB_SETUP_DIR:root,ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin,ZENITH_SETUP_PYTHON:process.env.ZENITH_SETUP_PYTHON||'python3.12',PATH:process.env.PATH},controllers=[];
 const make=()=>{const c=createInboxController({env,app,matrix,service,provisioner:{get:async()=>({instances:[]}),post:(...args)=>provisionPost(...args)}});controllers.push(c);return c;};
 const a=make(),b=make();
 const request=(csrf,write=true)=>new Request(origin+'/api/requests/inboxes',{headers:{host:'127.0.0.1:4318',...(write?{origin,'content-type':'application/json','x-zenith-csrf':csrf}:{})}});
 const csrf=(await a.get(request('',false))).csrf;
 const post=(c,operation,fields={})=>c.post(request(csrf),{schema:'zenith.hub-inbox-action.v2',operation,...fields});
 const snapshot=c=>c.get(request('',false));
 async function reviewRoom(c,roomId='!one:example.test'){return post(c,'review-room',{instanceId:'matrix-existing',mode:'reuse',name:rooms.get(roomId).name,roomId,encrypted:true});}
 async function room(){const {review}=await reviewRoom(a);return post(a,'apply-review',{reviewId:review.id});}
 async function enable(id){const {review}=await post(a,'review-enable',{inboxId:id,instanceId:'matrix-existing',includeOwnMessages:false});const result=await post(a,'apply-review',{reviewId:review.id});await a.poll();return result;}
 const receiver=async id=>(await app.repository.applicationState()).state.documents.find(d=>d.key===receiverKey(id)).value;
 t.after(async()=>{policyHook=async()=>{};inspectHook=async()=>{};for(const c of controllers)await c.close();await app.close();await fs.rm(root,{recursive:true,force:true});});
 return {app,a,b,post,snapshot,reviewRoom,room,enable,receiver,policies,effects,rooms,setServiceCall:fn=>serviceCall=fn,setPolicyHook:fn=>policyHook=fn,setInspectHook:fn=>inspectHook=fn,setProvisionerPost:fn=>provisionPost=fn};
}
test('a rejected stale pause cannot overwrite a newer successful activation policy',async t=>{
 const f=await fixture(t),created=await f.room(),id=created.result.inboxId;await f.enable(id);const original=await f.receiver(id),entered=deferred(),release=deferred();let intercepted=false;
 f.setPolicyHook(async config=>{if(!intercepted&&!config.enabled&&config.activationId===original.activationId){intercepted=true;entered.resolve();await release.promise;}});
 const stale=f.post(f.b,'pause',{inboxId:id});await entered.promise;f.setPolicyHook(async()=>{});
 const transition=async()=>{await f.post(f.a,'pause',{inboxId:id});await f.enable(id);return 'complete';};
 const competing=transition().catch(error=>({error}));
 // A lock-based implementation may hold the newer transition until the first
 // finishes; either serialization or a CAS-safe publication must preserve it.
 const order=await Promise.race([competing,timeout(12000)]);release.resolve();
 const staleResult=await Promise.allSettled([stale]),completed=await competing;
 if(order==='complete')assert.equal(staleResult[0].status,'rejected');
 if(completed?.error){assert.equal(completed.error.code,'intake_busy');await transition();}
 const current=await f.receiver(id),policy=f.policies.get(current.id);
 assert.notEqual(current.activationId,original.activationId);assert.equal(current.enabled,true);
 assert.equal(policy.activationId,current.activationId);assert.equal(policy.enabled,true);
});
test('finishing one owner\'s room registration cannot retire another owner\'s newer review',async t=>{
 const f=await fixture(t),{review:first}=await f.reviewRoom(f.a),entered=deferred(),release=deferred();let intercepted=false;
 f.setInspectHook(async(_instance,roomId)=>{if(!intercepted&&roomId==='!one:example.test'){intercepted=true;entered.resolve();await release.promise;}});
 const applying=f.post(f.a,'apply-review',{reviewId:first.id});await entered.promise;f.setInspectHook(async()=>{});
 let second;try{second=(await f.reviewRoom(f.b,'!two:example.test')).review;}catch(error){assert.equal(error.code,'intake_busy');}finally{release.resolve();}
 await applying;if(!second)second=(await f.reviewRoom(f.b,'!two:example.test')).review;
 const view=await f.snapshot(f.b);assert.equal(view.review?.id,second.id);assert.equal(view.review?.roomName,'Facilities');
});

test('an authoritative no-effect create rejection remains failed and permits a fresh reviewed attempt',async t=>{
 const f=await fixture(t);let calls=0;
 f.setProvisionerPost(async(_request,body)=>{
  if(body.operation==='review')return {plan:{id:'matrix-plan-'+(calls+1),binding:'binding',args:body.args,expiresAt:Date.now()+120000}};
  if(body.operation==='apply'){calls++;return {result:calls===1?{state:'failed',error:'matrix_permission_denied',completed:[],result:{}}:{state:'complete',completed:['created'],result:{roomId:'!one:example.test'}}};}
  throw Error('Unexpected provision operation');
 });
 const fields={instanceId:'matrix-existing',mode:'create',name:'Requests',roomId:'',encrypted:true},first=(await f.post(f.a,'review-room',fields)).review;
 await assert.rejects(f.post(f.a,'apply-review',{reviewId:first.id}));
 const saved=(await f.app.repository.applicationState()).state.documents.find(d=>d.key==='requests:operation:'+first.id).value;assert.equal(saved.state,'failed');assert.equal(calls,1);
 const second=(await f.post(f.a,'review-room',fields)).review,result=await f.post(f.a,'apply-review',{reviewId:second.id});assert.equal(result.inboxes.length,1);assert.equal(calls,2);
});

test('invalid plaintext is quarantined without blocking the next valid request or retaining poisoned bodies',async t=>{
 const f=await fixture(t),created=await f.room(),id=created.result.inboxId;await f.enable(id);
 const body='z'.repeat(20000),unicode='broken\ud800message',nul='bad\0message';
 const event=(event_id,body)=>({event_id,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:12345,content:{msgtype:'m.text',body}});
 f.rooms.get('!one:example.test').events=[event('$large',body),event('$unicode',unicode),event('$nul',nul),event('$good','Please repair the window')];
 f.setServiceCall(async(config,command)=>({result:{schema:'service.result.v1',request_id:command.request_id,operation:command.operation,authority:{subject:'hub-matrix-'+config.id,mode:'verified_call'},service_request:{id:command.resource.id,summary:command.payload.summary,details:command.payload.details,state:'intake',version:1},case:null}}));
 await f.a.poll();const view=await f.snapshot(f.a),receiver=await f.receiver(id),read=await f.app.repository.applicationState(),quarantine=read.state.documents.filter(d=>d.key.startsWith('requests:rejection:')).map(d=>d.value);
 assert.equal(f.effects.calls,1);assert.equal(view.records.length,1);assert.equal(view.records[0].command.payload.details,'Please repair the window');assert.equal(view.records[0].state,'received');assert.equal(view.records[0].inboxId,id);
 assert.equal(receiver.cursor,'4');assert.equal(view.inboxes[0].state,'receiving');assert.equal(view.inboxes[0].error,null);assert.equal(view.rejections.length,3);assert.equal(quarantine.length,3);
 for(const record of quarantine){assert.ok(!Object.hasOwn(record,'body'));assert.equal(record.contentSha256.length,64);assert.ok(JSON.stringify(record).length<2048);}
 const serialized=JSON.stringify(read.state.documents);assert.ok(!serialized.includes(body.slice(0,100)));assert.ok(!serialized.includes('broken'));assert.ok(!serialized.includes('bad\\u0000message'));
 await f.a.poll();assert.equal(f.effects.calls,1);assert.equal((await f.snapshot(f.a)).rejections.length,3);
});

test('a review that loses its kernel lease cannot overwrite a newer owner review',async t=>{
 const f=await fixture(t),entered=deferred(),release=deferred();let intercepted=false;t.after(()=>release.resolve());
 f.setInspectHook(async(_instance,roomId)=>{if(!intercepted&&roomId==='!one:example.test'){intercepted=true;entered.resolve();await release.promise;}});
 const first=f.reviewRoom(f.a).then(value=>({value}),error=>({error}));await entered.promise;
 const children=execFileSync('/bin/ps',['-ax','-o','pid=,ppid=,command='],{encoding:'utf8'}).split('\n');
 const own=children.find(line=>Number(line.trim().split(/\s+/)[1])===process.pid&&line.includes('receiver-lock.py')&&line.includes(f.app.root+'/request-intake'));assert.ok(own,'only the fixture-owned lease helper is eligible for termination');
 const pid=Number(own.trim().split(/\s+/)[0]);assert.ok(Number.isSafeInteger(pid)&&pid>1);process.kill(pid,'SIGTERM');
 let second;for(let n=0;n<20;n++){try{second=(await f.reviewRoom(f.b,'!two:example.test')).review;break;}catch(error){if(error.code!=='intake_busy')throw error;await new Promise(resolve=>setTimeout(resolve,25));}}
 assert.ok(second,'the killed fixture helper releases the kernel lock');release.resolve();const failed=await first;assert.equal(failed.error?.code,'intake_lock_lost');
 const view=await f.snapshot(f.b);assert.equal(view.review?.id,second.id);
});

test('an implementation-drifted internal review is rejected before reserving or performing effects',async t=>{
 const f=await fixture(t);let applies=0,reviews=0;
 f.setProvisionerPost(async(_request,body)=>{
  if(body.operation==='review')return {plan:{id:'matrix-digest-'+(++reviews),binding:'binding',args:body.args,expiresAt:Date.now()+120000}};
  if(body.operation==='apply'){applies++;return {result:{state:'complete',completed:['created'],result:{roomId:'!one:example.test'}}};}
  throw Error('Unexpected provision operation');
 });
 const fields={instanceId:'matrix-existing',mode:'create',name:'Requests',roomId:'',encrypted:true},first=(await f.post(f.a,'review-room',fields)).review,repo=new InboxRepository(f.app);
 assert.ok(!Object.hasOwn(first,'implementationDigest'));
 await repo.update((read,c)=>{const plan=read.state.documents.find(d=>d.key==='requests:inbox-review').value;assert.ok(/^[a-f0-9]{64}$/.test(plan.implementationDigest));c.document('requests:inbox-review','application',{...plan,implementationDigest:'0'.repeat(64)});});
 await assert.rejects(f.post(f.a,'apply-review',{reviewId:first.id}),{code:'intake_review_implementation_changed'});assert.equal(applies,0);assert.equal(f.effects.calls,0);
 assert.ok(!(await f.app.repository.applicationState()).state.documents.some(d=>d.key==='requests:operation:'+first.id));
 const fresh=(await f.post(f.a,'review-room',fields)).review,result=await f.post(f.a,'apply-review',{reviewId:fresh.id});assert.equal(result.inboxes.length,1);assert.equal(applies,1);
});
test('a malformed create result remains unknown and cannot be retried as a known no-effect failure',async t=>{
 const f=await fixture(t);let applies=0,reviews=0;
 f.setProvisionerPost(async(_request,body)=>{
  if(body.operation==='review')return {plan:{id:'matrix-malformed-'+(++reviews),binding:'binding',args:body.args,expiresAt:Date.now()+120000}};
  if(body.operation==='apply'){applies++;return {result:{state:'failed',error:'matrix_room_creation_unverified',completed:[],result:{}}};}
  throw Error('Unexpected provision operation');
 });
 const fields={instanceId:'matrix-existing',mode:'create',name:'Requests',roomId:'',encrypted:true},first=(await f.post(f.a,'review-room',fields)).review;
 await assert.rejects(f.post(f.a,'apply-review',{reviewId:first.id}),{code:'intake_room_creation_uncertain'});
 const saved=(await f.app.repository.applicationState()).state.documents.find(d=>d.key==='requests:operation:'+first.id).value;assert.equal(saved.state,'unknown');assert.equal(applies,1);
 const fresh=(await f.post(f.a,'review-room',fields)).review;await assert.rejects(f.post(f.a,'apply-review',{reviewId:fresh.id}),{code:'intake_room_creation_uncertain'});assert.equal(applies,1);assert.equal((await f.snapshot(f.a)).inboxes.length,0);
});
