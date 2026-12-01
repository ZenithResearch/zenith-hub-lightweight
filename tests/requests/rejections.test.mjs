import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {InboxRepository,inboxRequestId} from '../../src/lib/requests/inbox-repository.mjs';
import {sourceIdentity,loadInboxDefinitions} from '../../src/lib/requests/contracts.mjs';
import {roomKey,operationKey} from '../../src/lib/requests/operations.mjs';
import {matrixIntent} from '../../src/lib/requests/controller.mjs';
import {rejectIntakeEvent,rejectionKey,rejectedContentSha256,validateIntakeRejections,REJECTIONS_SCHEMA_SHA256} from '../../src/lib/requests/rejections.mjs';
import {encryptedEnvelopeText} from '../../src/lib/requests/encrypted-pending.mjs';
const inboxId='urn:example:inbox:requests',source={homeserverId:'urn:example:homeserver:1',roomId:'!requests:example.test',eventId:'$oversized'};
const admission={namespace:'a'.repeat(20),subject:'hub-matrix-'+'a'.repeat(20),storeId:'urn:example:store',keyId:'b'.repeat(64),policyId:'policies/'+'a'.repeat(20)+'.json',requestIriBase:'urn:zenith:hub:receiver:'+'a'.repeat(20)+':requests:'};
const large='x'.repeat(16385);
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-intake-rejections-'))),options={setupRoot:root,dataDir:path.join(root,'objects')};
 const app=await HubApplication.open(options);await app.initialize({setup:emptySetup(),resources:emptyResources()});const repo=new InboxRepository(app),view=await repo.create({id:inboxId,label:'Requests'}),others=[];
 await repo.update((read,c)=>{
  c.document(operationKey('room-registration'),'application',{schema:'zenith.hub-inbox-operation.v2',id:'room-registration',kind:'room',state:'complete',inboxId,instanceId:'matrix-one',label:'Requests',reviewId:'room-review',createdAt:'2026-11-30T18:00:00Z',roomId:source.roomId});
  c.document(roomKey(inboxId),'application',{schema:'zenith.hub-inbox-room.v2',inboxRef:view.inboxRef,homeserverId:source.homeserverId,roomId:source.roomId,roomName:'Requests',encrypted:true,endpoint:'https://matrix.example.test',instanceId:'matrix-one',provisionOperationId:'room-registration'});
 });
 t.after(async()=>{for(const other of others)await other.close();await app.close();await fs.rm(root,{recursive:true,force:true});});
 const reject=(overrides={})=>rejectIntakeEvent(repo,{inboxId,source,body:large,reason:'intake_message_too_large',sender:'@requester:example.test',guard:()=>{},...overrides});
 const validate=async()=>{const read=await repo.read();validateIntakeRejections(read.state,read.validation,{requestInboxes:await loadInboxDefinitions()});return read;};
 return {app,repo,reject,validate,async peer(){const other=await HubApplication.open(options);others.push(other);return new InboxRepository(other);}};
}
test('rejection schema is pinned and oversized transport content stores bounded hashes without a Request or body',async t=>{
 assert.equal(createHash('sha256').update(await fs.readFile('profiles/request-intake/rejections.schema.json')).digest('hex'),REJECTIONS_SCHEMA_SHA256);
 const f=await fixture(t),before=await f.repo.read(),record=await f.reject(),after=await f.validate(),identity=await sourceIdentity(source);
 assert.equal(record.sourceSha256,identity.sha256);assert.equal(record.contentSha256,rejectedContentSha256(large));assert.equal(after.state.documents.filter(d=>d.key.startsWith('requests:rejection:')).length,1);
 assert.equal(after.validation.entries.size,before.validation.entries.size);assert.ok(!JSON.stringify(record).includes(large.slice(0,64)));assert.ok(!Object.hasOwn(record,'body'));assert.ok(!after.state.documents.some(d=>d.key.startsWith('requests:record:')));
 assert.deepEqual(await f.reject(),record);assert.equal(after.state.documents.find(d=>d.key===rejectionKey(identity.sha256)).value.inboxRef.objectRevision,1);
});
test('invalid Unicode and NUL content are hashed as exact UTF16LE code units and never retained',async t=>{
 const f=await fixture(t),body='hello\ud800world',record=await f.reject({source:{...source,eventId:'$unicode'},body,reason:'intake_invalid_event_content'});
 assert.equal(record.contentSha256,createHash('sha256').update(Buffer.from(body,'utf16le')).digest('hex'));assert.notEqual(record.contentSha256,createHash('sha256').update(body).digest('hex'));assert.ok(!JSON.stringify(record).includes('hello'));
 const nul=await f.reject({source:{...source,eventId:'$nul'},body:'hello\0world',reason:'intake_message_too_large'});assert.equal(nul.contentSha256,rejectedContentSha256('hello\0world'));await f.validate();
});
test('valid content cannot be quarantined and mandatory guard failures leave no observation',async t=>{
 const f=await fixture(t);
 await assert.rejects(f.reject({body:'Valid text'}),{code:'invalid_intake_rejection'});
 await assert.rejects(f.reject({body:'Valid text',reason:'intake_invalid_event_content'}),{code:'invalid_intake_rejection'});
 await assert.rejects(f.reject({guard:undefined}),{code:'invalid_intake_rejection'});
 await assert.rejects(f.reject({guard:()=>{throw Object.assign(Error('paused'),{code:'intake_configuration_changed'});}}),{code:'intake_configuration_changed'});
 assert.equal((await f.repo.read()).state.documents.filter(d=>d.key.startsWith('requests:rejection:')).length,0);
});
test('same source cannot acquire changed content, reason, sender or Inbox identity',async t=>{
 const f=await fixture(t);await f.reject();
 await assert.rejects(f.reject({body:'y'.repeat(16385)}),{code:'intake_rejection_identity_conflict'});
 await assert.rejects(f.reject({sender:'@other:example.test'}),{code:'intake_rejection_identity_conflict'});
 await assert.rejects(f.reject({inboxId:'urn:example:other-inbox'}),{code:'intake_rejection_identity_conflict'});
 await f.validate();
});
test('source resolution rejects another room or homeserver and sender metadata stays bounded',async t=>{
 const f=await fixture(t);
 await assert.rejects(f.reject({source:{...source,roomId:'!other:example.test'}}),{code:'intake_rejection_room_mismatch'});
 await assert.rejects(f.reject({source:{...source,homeserverId:'urn:example:other-server'}}),{code:'intake_rejection_room_mismatch'});
 const record=await f.reject({sender:'@requester:example.test\n'+'a'.repeat(2048)});assert.equal(Array.from(record.sender).length,1024);assert.ok(!record.sender.includes('\n'));await f.validate();
});
test('a source claim and transport rejection cannot coexist in either insertion order',async t=>{
 const f=await fixture(t),identity=await sourceIdentity(source),id=inboxRequestId(identity,admission);
 const candidate=matrixIntent({id:admission.namespace,instanceId:'matrix-one',accountKey:'account',roomId:source.roomId,userId:'@operator:example.test'},{event_id:source.eventId,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:12345,content:{msgtype:'m.text',body:'Valid request'}});
 candidate.id=id;candidate.command.request_id=id;candidate.command.resource.id=id;
 await f.repo.claim({inboxId,source,admission,candidate});
 await assert.rejects(f.reject(),{code:'intake_source_already_claimed'});
 const second={...source,eventId:'$rejected-first'};await f.reject({source:second});
 const otherId=inboxRequestId(await sourceIdentity(second),admission),other={...candidate,id:otherId,source:{...candidate.source,eventId:second.eventId,uri:'https://matrix.to/#/'+encodeURIComponent(second.roomId)+'/'+encodeURIComponent(second.eventId)},command:{...candidate.command,request_id:otherId,resource:{kind:'ServiceRequest',id:otherId}}};
 await assert.rejects(f.repo.claim({inboxId,source:second,admission,candidate:other}),error=>['intake_source_already_rejected','intake_source_quarantine_conflict','intake_source_quarantined'].includes(error.code));await f.validate();
});
test('raw generic writes cannot revise quarantine history or point it at another object revision',async t=>{
 const f=await fixture(t),record=await f.reject(),key=rejectionKey(record.sourceSha256);
 await assert.rejects(f.repo.update((read,c)=>c.document(key,'application',{...record,reason:'intake_invalid_event_content'})),{code:'intake_rejection_history_changed'});
 await assert.rejects(f.repo.update((read,c)=>c.document(key,'application',{...record,inboxRef:{...record.inboxRef,objectRevision:999}})),error=>['intake_rejection_history_changed','intake_rejection_inbox_missing'].includes(error.code));await f.validate();
});
test('independent repository owners converge on one immutable rejection observation',async t=>{
 const f=await fixture(t),peer=await f.peer(),args={inboxId,source,body:large,reason:'intake_message_too_large',sender:'@requester:example.test',guard:()=>{}};
 const [first,second]=await Promise.all([rejectIntakeEvent(f.repo,args),rejectIntakeEvent(peer,args)]);assert.deepEqual(first,second);
 assert.equal((await f.validate()).state.documents.filter(d=>d.key.startsWith('requests:rejection:')).length,1);
});

