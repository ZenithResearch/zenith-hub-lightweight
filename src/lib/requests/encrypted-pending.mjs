/** Private opaque retry queue. Deferral never grants authority, creates a Request, or changes crypto identity. */
import {readFileSync,lstatSync} from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {reject,sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {sourceIdentity,canonicalSourceIdentity,INBOX_PROFILE,loadInboxDefinitions} from './contracts.mjs';
import {roomKey} from './operations.mjs';
export const ENCRYPTED_PENDING_SCHEMA_ID='urn:zenith:hub:encrypted-intake:v2';
export const ENCRYPTED_PENDING_SCHEMA_SHA256='23c11b2028dc693f1d7d9a45e01b5a44f910a9677700235a63db916408002df2';
export const MAX_ENCRYPTED_ENVELOPE_BYTES=128*1024;
const file=path.resolve('profiles/request-intake/encrypted-pending.schema.json');
for(let p=file;;p=path.dirname(p)){if(lstatSync(p).isSymbolicLink())reject('unsafe_encrypted_pending_schema',503);if(path.dirname(p)===p)break;}
const bytes=readFileSync(file);
if(bytes.length>1024**2||sha256(bytes)!==ENCRYPTED_PENDING_SCHEMA_SHA256)reject('encrypted_pending_schema_untrusted',503);
const schema=JSON.parse(bytes),ajv=addFormats(new Ajv2020({strict:true}));ajv.addSchema(schema);
const shape=ajv.compile({$ref:ENCRYPTED_PENDING_SCHEMA_ID+'#/$defs/Pending'}),eventShape=ajv.compile({$ref:ENCRYPTED_PENDING_SCHEMA_ID+'#/$defs/Event'});
const fail=code=>reject(code,422),same=(a,b)=>stableJSON(a)===stableJSON(b);
export const deferredKey=sourceSha256=>'requests:encrypted:'+sourceSha256;
const val=(read,key)=>read.state.documents.find(d=>d.key===key)?.value;
export function projectEncryptedEvent(event){
 if(!event||typeof event!=='object'||Array.isArray(event))fail('intake_invalid_encrypted_event');
 return Object.fromEntries(['event_id','sender','origin_server_ts','type','content'].filter(key=>Object.hasOwn(event,key)).map(key=>[key,event[key]]));
}
// Iterative stable JSON permits hashing a deeply nested invalid envelope without overflowing the stack.
function encode(value){
 const output=[],stack=[{value,depth:0}],active=new Set();let depth=0;
 while(stack.length){
  const item=stack.pop();if(item.text!==undefined){output.push(item.text);continue;}if(item.leave){active.delete(item.leave);continue;}
  const v=item.value;depth=Math.max(depth,item.depth);
  if(v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)){output.push(JSON.stringify(v));continue;}
  if(!v||typeof v!=='object'||!Array.isArray(v)&&![Object.prototype,null].includes(Object.getPrototypeOf(v))||active.has(v))fail('intake_invalid_encrypted_event');
  active.add(v);stack.push({leave:v});const array=Array.isArray(v),keys=array?Array.from({length:v.length},(_,i)=>i):Object.keys(Object.fromEntries(Object.keys(v).sort().map(key=>[key,null])));
  stack.push({text:array?']':'}'});
  for(let i=keys.length-1;i>=0;i--){const key=keys[i];stack.push({value:v[key],depth:item.depth+1});if(!array){stack.push({text:':'});stack.push({text:JSON.stringify(key)});}if(i>0)stack.push({text:','});}
  stack.push({text:array?'[':'{'});
 }
 return {text:output.join(''),depth};
}
export function encryptedEnvelopeText(event){return encode(projectEncryptedEvent(event)).text;}
export function encryptedEnvelopeHash(event){return sha256(encryptedEnvelopeText(event));}
export const deferredHash=encryptedEnvelopeHash;
export function assertEncryptedEvent(event){
 const projected=projectEncryptedEvent(event),encoded=encode(projected);
 if(Buffer.byteLength(encoded.text,'utf8')>MAX_ENCRYPTED_ENVELOPE_BYTES)fail('intake_encrypted_event_too_large');
 // Deprecated sender_key/device_id are opaque, never required or used to locate sessions:
 // https://spec.matrix.org/latest/client-server-api/#mroomencrypted (Megolm changes since v1.3).
 if(encoded.depth>64||!eventShape(projected)||['event_id','sender'].some(key=>!projected[key].isWellFormed()||/[\u0000-\u0020\u007f]/.test(projected[key]))||!projected.content.ciphertext.isWellFormed()||!projected.content.session_id.isWellFormed())fail('intake_invalid_encrypted_event');
 return JSON.parse(encoded.text);
}
function resolve(row,state,validation,definitions){
 if(!shape(row))fail('invalid_encrypted_intake_document');
 const event=assertEncryptedEvent(row.event),identity=canonicalSourceIdentity(row.source,definitions.requestInboxes||definitions);
 if(identity.sha256!==row.sourceSha256||event.event_id!==row.source.eventId||sha256(encryptedEnvelopeText(event))!==row.envelopeSha256)fail('intake_encrypted_source_mismatch');
 const ref=row.inboxRef,entry=validation.entries.get(ref.objectId+'|'+ref.objectRevision),room=state.documents.find(d=>d.key===roomKey(ref.objectId))?.value;
 if(ref.profileId!==INBOX_PROFILE||!entry?.views.has('RequestInbox')||!room||room.roomId!==row.source.roomId||room.homeserverId!==row.source.homeserverId)fail('intake_encrypted_inbox_mismatch');
 const claim=state.documents.find(d=>d.key===identity.key)?.value,rejection=state.documents.find(d=>d.key==='requests:rejection:'+identity.sha256)?.value;
 if(claim&&rejection)fail('intake_encrypted_outcome_conflict');
 if(claim){
  const record=state.documents.find(d=>d.key==='requests:record:'+claim.recordId)?.value;
  if(!same(claim.source,row.source)||claim.inboxRef.objectId!==ref.objectId||!record||record.source.instanceId!==row.operator.instanceId||record.source.accountKey!==row.operator.accountKey||record.source.sender!==event.sender||record.source.at!==event.origin_server_ts||record.source.eventId!==event.event_id||record.source.roomId!==row.source.roomId)fail('intake_encrypted_claim_mismatch');
 }
 if(rejection&&(!same(rejection.source,row.source)||rejection.inboxRef.objectId!==ref.objectId||rejection.sender!==event.sender))fail('intake_encrypted_rejection_mismatch');
 // Waiting + matching durable claim/quarantine is an intentional crash-reconciliation window.
 if(row.state==='handled'){
  if(row.outcome==='request'&&(!claim||claim.recordId!==row.recordId))fail('intake_encrypted_claim_missing');
  if(row.outcome==='rejected'&&!rejection)fail('intake_encrypted_rejection_missing');
  if(row.outcome==='ignored'&&(claim||rejection)||row.outcome==='request'&&rejection||row.outcome==='rejected'&&claim)fail('intake_encrypted_outcome_conflict');
 }
 return identity;
}
export function validateEncryptedPending(state,validation,definitions){
 const documents=state.documents.filter(d=>d.key.startsWith('requests:encrypted:'));if(!documents.length)return;
 const histories=new Map();
 for(const commit of state.commits||[])for(const document of commit.result?.manifest?.documents||[]){
  if(!document.key.startsWith('requests:encrypted:'))continue;
  const row=document.value;if(document.kind!=='application'||!shape(row)||document.key!==deferredKey(row.sourceSha256))fail('invalid_encrypted_intake_document');
  const old=histories.get(document.key);
  if(!old&&row.state!=='waiting')fail('intake_encrypted_initial_state');
  if(old){
   for(const field of ['schema','source','sourceSha256','envelopeSha256','event','inboxRef','operator','observedAt'])if(!same(old[field],row[field]))fail('intake_encrypted_history_changed');
   if(old.state==='handled'&&!same(old,row))fail('intake_encrypted_history_changed');
  }
  histories.set(document.key,row);
 }
 for(const document of documents){
  if(document.kind!=='application')fail('invalid_encrypted_intake_document');
  const identity=resolve(document.value,state,validation,definitions);
  if(document.key!==deferredKey(identity.sha256))fail('intake_encrypted_source_mismatch');
  const prior=histories.get(document.key);if(!prior&&document.value.state!=='waiting')fail('intake_encrypted_initial_state');if(prior&&!same(prior,document.value))fail('intake_encrypted_history_changed');
 }
}
export async function deferEncryptedEvent(repo,{inboxId,source,event,operator,guard}){
 if(typeof guard!=='function')fail('invalid_encrypted_intake_guard');
 const projected=assertEncryptedEvent(event),identity=await sourceIdentity(source),defs=await loadInboxDefinitions();
 if(projected.event_id!==source.eventId)fail('intake_encrypted_source_mismatch');
 return repo.update((read,compiler)=>{
  guard(read);const key=deferredKey(identity.sha256),old=val(read,key),view=val(read,'requests:inbox-view:'+sha256(inboxId));
  if(old){
   if(old.inboxRef.objectId!==inboxId||!same(old.source,source)||old.envelopeSha256!==encryptedEnvelopeHash(projected)||!same(old.event,projected))fail('intake_encrypted_identity_conflict');
   // Rebound operators may observe this row, but must not consume it using new device pins.
   return old;
  }
  if(!view)fail('intake_encrypted_inbox_mismatch');
  const row={schema:'zenith.hub-encrypted-intake.v2',source,sourceSha256:identity.sha256,envelopeSha256:encryptedEnvelopeHash(projected),event:projected,inboxRef:view.inboxRef,operator:structuredClone(operator),observedAt:new Date(repo.app.clock()).toISOString(),state:'waiting'};
  resolve(row,read.state,read.validation,{requestInboxes:defs});compiler.document(key,'application',row);return row;
 });
}
export async function finishDeferred(repo,sourceKey,{outcome,recordId,guard}){
 if(typeof sourceKey!=='string'||!/^requests:source:[a-f0-9]{64}$/.test(sourceKey)||typeof guard!=='function')fail('invalid_encrypted_intake_guard');
 if(!['request','ignored','rejected'].includes(outcome)||(outcome==='request'?!recordId:recordId!==undefined))fail('invalid_encrypted_intake_outcome');
 const defs=await loadInboxDefinitions(),key=deferredKey(sourceKey.slice('requests:source:'.length));
 return repo.update((read,compiler)=>{
  guard(read);const before=val(read,key);if(!before)fail('intake_encrypted_missing');
  const row={...before,state:'handled',outcome,...(recordId?{recordId}:{})};
  if(before.state==='handled'){if(!same(before,row))fail('intake_encrypted_history_changed');return before;}
  resolve(row,read.state,read.validation,{requestInboxes:defs});compiler.document(key,'application',row);return row;
 });
}
