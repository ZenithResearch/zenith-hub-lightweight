/** Operational source bindings. Registration is not a Case-read permission. */
import {reject,sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
const schema='zenith.hub-case-source.v1';
const fields=['schema','sourceKey','workspaceId','kind','label','store','activationId','adapter','bindingRef','readerRef','registeredAt','retired'];
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const text=(v,n=256)=>typeof v==='string'&&v.length>0&&v.length<=n&&v.isWellFormed()&&!/[\u0000-\u001f\u007f]/.test(v);
const handle=v=>typeof v==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9:._-]{0,255}$/.test(v);
const same=(a,b)=>stableJSON(a)===stableJSON(b);
export const caseSourceTransitionPrefix='cases:source-transition:';
export const caseSourceTransitionKey=id=>caseSourceTransitionPrefix+id;
export const caseSourceKey=(workspaceId,sourceKey)=>'cases:source:'+sha256(stableJSON([workspaceId,sourceKey]));
export function validateCaseSource(value){
 if(!closed(value,fields)||value.schema!==schema||!text(value.workspaceId,1024)||!/^[a-z][a-z0-9-]{0,63}$/.test(value.sourceKey)||!['local_intake','configured_service'].includes(value.kind)||!text(value.label,160)||!closed(value.store,['storeId','datasetEpoch'])||!text(value.store.storeId,1024)||!text(value.store.datasetEpoch)||!text(value.activationId)||!['service-local-v2','service-http-v2'].includes(value.adapter)||!handle(value.bindingRef)||(value.readerRef!==null&&!handle(value.readerRef))||typeof value.retired!=='boolean'||!text(value.registeredAt,40)||!/^\d{4}-\d\d-\d\dT/.test(value.registeredAt)||!Number.isFinite(Date.parse(value.registeredAt)))reject('invalid_case_source',422);
 return value;
}
export function validateCaseSourceTransition(v){
 if(!closed(v,['schema','id','workspaceId','sourceKey','sourceRevision','operation','before','after','owner','evidenceSha256','preparedAt'])||v.schema!=='zenith.hub-case-source-transition.v1'||!/^[a-f0-9]{64}$/.test(v.id)||!/^[a-f0-9]{64}$/.test(v.evidenceSha256)||!Number.isSafeInteger(v.sourceRevision)||v.sourceRevision<1||!['move','restore'].includes(v.operation)||!text(v.preparedAt,40)||!Number.isFinite(Date.parse(v.preparedAt)))reject('invalid_case_source_transition',422);
 validateCaseSource(v.before);validateCaseSource(v.after);
 if(v.workspaceId!==v.before.workspaceId||v.sourceKey!==v.before.sourceKey||['schema','workspaceId','sourceKey','kind','adapter','registeredAt','label','retired'].some(k=>!same(v.before[k],v.after[k]))||v.before.store.storeId!==v.after.store.storeId||v.before.activationId===v.after.activationId||v.before.bindingRef===v.after.bindingRef||(v.operation==='move')!==(v.before.store.datasetEpoch===v.after.store.datasetEpoch)||!closed(v.owner,['planId','planSha256','inspectionSha256'])||!text(v.owner.planId)||!['planSha256','inspectionSha256'].every(k=>/^[a-f0-9]{64}$/.test(v.owner[k])))reject('invalid_case_source_transition',422);
 return v;
}
export function validateCaseSourceDocuments(state,{evidence=new Map()}={}){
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
 // One same-commit, private owner-verified receipt authorizes one exact lineage
 // edge. A caller-supplied document or self-hash cannot mint that receipt.
 const current=new Map(sources.map(d=>[d.key,d.value])),heads=new Map(),transitions=new Map();
 for(const commit of state.commits){
  const documents=commit.result.manifest.documents||[],edges=new Map();
  for(const d of documents.filter(d=>d.key.startsWith(caseSourceTransitionPrefix))){
   const v=validateCaseSourceTransition(d.value),key=caseSourceKey(v.workspaceId,v.sourceKey);
   if(d.kind!=='application'||d.revision!==1||d.key!==caseSourceTransitionKey(v.id)||transitions.has(d.key)||edges.has(key)||!same(evidence.get(v.id),v))reject('case_source_transition_evidence_required',409);
   edges.set(key,v);transitions.set(d.key,v);
  }
  for(const d of documents.filter(d=>d.key.startsWith('cases:source:'))){
   const now=validateCaseSource(d.value),prior=heads.get(d.key),edge=edges.get(d.key);
   if(!current.has(d.key))reject('case_source_history_missing',422);
   if(prior){
    const changed=['sourceKey','workspaceId','kind','store','activationId','adapter','bindingRef','registeredAt'].some(k=>!same(prior.value[k],now[k]));
    if(changed){
     if(!edge||edge.sourceRevision!==prior.revision||d.revision!==prior.revision+1||!same(edge.before,prior.value)||!same(edge.after,now))reject('case_source_identity_changed',409);
     edges.delete(d.key);
    }else if(edge)reject('case_source_transition_unused',409);
   }else if(edge)reject('case_source_transition_unused',409);
   heads.set(d.key,d);
  }
  if(edges.size)reject('case_source_transition_unused',409);
 }
 for(const d of sources)if(!same(heads.get(d.key)?.value,d.value))reject('case_source_history_missing',422);
 for(const d of state.documents.filter(d=>d.key.startsWith(caseSourceTransitionPrefix)))if(!same(transitions.get(d.key),d.value))reject('case_source_transition_history_missing',422);
}
export function publicCaseSource(source){
 validateCaseSource(source);
 const {sourceKey,label,kind,store,retired}=source;
 return {sourceKey,label,kind,store:structuredClone(store),state:retired?'retired':source.readerRef?'unchecked':'needs-access'};
}