test('encrypted quarantine independently proves the rejection reason and retains hashes only',async t=>{
 const f=await fixture(t),event={event_id:'$encrypted',sender:'@requester:example.test',origin_server_ts:1234,type:'m.room.encrypted',content:{algorithm:'m.megolm.v1.aes-sha2',session_id:'session',ciphertext:'opaque'}},source2={...source,eventId:event.event_id};
 await assert.rejects(f.reject({source:source2,body:encryptedEnvelopeText(event),reason:'intake_invalid_encrypted_event'}),{code:'invalid_intake_rejection'});
 await assert.rejects(f.reject({source:source2,body:encryptedEnvelopeText({...event,event_id:'$other'}),reason:'intake_invalid_encrypted_event'}),{code:'invalid_intake_rejection'});
 const invalid={...event,content:{...event.content,algorithm:'other'}};
 const rejected=await f.reject({source:source2,body:encryptedEnvelopeText(invalid),reason:'intake_invalid_encrypted_event'});
 assert.equal(rejected.contentSha256,rejectedContentSha256(encryptedEnvelopeText(invalid)));assert.ok(!JSON.stringify(rejected).includes('ciphertext'));assert.ok(!JSON.stringify(rejected).includes('opaque'));
 const largeEvent={...event,event_id:'$encrypted-large',content:{...event.content,ciphertext:'z'.repeat(128*1024)}};
 await assert.rejects(f.reject({source:{...source,eventId:largeEvent.event_id},body:encryptedEnvelopeText(largeEvent),reason:'intake_invalid_encrypted_event'}),{code:'invalid_intake_rejection'});
 await f.reject({source:{...source,eventId:largeEvent.event_id},body:encryptedEnvelopeText(largeEvent),reason:'intake_encrypted_event_too_large'});
 await f.validate();
});
