#!/usr/bin/env node
/** Explicit native preparation only. No implicit root, installation, migration or grant. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {applicationForRoot,closeApplication,activation} from '../src/lib/application/owner.mjs';
import {CaseSourceRepository} from '../src/lib/cases/source-repository.mjs';
import {createCaseReaderNativePorts,createNativeCaseReaderSetup,retainedNativeCaseReaderState} from '../src/lib/cases/reader-native.mjs';
import {retainedCaseReaderMappings} from '../src/lib/cases/reader-setup.mjs';
import {createNativeFreshCaseStoreSetup} from '../src/lib/cases/fresh-store-setup.mjs';
import {createNativeCaseSourceReconciliation} from '../src/lib/cases/source-reconciliation-native.mjs';
import {createNativeCaseReaderBackup,requireCaseBackupHubConnection} from '../src/lib/cases/reader-backup.mjs';
import {readPrivate} from '../src/lib/setup/state.mjs';
import {stableJSON} from '../src/lib/objects/bundle.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const fail=code=>{throw Object.assign(Error(code),{code});};
async function save(file,value){const parent=path.dirname(file),stat=await fs.lstat(parent);if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid()||stat.mode&0o077||await fs.realpath(parent)!==parent)fail('case_reader_unsafe_review_directory');const f=await fs.open(file,'wx',0o600);try{await f.writeFile(stableJSON(value)+'\n');await f.sync();}finally{await f.close();}}
export async function casesCLI(args,{print=value=>console.log(JSON.stringify(value,null,2))}={}){
 const command=args.shift(),flags={},known=new Set(['--root','--input','--review','--review-id','--python']);
 for(let i=0;i<args.length;i++){if(!known.has(args[i])||Object.hasOwn(flags,args[i])||!args[i+1]||args[i+1].startsWith('--'))fail('case_reader_cli_invalid');flags[args[i]]=args[++i];}
 if(!flags['--root']||!path.isAbsolute(flags['--root'])||path.normalize(flags['--root'])!==flags['--root'])fail('case_reader_explicit_root_required');
 const root=flags['--root'],info=await fs.lstat(root);if(!info.isDirectory()||info.isSymbolicLink()||info.uid!==process.getuid()||info.mode&0o077||await fs.realpath(root)!==root)fail('case_reader_unsafe_root');
 const read=async file=>JSON.parse(await readPrivate(path.resolve(file),16*1024**2));
 const options={...(flags['--python']?{python:flags['--python']}:{})};
 if(command==='review'){
  if(!flags['--review'])fail('case_reader_review_required');const review=await read(flags['--review']),{reviewId,...body}=review;
  if(review.root!==undefined&&review.root!==root||reviewId!==sha(stableJSON(body)))fail('case_reader_review_changed');print(review);return;
 }
 if(command==='package-plan'){
  if(!flags['--input']||!flags['--review'])fail('case_reader_input_and_review_required');
  const plan=await createCaseReaderNativePorts(options).packagePlan(await read(flags['--input']));await save(path.resolve(flags['--review']),plan);print({reviewId:plan.reviewId,reviewFile:path.resolve(flags['--review']),destination:plan.destination,source:plan.source,wheels:plan.wheels.map(w=>({name:w.name,sha256:w.sha256}))});return;
 }
 if(command==='package-apply'){
  if(!flags['--review']||!flags['--review-id'])fail('case_reader_review_required');print(await createCaseReaderNativePorts(options).packageApply(await read(flags['--review']),flags['--review-id']));return;
 }
 if(!['backup-plan','backup-apply','initialize-plan','initialize-apply','initialize-recover','identity-plan','prepare','apply','source-reconcile-prepare','source-reconcile-apply'].includes(command))fail('Use backup-plan/apply, initialize-plan/apply/recover, identity-plan, prepare, review, apply, source-reconcile-prepare/apply, package-plan or package-apply with explicit --root.');
 if(command==='backup-plan'||command==='backup-apply'){const marker=await activation(root);if(!marker)fail('application_database_not_initialized');await requireCaseBackupHubConnection(path.join(marker.dataDir,'objects.sqlite'));}
 const app=await applicationForRoot(root),sources=new CaseSourceRepository(app),native=createNativeCaseReaderSetup({root,app,sources,...options});
 try{
  if(command==='backup-plan'){
   if(!flags['--input']||!flags['--review'])fail('case_reader_input_and_review_required');const review=await createNativeCaseReaderBackup({root,app,...options}).prepare(await read(flags['--input']));await save(path.resolve(flags['--review']),review);print({reviewId:review.reviewId,reviewFile:path.resolve(flags['--review']),destination:review.destination,source:review.source,receiverIds:review.receivers.map(r=>r.id),fileCount:review.files.length,...(review.owner.state==='absent'?{serviceStore:review.owner}:{ownerInventory:review.owner.inventory}),actions:review.actions});
  }else if(command==='backup-apply'){
   if(!flags['--review']||!flags['--review-id'])fail('case_reader_review_required');print(await createNativeCaseReaderBackup({root,app,...options}).apply(await read(flags['--review']),{reviewId:flags['--review-id']}));
  }else if(command==='source-reconcile-prepare'){
   if(!flags['--input']||!flags['--review'])fail('case_reader_input_and_review_required');const reconcile=createNativeCaseSourceReconciliation({root,app,sources,...options}),review=await reconcile.prepare(await read(flags['--input']));await save(path.resolve(flags['--review']),review);print({reviewId:review.reviewId,reviewFile:path.resolve(flags['--review']),before:review.before,after:review.after,readmission:review.readmission,owner:review.inspection,actions:review.actions});
  }else if(command==='source-reconcile-apply'){
   if(!flags['--review']||!flags['--review-id'])fail('case_reader_review_required');print(await createNativeCaseSourceReconciliation({root,app,sources,...options}).apply(await read(flags['--review']),{reviewId:flags['--review-id']}));
  }else if(command==='initialize-plan'){
   if(!flags['--input']||!flags['--review'])fail('case_reader_input_and_review_required');const fresh=createNativeFreshCaseStoreSetup({root,app,sources,...options}),review=await fresh.plan(await read(flags['--input']));await save(path.resolve(flags['--review']),review);print({reviewId:review.reviewId,reviewFile:path.resolve(flags['--review']),database:review.database,source:review.source,parentWitness:review.parentWitness,absentPaths:review.absentPaths,actions:review.actions});
  }else if(['initialize-apply','initialize-recover'].includes(command)){
   if(!flags['--review']||!flags['--review-id'])fail('case_reader_review_required');const fresh=createNativeFreshCaseStoreSetup({root,app,sources,...options}),review=await read(flags['--review']);print(await fresh[command==='initialize-apply'?'apply':'recover'](review,{reviewId:flags['--review-id']}));
  }else if(command==='identity-plan'){
   if(!flags['--input'])fail('case_reader_input_required');const input=await read(flags['--input']);
   if(Object.keys(input).sort().join(',')!=='backupManifest,database,identityPlanFile,software')fail('case_reader_native_invalid');
   const derived=await retainedNativeCaseReaderState(app,input.backupManifest),mappings=retainedCaseReaderMappings(derived.retained);
   const plan=await native.ownerCall(input.software,'identity-plan',{database:input.database,planFile:input.identityPlanFile,aliases:mappings.aliases,iriAssignments:mappings.iriAssignments});
   print({identityPlanFile:input.identityPlanFile,planSha256:sha(await fs.readFile(input.identityPlanFile)),plan});
  }else if(command==='prepare'){
   if(!flags['--input']||!flags['--review'])fail('case_reader_input_and_review_required');const review=await native.prepare(await read(flags['--input']));await save(path.resolve(flags['--review']),review);
   print({reviewId:review.reviewId,reviewFile:path.resolve(flags['--review']),source:review.source,reader:review.reader,actions:review.actions,ownerInventory:review.identity.plan.inventory,backupAssociation:review.native.backupAssociation});
  }else{
   if(!flags['--review']||!flags['--review-id'])fail('case_reader_review_required');print(await native.apply(await read(flags['--review']),{reviewId:flags['--review-id']}));
  }
 }finally{await closeApplication(root);}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))casesCLI(process.argv.slice(2)).catch(error=>{console.error(JSON.stringify({error:error.code||error.message}));process.exitCode=1;});
