/** Durable application bindings over exact Inbox versions; no remote calls or grants. */
import {readFileSync,lstatSync} from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {sha256,reject} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
export const OPERATIONS_SCHEMA_ID='urn:zenith:hub:request-inbox-operations:v2';
export const OPERATIONS_SCHEMA_SHA256='e64b2bac0db9c683316950287bbd8d977b95972019600e2d475ce06cacb994c2';
const file=path.resolve('profiles/request-intake/operations.schema.json');
for(let p=file;;p=path.dirname(p)){if(lstatSync(p).isSymbolicLink())reject('unsafe_inbox_operations_schema',503);if(path.dirname(p)===p)break;}
const bytes=readFileSync(file);
if(bytes.length>1024**2||sha256(bytes)!==OPERATIONS_SCHEMA_SHA256)reject('inbox_operations_schema_untrusted',503);
const schema=JSON.parse(bytes),ajv=addFormats(new Ajv2020({strict:true}));ajv.addSchema(schema);
export const operationValidators=Object.fromEntries(['RoomBinding','Receiver','ProvisionOperation'].map(name=>[name,ajv.compile({$ref:OPERATIONS_SCHEMA_ID+'#/$defs/'+name})]));
export const roomKey=id=>'requests:room:'+sha256(id);
export const receiverKey=id=>'requests:receiver-v2:'+sha256(id);
export const operationKey=id=>'requests:operation:'+id;
export const healthKey=id=>'requests:health-v2:'+sha256(id);
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const fail=code=>reject(code,422);
const immutable=(a,b,fields,code)=>{if(fields.some(f=>!same(a[f],b[f])))fail(code);};
const typeFor=key=>key.startsWith('requests:room:')?'RoomBinding':key.startsWith('requests:receiver-v2:')?'Receiver':key.startsWith('requests:operation:')?'ProvisionOperation':null;
function validateShape(document,type){
 if(document.kind!=='application'||!operationValidators[type](document.value))fail('invalid_inbox_operation_document');
 const v=document.value,key=type==='RoomBinding'?roomKey(v.inboxRef.objectId):type==='Receiver'?receiverKey(v.inboxId):operationKey(v.id);
 if(document.key!==key)fail('inbox_operation_document_identity_mismatch');
 if(type==='RoomBinding'){
  let endpoint;try{endpoint=new URL(v.endpoint);}catch{fail('invalid_inbox_room_endpoint');}
  if(!['http:','https:'].includes(endpoint.protocol)||endpoint.username||endpoint.password||endpoint.search||endpoint.hash||endpoint.origin!==v.endpoint)fail('invalid_inbox_room_endpoint');
 }
 if(type==='Receiver'){
  const a=v.admission;
  if(a.namespace!==v.id||a.subject!=='hub-matrix-'+v.id||a.requestIriBase!=='urn:zenith:hub:receiver:'+v.id+':requests:'||!['receiver-policy.json','policies/'+v.id+'.json'].includes(a.policyId))fail('inbox_receiver_admission_mismatch');
 }
}
function transition(type,before,after){
 if(type==='RoomBinding'){
  immutable(before,after,['homeserverId','roomId','provisionOperationId'],'inbox_room_identity_changed');
  immutable(before.inboxRef,after.inboxRef,['objectId','profileId'],'inbox_room_identity_changed');
 }else if(type==='Receiver'){
  immutable(before,after,['id','inboxId','homeserverId','roomId','admission'],'inbox_receiver_identity_changed');
  // An activation is a reviewed permission boundary; changing operators cannot reuse it.
  const bindingFields=['instanceId','binding','accountKey','userId','deviceId','includeOwnMessages','software','enabledAt'];
  if(before.activationId===after.activationId){
   immutable(before,after,bindingFields,'inbox_receiver_activation_changed');
   if(!before.enabled&&after.enabled)fail('inbox_receiver_reactivation_required');
  }else if(before.enabled)fail('inbox_receiver_pause_required');
 }else{
  immutable(before,after,['id','kind','inboxId','instanceId','label','reviewId','createdAt','matrixPlanId','matrixBinding','matrixArgs','activationId','recoveryOperationId'],'inbox_provision_identity_changed');
  if(before.state==='complete'&&after.state!=='complete')fail('inbox_provision_completion_changed');
  if(before.roomId&&before.roomId!==after.roomId)fail('inbox_provision_room_changed');
  // A failed/uncertain create must be recovered by a distinct explicit review.
  if(['unknown','failed','complete'].includes(before.state)&&after.state==='applying')fail('inbox_provision_retry_forbidden');
 }
}
export function validateInboxOperations(state,validation,definitions){
 const selected=state.documents.filter(d=>typeFor(d.key));
 if(!selected.length)return;
 const histories=new Map();
 for(const commit of state.commits||[])for(const d of commit.result?.manifest?.documents||[]){
  const type=typeFor(d.key);if(!type)continue;
  validateShape(d,type);
  const before=histories.get(d.key);if(before)transition(type,before,d.value);
  histories.set(d.key,d.value);
 }
 const rooms=new Map(),receivers=new Map(),operations=new Map(),roomOwners=new Map(),namespaces=new Map();
 for(const d of selected){
  const type=typeFor(d.key);validateShape(d,type);
  const latest=histories.get(d.key);if(latest&&!same(latest,d.value))fail('inbox_operation_history_mismatch');
  const v=d.value;
  if(type==='RoomBinding'){
   const ref=v.inboxRef,entry=validation.entries.get(ref.objectId+'|'+ref.objectRevision);
   if(!entry?.views.has('RequestInbox'))fail('inbox_room_reference_missing');
   if(roomOwners.has(v.roomId)&&roomOwners.get(v.roomId)!==ref.objectId)fail('request_room_already_bound');
   roomOwners.set(v.roomId,ref.objectId);rooms.set(ref.objectId,v);
  }else if(type==='Receiver'){
   if(namespaces.has(v.id)&&namespaces.get(v.id)!==v.inboxId)fail('inbox_receiver_namespace_conflict');
   namespaces.set(v.id,v.inboxId);receivers.set(v.inboxId,v);
  }else operations.set(v.id,v);
 }
 for(const op of operations.values())if(op.recoveryOperationId){
  const original=operations.get(op.recoveryOperationId);
  if(op.kind!=='room'||!original||original.id===op.id||original.kind!=='room'||!['applying','unknown'].includes(original.state)||original.inboxId!==op.inboxId||original.instanceId!==op.instanceId||original.roomId&&op.roomId&&original.roomId!==op.roomId)fail('inbox_recovery_operation_mismatch');
  const seen=new Set([op.id]);let cursor=original;
  while(cursor){if(seen.has(cursor.id))fail('inbox_recovery_operation_mismatch');seen.add(cursor.id);cursor=cursor.recoveryOperationId?operations.get(cursor.recoveryOperationId):null;}
 }
 for(const [id,r]of rooms){
  const op=operations.get(r.provisionOperationId);
  if(!op||!['room','migration'].includes(op.kind)||op.inboxId!==id||op.roomId!==r.roomId||op.state!=='complete')fail('inbox_room_provision_missing');
 }
 for(const [id,r]of receivers){
  const room=rooms.get(id);
  if(!room||r.homeserverId!==room.homeserverId||r.roomId!==room.roomId)fail('inbox_receiver_room_mismatch');
 }
 for(const d of state.documents.filter(d=>d.key.startsWith('requests:source:'))){
  const c=d.value,id=c.inboxRef?.objectId,receiver=receivers.get(id),room=rooms.get(id);
  if(room&&(c.source?.roomId!==room.roomId||c.source.homeserverId!==room.homeserverId))fail('request_inbox_binding_changed');
  if(receiver&&!same(c.admission,receiver.admission))fail('request_receiver_admission_changed');
 }
 // Canonical room IDs identify rooms even when two saved endpoints are aliases.
 for(const op of operations.values())if(op.state==='complete'&&op.kind==='room'){
  const room=rooms.get(op.inboxId);
  if(!room||op.roomId!==room.roomId)fail('inbox_provision_binding_missing');
 }
}
