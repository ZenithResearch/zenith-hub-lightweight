import test from 'node:test';
import assert from 'node:assert/strict';
import {stableJSON} from '../../src/lib/objects/bundle.mjs';
import {sourceIdentity,loadInboxDefinitions,INBOX_PROFILE} from '../../src/lib/requests/contracts.mjs';
import {roomKey} from '../../src/lib/requests/operations.mjs';
import {deferredKey,encryptedEnvelopeHash,encryptedEnvelopeText,projectEncryptedEvent,assertEncryptedEvent,deferEncryptedEvent,finishDeferred,validateEncryptedPending} from '../../src/lib/requests/encrypted-pending.mjs';
import {fixture as matrixFixture} from '../matrix/fixture.mjs';
import {createConversationController} from '../../src/lib/matrix/conversations.mjs';
import {requestJSON} from '../../src/lib/setup/network.mjs';
const inboxId='urn:example:inbox:encrypted',source={homeserverId:'urn:example:homeserver',roomId:'!requests:example.test',eventId:'$encrypted'};
const operator={instanceId:'matrix-original',binding:'original-binding',accountKey:'original-account',userId:'@operator:example.test',deviceId:'ORIGINAL'};
const envelope=(ciphertext='opaque-ciphertext')=>({event_id:'$encrypted',sender:'@requester:example.test',origin_server_ts:12345,type:'m.room.encrypted',content:{algorithm:'m.megolm.v1.aes-sha2',ciphertext,session_id:'opaque-session'}});
async function repo(){
 const definitions={requestInboxes:await loadInboxDefinitions()},ref={objectId:inboxId,objectRevision:1,profileId:INBOX_PROFILE},validation={entries:new Map([[inboxId+'|1',{views:new Map([['RequestInbox',{value:{id:inboxId,types:['https://zenith-research.ca/ontology/terms/Inbox']}}]])}]])};
 let state={documents:[{key:'requests:inbox-view:'+ (await import('../../src/lib/objects/registry.mjs')).sha256(inboxId),kind:'application',revision:1,value:{schema:'zenith.hub-request-inbox-view.v2',inboxRef:ref}},{key:roomKey(inboxId),kind:'application',revision:1,value:{inboxRef:ref,homeserverId:source.homeserverId,roomId:source.roomId}}],commits:[]};
 return {app:{clock:()=>Date.parse('2026-11-30T12:00:00Z')},get state(){return structuredClone(state);},validation,definitions,
 async update(fn){
  const read={state:structuredClone(state),validation},writes=[],compiler={document:(key,kind,value)=>writes.push({key,kind,value:structuredClone(value)})},result=await fn(read,compiler);
  const next=structuredClone(state);
  for(const write of writes){const index=next.documents.findIndex(d=>d.key===write.key),revision=index<0?1:next.documents[index].revision+1,value={...write,revision};if(index<0)next.documents.push(value);else next.documents[index]=value;}
  if(writes.length)next.commits.push({result:{manifest:{documents:writes}}});
  validateEncryptedPending(next,validation,definitions);state=next;return result;
 }};
}
const guard=()=>{};
test('modern Megolm projection preserves opaque deprecated fields and has stable bounded hashing',()=>{
 const event={...envelope(),room_id:source.roomId,unsigned:{private:'never retained'},other:'never retained'};
 assert.deepEqual(assertEncryptedEvent(event),envelope());assert.deepEqual(Object.keys(projectEncryptedEvent(event)).sort(),['event_id','sender','origin_server_ts','type','content'].sort());
 assert.equal(encryptedEnvelopeText(event),stableJSON(projectEncryptedEvent(event)));
 const opaque=envelope();opaque.content.sender_key={legacy:'opaque'};opaque.content.device_id=17;assert.deepEqual(assertEncryptedEvent(opaque),opaque);
 const numeric=envelope();numeric.content['10']='ten';numeric.content['2']='two';assert.equal(encryptedEnvelopeText(numeric),stableJSON(numeric));
 for(const changed of [{algorithm:'unknown'},{ciphertext:''},{ciphertext:17},{session_id:''}])assert.throws(()=>assertEncryptedEvent({...event,content:{...event.content,...changed}}),{code:'intake_invalid_encrypted_event'});
 assert.throws(()=>assertEncryptedEvent(envelope('x'.repeat(128*1024))),{code:'intake_encrypted_event_too_large'});
 const deep=envelope();let node=deep.content;for(let i=0;i<100;i++)node=node.nested={};assert.throws(()=>assertEncryptedEvent(deep),{code:'intake_invalid_encrypted_event'});assert.ok(encryptedEnvelopeText(deep).includes('nested'));
});
test('deferral is durable, strips outer data, creates no request and preserves its original operator on duplicate rebound observation',async()=>{
 const r=await repo(),identity=await sourceIdentity(source),event={...envelope(),unsigned:{plaintext:'NEVER STORE'},room_id:source.roomId};
 const first=await deferEncryptedEvent(r,{inboxId,source,event,operator,guard});assert.equal(first.state,'waiting');assert.equal(first.envelopeSha256,encryptedEnvelopeHash(event));
 assert.equal(JSON.stringify(r.state).includes('NEVER STORE'),false);assert.equal(r.state.documents.some(d=>d.key.startsWith('requests:record:')),false);
 const rebound=await deferEncryptedEvent(r,{inboxId,source,event,operator:{...operator,deviceId:'DIFFERENT'},guard});assert.deepEqual(rebound,first);
 await assert.rejects(deferEncryptedEvent(r,{inboxId,source,event:envelope('changed-envelope'),operator,guard}),{code:'intake_encrypted_identity_conflict'});
 const handled=await finishDeferred(r,identity.key,{outcome:'ignored',guard});assert.equal(handled.state,'handled');assert.equal(handled.outcome,'ignored');
 assert.deepEqual(await finishDeferred(r,identity.key,{outcome:'ignored',guard}),handled);
 await assert.rejects(finishDeferred(r,identity.key,{outcome:'request',recordId:'matrix-'+'a'.repeat(20)+'-'+'b'.repeat(40),guard}),{code:'intake_encrypted_history_changed'});
});
test('source/operator/envelope/inbox/time history is immutable, and handled cannot return to waiting',async()=>{
 const r=await repo(),identity=await sourceIdentity(source),first=await deferEncryptedEvent(r,{inboxId,source,event:envelope(),operator,guard});
 for(const patch of [{operator:{...operator,deviceId:'NEW'}},{observedAt:'2026-12-01T00:00:00Z'},{event:envelope('new')},{source:{...source,eventId:'$other'}}]){
  await assert.rejects(r.update((_read,c)=>c.document(deferredKey(identity.sha256),'application',{...first,...patch})),{code:'intake_encrypted_history_changed'});
 }
 const handled=await finishDeferred(r,identity.key,{outcome:'ignored',guard});
 await assert.rejects(r.update((_read,c)=>{const {outcome,...waiting}=handled;c.document(deferredKey(identity.sha256),'application',{...waiting,state:'waiting'});}),{code:'intake_encrypted_history_changed'});
});
test('request outcome only associates the original source/inbox/operator; exact crash windows are recoverable',async()=>{
 const r=await repo(),identity=await sourceIdentity(source),row=await deferEncryptedEvent(r,{inboxId,source,event:envelope(),operator,guard}),recordId='matrix-'+'a'.repeat(20)+'-'+'b'.repeat(40);
 await assert.rejects(finishDeferred(r,identity.key,{outcome:'request',recordId,guard}),{code:'intake_encrypted_claim_missing'});
 const claim={source,inboxRef:row.inboxRef,recordId,state:'pending'},record={id:recordId,source:{instanceId:operator.instanceId,accountKey:operator.accountKey,roomId:source.roomId,eventId:source.eventId,sender:envelope().sender,at:envelope().origin_server_ts}};
 await assert.rejects(r.update((_read,c)=>{c.document(identity.key,'application',claim);c.document('requests:record:'+recordId,'application',{...record,source:{...record.source,accountKey:'wrong-operator'}});}),{code:'intake_encrypted_claim_mismatch'});
 await r.update((_read,c)=>{c.document(identity.key,'application',claim);c.document('requests:record:'+recordId,'application',record);});
 assert.equal(r.state.documents.find(d=>d.key===deferredKey(identity.sha256)).value.state,'waiting');
 const handled=await finishDeferred(r,identity.key,{outcome:'request',recordId,guard});assert.equal(handled.recordId,recordId);
 await assert.rejects(finishDeferred(r,identity.key,{outcome:'ignored',guard}),{code:'intake_encrypted_history_changed'});
});
test('rejected outcome requires matching durable rejection and a waiting row does not block later operator reconfiguration',async()=>{
 const r=await repo(),identity=await sourceIdentity(source),row=await deferEncryptedEvent(r,{inboxId,source,event:envelope(),operator,guard});
 await r.update((_read,c)=>c.document('requests:receiver-v2:unrelated-fixture','application',{operator:{...operator,deviceId:'NEW'}}));
 await assert.rejects(finishDeferred(r,identity.key,{outcome:'rejected',guard}),{code:'intake_encrypted_rejection_missing'});
 await r.update((_read,c)=>c.document('requests:rejection:'+identity.sha256,'application',{source,inboxRef:row.inboxRef,sender:row.event.sender}));
 assert.equal((await finishDeferred(r,identity.key,{outcome:'rejected',guard})).outcome,'rejected');
});
test('first publication must be waiting and trusted guard failure commits no envelope',async()=>{
 const r=await repo(),identity=await sourceIdentity(source);
 await assert.rejects(deferEncryptedEvent(r,{inboxId,source,event:envelope(),operator,guard:()=>{throw Error('changed');}}),{message:'changed'});
 assert.equal(r.state.documents.some(d=>d.key===deferredKey(identity.sha256)),false);
 const row=await deferEncryptedEvent(r,{inboxId,source,event:envelope(),operator,guard}),other=await repo();
 await assert.rejects(other.update((_read,c)=>c.document(deferredKey(identity.sha256),'application',{...row,state:'handled',outcome:'ignored'})),{code:'intake_encrypted_initial_state'});
});
async function adapter(t,{external=false}={}){
 let syncs=0,decryptions=0,owners=0,fail=true,onDecrypt=null,events=[],syncDelay=0,decodedType='m.room.message',decodedContent=null;
 const engineFactory=async()=>{owners++;return {sync:async()=>{syncs++;if(syncDelay)await new Promise(resolve=>setTimeout(resolve,syncDelay));},decrypt:async event=>{decryptions++;if(onDecrypt)await onDecrypt();if(fail&&event.content.ciphertext==='missing')throw Error('missing room key');return {...event,event_id:'$spoofed-outer-id',sender:'@spoofed:example.test',origin_server_ts:999,type:decodedType,content:decodedContent||{msgtype:'m.text',body:'Decrypted request'}};},close:async()=>{},closed:false};};
 const f=await matrixFixture(t,{encrypted:true,engineFactory});
 if(external)await f.store.write(s=>{s.instances[0].matrix.account.externalSession=true;});
 const controller=createConversationController({root:f.root,store:f.store,env:{ZENITH_OPERATOR_ORIGIN:'http://127.0.0.1:4951'},engineFactory,request:async(base,route,options)=>route.includes('/messages?')?{status:200,value:{chunk:events,start:'head',end:'next'}}:requestJSON(base,route,options)});
 const inspected=await controller.inspectIntake('matrix-test',f.roomId),source={...inspected,instanceId:'matrix-test',roomId:f.roomId,includeOwnMessages:false};
 return {f,controller,source,setEvents:value=>events=value,setFail:value=>fail=value,setOnDecrypt:fn=>onDecrypt=fn,setSyncDelay:ms=>syncDelay=ms,setDecoded:(type,content)=>{decodedType=type;decodedContent=content;},stats:()=>({syncs,decryptions,owners})};
}
test('v2 excludes own/redacted encrypted events before crypto and defers unknown sessions while later messages advance',async t=>{
 const a=await adapter(t),own={...envelope('missing'),event_id:'$own',sender:a.f.userId},redacted={...envelope('missing'),event_id:'$redacted',unsigned:{redacted_because:{}}};
 a.setEvents([own,redacted,envelope('missing'),{...envelope('valid'),event_id:'$valid'},{event_id:'$plain',type:'m.room.message',sender:'@requester:example.test',content:{msgtype:'m.text',body:'Later plaintext'},origin_server_ts:123}]);
 const page=await a.controller.intakePage(a.source,'head',{deferEncrypted:true});assert.equal(page.cursor,'next');assert.equal(page.events.length,2);assert.equal(page.events[0].event_id,'$valid');assert.equal(page.events[0].sender,envelope().sender);assert.equal(page.events[0].origin_server_ts,envelope().origin_server_ts);assert.equal(page.deferred.length,1);assert.equal(page.deferred[0].reason,'intake_waiting_for_room_key');assert.equal(a.stats().decryptions,2);assert.equal(a.stats().syncs,1);
 await assert.rejects(a.controller.intakePage(a.source,'head'),{code:'intake_waiting_for_room_key'});
});
test('v2 preserves own redaction and edit metadata even when own request messages are excluded',async t=>{
 const a=await adapter(t),redaction={event_id:'$redaction',sender:a.f.userId,type:'m.room.redaction',redacts:'$encrypted',content:{},origin_server_ts:123},edit={event_id:'$edit',sender:a.f.userId,type:'m.room.message',content:{msgtype:'m.text',body:'* changed','m.relates_to':{rel_type:'m.replace',event_id:'$prior'}},origin_server_ts:123};
 a.setEvents([redaction,edit]);const page=await a.controller.intakePage(a.source,'head',{deferEncrypted:true});
 assert.deepEqual(page.events,[redaction,edit]);assert.equal(a.stats().decryptions,0);
});
test('v2 malformed/oversized envelopes return terminal metadata for durable quarantine without native crypto',async t=>{
 const a=await adapter(t);a.setEvents([{...envelope(),content:{algorithm:'unsupported'}},{...envelope('x'.repeat(128*1024)),event_id:'$huge'},{event_id:'$plain',type:'m.room.message',sender:'@requester:example.test',content:{msgtype:'m.text',body:'Later plaintext'},origin_server_ts:123}]);
 const page=await a.controller.intakePage(a.source,'head',{deferEncrypted:true});assert.deepEqual(page.deferred.map(value=>value.reason),['intake_invalid_encrypted_event','intake_encrypted_event_too_large']);assert.equal(page.events.length,1);assert.equal(page.cursor,'next');assert.equal(a.stats().decryptions,0);
});
test('retry reuses the same crypto owner, coalesces sync and checks original binding again after decryption',async t=>{
 const a=await adapter(t);await assert.rejects(a.controller.decryptIntake(a.source,envelope('missing')),{code:'intake_waiting_for_room_key'});
 a.setFail(false);const result=await a.controller.decryptIntake(a.source,envelope('missing'));assert.equal(result.type,'m.room.message');assert.equal(result.event_id,envelope().event_id);assert.equal(result.sender,envelope().sender);assert.equal(result.origin_server_ts,envelope().origin_server_ts);assert.equal(a.stats().owners,1);assert.equal(a.stats().syncs,1);
 a.setOnDecrypt(()=>a.f.store.write(s=>{s.instances[0].enabled=false;}));
 await assert.rejects(a.controller.decryptIntake(a.source,envelope('valid')),{code:'matrix_chat_connection_unavailable'});
});
test('imported external devices remain unsupported and never become deferred ciphertext owners',async t=>{
 const a=await adapter(t,{external:true});a.setEvents([envelope('missing')]);
 await assert.rejects(a.controller.intakePage(a.source,'head',{deferEncrypted:true}),{code:'intake_encrypted_session_unsupported'});
 await assert.rejects(a.controller.decryptIntake(a.source,envelope('missing')),{code:'intake_encrypted_session_unsupported'});assert.equal(a.stats().owners,0);
});

test('encrypted control and state types cannot become authorized room redactions or membership changes',async t=>{
 const a=await adapter(t);a.setEvents([envelope('valid')]);
 for(const type of ['m.room.redaction','m.room.member']){
  a.setDecoded(type,{redacts:'$victim',membership:'leave'});
  const page=await a.controller.intakePage(a.source,'head',{deferEncrypted:true});assert.equal(page.events.length,0);assert.equal(page.deferred.length,0);
  assert.equal(await a.controller.decryptIntake(a.source,envelope('valid')),null);
 }
});
test('a slow completed sync is reused by the next retry rather than measured from its start',async t=>{
 const a=await adapter(t);a.setSyncDelay(1100);
 await a.controller.decryptIntake(a.source,envelope('valid'));await a.controller.decryptIntake(a.source,envelope('valid'));
 assert.equal(a.stats().syncs,1);assert.equal(a.stats().decryptions,2);
});
