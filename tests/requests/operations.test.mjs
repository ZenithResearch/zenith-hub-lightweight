import test from 'node:test';
import assert from 'node:assert/strict';
import {validateInboxOperations,roomKey,receiverKey,operationKey,operationValidators,OPERATIONS_SCHEMA_SHA256} from '../../src/lib/requests/operations.mjs';
import {readFileSync} from 'node:fs';
import {sha256} from '../../src/lib/objects/registry.mjs';
const inbox='urn:example:inbox:requests',namespace='a'.repeat(20),roomId='!requests:example.test';
const ref={objectId:inbox,objectRevision:1,profileId:'urn:zenith:hub:request-inboxes:v2#/$defs/InboxProjection'};
const admission={namespace,subject:'hub-matrix-'+namespace,storeId:'urn:example:store:1',keyId:'b'.repeat(64),policyId:'policies/'+namespace+'.json',requestIriBase:'urn:zenith:hub:receiver:'+namespace+':requests:'};
const doc=(key,value)=>({key,kind:'application',value});
function fixture(){
 const operation={schema:'zenith.hub-inbox-operation.v2',id:'operation-one',kind:'room',state:'complete',inboxId:inbox,instanceId:'matrix-one',label:'Requests',reviewId:'review-one',createdAt:'2026-11-30T18:00:00Z',roomId,matrixPlanId:'matrix-plan',matrixBinding:'matrix-binding',matrixArgs:{name:'Requests',visibility:'private',joinRule:'invite',encryption:true}};
 const room={schema:'zenith.hub-inbox-room.v2',inboxRef:ref,homeserverId:'urn:example:homeserver:1',roomId,roomName:'Requests',encrypted:true,endpoint:'https://matrix.example.test',instanceId:'matrix-one',provisionOperationId:operation.id};
 const receiver={schema:'zenith.hub-inbox-receiver.v2',policyVersion:2,id:namespace,inboxId:inbox,homeserverId:room.homeserverId,roomId,roomName:'Requests',instanceId:'matrix-one',binding:'binding-one',accountKey:'account-key',userId:'@operator:example.test',deviceId:'DEVICE',includeOwnMessages:false,software:{root:'/fixture/service',python:'/fixture/python',reused:true},cursor:'cursor-0',enabled:true,activationId:'activation-one',admission,enabledAt:'2026-11-30T18:02:00Z'};
 const state={documents:[doc(operationKey(operation.id),operation),doc(roomKey(inbox),room),doc(receiverKey(inbox),receiver)],commits:[]};
 const validation={entries:new Map([[inbox+'|1',{views:new Map([['RequestInbox',{value:{id:inbox,types:['https://zenith-research.ca/ontology/terms/Inbox']}}]])}]])};
 return {state,validation,operation,room,receiver};
}
function save(f,key,value){
 f.state.documents=f.state.documents.filter(d=>d.key!==key).concat(doc(key,structuredClone(value)));
 f.state.commits.push({result:{manifest:{documents:[doc(key,structuredClone(value))]}}});
}
const valid=f=>validateInboxOperations(f.state,f.validation,{});
test('build pin and closed operational shapes reject accidental producer expansion',()=>{
 assert.equal(sha256(readFileSync('profiles/request-intake/operations.schema.json')),OPERATIONS_SCHEMA_SHA256);
 const f=fixture();assert.equal(operationValidators.RoomBinding(f.room),true);assert.equal(operationValidators.Receiver(f.receiver),true);assert.equal(operationValidators.ProvisionOperation(f.operation),true);
 f.room.extra=true;assert.throws(()=>valid(f),{code:'invalid_inbox_operation_document'});
});
test('room bindings resolve the exact typed Inbox revision and reviewed operation',()=>{
 const f=fixture();valid(f);
 f.room.inboxRef={...ref,objectRevision:2};assert.throws(()=>valid(f),{code:'inbox_room_reference_missing'});
 f.room.inboxRef=ref;f.validation.entries.get(inbox+'|1').views=new Map([['SoftwareDescriptor',{}]]);
 assert.throws(()=>valid(f),{code:'inbox_room_reference_missing'});
 const g=fixture();g.operation.state='unknown';assert.throws(()=>valid(g),{code:'inbox_room_provision_missing'});
});
test('canonical room ownership survives endpoint aliases and rejects duplicate inboxes',()=>{
 const f=fixture(),other='urn:example:inbox:duplicate',op={...f.operation,id:'op-two',inboxId:other},room={...f.room,inboxRef:{...ref,objectId:other},endpoint:'http://127.0.0.1:8008',provisionOperationId:op.id};
 f.validation.entries.set(other+'|1',{views:new Map([['RequestInbox',{value:{id:other}}]])});
 f.state.documents.push(doc(operationKey(op.id),op),doc(roomKey(other),room));
 assert.throws(()=>valid(f),{code:'request_room_already_bound'});
});
test('descriptive room corrections preserve immutable identity and original provisioning',()=>{
 const f=fixture();save(f,roomKey(inbox),f.room);save(f,roomKey(inbox),{...f.room,roomName:'Company requests',endpoint:'http://127.0.0.1:8008'});valid(f);
 save(f,roomKey(inbox),{...f.room,homeserverId:'urn:example:homeserver:replacement'});
 assert.throws(()=>valid(f),{code:'inbox_room_identity_changed'});
});
test('active cursor advances but an operator change needs pause and a fresh activation',()=>{
 const f=fixture();save(f,receiverKey(inbox),f.receiver);save(f,receiverKey(inbox),{...f.receiver,cursor:'cursor-1'});valid(f);
 save(f,receiverKey(inbox),{...f.receiver,binding:'different'});
 assert.throws(()=>valid(f),{code:'inbox_receiver_activation_changed'});
 const g=fixture();save(g,receiverKey(inbox),g.receiver);save(g,receiverKey(inbox),{...g.receiver,enabled:false});
 save(g,receiverKey(inbox),{...g.receiver,binding:'different',userId:'@new:example.test',activationId:'activation-two',cursor:'fresh-boundary'});valid(g);
 const h=fixture();save(h,receiverKey(inbox),h.receiver);save(h,receiverKey(inbox),{...h.receiver,activationId:'activation-two'});
 assert.throws(()=>valid(h),{code:'inbox_receiver_pause_required'});
});
test('a paused receiver cannot revive the old policy activation',()=>{
 const f=fixture();save(f,receiverKey(inbox),{...f.receiver,enabled:false});save(f,receiverKey(inbox),f.receiver);
 assert.throws(()=>valid(f),{code:'inbox_receiver_reactivation_required'});
});
test('received source claims keep exact private admission identities after reconfiguration',()=>{
 const f=fixture(),claim={inboxRef:ref,source:{homeserverId:f.room.homeserverId,roomId},admission};
 f.state.documents.push(doc('requests:source:fixture',claim));valid(f);
 claim.admission={...admission,keyId:'c'.repeat(64)};assert.throws(()=>valid(f),{code:'request_receiver_admission_changed'});
 const g=fixture();g.state.documents=g.state.documents.filter(d=>!d.key.startsWith('requests:receiver-v2:'));g.state.documents.push(doc('requests:source:fixture',claim));valid(g);
});
test('receiver room and namespace identity cannot be repurposed',()=>{
 const f=fixture();f.receiver.roomId='!different:example.test';assert.throws(()=>valid(f),{code:'inbox_receiver_room_mismatch'});
 const g=fixture();save(g,receiverKey(inbox),g.receiver);save(g,receiverKey(inbox),{...g.receiver,admission:{...admission,storeId:'urn:example:replacement'}});
 assert.throws(()=>valid(g),{code:'inbox_receiver_identity_changed'});
});
test('unknown creates cannot be retried in place and completed results never become applying',()=>{
 const f=fixture();save(f,operationKey(f.operation.id),{...f.operation,state:'unknown'});save(f,operationKey(f.operation.id),{...f.operation,state:'applying'});
 assert.throws(()=>valid(f),{code:'inbox_provision_retry_forbidden'});
 const g=fixture();save(g,operationKey(g.operation.id),g.operation);save(g,operationKey(g.operation.id),{...g.operation,state:'applying'});
 assert.throws(()=>valid(g),{code:'inbox_provision_completion_changed'});
});
test('operational keys and endpoints cannot point at arbitrary documents or credentials',()=>{
 const f=fixture();f.state.documents[1].key=roomKey('urn:example:other');assert.throws(()=>valid(f),{code:'inbox_operation_document_identity_mismatch'});
 const g=fixture();g.room.endpoint='https://user:secret@matrix.example.test';assert.throws(()=>valid(g),{code:'invalid_inbox_room_endpoint'});
});

