/** Reviewed missing-store initialization through the installed owner's initializer. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {stableJSON} from '../objects/bundle.mjs';
import {metadataWitness,checkWitness} from '../objects/file-witness.mjs';
import {CASE_READER_BOOTSTRAP_BACKUP,captureCaseReaderSoftware,readCaseReaderBackupManifest,retainedCaseReaderMappings,verifyCaseReaderBackupFiles} from './reader-setup.mjs';
import {createCaseReaderNativePorts,retainedNativeCaseReaderState} from './reader-native.mjs';
import {withIntakeLock} from '../requests/operation-lock.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
const require=(value,code='case_reader_initialize_review_invalid')=>{if(!value)fail(code);};
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const absolute=v=>typeof v==='string'&&path.isAbsolute(v)&&path.normalize(v)===v&&!v.includes('\0');
const suffixes=['','-wal','-shm','.activation.json','.identity-journal.json','.identity-lock','.initialize-plan.json','.initialize-plan.json.backup.sqlite','.hub-initialize-intent.json','.hub-initialize-receipt.json','.hub-initialize-failure.json','.hub-initialize.lock'];
const freshCaseStorePaths=database=>suffixes.map(suffix=>database+suffix);

async function parent(database){
 require(absolute(database));const directory=path.dirname(database),stat=await fs.lstat(directory);
 require(stat.isDirectory()&&!stat.isSymbolicLink()&&stat.uid===process.getuid()&&(stat.mode&0o077)===0&&await fs.realpath(directory)===directory,'case_reader_initialize_parent_changed');
 return metadataWitness(directory,{directory:true});
}
async function absent(paths){for(const file of paths){try{await fs.lstat(file);fail('case_reader_initialize_target_exists');}catch(error){if(error.code!=='ENOENT')throw error;}}}

export function createNativeFreshCaseStoreSetup({root,app,sources,clock=Date.now,...options}={}){
 require(absolute(root)&&app?.root===root&&sources?.app===app,'case_reader_native_root_mismatch');
 const ports=createCaseReaderNativePorts(options);
 async function validateCurrent(review){
  const manifest=await verifyCaseReaderBackupFiles(review.backupManifest,{allowMissingService:true,serviceDatabase:review.database});
  require(same(await parent(review.database),review.parentWitness),'case_reader_initialize_parent_changed');
  const software=await captureCaseReaderSoftware(review.softwareSelection,ports.verifySoftware);require(same(software,review.software),'case_reader_software_changed');
  const state=await sources.read();require(state.workspaceId===review.workspaceId,'case_reader_source_changed');
  let completed=false;try{const stat=await fs.lstat(review.database+'.hub-initialize-receipt.json');require(stat.isFile()&&!stat.isSymbolicLink()&&stat.uid===process.getuid()&&(stat.mode&0o077)===0,'case_reader_initialize_receipt_changed');completed=true;}catch(error){if(error.code!=='ENOENT')throw error;}
  if(completed){
   const receipt=await ports.ownerCall(review.softwareSelection,'initialize-inspect',{database:review.database});
   require(receipt.reviewId===review.reviewId&&receipt.root===root&&receipt.workspaceId===review.workspaceId&&same(receipt.source,review.source)&&same(receipt.backupManifest,review.backupManifest)&&same(receipt.softwareSelection,review.softwareSelection),'case_reader_initialize_receipt_changed');
  }else{
   if(manifest.schema===CASE_READER_BOOTSTRAP_BACKUP)await absent([review.database+'-journal']);
   const derived=await retainedNativeCaseReaderState(app,review.backupManifest,{serviceDatabase:review.database});
   require(same(derived.retained,review.retained)&&same(derived.association,review.backupAssociation)&&state.generation===review.generation,'case_reader_source_changed');
  }
 }
 function snapshot(value,reviewId){
  const review=structuredClone(value);
  require(closed(review,['schema','root','workspaceId','generation','source','database','parentWitness','absentPaths','backupManifest','backupAssociation','retained','mappings','softwareSelection','software','preparedAt','actions','reviewId'])&&review.schema==='zenith.hub-case-store-initialize-review.v1'&&review.root===root&&review.reviewId===reviewId,'case_reader_initialize_review_required');
  const {reviewId:seal,...body}=review;require(seal===sha(stableJSON(body)),'case_reader_review_changed');
  require(absolute(review.database)&&review.database.startsWith(root+path.sep)&&same(review.absentPaths,freshCaseStorePaths(review.database))&&same(review.mappings,retainedCaseReaderMappings(review.retained))&&review.retained.requests.length===0&&review.retained.cases.length===0&&review.retained.pendingOperations.length===0&&same(review.actions,['owner.store.initialize','owner.namespace.register']),'case_reader_initialize_review_invalid');
  return review;
 }
 async function initialize(operation,value,reviewId){
  const review=snapshot(value,reviewId);
  const manifest=await readCaseReaderBackupManifest(review.backupManifest);
  const run=async signal=>{
   await validateCurrent(review);await checkWitness(review.software.witness);
   require(!signal?.aborted,'intake_lock_lost');
   return ports.ownerCall(review.softwareSelection,operation,{review,reviewId});
  };
  if(manifest.schema!==CASE_READER_BOOTSTRAP_BACKUP)return run();
  require(review.database===path.join(root,'request-intake/service.sqlite')&&manifest.serviceStore.database===review.database,'case_reader_bootstrap_backup_target_changed');
  const env=options.env??process.env;
  return withIntakeLock({root,env:options.python?{...env,ZENITH_SETUP_PYTHON:options.python}:env},run);
 }
 return {
  async plan(input){
   input=structuredClone(input);require(closed(input,['database','backupManifest','software','source'])&&absolute(input.database)&&input.database.startsWith(root+path.sep));
   require(closed(input.source,['sourceKey','label','bindingRef'])&&/^[a-z][a-z0-9-]{0,63}$/.test(input.source.sourceKey)&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(input.source.bindingRef)&&typeof input.source.label==='string'&&input.source.label.length>0&&input.source.label.length<=160&&input.source.label.isWellFormed()&&!/[\u0000-\u001f\u007f]/.test(input.source.label));
   const parentWitness=await parent(input.database),absentPaths=freshCaseStorePaths(input.database);await absent(absentPaths);
   const manifest=await verifyCaseReaderBackupFiles(input.backupManifest,{allowMissingService:true,serviceDatabase:input.database});
   if(manifest.schema===CASE_READER_BOOTSTRAP_BACKUP){
    require(input.database===path.join(root,'request-intake/service.sqlite'),'case_reader_bootstrap_backup_target_changed');
    await absent([input.database+'-journal']);
   }
   const derived=await retainedNativeCaseReaderState(app,input.backupManifest,{serviceDatabase:input.database}),state=await sources.read();
   require(state.generation===derived.currentGeneration&&!state.sources.some(s=>s.value.sourceKey===input.source.sourceKey),'case_reader_source_changed');
   require(derived.retained.requests.length===0&&derived.retained.cases.length===0&&derived.retained.pendingOperations.length===0,'case_reader_initialize_nonempty_source');
   const software=await captureCaseReaderSoftware(input.software,ports.verifySoftware);
   await absent(absentPaths);require(same(await parent(input.database),parentWitness),'case_reader_initialize_parent_changed');
   const body={schema:'zenith.hub-case-store-initialize-review.v1',root,workspaceId:state.workspaceId,generation:state.generation,source:input.source,database:input.database,parentWitness,absentPaths,backupManifest:input.backupManifest,backupAssociation:derived.association,retained:derived.retained,mappings:retainedCaseReaderMappings(derived.retained),softwareSelection:input.software,software,preparedAt:new Date(clock()).toISOString(),actions:['owner.store.initialize','owner.namespace.register']};
   return {...body,reviewId:sha(stableJSON(body))};
  },
  apply:(value,{reviewId}={})=>initialize('initialize-apply',value,reviewId),
  recover:(value,{reviewId}={})=>initialize('initialize-recover',value,reviewId),
 };
}
