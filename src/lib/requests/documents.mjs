/** Validate generic Requests documents against the SAME proposed/captured object state. */
import {validateCaseDocuments} from './case-conversion.mjs';
import {validateEncryptedPending} from './encrypted-pending.mjs';
import {validateIntakeRejections} from './rejections.mjs';
import {validateInboxOperations} from './operations.mjs';
import {sha256,reject} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {validateIntake} from './schema.mjs';
import {INBOX_PROFILE,canonicalSourceIdentity,validateInboxProjection,validateInboxMemberSelectors,validateLegacyRequestProjection} from './contracts.mjs';
export const inboxViewKey=id=>'requests:inbox-view:'+sha256(id);
const key=r=>r.objectId+'|'+r.objectRevision;
const same=(a,b)=>stableJSON(a)===stableJSON(b);
export function validateRequestsDocuments(state,validation,definitions){
 validateCaseDocuments(state,validation);
 validateInboxOperations(state,validation,definitions);
 validateIntakeRejections(state,validation,definitions);
 validateEncryptedPending(state,validation,definitions);
 const inboxes=[...validation.entries.values()].filter(e=>e.views.has('RequestInbox'));
 const views=state.documents.filter(d=>d.key.startsWith('requests:inbox-view:'));
 if((inboxes.length||views.length||state.documents.some(d=>d.key.startsWith('requests:room:')))&&state.documents.some(d=>d.key==='requests:receiver')&&!state.documents.some(d=>d.key==='requests:legacy-migration'))reject('intake_migration_required',409);
 if(!inboxes.length&&!views.length&&!state.documents.some(d=>d.key.startsWith('requests:source:')||d.key==='requests:legacy-migration'))return;
 const defs=definitions.requestInboxes,records=new Map();
 for(const d of state.documents.filter(d=>d.key.startsWith('requests:record:'))){
  if(d.kind!=='application')reject('invalid_request_document',422);
  const record=validateIntake('receipt',d.value);
  if(record.state==='pending'&&(record.command.request_id!==record.id||record.command.resource.id!==record.id||['objectVersion','requestCore','receipt','status'].some(k=>Object.hasOwn(record,k))))reject('request_pending_identity_mismatch',422);
  if(d.key!=='requests:record:'+record.id)reject('request_document_identity_mismatch',422);
  if(record.objectVersion){
   const k=key(record.objectVersion),entry=validation.entries.get(k);validateLegacyRequestProjection(record,entry,definitions.registry);
   if(records.has(k))reject('duplicate_request_revision_index',422);
   records.set(k,record);
  }else if(record.state==='received')reject('request_object_revision_missing',422);
 }
 for(const entry of inboxes){
  const value=entry.views.get('RequestInbox').value;
  validateInboxProjection(value,entry,defs);
  const selectors=state.referenceBindings.filter(b=>b.ownerKind==='object'&&b.ownerRef===entry.object.id&&b.ownerRevision===entry.object.objectRevision);
  validateInboxMemberSelectors(value,entry.object.objectRevision,selectors,{definitions:defs,entries:validation.entries,records,registry:definitions.registry});
  // The slice is append-only. Old membership and exact targets cannot silently change.
  const prior=validation.entries.get(entry.object.id+'|'+(entry.object.objectRevision-1)),before=prior?.views.get('RequestInbox')?.value;
  if(before){
   for(const id of before.memberRefs||[]){
    if(!value.memberRefs?.includes(id))reject('inbox_member_removal_unsupported',422);
    const old=state.referenceBindings.find(b=>b.ownerKind==='object'&&b.ownerRef===entry.object.id&&b.ownerRevision===prior.object.objectRevision&&b.targetRef===id&&b.field==='/memberRefs');
    if(!selectors.some(b=>b.targetRef===id&&b.objectRevision===old?.objectRevision))reject('inbox_member_revision_changed',422);
   }
  }
 }
 const indexed=new Set();
 for(const d of views){
  const v=d.value,ref=v?.inboxRef;
  if(d.kind!=='application'||!defs.validators.InboxView(v)||ref.profileId!==INBOX_PROFILE||d.key!==inboxViewKey(ref.objectId))reject('invalid_inbox_document',422);
  const entry=validation.entries.get(key(ref)),projection=entry?.views.get('RequestInbox')?.value;
  if(!projection||validation.selected.get(ref.objectId)!==key(ref))reject('inbox_view_revision_mismatch',422);
  if(Object.hasOwn(v,'label')!==Object.hasOwn(projection,'label')||!same(v.label,projection.label))reject('inbox_label_projection_mismatch',422);
  if(indexed.has(ref.objectId))reject('duplicate_inbox_view',422);indexed.add(ref.objectId);
 }
 for(const e of inboxes)if(validation.selected.get(e.object.id)===e.object.id+'|'+e.object.objectRevision&&!indexed.has(e.object.id))reject('inbox_view_missing',422);
 validateSourceClaims(state,validation,definitions);
}

