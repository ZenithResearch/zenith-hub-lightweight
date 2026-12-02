/** Operational source bindings. Registration is not a Case-read permission. */
import {reject,sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
const schema='zenith.hub-case-source.v1';
const fields=['schema','sourceKey','workspaceId','kind','label','store','activationId','adapter','bindingRef','readerRef','registeredAt','retired'];
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const text=(v,n=256)=>typeof v==='string'&&v.length>0&&v.length<=n&&v.isWellFormed()&&!/[\u0000-\u001f\u007f]/.test(v);
const handle=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,255}$/.test(v);
const same=(a,b)=>stableJSON(a)===stableJSON(b);
export const caseSourceKey=(workspaceId,sourceKey)=>'cases:source:'+sha256(stableJSON([workspaceId,sourceKey]));
export function validateCaseSource(value){
 if(!closed(value,fields)||value.schema!==schema||!text(value.workspaceId,1024)||!/^[a-z][a-z0-9-]{0,63}$/.test(value.sourceKey)||!['local_intake','configured_service'].includes(value.kind)||!text(value.label,160)||!closed(value.store,['storeId','datasetEpoch'])||!text(value.store.storeId,1024)||!text(value.store.datasetEpoch)||!text(value.activationId)||!['service-local-v2','service-http-v2'].includes(value.adapter)||!handle(value.bindingRef)||(value.readerRef!==null&&!handle(value.readerRef))||typeof value.retired!=='boolean'||!text(value.registeredAt,40)||!/^\d{4}-\d\d-\d\dT/.test(value.registeredAt)||!Number.isFinite(Date.parse(value.registeredAt)))reject('invalid_case_source',422);
 return value;
}
export function validateCaseSourceDocuments(state){
 const sources=state.documents.filter(d=>d.key.startsWith('cases:source:')),identities=new Map();
 for(const document of sources){
  const v=validateCaseSource(document.value);
  if(document.kind!=='application'||v.workspaceId!==state.repositoryId||document.key!==caseSourceKey(v.workspaceId,v.sourceKey))reject('case_source_workspace_mismatch',422);
  // One logical source keeps one key. Conflicting writer/endpoint bindings need
  // explicit reconciliation rather than appearing as another store in the UI.
  const previous=identities.get(v.store.storeId);
  if(previous)reject('case_source_duplicate_store',409);
  identities.set(v.store.storeId,v);
 }
 // A raw batch cannot silently retarget a registered route to a different store,
 // activation, endpoint or dataset. A future reviewed reconciliation has its own
 // contract; label/reader changes do not establish authority by themselves.
 const current=new Map(sources.map(d=>[d.key,d.value]));
 for(const commit of state.commits)for(const d of commit.result.manifest.documents||[]){
  if(!d.key.startsWith('cases:source:'))continue;
  const old=validateCaseSource(d.value),now=current.get(d.key);
  if(!now)reject('case_source_history_missing',422);
  for(const field of ['sourceKey','workspaceId','kind','store','activationId','adapter','bindingRef','registeredAt'])if(!same(old[field],now[field]))reject('case_source_identity_changed',409);
 }
}
export function publicCaseSource(source){
 validateCaseSource(source);
 const {sourceKey,label,kind,store,retired}=source;
 return {sourceKey,label,kind,store:structuredClone(store),state:retired?'retired':source.readerRef?'unchecked':'needs-access'};
}
