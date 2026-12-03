/** Bounded transport quarantine; rejected content never becomes a Request or stored body. */
import {readFileSync,lstatSync} from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {reject,sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {sourceIdentity,canonicalSourceIdentity,INBOX_PROFILE,loadInboxDefinitions} from './contracts.mjs';
import {roomKey} from './operations.mjs';
import {assertEncryptedEvent} from './encrypted-pending.mjs';
import {guardCaseMatrixRequest} from './matrix-response-ledger.mjs';
export const REJECTIONS_SCHEMA_ID='urn:zenith:hub:request-intake-rejections:v2';
export const REJECTIONS_SCHEMA_SHA256='1eee2d0b55c30277cbb425536cd6972f0a61869fac76f67960246daac2b243cf';
const file=path.resolve('profiles/request-intake/rejections.schema.json');
for(let p=file;;p=path.dirname(p)){if(lstatSync(p).isSymbolicLink())reject('unsafe_intake_rejection_schema',503);if(path.dirname(p)===p)break;}
const bytes=readFileSync(file);
if(bytes.length>1024**2||sha256(bytes)!==REJECTIONS_SCHEMA_SHA256)reject('intake_rejection_schema_untrusted',503);
const schema=JSON.parse(bytes),ajv=addFormats(new Ajv2020({strict:true}));ajv.addSchema(schema);
const shape=ajv.compile({$ref:REJECTIONS_SCHEMA_ID+'#/$defs/Rejection'});
export const rejectionKey=sourceSha256=>'requests:rejection:'+sourceSha256;
export const rejectedContentSha256=body=>sha256(Buffer.from(body,'utf16le'));
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const val=(read,key)=>read.state.documents.find(d=>d.key===key)?.value;
const boundedSender=sender=>{
 if(typeof sender!=='string')reject('invalid_intake_rejection',422);
 return Array.from(sender.toWellFormed().replace(/[\u0000-\u001f\u007f]/g,'')).slice(0,1024).join('')||'Unknown sender';
};
function resolve(value,state,validation,defs){
 if(!shape(value))reject('invalid_intake_rejection',422);
 const identity=canonicalSourceIdentity(value.source,defs);
 if(identity.sha256!==value.sourceSha256)reject('intake_rejection_source_mismatch',422);
 if(value.sender!==boundedSender(value.sender))reject('invalid_intake_rejection',422);
 const ref=value.inboxRef,entry=validation.entries.get(ref.objectId+'|'+ref.objectRevision),room=state.documents.find(d=>d.key===roomKey(ref.objectId))?.value;
 if(ref.profileId!==INBOX_PROFILE||!entry?.views.has('RequestInbox'))reject('intake_rejection_inbox_missing',422);
 if(!room||room.roomId!==value.source.roomId||room.homeserverId!==value.source.homeserverId)reject('intake_rejection_room_mismatch',422);
 if(state.documents.some(d=>d.key===identity.key))reject('intake_source_quarantine_conflict',409);
 return identity;
}
export function validateIntakeRejections(state,validation,definitions){
 const documents=state.documents.filter(d=>d.key.startsWith('requests:rejection:'));
 if(!documents.length)return;
 const histories=new Map();
 for(const commit of state.commits||[])for(const d of commit.result?.manifest?.documents||[]){
  if(!d.key.startsWith('requests:rejection:'))continue;
  if(d.kind!=='application'||!shape(d.value)||d.key!==rejectionKey(d.value.sourceSha256))reject('invalid_intake_rejection_document',422);
  const old=histories.get(d.key);if(old&&!same(old,d.value))reject('intake_rejection_history_changed',422);histories.set(d.key,d.value);
 }
 for(const d of documents){
  if(d.kind!=='application')reject('invalid_intake_rejection_document',422);
  const identity=resolve(d.value,state,validation,definitions.requestInboxes);
  if(d.key!==rejectionKey(identity.sha256))reject('intake_rejection_source_mismatch',422);
  const old=histories.get(d.key);if(old&&!same(old,d.value))reject('intake_rejection_history_changed',422);
 }
}
export async function rejectIntakeEvent(repo,{inboxId,source,reason,body,sender,guard}){
 if(typeof body!=='string'||typeof guard!=='function'||!['intake_message_too_large','intake_invalid_event_content','intake_encrypted_event_too_large','intake_invalid_encrypted_event'].includes(reason))reject('invalid_intake_rejection',422);
 if(reason==='intake_invalid_event_content'&&body.isWellFormed()&&!body.includes('\0')||reason==='intake_message_too_large'&&body.length<=16384&&!body.includes('\0'))reject('invalid_intake_rejection',422);
 if(reason==='intake_encrypted_event_too_large'||reason==='intake_invalid_encrypted_event'){
  let event;try{event=JSON.parse(body);}catch{reject('invalid_intake_rejection',422);}
  if(event?.event_id!==source?.eventId||event?.sender!==sender)reject('invalid_intake_rejection',422);
  let code;try{assertEncryptedEvent(event);}catch(error){code=error.code;}
  if(code!==reason)reject('invalid_intake_rejection',422);
 }
 const identity=await sourceIdentity(source),definitions=await loadInboxDefinitions(),contentSha256=rejectedContentSha256(body),safeSender=boundedSender(sender);
 return repo.update((read,compiler)=>{
  guard(read);
  guardCaseMatrixRequest(read,identity.sha256);
  if(val(read,identity.key))reject('intake_source_already_claimed',409);
  const key=rejectionKey(identity.sha256),old=val(read,key);
  if(old){
   if(old.inboxRef?.objectId!==inboxId||!same(old.source,source)||old.contentSha256!==contentSha256||old.reason!==reason||old.sender!==safeSender)reject('intake_rejection_identity_conflict',409);
   return old;
  }
  const view=val(read,'requests:inbox-view:'+sha256(inboxId));
  if(!view)reject('intake_rejection_inbox_missing',422);
  const value={schema:'zenith.hub-intake-rejection.v2',source,sourceSha256:identity.sha256,contentSha256,reason,observedAt:new Date(repo.app.clock()).toISOString(),sender:safeSender,inboxRef:view.inboxRef};
  resolve(value,read.state,read.validation,definitions);
  // The full same-state validator is also invoked by the repository after main wiring.
  compiler.document(key,'application',value);return value;
 });
}
