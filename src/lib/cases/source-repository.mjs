/** Additive application-directory writes; never creates a store, grant or Case. */
import {ApplicationCompiler} from '../application/compiler.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {reject} from '../objects/registry.mjs';
import {caseSourceKey,validateCaseSource,caseSourceTransitionKey,validateCaseSourceTransition} from './sources.mjs';
export class CaseSourceRepository{
 constructor(app){this.app=app;}
 async read(){
  const read=await this.app.repository.applicationState({scope:'application'});
  // applicationState has already validated history before returning its smaller
  // application view. Do not request and rewalk the full ledger on navigation.
  return {workspaceId:read.state.repositoryId,generation:read.state.generation,sources:read.state.documents.filter(d=>d.key.startsWith('cases:source:')).map(d=>({revision:d.revision,value:structuredClone(d.value)}))};
 }
 async update(fn){
  for(let attempt=0;;attempt++)try{
   return await this.app.serialize(async()=>{
    const read=await this.app.repository.applicationState({scope:'application'}),compiler=new ApplicationCompiler(this.app.repository,read);
    const value=await fn(read,compiler),batch=await compiler.finish();
    if(batch.documentWrites.length)await this.app.repository.commitBatch(batch);
    return value;
   });
  }catch(error){if(!['stale_generation','stale_document_revision'].includes(error.code)||attempt>=5)throw error;}
 }
 // Called by an explicit server-side reviewed registration, never by a GET or a
 // browser-supplied path/endpoint. An adapter must resolve bindingRef privately.
 async register(value,{guard}={}){
  validateCaseSource(value);
  return this.update((read,compiler)=>{
   if(guard)guard(read);
   if(value.workspaceId!==read.state.repositoryId)reject('case_source_workspace_mismatch',409);
   const key=caseSourceKey(value.workspaceId,value.sourceKey),old=read.state.documents.find(d=>d.key===key);
   if(old){if(stableJSON(old.value)!==stableJSON(value))reject('case_source_registration_conflict',409);return structuredClone(old.value);}
   compiler.document(key,'application',structuredClone(value));return structuredClone(value);
  });
 }
 async configure(sourceKey,{expectedRevision,label,readerRef,retired,guard}={}){
  return this.update((read,compiler)=>{
   if(guard)guard(read);
   const key=caseSourceKey(read.state.repositoryId,sourceKey),old=read.state.documents.find(d=>d.key===key);
   if(!old)reject('case_source_not_found',404);
   if(old.revision!==expectedRevision)reject('case_source_changed',409);
   const value=validateCaseSource({...old.value,...(label!==undefined?{label}:{}),...(readerRef!==undefined?{readerRef}:{}),...(retired!==undefined?{retired}:{})});
   compiler.document(key,'application',value);return structuredClone(value);
  });
 }
 async reconcile(transition,{guard}={}){
  validateCaseSourceTransition(transition);
  return this.update(async(read,compiler)=>{
   if(guard)await guard(read);
   const key=caseSourceKey(transition.workspaceId,transition.sourceKey),record=read.state.documents.find(d=>d.key===key),edgeKey=caseSourceTransitionKey(transition.id),existing=read.state.documents.find(d=>d.key===edgeKey);
   if(existing){if(stableJSON(existing.value)!==stableJSON(transition))reject('case_source_transition_conflict',409);return structuredClone(existing.value.after);}
   if(read.state.repositoryId!==transition.workspaceId||!record||record.revision!==transition.sourceRevision||stableJSON(record.value)!==stableJSON(transition.before))reject('case_source_changed',409);
   compiler.document(edgeKey,'application',structuredClone(transition));compiler.document(key,'application',structuredClone(transition.after));return structuredClone(transition.after);
  });
 }
}
