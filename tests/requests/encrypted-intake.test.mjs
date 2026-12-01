import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {InboxRepository} from '../../src/lib/requests/inbox-repository.mjs';
import {createInboxController} from '../../src/lib/requests/inbox-controller.mjs';
import {projectEncryptedEvent} from '../../src/lib/requests/encrypted-pending.mjs';
import {receiverKey} from '../../src/lib/requests/operations.mjs';
const origin='http://127.0.0.1:4318',roomId='!requests:example.test';
const message=(id,body='Please repair the window',sender='@requester:example.test')=>({event_id:'$'+id,room_id:roomId,sender,type:'m.room.message',origin_server_ts:12345,content:{msgtype:'m.text',body}});
const encrypted=(id,extra={})=>({...message(id),type:'m.room.encrypted',content:{algorithm:'m.megolm.v1.aes-sha2',session_id:'session-'+id,ciphertext:'opaque-'+id},...extra});
const plain=(event,body)=>({...event,type:'m.room.message',content:{msgtype:'m.text',body}});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-encrypted-intake-'))),options={setupRoot:root,dataDir:path.join(root,'objects')};
 let app=await HubApplication.open(options);await app.initialize({setup:emptySetup(),resources:emptyResources()});
 let operator={instanceId:'matrix-one',binding:'original-binding',accountKey:'original-account',userId:'@operator:example.test',deviceId:'ORIGINAL'},events=[],decryptHook=async()=>{},loseAck=false;
 const outcomes=new Map(),attempts=[],results=new Map(),calls=[],order=[],policies=new Map();
 const matrix={
  async inspectIntake(instanceId,id){return {...operator,instanceId,endpoint:'https://matrix.example.test',canReceiveEncrypted:true,...(id?{name:'Requests',encrypted:true}:{rooms:[{roomId,name:'Requests',encrypted:true}],complete:true})};},
  async intakePage(config,cursor,options){
   if(config.binding!==operator.binding)throw Object.assign(Error('changed'),{code:'intake_account_changed'});
   if(cursor===null)return {cursor:String(events.length),events:[],more:false};
   const page=events.slice(Number(cursor));assert.equal(options?.deferEncrypted,true);
   return {cursor:String(events.length),events:page.filter(event=>event.type!=='m.room.encrypted'),deferred:page.filter(event=>event.type==='m.room.encrypted').map(event=>({event,reason:'intake_waiting_for_room_key'})),more:false};
  },
  async decryptIntake(config,event){
   attempts.push(event.event_id);order.push('decrypt:'+event.event_id);await decryptHook(config,event);
   if(config.binding!==operator.binding)throw Object.assign(Error('changed'),{code:'intake_account_changed'});
   if(!outcomes.has(event.event_id))throw Object.assign(Error('waiting'),{code:'intake_waiting_for_room_key'});
   const value=outcomes.get(event.event_id);return typeof value==='string'?plain(event,value):value;
  }
 };
 const service={
  async review(){return {reuse:true,source:'Fixture Service',destination:'/fixture/service',downloadBytes:0,requiredFreeBytes:0};},
  async install(){return {root:'/fixture/service',python:'/fixture/python'};},
  async admission(namespace){return {namespace,subject:'hub-matrix-'+namespace,storeId:'urn:fixture:store',keyId:'b'.repeat(64),policyId:'policies/'+namespace+'.json',requestIriBase:'urn:zenith:hub:receiver:'+namespace+':requests:'};},
  async policy(config){policies.set(config.id,structuredClone(config));},
  async verifyPolicy(config){const policy=policies.get(config.id);if(!policy?.enabled||policy.activationId!==config.activationId||policy.binding!==config.binding)throw Object.assign(Error('policy'),{code:'intake_policy_reconciliation_required'});},
  async call(config,command){
   await this.verifyPolicy(config);calls.push(JSON.stringify(command));order.push('service:'+command.payload.details);
   let result=results.get(command.request_id);
   if(!result){result={schema:'service.result.v1',request_id:command.request_id,operation:command.operation,authority:{subject:'hub-matrix-'+config.id,mode:'verified_call'},service_request:{id:command.resource.id,summary:command.payload.summary,details:command.payload.details,state:'intake',version:1},case:null};results.set(command.request_id,result);}
   if(loseAck){loseAck=false;throw Object.assign(Error('lost acknowledgement'),{code:'service_intake_timeout'});}return {result};
  }
 };
 const env={ZENITH_HUB_SETUP_DIR:root,ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin,ZENITH_SETUP_PYTHON:process.env.ZENITH_SETUP_PYTHON||'python3.12',PATH:process.env.PATH};
 const make=()=>createInboxController({env,app,matrix,service,provisioner:{post:async()=>{throw Error('No create expected');},get:async()=>({instances:[]})}});
 let controller=make();
 const request=(csrf,write=true)=>new Request(origin+'/api/requests/inboxes',{headers:{host:'127.0.0.1:4318',...(write?{origin,'content-type':'application/json','x-zenith-csrf':csrf}:{})}});
 const snapshot=()=>controller.get(request('',false)),csrf=(await snapshot()).csrf;
 const post=(operation,fields={})=>controller.post(request(csrf),{schema:'zenith.hub-inbox-action.v2',operation,...fields});
 const {review}=await post('review-room',{instanceId:'matrix-one',mode:'reuse',name:'Requests',roomId,encrypted:true}),registered=await post('apply-review',{reviewId:review.id}),inboxId=registered.result.inboxId;
 const enable=async(includeOwnMessages=false)=>{const {review}=await post('review-enable',{inboxId,instanceId:'matrix-one',includeOwnMessages});const result=await post('apply-review',{reviewId:review.id});await controller.poll();return result;};
 const read=()=>app.repository.applicationState(),receiver=async()=>(await read()).state.documents.find(d=>d.key===receiverKey(inboxId)).value;
 t.after(async()=>{await controller.close();await app.close();await fs.rm(root,{recursive:true,force:true});});
 return {inboxId,get app(){return app;},get controller(){return controller;},snapshot,post,enable,read,receiver,outcomes,attempts,results,calls,order,push:(...next)=>events.push(...next),rotate:()=>operator={...operator,binding:'new-binding',accountKey:'new-account',userId:'@replacement:example.test',deviceId:'REPLACEMENT'},setDecryptHook:fn=>decryptHook=fn,lostAck:()=>loseAck=true,reopen:async()=>{await controller.close();await app.close();app=await HubApplication.open(options);controller=make();}};
}
test('unreadable ciphertext is durable before cursor progress and cannot block valid new traffic',async t=>{
 const f=await fixture(t);await f.enable();f.push(encrypted('missing'),message('good'));
 await f.controller.poll();let view=await f.snapshot();assert.equal(view.records.length,1);assert.equal(f.calls.length,1);assert.equal((await f.receiver()).cursor,'2');assert.equal(view.encryptedPending.length,1);assert.equal(view.encryptedPending[0].deviceId,'ORIGINAL');assert.equal(view.encryptedPending[0].waitingForOriginalOperator,false);assert.equal(view.inboxes[0].encryptedPendingCount,1);assert.equal(view.inboxes[0].state,'receiving');
 const row=(await f.read()).state.documents.find(d=>d.key.startsWith('requests:encrypted:')).value;assert.equal(row.state,'waiting');assert.equal(row.event.content.ciphertext,'opaque-missing');assert.ok(!Object.hasOwn(view.encryptedPending[0],'event'));
 f.push(message('later','A later request'));await f.controller.poll();view=await f.snapshot();assert.equal(view.records.length,2);assert.equal(f.calls.length,2);assert.equal((await f.receiver()).cursor,'3');assert.equal(view.encryptedPending.length,1);
});
test('keys becoming available admits one exact Request across reopen and finishes the retained envelope',async t=>{
 const f=await fixture(t);await f.enable();const event=encrypted('later-key');f.push(event);await f.controller.poll();assert.equal(f.calls.length,0);
 await f.reopen();f.outcomes.set(event.event_id,'Please repair the roof');await f.controller.poll();const view=await f.snapshot();assert.equal(view.records.length,1);assert.equal(view.records[0].state,'received');assert.equal(f.calls.length,1);assert.equal(view.encryptedPending.length,0);
 const row=(await f.read()).state.documents.find(d=>d.key.startsWith('requests:encrypted:')).value;assert.equal(row.state,'handled');assert.equal(row.outcome,'request');assert.equal(row.recordId,view.records[0].id);assert.deepEqual(row.event,projectEncryptedEvent(event));
 // Simulate a lost page checkpoint without changing the committed source/receipt.
 await new InboxRepository(f.app).update((read,c)=>{const key=receiverKey(f.inboxId),r=read.state.documents.find(d=>d.key===key).value;c.document(key,'application',{...r,cursor:'0'});});
 await f.controller.poll();assert.equal(f.calls.length,1);assert.equal((await f.receiver()).cursor,'1');assert.equal((await f.snapshot()).records.length,1);
});
test('a bounded rotating retry budget does not starve later envelopes or preceding new traffic',async t=>{
 const f=await fixture(t);await f.enable();const items=Array.from({length:12},(_,i)=>encrypted('budget-'+i));f.push(...items);await f.controller.poll();assert.equal(f.attempts.length,10);
 const firstTen=new Set(f.attempts),later=items.filter(event=>!firstTen.has(event.event_id));assert.equal(later.length,2);for(const event of later)f.outcomes.set(event.event_id,'Recovered '+event.event_id);
 const offset=f.order.length;f.push(message('current','New traffic first'));await f.controller.poll();assert.ok(f.attempts.length<=20);assert.equal(f.order[offset],'service:New traffic first');
 const view=await f.snapshot();assert.equal(view.records.length,3);assert.equal(view.encryptedPending.length,10);assert.equal((await f.receiver()).cursor,'13');
});
test('original-device ciphertext does not block an explicitly reviewed new operator or get retried as that operator',async t=>{
 const f=await fixture(t);await f.enable();const old=encrypted('old-device');f.push(old);await f.controller.poll();const attempts=f.attempts.length;
 await f.post('pause',{inboxId:f.inboxId});f.rotate();const review=await f.post('review-enable',{inboxId:f.inboxId,instanceId:'matrix-one',includeOwnMessages:false});assert.ok(review.review.excluded.some(text=>text.includes('original operating device')));
 await f.post('apply-review',{reviewId:review.review.id});await f.controller.poll();f.outcomes.set(old.event_id,'Old ciphertext now decryptable');
 f.push(old,plain(old,'Repeated historical plaintext must stay with the original device'),message('replacement','A request for the replacement'));await f.controller.poll();const view=await f.snapshot();assert.equal(f.attempts.length,attempts);assert.equal(view.records.length,1);assert.equal(view.encryptedPending.length,1);assert.equal(view.encryptedPending[0].waitingForOriginalOperator,true);assert.equal(view.encryptedPending[0].deviceId,'ORIGINAL');assert.equal((await f.receiver()).cursor,'4');
});
test('decrypted non-text and invalid text finish as ignored/rejected without a Service Request',async t=>{
 const f=await fixture(t);await f.enable();const notice=encrypted('notice'),invalid=encrypted('invalid');f.outcomes.set(notice.event_id,{...plain(notice,'notice'),content:{msgtype:'m.notice',body:'notice'}});f.outcomes.set(invalid.event_id,'x'.repeat(16385));f.push(notice,invalid,encrypted('own',{sender:'@operator:example.test'}));await f.controller.poll();
 const view=await f.snapshot(),rows=(await f.read()).state.documents.filter(d=>d.key.startsWith('requests:encrypted:')).map(d=>d.value);assert.equal(f.calls.length,0);assert.equal(view.records.length,0);assert.equal(view.rejections.length,1);assert.equal(view.encryptedPending.length,0);assert.equal(rows.length,2);assert.deepEqual(rows.map(r=>r.outcome).sort(),['ignored','rejected']);assert.equal((await f.receiver()).cursor,'3');
 assert.ok(!JSON.stringify((await f.read()).state.documents).includes('x'.repeat(100)));
});
test('lost Service acknowledgement replays the durable plaintext command without decrypting twice',async t=>{
 const f=await fixture(t);await f.enable();const event=encrypted('lost-ack');f.outcomes.set(event.event_id,'Request with lost acknowledgement');f.lostAck();f.push(event);await f.controller.poll();assert.equal((await f.snapshot()).records[0].state,'pending');assert.equal(f.results.size,1);
 await f.reopen();await f.controller.poll();const view=await f.snapshot();assert.equal(view.records[0].state,'received');assert.equal(f.results.size,1);assert.equal(f.calls.length,2);assert.equal(f.calls[0],f.calls[1]);assert.equal(f.attempts.length,1);assert.equal(view.encryptedPending.length,0);
});
test('pause during decrypt retains ciphertext and cannot create a claim or Service effect',async t=>{
 const f=await fixture(t);await f.enable();const event=encrypted('paused');f.outcomes.set(event.event_id,'Request after pause');f.push(event);const entered=deferred(),release=deferred();f.setDecryptHook(async()=>{entered.resolve();await release.promise;});
 const polling=f.controller.poll();try{await entered.promise;await f.post('pause',{inboxId:f.inboxId});}finally{release.resolve();}await polling;assert.equal(f.calls.length,0);assert.equal((await f.snapshot()).records.length,0);assert.equal((await f.snapshot()).encryptedPending.length,1);assert.equal((await f.receiver()).cursor,'1');
 f.setDecryptHook(async()=>{});await f.enable();assert.equal(f.calls.length,1);assert.equal((await f.snapshot()).encryptedPending.length,0);
});
test('malformed and oversized ciphertext are hash-quarantined before advancing to valid requests',async t=>{
 const f=await fixture(t);await f.enable();f.push(encrypted('large',{content:{algorithm:'m.megolm.v1.aes-sha2',session_id:'large-session',ciphertext:'z'.repeat(140000)}}),encrypted('malformed',{content:{algorithm:'m.megolm.v1.aes-sha2',session_id:'bad-session',ciphertext:{bad:'shape'}}}),message('good-after-cipher'));await f.controller.poll();
 const view=await f.snapshot();assert.equal(view.records.length,1);assert.equal(f.calls.length,1);assert.equal(view.rejections.length,2);assert.equal(view.encryptedPending.length,0);assert.equal(f.attempts.length,0);assert.equal((await f.receiver()).cursor,'3');assert.ok(!JSON.stringify((await f.read()).state.documents).includes('z'.repeat(100)));
});