test('explicit room recovery records adoption separately while preserving the uncertain create',()=>{
 const f=fixture(),original={...f.operation,id:'original-unknown',state:'unknown'},recovery={...f.operation,id:'adopt-existing',recoveryOperationId:original.id};
 f.state.documents=f.state.documents.filter(d=>!d.key.startsWith('requests:operation:'));f.state.documents.push(doc(operationKey(original.id),original),doc(operationKey(recovery.id),recovery));f.room.provisionOperationId=recovery.id;valid(f);
 assert.equal(original.state,'unknown');assert.equal(recovery.state,'complete');
 recovery.recoveryOperationId='absent';assert.throws(()=>valid(f),{code:'inbox_recovery_operation_mismatch'});
 recovery.recoveryOperationId=original.id;original.roomId='!other:example.test';assert.throws(()=>valid(f),{code:'inbox_recovery_operation_mismatch'});
});
test('recovery links cannot cross inboxes, change after review, or invent completed original outcomes',()=>{
 const f=fixture(),original={...f.operation,id:'original-unknown',state:'unknown'},recovery={...f.operation,id:'adopt-existing',recoveryOperationId:original.id};
 f.state.documents=f.state.documents.filter(d=>!d.key.startsWith('requests:operation:'));f.state.documents.push(doc(operationKey(original.id),original),doc(operationKey(recovery.id),recovery));f.room.provisionOperationId=recovery.id;
 original.instanceId='matrix-other';assert.throws(()=>valid(f),{code:'inbox_recovery_operation_mismatch'});original.instanceId=recovery.instanceId;
 original.state='complete';assert.throws(()=>valid(f),{code:'inbox_recovery_operation_mismatch'});original.state='unknown';
 save(f,operationKey(recovery.id),recovery);save(f,operationKey(recovery.id),{...recovery,recoveryOperationId:'other'});
 assert.throws(()=>valid(f),{code:'inbox_provision_identity_changed'});
});
