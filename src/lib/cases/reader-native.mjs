/** Concrete, explicit native owner/installed-software composition. No GET imports. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {run} from '../requests/service.mjs';
import {sqliteSnapshotDigest} from '../requests/cutover-backup.mjs';
import {readPrivate} from '../setup/state.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {checkWitness} from '../objects/file-witness.mjs';
import {assertCaseReaderBackupTarget,CASE_READER_BOOTSTRAP_BACKUP,captureCaseReaderSoftware,createCaseReaderSetup,isPendingCaseReaderDocument,readCaseReaderBackupManifest} from './reader-setup.mjs';
import {caseSourceEvidenceFiles} from './source-evidence.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
const require=(v,code='case_reader_native_invalid')=>{if(!v)fail(code);};
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const helper=path.resolve('profiles/cases/setup.py'),bridge=path.resolve('profiles/cases/bridge.py');
const abs=v=>typeof v==='string'&&path.isAbsolute(v)&&path.normalize(v)===v&&!v.includes('\0');

export function createCaseReaderNativePorts({python=process.env.ZENITH_SETUP_PYTHON||'python3.12',env=process.env,execute=run}={}){
 const invoke=(selectedPython,operation,input)=>execute(selectedPython,['-I','-B',helper,operation],input,env,240000);
 const verifySoftware=selection=>invoke(python,'software-inspect',{selection,bridge});
 async function ownerCall(selection,operation,input){
  selection=structuredClone(selection);input=structuredClone(input);
  const closure=await captureCaseReaderSoftware(selection,verifySoftware);
  await checkWitness(closure.witness);
  const result=await execute(closure.software.python,['-I','-B','-X','pycache_prefix='+path.join(selection.root,'unused-owner-bytecode'),helper,operation],structuredClone(input),env,240000);
  await checkWitness(closure.witness);return result;
 }
 return {verifySoftware,ownerCall,packagePlan:input=>invoke(python,'package-plan',input),packageApply:(plan,reviewId)=>invoke(python,'package-apply',{plan,reviewId})};
}

const sourceDocuments=documents=>documents.filter(d=>d.key.startsWith('requests:')).map(d=>({key:d.key,revision:d.revision,value:d.value})).sort((a,b)=>a.key.localeCompare(b.key));
async function readBackup(app,descriptor,current,serviceDatabase){
 require(closed(descriptor,['path','sha256'])&&abs(descriptor.path));
 const manifest=await readCaseReaderBackupManifest(descriptor),file=manifest.files.find(f=>f.path==='application/objects.sqlite');
 assertCaseReaderBackupTarget(manifest,serviceDatabase);
 require(manifest.repositoryId===current.state.repositoryId&&Number.isSafeInteger(manifest.generation)&&file&&typeof file.sha256==='string','case_reader_backup_source_mismatch');
 const database=path.join(path.dirname(descriptor.path),file.path),observed=await sqliteSnapshotDigest(database);
 require(observed.sha256===file.sha256&&observed.byteLength===file.byteLength,'case_reader_backup_manifest_changed');
 const db=new DatabaseSync(database,{readOnly:true,allowExtension:false});
 try{
  const state=db.prepare('SELECT repository_id,generation FROM hub_store_state WHERE singleton=1').get();
  const documents=db.prepare('SELECT v.document_key,v.revision,v.value_json FROM hub_application_documents h JOIN hub_application_document_versions v ON v.document_key=h.document_key AND v.revision=h.revision').all().map(row=>({key:row.document_key,revision:row.revision,value:JSON.parse(row.value_json)}));
  require(state.repository_id===manifest.repositoryId&&state.generation===manifest.generation&&same(sourceDocuments(documents),sourceDocuments(current.state.documents)),'case_reader_backup_source_mismatch');
  require(manifest.definitionSetId===app.repository.definitionSetId&&db.prepare('SELECT 1 FROM hub_definition_sets WHERE id=?').get(manifest.definitionSetId),'case_reader_backup_source_mismatch');
  if(manifest.sourceDocumentsSha256)require(manifest.sourceDocumentsSha256===sha(stableJSON(sourceDocuments(documents))),'case_reader_backup_source_mismatch');
  for(const stored of db.prepare('SELECT storage_key,sha256,byte_length FROM hub_files').all()){
   const entry=manifest.files.find(f=>f.path==='application/representations/'+stored.storage_key);
   require(entry&&entry.sha256===stored.sha256&&entry.byteLength===stored.byte_length,'case_reader_backup_manifest_incomplete');
  }
  for(const receipt of await caseSourceEvidenceFiles(path.join(path.dirname(descriptor.path),'application'),documents))require(manifest.files.some(f=>f.path==='application/'+receipt.relative&&f.sha256===sha(receipt.raw)),'case_reader_backup_manifest_incomplete');
  // Original receiver identity and source inventory must agree with the backup,
  // rather than merely trusting a manifest that lists some readable database.
  const receiver=documents.find(d=>d.key==='requests:receiver');
  if(manifest.sourceConfigSha256)require(receiver&&sha(stableJSON(receiver.value))===manifest.sourceConfigSha256,'case_reader_backup_source_mismatch');
  if(manifest.sourceInventorySha256){const records=documents.filter(d=>d.key.startsWith('requests:record:')).map(d=>d.value).sort((a,b)=>a.id.localeCompare(b.id));require(sha(stableJSON(records))===manifest.sourceInventorySha256,'case_reader_backup_source_mismatch');}
  const association={repositoryId:state.repository_id,generation:state.generation,sourceDocumentsSha256:sha(stableJSON(sourceDocuments(documents)))};
  return {association,bootstrap:manifest.schema===CASE_READER_BOOTSTRAP_BACKUP};
 }finally{db.close();}
}

/** Obtain retained assignments and pending command bytes only from validated
 * application history; compare that exact source inventory to the named backup.
 */
