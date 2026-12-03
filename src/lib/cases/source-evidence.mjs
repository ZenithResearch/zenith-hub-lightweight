/** Private local verification receipts; inaccessible to the raw application batch API. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {constants} from 'node:fs';
import {readPrivate} from '../setup/state.mjs';
import {metadataWitness,checkWitness} from '../objects/file-witness.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {sha256} from '../objects/registry.mjs';
import {caseSourceTransitionPrefix,validateCaseSourceTransition} from './sources.mjs';
import {absolute,digest,closed,same,requireTransition,validateSourceReconciliationReview,transitionFromReview} from './source-transition.mjs';
export async function sourcePrivateDirectory(directory){
 requireTransition(absolute(directory),'case_source_evidence_unsafe');const witnesses=[];
 for(let p=directory;;p=path.dirname(p)){
  const s=await fs.lstat(p);requireTransition(s.isDirectory()&&!s.isSymbolicLink()&&(p!==directory||s.uid===process.getuid()&&(s.mode&0o077)===0),'case_source_evidence_unsafe');witnesses.push(await metadataWitness(p,{directory:true}));if(path.dirname(p)===p)break;
 }return witnesses;
}
export async function sourcePrivateFile(file,{optional=false}={}){
 const witnesses=await sourcePrivateDirectory(path.dirname(file));let witness;
 try{witness=await metadataWitness(file);const raw=await readPrivate(file,16*1024**2);witnesses.push(witness);await checkWitness({files:witnesses});return {raw,witnesses};}
 catch(error){if(optional&&error.code==='ENOENT'){witnesses.push(await metadataWitness(file,{optional:true}));return {raw:null,witnesses};}throw error;}
}
export async function sourceWriteOnce(file,raw){
 await sourcePrivateDirectory(path.dirname(file));let f;
 try{f=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);}catch(e){if(e.code!=='EEXIST')throw e;requireTransition((await sourcePrivateFile(file)).raw===raw,'case_source_evidence_conflict');return;}
 try{await f.writeFile(raw);await f.sync();}finally{await f.close();}
 const dir=await fs.open(path.dirname(file),constants.O_RDONLY);try{await dir.sync();}finally{await dir.close();}
}
export async function retainSourceEvidence(dataDir,review){
 validateSourceReconciliationReview(review);const directory=path.join(dataDir,'case-source-transitions');await fs.mkdir(directory,{mode:0o700}).catch(e=>{if(e.code!=='EEXIST')throw e;});
 const publication={binding:null,permission:null};
 for(const [role,file,raw]of publicationTargets(review)){
  const observed=await sourcePrivateFile(file);requireTransition(observed.raw===raw,'case_source_publication_changed');
  publication[role]={path:file,sha256:sha256(raw),witness:observed.witnesses.find(w=>w.path===file)};
 }
 const raw=stableJSON({schema:'zenith.hub-case-source-receipt.v1',review,publication})+'\n';
 await sourceWriteOnce(path.join(directory,review.reviewId+'.json'),raw);return transitionFromReview(review,sha256(raw));
}
function publicationTargets(review){return [['binding',path.join(review.root,'case-readers/bindings',review.after.bindingRef+'.json'),stableJSON(review.binding)+'\n'],...(review.permission?[['permission',path.join(review.root,'case-readers/readers',review.after.readerRef+'.json'),stableJSON(review.permission)+'\n']]:[])];}
function validatePublication(receipt){
 requireTransition(closed(receipt.publication,['binding','permission'])&&(receipt.review.permission!==null||receipt.publication.permission===null),'case_source_transition_evidence_required');
 for(const [role,file,raw]of publicationTargets(receipt.review)){
  const p=receipt.publication[role];requireTransition(closed(p,['path','sha256','witness'])&&p.path===file&&p.sha256===sha256(raw)&&closed(p.witness,['path','directory','identity'])&&p.witness.path===file&&p.witness.directory===false&&typeof p.witness.identity==='string','case_source_transition_evidence_required');
 }
}
export async function caseSourceEvidenceFiles(dataDir,documents){
 const files=[];
 for(const d of documents.filter(d=>d.key.startsWith(caseSourceTransitionPrefix))){
  const transition=validateCaseSourceTransition(d.value),relative='case-source-transitions/'+transition.id+'.json',file=path.join(dataDir,relative);let observed;
  try{observed=await sourcePrivateFile(file);}catch{requireTransition(false,'case_source_transition_evidence_required');}
  requireTransition(sha256(observed.raw)===transition.evidenceSha256,'case_source_transition_evidence_required');
  let receipt;try{receipt=JSON.parse(observed.raw);}catch{requireTransition(false,'case_source_transition_evidence_required');}
  requireTransition(closed(receipt,['schema','review','publication'])&&receipt.schema==='zenith.hub-case-source-receipt.v1'&&digest(receipt.review?.reviewId),'case_source_transition_evidence_required');
  validateSourceReconciliationReview(receipt.review);
  validatePublication(receipt);
  requireTransition(same(transitionFromReview(receipt.review,sha256(observed.raw)),transition),'case_source_transition_evidence_required');
  files.push({id:transition.id,relative,path:file,raw:observed.raw,witnesses:observed.witnesses,transition});
 }return files;
}
export async function loadCaseSourceEvidence(dataDir,state,{admitting=[],now=Date.now()}={}){
 const files=await caseSourceEvidenceFiles(dataDir,state.documents),witnesses=files.flatMap(f=>f.witnesses);let admissionExpiresAt=Infinity;
 for(const f of files)if(admitting.includes(f.id)){
  const receipt=JSON.parse(f.raw),review=receipt.review;admissionExpiresAt=Math.min(admissionExpiresAt,review.expiresAt,review.permission?.expiresAt??Infinity);requireTransition(admissionExpiresAt>now,'case_source_review_expired');await checkWitness(review.admissionWitness);witnesses.push(...review.admissionWitness.files);
  // Admission checks exact reviewed bytes AND the identities retained after
  // publication. Historical reads deliberately do not recheck mutable policies.
  for(const [role,file,raw]of publicationTargets(review)){
   const observed=await sourcePrivateFile(file);requireTransition(observed.raw===raw,'case_source_publication_changed');
   const witness=receipt.publication[role].witness;await checkWitness({files:[witness]});witnesses.push(...observed.witnesses,witness);
  }
 }
 return {evidence:new Map(files.map(f=>[f.id,f.transition])),witnesses,admissionExpiresAt};
}