export const sourceContentDigest=record=>sha256(stableJSON({sender:record.source.sender,at:record.source.at,body:record.command.payload.details}));
function resolveInboxReference(ref,validation){
 const entry=validation.entries.get(key(ref));
 if(ref?.profileId!==INBOX_PROFILE||!entry?.views.has('RequestInbox'))reject('inbox_reference_missing',422);
 return entry.views.get('RequestInbox').value;
}
function validateSourceClaims(state,validation,definitions){
 const ownership=new Map(),inboxRooms=new Map(),roomInboxes=new Map();
 const histories=new Map(),beforeCutover=new Map();let cutover=null;
 for(const commit of state.commits){
  const docs=commit.result.manifest.documents||[];
  if(!cutover&&docs.some(d=>d.key==='requests:legacy-migration'))cutover={before:new Map(beforeCutover),writes:docs};
  for(const d of docs){const rows=histories.get(d.key)||[];rows.push(d.value);histories.set(d.key,rows);if(!cutover)beforeCutover.set(d.key,d);}
 }
 let legacyConfig;

 const migrationDoc=state.documents.find(d=>d.key==='requests:legacy-migration'),migration=migrationDoc?.value;
 if(migrationDoc){
  const configDoc=state.documents.find(d=>d.key==='requests:receiver'),config=configDoc?.value;
  if(migrationDoc.kind!=='application'||!definitions.requestInboxes.validators.LegacyMigration(migration)||!config||config.enabled||config.id!==migration.sourceReceiverId||configDoc.revision!==migration.sourceDocumentRevision||sha256(stableJSON(config))!==migration.sourceConfigSha256)reject('intake_migration_source_changed',422);
  validateIntake('receiver',config);
  legacyConfig=config;
  const original=cutover?.before.get('requests:receiver');
  if(!original||original.revision!==migration.sourceDocumentRevision||!same(original.value,config)||cutover.writes.some(d=>d.key==='requests:receiver'||d.key.startsWith('requests:record:')))reject('intake_migration_provenance_missing',422);
  const inventory=[...cutover.before.values()].filter(d=>d.key.startsWith('requests:record:')).map(d=>d.value);
  if(!same(inventory.map(r=>r.id).sort(),migration.recordIds)||[...cutover.before.keys()].some(k=>k.startsWith('requests:source:')))reject('intake_migration_inventory_mismatch',422);
  const a=migration.admission;
  if(a.namespace!==config.id||a.subject!=='hub-matrix-'+config.id||a.requestIriBase!=='urn:zenith:hub:receiver:'+config.id+':requests:'||inventory.some(r=>r.id.split('-')[1]!==config.id||r.source.instanceId!==config.instanceId||r.source.accountKey!==config.accountKey||r.source.roomId!==config.roomId))reject('intake_migration_binding_changed',422);
  // Reserve the original room even when there were no retained messages.
  inboxRooms.set(migration.inboxRef.objectId,stableJSON([migration.homeserverId,config.roomId]));roomInboxes.set(config.roomId,migration.inboxRef.objectId);

  const view=resolveInboxReference(migration.inboxRef,validation),intent=sha256(stableJSON({inboxId:migration.inboxRef.objectId,label:view.label??null,homeserverId:migration.homeserverId,admission:migration.admission,sourceConfigSha256:migration.sourceConfigSha256}));
  if(intent!==migration.intentSha256)reject('intake_migration_intent_changed',422);
  for(const old of histories.get('requests:legacy-migration')||[])if(!same(old,migration))reject('intake_migration_history_changed',422);
 }

 const defs=definitions.requestInboxes,claims=state.documents.filter(d=>d.key.startsWith('requests:source:')),records=new Map(state.documents.filter(d=>d.key.startsWith('requests:record:')).map(d=>[d.value.id,d.value])),claimed=new Set();
 for(const d of claims){
  const c=d.value;
  if(d.kind!=='application'||!defs.validators.SourceClaim(c))reject('invalid_intake_source_claim',422);
  if(c.legacy&&(!migration||!migration.recordIds.includes(c.recordId)||!same(c.admission,migration.admission)||!same(c.inboxRef,migration.inboxRef)||c.source.homeserverId!==migration.homeserverId))reject('intake_legacy_claim_unregistered',422);
  const source=canonicalSourceIdentity(c.source,defs),record=records.get(c.recordId),a=c.admission;
  if(c.legacy&&(record?.source.instanceId!==legacyConfig.instanceId||record.source.accountKey!==legacyConfig.accountKey||record.source.roomId!==legacyConfig.roomId))reject('intake_migration_binding_changed',422);
  if(d.key!==source.key||c.sourceSha256!==source.sha256||!record||record.source.roomId!==c.source.roomId||record.source.eventId!==c.source.eventId||sourceContentDigest(record)!==c.contentSha256||record.id.split('-')[1]!==a.namespace||a.subject!=='hub-matrix-'+a.namespace||a.requestIriBase!=='urn:zenith:hub:receiver:'+a.namespace+':requests:')reject('request_source_claim_mismatch',422);
  if(!c.legacy&&record.id!=='matrix-'+a.namespace+'-'+source.sha256.slice(0,40))reject('request_source_identity_conflict',409);
  if(claimed.has(record.id))reject('duplicate_request_source_claim',422);claimed.add(record.id);
  if(c.commandJson!==JSON.stringify(record.command))reject('request_intent_changed',422);
  resolveInboxReference(c.inboxRef,validation);
  const pair=stableJSON([c.source.homeserverId,c.source.roomId]),inboxId=c.inboxRef.objectId;
  if(inboxRooms.has(inboxId)&&inboxRooms.get(inboxId)!==pair)reject('request_inbox_binding_changed',422);
  if(roomInboxes.has(c.source.roomId)&&roomInboxes.get(c.source.roomId)!==inboxId)reject('request_room_already_bound',422);
  inboxRooms.set(inboxId,pair);roomInboxes.set(c.source.roomId,inboxId);
  if(c.state!==record.state)reject('request_source_state_mismatch',422);
  if(c.state==='received'){
   if(record.requestCore.id!==a.requestIriBase+record.id||c.membershipRef.objectId!==c.inboxRef.objectId)reject('request_source_claim_mismatch',422);
   ownership.set(record.objectVersion.objectId,inboxId);
   const membership=resolveInboxReference(c.membershipRef,validation);
   if(!membership.memberRefs?.includes(record.objectVersion.objectId))reject('request_membership_missing',422);
   const selector=state.referenceBindings.find(b=>b.ownerKind==='object'&&b.ownerRef===c.membershipRef.objectId&&b.ownerRevision===c.membershipRef.objectRevision&&b.field==='/memberRefs'&&b.targetRef===record.objectVersion.objectId);
   if(selector?.objectRevision!==record.objectVersion.objectRevision)reject('request_membership_revision_mismatch',422);
  }
  for(const old of histories.get('requests:record:'+record.id)||[]){
   for(const field of ['id','source','receivedAt'])if(!same(old[field],record[field]))reject('request_intent_changed',422);
   if(JSON.stringify(old.command)!==JSON.stringify(record.command))reject('request_intent_changed',422);
   if(old.state==='received'){
    if(record.state!=='received'||['receipt','requestCore','objectVersion'].some(f=>!same(old[f],record[f])))reject('request_receipt_history_changed',422);
   }
  }
  // Historical operational identity stays fixed even when a caller bypasses InboxRepository.
  for(const old of histories.get(d.key)||[]){
   for(const field of ['source','sourceSha256','recordId','contentSha256','commandJson','admission','inboxRef','legacy'])if(!same(old[field],c[field]))reject('request_source_identity_changed',422);
   if(old.state==='received'&&(c.state!=='received'||!same(old.membershipRef,c.membershipRef)))reject('request_membership_history_changed',422);
  }
 }
 if(migration)for(const id of migration.recordIds)if(!claims.some(d=>d.value.legacy&&d.value.recordId===id))reject('intake_migration_claim_missing',422);
 if(migration||state.documents.some(d=>d.key.startsWith('requests:room:')))for(const id of records.keys())if(!claimed.has(id))reject('intake_unclaimed_record_after_migration',422);
 for(const entry of validation.entries.values())for(const member of entry.views.get('RequestInbox')?.value.memberRefs||[]){
  if(!ownership.has(member))reject('request_source_claim_missing',422);
  if(ownership.get(member)!==entry.object.id)reject('request_inbox_source_mismatch',422);
 }
}
