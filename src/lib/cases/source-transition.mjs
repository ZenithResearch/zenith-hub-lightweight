/** Closed local transition evidence. Hashes bind bytes; they are not remote attestation. */
import path from 'node:path';
import {stableJSON} from '../objects/bundle.mjs';
import {sha256,reject} from '../objects/registry.mjs';
import {validateCaseSource,validateCaseSourceTransition} from './sources.mjs';
export const same=(a,b)=>stableJSON(a)===stableJSON(b);
export const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export const absolute=v=>typeof v==='string'&&path.isAbsolute(v)&&path.normalize(v)===v&&!v.includes('\0');
export const requireTransition=(v,code='case_source_review_changed')=>{if(!v)reject(code,409);};
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const sha=v=>sha256(stableJSON(v));
export function validateTransitionInspection(v){
 requireTransition(closed(v,['schema','plan_id','plan_sha256','operation','state','before','after','journal_sha256','lineage_sha256','activation_sha256'])&&v.schema==='owner.identity-transition-inspection.v1'&&uuid(v.plan_id)&&['move','restore'].includes(v.operation)&&v.state==='activated'&&['plan_sha256','journal_sha256','lineage_sha256','activation_sha256'].every(k=>digest(v[k])),'case_source_owner_inspection_invalid');
 for(const m of [v.before,v.after])requireTransition(closed(m,['schema','service','store_id','dataset_epoch','activation_id','created_at','iri_namespace'])&&m.schema==='owner.store-metadata.v1'&&m.service==='service-management'&&['store_id','dataset_epoch','activation_id'].every(k=>uuid(m[k]))&&typeof m.created_at==='string'&&Number.isFinite(Date.parse(m.created_at))&&typeof m.iri_namespace==='string'&&/^\S+[:/]$/.test(m.iri_namespace),'case_source_owner_inspection_invalid');
 requireTransition(['store_id','created_at','iri_namespace'].every(k=>v.before[k]===v.after[k])&&v.before.activation_id!==v.after.activation_id&&(v.operation==='move')===(v.before.dataset_epoch===v.after.dataset_epoch),'case_source_owner_inspection_invalid');
 return v;
}
export function validateSourceReconciliationReview(v){
 requireTransition(closed(v,['schema','root','workspaceId','generation','sourceRevision','before','after','previous','binding','permission','readmission','ownerPlan','inspection','softwareSelection','software','admissionWitness','preparedAt','expiresAt','actions','reviewId'])&&v.schema==='zenith.hub-case-source-review.v1'&&absolute(v.root)&&digest(v.reviewId));
 const {reviewId,...body}=v;requireTransition(sha(body)===reviewId&&Number.isSafeInteger(v.generation)&&v.generation>=0&&Number.isSafeInteger(v.sourceRevision)&&v.sourceRevision>0&&Number.isFinite(Date.parse(v.preparedAt))&&Number.isFinite(v.expiresAt)&&v.expiresAt===Date.parse(v.preparedAt)+300000&&['none','same-scope'].includes(v.readmission));
 validateCaseSource(v.before);validateCaseSource(v.after);validateTransitionInspection(v.inspection);
 requireTransition(closed(v.admissionWitness,['files','links'])&&Array.isArray(v.admissionWitness.files)&&v.admissionWitness.files.length>0&&Array.isArray(v.admissionWitness.links));
 requireTransition(v.workspaceId===v.before.workspaceId&&v.before.adapter==='service-local-v2'&&closed(v.previous,['bindingSha256','policySha256','keySha256'])&&digest(v.previous.bindingSha256)&&['policySha256','keySha256'].every(k=>v.previous[k]===null||digest(v.previous[k])));
 const p=v.ownerPlan,b=v.binding,i=v.inspection;
 requireTransition(closed(p,['path','sha256','plan'])&&absolute(p.path)&&digest(p.sha256)&&closed(p.plan,['schema','plan_id','operation','database','device','inode','source_sha256','backup','backup_sha256','before','metadata','prior_activation'])&&p.plan.schema==='owner.identity-transition-plan.v1'&&p.plan.plan_id===i.plan_id&&p.sha256===i.plan_sha256&&p.plan.operation===i.operation&&same(p.plan.before,i.before)&&same(p.plan.metadata,i.after)&&absolute(p.plan.database)&&absolute(p.plan.prior_activation?.database)&&p.plan.prior_activation.activation_id===i.before.activation_id);
 requireTransition(v.before.store.storeId===i.before.store_id&&v.before.store.datasetEpoch===i.before.dataset_epoch&&v.before.activationId===i.before.activation_id&&v.after.store.storeId===i.after.store_id&&v.after.store.datasetEpoch===i.after.dataset_epoch&&v.after.activationId===i.after.activation_id);
 const semantic=b?.schema==='zenith.hub-case-adapter-binding.v2';
 requireTransition(closed(b,['schema','id','sourceKey','workspaceId','store','activationId','database','software','softwareWitness',...(semantic?['semanticRoot']:[])])&&['zenith.hub-case-adapter-binding.v1','zenith.hub-case-adapter-binding.v2'].includes(b.schema)&&b.id===v.after.bindingRef&&b.sourceKey===v.after.sourceKey&&b.workspaceId===v.workspaceId&&same(b.store,{store_id:i.after.store_id,dataset_epoch:i.after.dataset_epoch})&&b.activationId===i.after.activation_id&&b.database===p.plan.database&&same(b.software,v.software?.software)&&same(b.softwareWitness,v.software?.witness)&&(!semantic||absolute(b.semanticRoot)));
 if(v.readmission==='none')requireTransition(v.permission===null&&v.after.readerRef===null);
 else{
  const r=v.permission;
  requireTransition(v.before.readerRef!==null&&v.previous.policySha256!==null&&v.previous.keySha256!==null&&closed(r,['schema','id','subject','sourceKey','workspaceId','store','activationId','authorityEpoch','bindingSha256','allowRead','expiresAt','namespaceIds','storeWide','operations'])&&r.schema==='zenith.hub-case-read-permission.v1'&&r.id===v.after.readerRef&&r.id!==v.before.readerRef&&r.sourceKey===v.after.sourceKey&&r.workspaceId===v.workspaceId&&same(r.store,b.store)&&r.activationId===b.activationId&&r.bindingSha256===sha256(stableJSON(b)+'\n')&&r.allowRead===true&&typeof r.authorityEpoch==='string'&&r.authorityEpoch.length>0&&(r.expiresAt===null||Number.isFinite(r.expiresAt)&&r.expiresAt>Date.parse(v.preparedAt))&&Array.isArray(r.namespaceIds)&&Array.isArray(r.operations)&&typeof r.storeWide==='boolean');
 }
 requireTransition(same(v.actions,['private.binding.create',...(v.readmission==='same-scope'?['private.same-scope-reader.create']:[]),'application.source.reconcile']));
 validateCaseSourceTransition(transitionFromReview(v));return v;
}
// A zero digest is a non-admitted preview. Only the private receipt writer can
// supply the actual retained evidence digest required by repository admission.
export function transitionFromReview(v,evidenceSha256='0'.repeat(64)){return {schema:'zenith.hub-case-source-transition.v1',id:v.reviewId,workspaceId:v.workspaceId,sourceKey:v.before.sourceKey,sourceRevision:v.sourceRevision,operation:v.inspection.operation,before:v.before,after:v.after,owner:{planId:v.inspection.plan_id,planSha256:v.inspection.plan_sha256,inspectionSha256:sha(v.inspection)},evidenceSha256,preparedAt:v.preparedAt};}