test('an observed redaction withdraws an unadmitted encrypted event before a later key retry',async t=>{
 const f=await fixture(t);await f.enable();const event=encrypted('withdrawn');f.push(event);await f.controller.poll();const attempted=f.attempts.length;assert.equal((await f.snapshot()).encryptedPending.length,1);
 f.outcomes.set(event.event_id,'A withdrawn request must never be admitted');f.push({...message('redact-withdrawn'),type:'m.room.redaction',redacts:event.event_id,content:{}});await f.controller.poll();
 const view=await f.snapshot(),row=(await f.read()).state.documents.find(d=>d.key.startsWith('requests:encrypted:')).value;assert.equal(f.calls.length,0);assert.equal(view.records.length,0);assert.equal(view.encryptedPending.length,0);assert.equal(row.state,'handled');assert.equal(row.outcome,'ignored');assert.equal(f.attempts.length,attempted);assert.deepEqual(row.event,projectEncryptedEvent(event));
 await f.controller.poll();assert.equal(f.calls.length,0);
});
test('a decrypted replacement preserves the original Request and finishes its own envelope as ignored',async t=>{
 const f=await fixture(t);await f.enable();f.push(message('original','Original request'));await f.controller.poll();const edit=encrypted('edit');f.outcomes.set(edit.event_id,{...plain(edit,'* replacement'),content:{msgtype:'m.text',body:'* replacement','m.relates_to':{rel_type:'m.replace',event_id:'$original'}}});f.push(edit);await f.controller.poll();
 const view=await f.snapshot(),row=(await f.read()).state.documents.find(d=>d.key.startsWith('requests:encrypted:')).value;assert.equal(f.calls.length,1);assert.equal(view.records.length,1);assert.equal(view.records[0].command.payload.details,'Original request');assert.equal(view.records[0].sourceChanged,true);assert.equal(row.state,'handled');assert.equal(row.outcome,'ignored');
});

