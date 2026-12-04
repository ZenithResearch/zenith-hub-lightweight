/** Explicit reconciliation of an already completed owner move/restore. Never a read path. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {checkWitness,metadataWitness} from '../objects/file-witness.mjs';
import {captureCaseReaderSoftware} from './reader-setup.mjs';
import {createLocalCaseAccess} from './local-access.mjs';
import {caseSourceTransitionKey} from './sources.mjs';
import {sourcePrivateDirectory,sourcePrivateFile,sourceWriteOnce,retainSourceEvidence} from './source-evidence.mjs';
import {absolute,closed,same,requireTransition as need,validateTransitionInspection,validateSourceReconciliationReview,transitionFromReview} from './source-transition.mjs';
const bytes=v=>stableJSON(v)+'\n';
const sha=v=>sha256(typeof v==='string'?v:stableJSON(v));
const handle=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v);

export function createCaseSourceReconciliation({root,app,sources,verifySoftware,inspectTransition,clock=Date.now,resolveReader=createLocalCaseAccess({root,clock}).resolveReader}={}){
 need(absolute(root)&&app?.root===root&&sources?.app===app&&typeof inspectTransition==='function'&&typeof verifySoftware==='function','case_source_reconciliation_options');
 const directory=path.join(root,'case-readers');
 async function current(sourceKey){const state=await sources.read(),entry=state.sources.find(s=>s.value.sourceKey===sourceKey);need(entry&&!entry.value.retired&&entry.value.adapter==='service-local-v2','case_source_reconciliation_unsupported');return {state,entry};}
 async function priorFiles(source){
  need(handle(source.bindingRef)&&(!source.readerRef||handle(source.readerRef)));
  const binding=await sourcePrivateFile(path.join(directory,'bindings',source.bindingRef+'.json'));
  const policy=source.readerRef?await sourcePrivateFile(path.join(directory,'readers',source.readerRef+'.json'),{optional:true}):{raw:null,witnesses:[]};
  const key=await sourcePrivateFile(path.join(directory,'reader.key'),{optional:true});
  let value;try{value=JSON.parse(binding.raw);}catch{need(false,'case_source_binding_invalid');}
  const semantic=value?.schema==='zenith.hub-case-adapter-binding.v2';
  need(closed(value,['schema','id','sourceKey','workspaceId','store','activationId','database','software','softwareWitness',...(semantic?['semanticRoot']:[])])&&['zenith.hub-case-adapter-binding.v1','zenith.hub-case-adapter-binding.v2'].includes(value.schema)&&value.id===source.bindingRef&&value.sourceKey===source.sourceKey&&value.workspaceId===source.workspaceId&&same(value.store,{store_id:source.store.storeId,dataset_epoch:source.store.datasetEpoch})&&value.activationId===source.activationId&&absolute(value.database)&&(!semantic||absolute(value.semanticRoot)),'case_source_binding_invalid');
  return {binding:value,previous:{bindingSha256:sha(binding.raw),policySha256:policy.raw===null?null:sha(policy.raw),keySha256:key.raw===null?null:sha(key.raw)},witnesses:[...binding.witnesses,...policy.witnesses,...key.witnesses]};
 }
 async function inspect(software,ownerPlan){
  const observed=await sourcePrivateFile(ownerPlan.path);need(sha(observed.raw)===ownerPlan.sha256,'case_source_owner_plan_changed');
  let parsed;try{parsed=JSON.parse(observed.raw);}catch{need(false,'case_source_owner_plan_changed');}need(same(parsed,ownerPlan.plan),'case_source_owner_plan_changed');
  need(absolute(ownerPlan.plan?.database),'case_source_owner_plan_changed');
  // Kernel metadata fences the already inspected owner files; no database
  // contents or owner-private semantics are interpreted by Hub.
  const ownerFiles=await Promise.all(['','.activation.json','.identity-journal.json'].map(s=>metadataWitness(ownerPlan.plan.database+s)));
  const result=validateTransitionInspection(structuredClone(await inspectTransition(structuredClone(software),{planFile:ownerPlan.path,planId:ownerPlan.plan.plan_id,sha256:ownerPlan.sha256})));
  need(result.plan_id===ownerPlan.plan.plan_id&&result.plan_sha256===ownerPlan.sha256,'case_source_owner_inspection_invalid');await checkWitness({files:ownerFiles});return {result,witnesses:[...observed.witnesses,...ownerFiles]};
 }
 async function checked(review){
  need(review.expiresAt>clock(),'case_source_review_expired');
  const {state,entry}=await current(review.before.sourceKey);need(state.workspaceId===review.workspaceId&&entry.revision===review.sourceRevision&&same(entry.value,review.before),'case_source_changed');
  const files=await priorFiles(review.before);need(same(files.previous,review.previous),'case_source_permission_changed');
  const software=await captureCaseReaderSoftware(review.softwareSelection,verifySoftware);need(same(software,review.software),'case_reader_software_changed');
  const owner=await inspect(review.softwareSelection,review.ownerPlan);need(same(owner.result,review.inspection),'case_source_owner_changed');
  const after=owner.result.after,expectedBinding={...files.binding,id:review.after.bindingRef,store:{store_id:after.store_id,dataset_epoch:after.dataset_epoch},activationId:after.activation_id,database:review.ownerPlan.plan.database,software:software.software,softwareWitness:software.witness};
  need(same(review.binding,expectedBinding),'case_source_binding_changed');
  if(review.readmission==='same-scope'){
   const prior=await resolveReader(review.before.readerRef,review.before);need(prior&&prior.policy.expiresAt===review.permission.expiresAt,'case_source_permission_changed');
   for(const k of ['subject','namespaceIds','storeWide','operations'])need(same(prior.policy[k],review.permission[k]),'case_source_permission_changed');
   need(prior.policy.authorityEpoch!==review.permission.authorityEpoch,'case_source_permission_changed');
  }
  await checkWitness(review.admissionWitness);return state;
 }
 async function complete(review){
  const read=await app.repository.applicationState({scope:'application'}),old=read.state.documents.find(d=>d.key===caseSourceTransitionKey(review.reviewId));
  if(!old)return false;need(same(old.value,transitionFromReview(review,old.value.evidenceSha256)),'case_source_transition_conflict');return true;
 }
 const result=review=>({schema:'zenith.hub-case-source-reconciliation-result.v1',reviewId:review.reviewId,sourceKey:review.after.sourceKey,sourceRevision:review.sourceRevision+1,store:structuredClone(review.after.store),activationId:review.after.activationId,readerRef:review.after.readerRef,state:'reconciled',resultKind:'retained-reconciliation'});
 return {
  async prepare(input){
   input=structuredClone(input);need(closed(input,['sourceKey','expectedRevision','ownerPlan','software','readmission'])&&typeof input.sourceKey==='string'&&closed(input.ownerPlan,['path','planId','sha256'])&&absolute(input.ownerPlan.path)&&typeof input.ownerPlan.planId==='string'&&/^[a-f0-9]{64}$/.test(input.ownerPlan.sha256)&&['none','same-scope'].includes(input.readmission),'case_source_reconciliation_input');
   const {state,entry}=await current(input.sourceKey);need(entry.revision===input.expectedRevision,'case_source_changed');
   const files=await priorFiles(entry.value),raw=await sourcePrivateFile(input.ownerPlan.path);need(sha(raw.raw)===input.ownerPlan.sha256,'case_source_owner_plan_changed');let plan;try{plan=JSON.parse(raw.raw);}catch{need(false,'case_source_owner_plan_changed');}need(plan.plan_id===input.ownerPlan.planId,'case_source_owner_plan_changed');
   const ownerPlan={path:input.ownerPlan.path,sha256:input.ownerPlan.sha256,plan},owner=await inspect(input.software,ownerPlan),inspection=owner.result;
   const software=await captureCaseReaderSoftware(input.software,verifySoftware);
   // The explicit selection may be a newer, independently verified immutable
   // installation. Preserve the old binding; bind the new closure in this review.
   need(plan.prior_activation?.database===files.binding.database,'case_source_binding_changed');
   const after={...entry.value,store:{storeId:inspection.after.store_id,datasetEpoch:inspection.after.dataset_epoch},activationId:inspection.after.activation_id,bindingRef:'case-binding-'+randomUUID(),readerRef:null};
   const binding={...files.binding,id:after.bindingRef,store:{store_id:after.store.storeId,dataset_epoch:after.store.datasetEpoch},activationId:after.activationId,database:plan.database,software:software.software,softwareWitness:software.witness};
   let permission=null;
   if(input.readmission==='same-scope'){
    need(entry.value.readerRef,'case_read_access_required');const reader=await resolveReader(entry.value.readerRef,entry.value);need(reader,'case_source_permission_changed');
    after.readerRef='case-reader-'+randomUUID();permission={...reader.policy,id:after.readerRef,store:binding.store,activationId:after.activationId,authorityEpoch:'case-authority-'+randomUUID(),bindingSha256:sha(bytes(binding))};
   }
   const preparedAt=new Date(clock()).toISOString(),body={schema:'zenith.hub-case-source-review.v1',root,workspaceId:state.workspaceId,generation:state.generation,sourceRevision:entry.revision,before:entry.value,after,previous:files.previous,binding,permission,readmission:input.readmission,ownerPlan,inspection,softwareSelection:input.software,software,admissionWitness:{files:[...files.witnesses,...raw.witnesses,...owner.witnesses,...software.witness.files],links:software.witness.links},preparedAt,expiresAt:Date.parse(preparedAt)+300000,actions:['private.binding.create',...(permission?['private.same-scope-reader.create']:[]),'application.source.reconcile']};
   const review=validateSourceReconciliationReview({...body,reviewId:sha(body)});await checked(review);return review;
  },
  async apply(value,{reviewId}={}){
   const review=validateSourceReconciliationReview(structuredClone(value));need(review.root===root&&review.reviewId===reviewId,'case_source_review_required');
   if(await complete(review))return result(review);await checked(review);
   await sourcePrivateDirectory(directory);const lock=path.join(directory,'source-reconciliation.lock');let f;
   try{f=await fs.open(lock,'wx',0o600);}catch(e){if(e.code==='EEXIST')need(false,'case_source_reconciliation_busy');throw e;}
   try{
    if(await complete(review))return result(review);await checked(review);
    await sourceWriteOnce(path.join(directory,'bindings',review.after.bindingRef+'.json'),bytes(review.binding));
    if(review.permission)await sourceWriteOnce(path.join(directory,'readers',review.after.readerRef+'.json'),bytes(review.permission));
    const transition=await retainSourceEvidence(app.repository.dataDir,review);
    await sources.reconcile(transition,{guard:async()=>{await checked(review);}});
    return result(review);
   }finally{await f.close();await fs.unlink(lock);}
  }
 };
}