export async function retainedNativeCaseReaderState(app,backupManifest,{serviceDatabase}={}){
 const read=await app.repository.applicationState(),{association,bootstrap}=await readBackup(app,backupManifest,read,serviceDatabase),docs=read.state.documents;
 const claims=docs.filter(d=>d.key.startsWith('requests:source:')).map(d=>d.value),admissions=new Map();
 const admit=a=>{require(a&&typeof a.namespace==='string','case_reader_retained_source_missing');const prior=admissions.get(a.namespace);require(!prior||same(prior,a),'case_reader_legacy_mapping_conflict');admissions.set(a.namespace,structuredClone(a));};
 for(const claim of claims)admit(claim.admission);
 // applicationState validates closed receiver shapes, room/provision history,
 // exact Inbox references and immutable namespace admission before returning.
 // These bindings exist before a first message, so an empty source needs no
 // synthetic Request/Case or caller-provided namespace/prefix claim.
 for(const document of docs.filter(d=>d.key.startsWith('requests:receiver-v2:')))admit(document.value.admission);
 // A reviewed legacy migration reserves its original Inbox/room and admission
 // even for an empty inventory. A raw v1 receiver has no retained alias and
 // cannot be qualified here by hashing its current filesystem path.
 const migration=docs.find(d=>d.key==='requests:legacy-migration');if(migration)admit(migration.value.admission);
 const requests=docs.filter(d=>d.key.startsWith('requests:record:')&&d.value.state==='received').map(d=>{
  const record=d.value,claim=claims.find(c=>c.recordId===record.id);require(claim&&record.objectVersion?.objectId,'case_reader_retained_source_missing');
  return {id:record.id,namespace:claim.admission.namespace,iri:record.objectVersion.objectId};
 });
 const cases=docs.filter(d=>d.key.startsWith('requests:case-operation:')&&d.value.state==='complete').map(d=>{
  const op=d.value,claim=claims.find(c=>c.recordId===op.recordId);require(claim&&op.objectVersion?.objectId,'case_reader_retained_source_missing');
  return {id:op.caseId,requestId:op.recordId,namespace:claim.admission.namespace,iri:op.objectVersion.objectId};
 });
 require(admissions.size>0,'case_reader_retained_source_missing');
 const pendingOperations=sourceDocuments(docs).filter(d=>isPendingCaseReaderDocument(d,{bootstrap})).map(d=>({key:d.key,revision:d.revision,sha256:sha(stableJSON(d.value)),value:structuredClone(d.value)}));
 return {retained:{admissions:[...admissions.values()].sort((a,b)=>a.namespace.localeCompare(b.namespace)),requests:requests.sort((a,b)=>a.id.localeCompare(b.id)),cases:cases.sort((a,b)=>a.id.localeCompare(b.id)),pendingOperations,backupManifest:structuredClone(backupManifest)},association,currentGeneration:read.state.generation};
}