test('forged decrypted redaction has no withdrawal authority over another deferred event',async t=>{
 const f=await fixture(t);await f.enable();const victim=encrypted('victim',{sender:'@victim:example.test'}),forged=encrypted('forged-redaction',{sender:'@attacker:example.test'});
 f.outcomes.set(forged.event_id,{...forged,type:'m.room.redaction',redacts:victim.event_id,content:{redacts:victim.event_id}});f.push(victim,forged,message('good-during-attack','A legitimate new request'));await f.controller.poll();
 let view=await f.snapshot(),rows=(await f.read()).state.documents.filter(d=>d.key.startsWith('requests:encrypted:')).map(d=>d.value);assert.equal(f.calls.length,1);assert.equal(view.records.length,1);assert.equal(view.encryptedPending.length,1);assert.equal(view.encryptedPending[0].eventId,victim.event_id);assert.equal(rows.find(row=>row.source.eventId===forged.event_id).outcome,'ignored');assert.equal(rows.find(row=>row.source.eventId===victim.event_id).state,'waiting');assert.equal((await f.receiver()).cursor,'3');
 f.outcomes.set(victim.event_id,'The victim request still remains eligible');await f.controller.poll();view=await f.snapshot();assert.equal(f.calls.length,2);assert.equal(view.records.length,2);assert.equal(view.encryptedPending.length,0);
});
test('replacement metadata cannot flag another sender Request or act from a non-message clear type',async t=>{
 const f=await fixture(t);await f.enable();f.push(message('victim-request','Original victim request','@victim:example.test'));await f.controller.poll();
 const foreign=encrypted('foreign-edit',{sender:'@attacker:example.test'}),notice=encrypted('notice-edit',{sender:'@victim:example.test'}),relation={rel_type:'m.replace',event_id:'$victim-request'};
 f.outcomes.set(foreign.event_id,{...plain(foreign,'* forged edit'),content:{msgtype:'m.text',body:'* forged edit','m.relates_to':relation}});
 f.outcomes.set(notice.event_id,{...notice,type:'m.notice',content:{'m.relates_to':relation}});
 f.push(foreign,notice,message('good-after-metadata','A later valid request'));await f.controller.poll();
 const view=await f.snapshot(),original=view.records.find(row=>row.source.eventId==='$victim-request');assert.equal(f.calls.length,2);assert.equal(view.records.length,2);assert.notEqual(original.sourceChanged,true);assert.equal(original.command.payload.details,'Original victim request');assert.equal(view.encryptedPending.length,0);assert.equal((await f.receiver()).cursor,'4');
});
