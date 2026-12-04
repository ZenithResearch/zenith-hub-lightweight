/** Transactional Inbox storage; no Matrix writes, credential grants or Service calls. */
import {ApplicationCompiler} from '../application/compiler.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {reject,sha256} from '../objects/registry.mjs';
import {validateIntake} from './schema.mjs';
import {INBOX_PROFILE,ZN,sourceIdentity,loadInboxDefinitions} from './contracts.mjs';
import {inboxViewKey,sourceContentDigest} from './documents.mjs';
import {compileRequestPublication,recordKey} from './store.mjs';
import {guardCaseMatrixRequest} from './matrix-response-ledger.mjs';
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const valueAt=(read,key)=>read.state.documents.find(d=>d.key===key)?.value;
export function inboxRequestId(identity,admission){return 'matrix-'+admission.namespace+'-'+identity.sha256.slice(0,40);}
async function compileInbox(compiler,id,{label,members,selectors}){
 const before=compiler.read.validation.entries.get(compiler.read.validation.selected.get(id));
 const projection={id,types:[ZN+'Inbox'],...(label!==undefined?{label}:{}),...(members.length?{memberRefs:[...members].sort()}: {})};
 await compiler.typed('RequestInbox',projection,{persistRow:false,references:selectors});
 const changed=[...compiler.groups.values()].some(g=>g.members.has(id));
 const inboxRef={objectId:id,objectRevision:(before?.object.objectRevision||0)+(changed?1:0),profileId:INBOX_PROFILE};
 const view={schema:'zenith.hub-request-inbox-view.v2',inboxRef,...(label!==undefined?{label}:{})};
 compiler.document(inboxViewKey(id),'application',view);
 return view;
}
export class InboxRepository {
 constructor(app){this.app=app;}
 async read(){return this.app.repository.applicationState();}
 async update(fn){
  // CAS is authoritative across independent repository owners. Retry only pure DB preparation.
  for(let attempt=0;;attempt++){
   try{return await this.app.serialize(async()=>{
    const read=await this.read(),compiler=new ApplicationCompiler(this.app.repository,read),result=await fn(read,compiler);
    const batch=await compiler.finish();
    if(batch.objectWrites.length||batch.documentWrites.length)await this.app.repository.commitBatch(batch);
    return result;
   });}catch(e){if(!['stale_generation','stale_document_revision','stale_object_revision','stale_unit_revision'].includes(e.code)||attempt>=5)throw e;}
  }
 }
 async create({id,label,guard}){
  return this.update(async(read,compiler)=>{
   if(guard)guard();
   const prior=valueAt(read,inboxViewKey(id));
   if(prior){if(!same(prior.label,label))reject('inbox_identity_conflict',409);return prior;}
   if(read.validation.selected.has(id))reject('inbox_identity_conflict',409);
   return compileInbox(compiler,id,{label,members:[],selectors:[]});
  });
 }
 async rename(id,label){
  return this.update(async(read,compiler)=>{
   const ref=valueAt(read,inboxViewKey(id))?.inboxRef,entry=ref&&read.validation.entries.get(id+'|'+ref.objectRevision),value=entry?.views.get('RequestInbox')?.value;
   if(!value)reject('inbox_not_found',404);
   return compileInbox(compiler,id,{label,members:value.memberRefs||[],selectors:[]});
  });
 }
 async claim({inboxId,source,admission,candidate,guard}){
  const identity=await sourceIdentity(source),defs=await loadInboxDefinitions();
  validateIntake('receipt',candidate);
  if(candidate.source.roomId!==source.roomId||candidate.source.eventId!==source.eventId||!defs.validators.AdmissionBinding(admission)||admission.subject!=='hub-matrix-'+admission.namespace||admission.requestIriBase!=='urn:zenith:hub:receiver:'+admission.namespace+':requests:')reject('invalid_intake_admission',422);
  if(candidate.id!==inboxRequestId(identity,admission))reject('request_source_identity_conflict',409);
  return this.update((read,compiler)=>{
   if(guard)guard(read);
   guardCaseMatrixRequest(read,identity.sha256);
   if(valueAt(read,'requests:rejection:'+identity.sha256))reject('intake_source_quarantined',409);
   const existing=valueAt(read,identity.key);
   if(existing){
    if(existing.contentSha256!==sourceContentDigest(candidate))reject('request_source_content_conflict',409);
    return valueAt(read,recordKey(existing.recordId));
   }
   const view=valueAt(read,inboxViewKey(inboxId));if(!view)reject('inbox_not_found',404);
   const old=valueAt(read,recordKey(candidate.id));
   if(old&&!same(old,candidate))reject('request_source_identity_conflict',409);
   if((candidate.state!=='pending'||['objectVersion','requestCore','receipt','status'].some(k=>Object.hasOwn(candidate,k))))reject('invalid_intake_admission',422);
   const claim={schema:'zenith.hub-request-source-claim.v2',source,sourceSha256:identity.sha256,recordId:candidate.id,contentSha256:sourceContentDigest(candidate),commandJson:JSON.stringify(candidate.command),admission,inboxRef:view.inboxRef,state:'pending',legacy:false};
   if(!defs.validators.SourceClaim(claim))reject('invalid_intake_source_claim',422);
   // A legacy received record is attached only by the migration/finalization path.
   if(candidate.state==='received')reject('legacy_claim_requires_migration',409);
   if(!old)compiler.document(recordKey(candidate.id),'application',candidate);
   compiler.document(identity.key,'application',claim);
   return candidate;
  });
 }
 async publish(sourceKey,receipt){
  return this.update(async(read,compiler)=>{
   const claim=valueAt(read,sourceKey),pending=claim&&valueAt(read,recordKey(claim.recordId));
   if(!claim||!pending)reject('request_source_claim_missing',409);
   if(claim.state==='received')return pending;
   const r=receipt?.service_request,requestCore={id:claim.admission.requestIriBase+pending.id,type:ZN+'Request',label:r?.summary,requestedOutcome:r?.summary};
   const value=await compileRequestPublication(compiler,{...pending,receipt,requestCore});
   const id=claim.inboxRef.objectId,view=valueAt(read,inboxViewKey(id)),entry=view&&read.validation.entries.get(id+'|'+view.inboxRef.objectRevision),projection=entry?.views.get('RequestInbox')?.value;
   if(!projection)reject('inbox_not_found',404);
   if(projection.memberRefs?.includes(requestCore.id))reject('request_membership_conflict',409);
   const next=await compileInbox(compiler,id,{label:projection.label,members:[...(projection.memberRefs||[]),requestCore.id],selectors:[{field:'/memberRefs',targetRef:requestCore.id,mode:'object-version',objectRevision:1}]});
   compiler.document(recordKey(value.id),'application',value);
   compiler.document(sourceKey,'application',{...claim,state:'received',membershipRef:next.inboxRef});
   return value;
  });
 }
 async migrateLegacy({inboxId,label,homeserverId,admission,expectedInventorySha256,expectedSourceConfigSha256,guard}){
  const defs=await loadInboxDefinitions();
  if(!defs.validators.AdmissionBinding(admission))reject('invalid_intake_admission',422);
  return this.update(async(read,compiler)=>{
   if(guard)guard();
   const configDoc=read.state.documents.find(d=>d.key==='requests:receiver'),config=configDoc?.value;
   if(!config||config.enabled)reject('intake_pause_before_migration',409);
   if(admission.namespace!==config.id||admission.subject!=='hub-matrix-'+config.id||admission.requestIriBase!=='urn:zenith:hub:receiver:'+config.id+':requests:')reject('intake_migration_binding_changed',409);
   const sourceConfigSha256=sha256(stableJSON(config));
   if(expectedSourceConfigSha256&&sourceConfigSha256!==expectedSourceConfigSha256)reject('intake_migration_source_changed',409);
   const intentSha256=sha256(stableJSON({inboxId,label:label??null,homeserverId,admission,sourceConfigSha256}));
   const previous=valueAt(read,'requests:legacy-migration');
   if(previous){if(previous.intentSha256!==intentSha256)reject('intake_migration_intent_changed',409);return previous;}
   if(valueAt(read,inboxViewKey(inboxId))||read.state.documents.some(d=>d.key.startsWith('requests:source:')))reject('intake_migration_conflict',409);
   const records=read.state.documents.filter(d=>d.key.startsWith('requests:record:')).map(d=>validateIntake('receipt',d.value)),claims=[],sources=new Set();
   if(expectedInventorySha256&&sha256(stableJSON([...records].sort((a,b)=>a.id.localeCompare(b.id))))!==expectedInventorySha256)reject('intake_migration_source_changed',409);
   for(const record of records){
    if(record.id.split('-')[1]!==config.id||record.source.instanceId!==config.instanceId||record.source.accountKey!==config.accountKey||record.source.roomId!==config.roomId)reject('intake_migration_binding_changed',409);
    const source={homeserverId,roomId:record.source.roomId,eventId:record.source.eventId},identity=await sourceIdentity(source);
    if(sources.has(identity.key))reject('intake_migration_source_conflict',409);sources.add(identity.key);
    claims.push({identity,source,record});
   }
   const received=records.filter(r=>r.state==='received'),members=received.map(r=>r.objectVersion.objectId),selectors=received.map(r=>({field:'/memberRefs',targetRef:r.objectVersion.objectId,mode:'object-version',objectRevision:r.objectVersion.objectRevision}));
   const view=await compileInbox(compiler,inboxId,{label,members,selectors});
   for(const {identity,source,record}of claims){
    guardCaseMatrixRequest(read,identity.sha256);
    const claim={schema:'zenith.hub-request-source-claim.v2',source,sourceSha256:identity.sha256,recordId:record.id,contentSha256:sourceContentDigest(record),commandJson:JSON.stringify(record.command),admission,inboxRef:view.inboxRef,state:record.state,legacy:true,...(record.state==='received'?{membershipRef:view.inboxRef}:{})};
    compiler.document(identity.key,'application',claim);
   }
   const marker={schema:'zenith.hub-request-intake-migration.v2',sourceReceiverId:config.id,sourceDocumentRevision:configDoc.revision,sourceConfigSha256,homeserverId,inboxRef:view.inboxRef,admission,intentSha256,recordIds:records.map(r=>r.id).sort(),completedAt:new Date(this.app.clock()).toISOString()};
   compiler.document('requests:legacy-migration','application',marker);
   // No v1 receipt, cursor, private policy, key or Service store is rewritten here.
   return marker;
  });
 }

}