export function createNativeCaseReaderSetup({root,sources,app=sources?.app,clock=Date.now,...options}={}){
 require(abs(root)&&app&&app.root===root&&sources?.app===app,'case_reader_native_root_mismatch');
 const ports=createCaseReaderNativePorts(options);
 function setupFor(selection,semanticRoot){
  const owner={
   applyIdentity:input=>ports.ownerCall(selection,'identity-apply',input),
   registerNamespace:input=>ports.ownerCall(selection,'namespace-register',input),
   readIdentity:async({database})=>(await ports.ownerCall(selection,'identity-read',{database,semanticRoot})).metadata,
  };
  return createCaseReaderSetup({root,sources,clock,verifySoftware:ports.verifySoftware,owner});
 }
 async function inspect(selection,database,semanticRoot){
  const result=await ports.ownerCall(selection,'identity-read',{database,semanticRoot});
  require(closed(result,['metadata','schemaVersion','semanticRoot','operations'])&&[3,4,5].includes(result.schemaVersion)&&result.semanticRoot===semanticRoot&&Array.isArray(result.operations),'case_reader_native_owner_incompatible');
  require((semanticRoot===null&&result.schemaVersion!==5)||(abs(semanticRoot)&&result.schemaVersion===5),'case_reader_semantic_store_required');return result;
 }
 async function freshReceipt(selection,planFile,plan,source,backupManifest){
  if(planFile!==plan.database+'.initialize-plan.json')return null;
  const receipt=await ports.ownerCall(selection,'initialize-inspect',{database:plan.database});
  require(receipt.root===root&&receipt.workspaceId===(await sources.read()).workspaceId&&same(receipt.source,{sourceKey:source.sourceKey,label:source.label,bindingRef:source.bindingRef})&&same(receipt.backupManifest,backupManifest)&&same(receipt.softwareSelection,selection)&&same(receipt.metadata,plan.metadata)&&receipt.ownerPlanFile===planFile,'case_reader_initialize_receipt_changed');
  return {reviewId:receipt.reviewId,ownerPlanSha256:receipt.ownerPlanSha256,metadataSha256:sha(stableJSON(receipt.metadata)),databaseDevice:receipt.databaseDevice,databaseInode:receipt.databaseInode};
 }
 return {
  ...ports,
  async prepare(input){
   input=structuredClone(input);require(closed(input,['identityPlanFile','backupManifest','software','source','reader','semanticRoot']));
   const plan=JSON.parse(await readPrivate(input.identityPlanFile,16*1024**2));
   const serviceDatabase=input.identityPlanFile===plan.database+'.initialize-plan.json'?plan.database:undefined;
   const derived=await retainedNativeCaseReaderState(app,input.backupManifest,{serviceDatabase});
   const owner=await inspect(input.software,plan.database,input.semanticRoot);
   if(owner.metadata!==null)require(same(owner.metadata,plan.metadata),'case_reader_store_identity_changed');
   const initialized=await freshReceipt(input.software,input.identityPlanFile,plan,input.source,input.backupManifest);
   const native={schema:'zenith.hub-case-reader-native-review.v1',schemaVersion:owner.schemaVersion,backupAssociation:derived.association,operations:owner.operations,...(initialized?{freshInitialization:initialized}:{})};
   const review=await setupFor(input.software,input.semanticRoot).prepare({...input,retained:derived.retained,native});
   require(review.generation===derived.currentGeneration,'case_reader_source_changed');
   return review;
  },
  async apply(review,{reviewId}={}){
   review=structuredClone(review);require(review?.reviewId===reviewId,'case_reader_review_required');
   const {reviewId:seal,...body}=review;require(sha(stableJSON(body))===seal&&closed(review.native,['schema','schemaVersion','backupAssociation','operations',...(Object.hasOwn(review.native??{},'freshInitialization')?['freshInitialization']:[])])&&review.native.schema==='zenith.hub-case-reader-native-review.v1','case_reader_review_changed');
   const serviceDatabase=review.native.freshInitialization?review.identity.plan.database:undefined;
   const derived=await retainedNativeCaseReaderState(app,review.retained.backupManifest,{serviceDatabase});require(same(derived.retained,review.retained)&&same(derived.association,review.native.backupAssociation),'case_reader_source_changed');
   const semanticRoot=review.binding.schema==='zenith.hub-case-adapter-binding.v2'?review.binding.semanticRoot:null;
   const observed=await inspect(review.softwareSelection,review.identity.plan.database,semanticRoot);
   const initialized=await freshReceipt(review.softwareSelection,review.identity.planFile,review.identity.plan,review.source,review.retained.backupManifest);
   require(same(initialized,review.native.freshInitialization??null),'case_reader_initialize_receipt_changed');
   require(same(observed.operations,review.native.operations),'case_reader_native_owner_changed');
   require(observed.schemaVersion===review.native.schemaVersion||review.native.schemaVersion===3&&observed.schemaVersion===4,'case_reader_native_owner_changed');
   return setupFor(review.softwareSelection,semanticRoot).apply(review,{reviewId:seal});
  },
 };
}
