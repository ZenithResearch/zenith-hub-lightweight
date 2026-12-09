/** Explicit paused-intake rollback capture. No receiver, owner or grant mutation. */
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {DatabaseSync,backup} from 'node:sqlite';
import {stableJSON} from '../objects/bundle.mjs';
import {metadataWitness,checkWitness} from '../objects/file-witness.mjs';
import {withIntakeLock} from '../requests/operation-lock.mjs';
import {requireReceiverCutoverQuiescence} from '../requests/receiver-cutover.mjs';
import {receiverOwnerBinding} from '../requests/owner-binding.mjs';
import {bytes,safeDirectory,saveNew,requestsInventory,sqliteFilePrefix,sqliteSnapshotDigest} from '../requests/cutover-backup.mjs';
import {caseSourceEvidenceFiles} from './source-evidence.mjs';
import {CASE_READER_BOOTSTRAP_BACKUP,isPendingCaseReaderDocument,validateCaseReaderBackupManifest,verifyCaseReaderBackupFiles} from './reader-setup.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
const need=(v,code='case_backup_invalid')=>{if(!v)fail(code);};
const closed=(v,fields)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===fields.split(' ').sort().join(',');
const absolute=v=>typeof v==='string'&&path.isAbsolute(v)&&path.normalize(v)===v&&!v.includes('\0');
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const inside=(p,dir)=>p===dir||p.startsWith(dir+path.sep);
const actions=['capture-consistent-hub-sqlite','capture-consistent-service-sqlite','copy-reviewed-private-files','verify-cross-database-source-inventory','publish-private-backup-manifest'];
const bootstrapPlanSchema='zenith.hub-case-reader-bootstrap-backup-plan.v1';
const bootstrapActions=['capture-consistent-hub-sqlite','verify-service-store-absence','copy-reviewed-private-files','verify-never-used-source-inventory','publish-private-backup-manifest'];
const source=read=>({repositoryId:read.state.repositoryId,requestsSha256:sha(stableJSON(requestsInventory(read)))});
const pending=(read,bootstrap)=>read.state.documents.filter(d=>isPendingCaseReaderDocument(d,{bootstrap})).map(d=>({key:d.key,revision:d.revision,sha256:sha(stableJSON(d.value))})).sort((a,b)=>a.key.localeCompare(b.key));
async function driver(){const files=['src/lib/cases/reader-backup.mjs','src/lib/cases/reader-setup.mjs','src/lib/cases/source-evidence.mjs','src/lib/requests/cutover-backup.mjs','src/lib/requests/receiver-cutover.mjs','src/lib/requests/owner-binding.mjs','src/lib/requests/operation-lock.mjs','profiles/request-intake/receiver-lock.py'];return sha(stableJSON(await Promise.all(files.map(async f=>[f,sha(await bytes(path.resolve(f),{privateFile:false}))]))));}
async function optional(file){try{return await bytes(file);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function syncDirectory(directory){const f=await fs.open(directory,constants.O_RDONLY|constants.O_NOFOLLOW);try{await f.sync();}finally{await f.close();}}
async function requireAbsentServiceStore(database){
 const name=path.basename(database),files=await fs.readdir(path.dirname(database));
 need(!files.some(file=>file===name||file.startsWith(name+'-')||file.startsWith(name+'.')||file==='owner-registry.json'),'case_backup_service_store_not_absent');
}
function requireNeverUsed(read,pendingIds){
 const sourceActivity=['requests:record:','requests:source:','requests:case-operation:'];
 need(pendingIds.length===0&&!read.state.documents.some(d=>sourceActivity.some(prefix=>d.key.startsWith(prefix))),'case_backup_bootstrap_nonempty_source');
}
function select(db){
 const state=db.prepare('SELECT repository_id,generation FROM hub_store_state WHERE singleton=1').get();
 const documents=db.prepare('SELECT v.document_key,v.revision,v.value_json FROM hub_application_documents h JOIN hub_application_document_versions v ON v.document_key=h.document_key AND v.revision=h.revision').all().map(r=>({key:r.document_key,revision:r.revision,value:JSON.parse(r.value_json)}));
 return {state:{repositoryId:state.repository_id,generation:state.generation,documents},representations:db.prepare('SELECT storage_key,sha256,byte_length FROM hub_files ORDER BY storage_key').all().map(r=>({...r}))};
}
function integrity(db){need(db.prepare('PRAGMA quick_check').get().quick_check==='ok'&&db.prepare('PRAGMA foreign_key_check').all().length===0,'case_backup_database_invalid');}
async function databaseFiles(database){
 await safeDirectory(path.dirname(database));
 const prefix=async(file,length)=>{try{return await sqliteFilePrefix(file,length);}catch(e){if(e.code==='ENOENT')return null;throw e;}};
 const header=await prefix(database,100),wal=await prefix(database+'-wal',0),shm=await prefix(database+'-shm',0);
 need(header!==null,'case_backup_store_missing');
 need(header.length===100&&header.subarray(0,16).toString()==='SQLite format 3\0','case_backup_database_invalid');return {wal,shm};
}
async function readOnly(database,fn){
 const {wal,shm}=await databaseFiles(database),closed=wal===null&&shm===null;need(closed||wal!==null&&shm!==null,'case_backup_sqlite_sidecars_incomplete');
 const identity=async file=>{const s=await fs.lstat(file,{bigint:true});need(s.isFile()&&!s.isSymbolicLink()&&s.uid===BigInt(process.getuid())&&s.nlink===1n&&(s.mode&0o077n)===0n,'case_backup_source_changed');return ['dev','ino','uid','gid','mode','nlink'].map(k=>String(s[k])).join(':');};
 const files=['','-wal','-shm'].map(s=>database+s),witnesses=closed?await Promise.all(files.map((f,i)=>metadataWitness(f,{optional:i>0}))):await Promise.all(files.map(async f=>({path:f,identity:await identity(f)})));
 let before;
 if(closed){
  need(witnesses.slice(1).every(w=>w.identity===null),'case_backup_source_changed');
  before=await sqliteSnapshotDigest(database);
  await checkWitness({files:witnesses});
 }
 const target=pathToFileURL(database);target.searchParams.set('mode','ro');if(closed)target.searchParams.set('immutable','1');
 const db=new DatabaseSync(target.href,{readOnly:true,allowExtension:false,timeout:2000});
 try{return await fn(db);}finally{
  db.close();
  if(closed){need(same(await sqliteSnapshotDigest(database),before),'case_backup_source_changed');await checkWitness({files:witnesses});}
  else for(const f of witnesses)need(await identity(f.path)===f.identity,'case_backup_source_changed');
 }
}
/** The general Hub owner opens a writable connection. A backup CLI may reuse it
 * only when an initialized WAL store already has its private coordination files. */
export async function requireCaseBackupHubConnection(database){
 const {wal,shm}=await databaseFiles(database);need(wal!==null&&shm!==null,'case_backup_hub_connection_required');
 await readOnly(database,db=>need(db.prepare('PRAGMA user_version').get().user_version===5&&db.prepare('PRAGMA application_id').get().application_id===0x5a484f42&&db.prepare('PRAGMA journal_mode').get().journal_mode==='wal','case_backup_hub_connection_required'));
}
async function ownerState(database){
 return readOnly(database,db=>{
  db.exec('BEGIN');integrity(db);
  const schema=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' OR name='sqlite_sequence' ORDER BY type,name").all().map(r=>({...r}));
  const tables=schema.filter(r=>r.type==='table').map(r=>({name:r.name,rows:db.prepare('SELECT * FROM "'+r.name.replaceAll('"','""')+'"').all().map(row=>({...row})).sort((a,b)=>stableJSON(a).localeCompare(stableJSON(b)))}));
  const schemaVersion=db.prepare('PRAGMA user_version').get().user_version;
  const logicalSha256=sha(stableJSON({schemaVersion,schema,tables}));
  // Same closed seven-table business/outbox inventory as cutover-backup, read
  // from this one fenced connection so a second RO open cannot create sidecars.
  const business=['service_requests','cases','command_results','audit_events','case_plan_revisions','service_outbox','handoff_attempts'].map(table=>{const t=tables.find(t=>t.name===table);need(t,'case_backup_database_invalid');return {table,rows:t.rows};});
  const inventory={schemaVersion,businessSha256:sha(stableJSON(business)),counts:Object.fromEntries(business.map(t=>[t.table,t.rows.length])),pendingHandoffs:business.find(t=>t.table==='service_outbox').rows.filter(r=>r.state!=='started').map(r=>({eventId:r.event_id,state:r.state}))};
  return {logicalSha256,inventory};
 });
}
async function sqlite(sourceFile,destination){
 await saveNew(destination,Buffer.alloc(0));await readOnly(sourceFile,db=>backup(db,destination));
 // Only the fresh copy is changed. Its standalone DELETE journal prevents a
 // later native verifier from manufacturing unlisted WAL/SHM backup files.
 const copy=new DatabaseSync(destination,{allowExtension:false});try{need(copy.prepare('PRAGMA journal_mode=DELETE').get().journal_mode==='delete','case_backup_database_invalid');}finally{copy.close();}
 await fs.chmod(destination,0o600);const f=await fs.open(destination,'r');try{await f.sync();}finally{await f.close();}await syncDirectory(path.dirname(destination));
}
function validatePlan(plan,root,reviewId=plan?.reviewId){
 const bootstrap=plan?.schema===bootstrapPlanSchema;
 need(closed(plan,'schema root destination parentWitness lockWitness source definitionSetId receivers files owner pendingIds preparedAt driverSha256 actions reviewId')&&(bootstrap||plan.schema==='zenith.hub-case-reader-backup-plan.v1')&&plan.root===root&&absolute(plan.destination)&&plan.destination!==root&&plan.reviewId===reviewId,'case_backup_review_required');
 const {reviewId:seal,...body}=plan;need(digest(seal)&&sha(stableJSON(body))===seal,'case_backup_review_changed');
 need(closed(plan.source,'repositoryId requestsSha256')&&typeof plan.source.repositoryId==='string'&&digest(plan.source.requestsSha256)&&typeof plan.definitionSetId==='string'&&digest(plan.driverSha256)&&Number.isFinite(Date.parse(plan.preparedAt))&&same(plan.actions,bootstrap?bootstrapActions:actions),'case_backup_review_changed');
 for(const [w,file,directory]of [[plan.parentWitness,path.dirname(plan.destination),true],[plan.lockWitness,path.join(root,'request-intake/receiver-operations.lock'),false]])need(closed(w,'path directory identity')&&w.path===file&&w.directory===directory&&typeof w.identity==='string','case_backup_review_changed');
 need(Array.isArray(plan.receivers)&&plan.receivers.length>0&&Array.isArray(plan.files)&&plan.files.length>0&&Array.isArray(plan.pendingIds),'case_backup_review_changed');
 for(const r of plan.receivers){const a=r?.admission;need(closed(r,'key revision id inboxId admission')&&/^[a-f0-9]{20}$/.test(r.id)&&typeof r.inboxId==='string'&&r.key==='requests:receiver-v2:'+sha(r.inboxId)&&Number.isSafeInteger(r.revision)&&r.revision>0&&closed(a,'namespace subject storeId keyId policyId requestIriBase')&&a.namespace===r.id&&a.subject==='hub-matrix-'+r.id&&typeof a.storeId==='string'&&a.storeId.length>0&&digest(a.keyId)&&['receiver-policy.json','policies/'+r.id+'.json'].includes(a.policyId)&&a.requestIriBase==='urn:zenith:hub:receiver:'+r.id+':requests:','case_backup_review_changed');}
 for(const p of plan.pendingIds)need(closed(p,'key revision sha256')&&typeof p.key==='string'&&p.key.startsWith('requests:')&&Number.isSafeInteger(p.revision)&&p.revision>0&&digest(p.sha256),'case_backup_review_changed');
 if(bootstrap){
  need(closed(plan.owner,'state database')&&plan.owner.state==='absent'&&plan.owner.database===path.join(root,'request-intake/service.sqlite')&&plan.pendingIds.length===0,'case_backup_review_changed');
 }else{
  need(closed(plan.owner,'logicalSha256 inventory')&&digest(plan.owner.logicalSha256),'case_backup_review_changed');
  const owner=plan.owner.inventory;need(closed(owner,'schemaVersion businessSha256 counts pendingHandoffs')&&[3,4,5].includes(owner.schemaVersion)&&digest(owner.businessSha256)&&closed(owner.counts,'service_requests cases command_results audit_events case_plan_revisions service_outbox handoff_attempts')&&Object.values(owner.counts).every(n=>Number.isSafeInteger(n)&&n>=0)&&Array.isArray(owner.pendingHandoffs),'case_backup_review_changed');
  for(const p of owner.pendingHandoffs)need(closed(p,'eventId state')&&typeof p.eventId==='string'&&typeof p.state==='string','case_backup_review_changed');
 }
 const names=new Set();for(const f of plan.files){need(closed(f,'path source sha256 byteLength privateFile')&&absolute(f.source)&&typeof f.path==='string'&&!path.isAbsolute(f.path)&&f.path.split('/').every(v=>v&&v!=='.'&&v!=='..')&&!names.has(f.path)&&digest(f.sha256)&&Number.isSafeInteger(f.byteLength)&&f.byteLength>=0&&typeof f.privateFile==='boolean','case_backup_review_changed');names.add(f.path);}
 return plan;
}

export function createNativeCaseReaderBackup({root,app,env=process.env,python,clock=Date.now,fault=()=>{}}={}){
 need(absolute(root)&&app?.root===root,'case_backup_root_mismatch');
 const intake=path.join(root,'request-intake'),database=path.join(intake,'service.sqlite'),hub=path.join(app.repository.dataDir,'objects.sqlite'),lockFile=path.join(intake,'receiver-operations.lock');
 function destinationScope(destination,files){need(destination!==root&&![app.repository.dataDir,intake,...files.map(f=>path.dirname(f.source))].some(dir=>inside(destination,dir)||inside(dir,destination)),'case_backup_unsafe_destination');}
 async function inventory(bootstrap){
  await safeDirectory(root);await safeDirectory(intake);await bytes(lockFile);
  need(await optional(path.join(intake,'receiver-cutover-pending.json'))===null,'intake_cutover_recovery_required');
  const read=await app.repository.applicationState(),receivers=requireReceiverCutoverQuiescence(read).sort((a,b)=>a.key.localeCompare(b.key)),files=[],seen=new Map(),softwareRoots=new Set(),semanticRoots=new Set();
  const pendingIds=pending(read,bootstrap);
  if(bootstrap){await requireAbsentServiceStore(database);requireNeverUsed(read,pendingIds);}
  const add=async(sourceFile,relative,{optional:maybe=false,privateFile=true}={})=>{
   let raw;try{raw=await bytes(sourceFile,{privateFile});}catch(e){if(maybe&&e.code==='ENOENT')return;throw e;}
   const entry={path:relative,source:sourceFile,sha256:sha(raw),byteLength:raw.length,privateFile};
   if(seen.has(relative)){need(same(seen.get(relative),entry),'case_backup_file_conflict');return;}seen.set(relative,entry);files.push(entry);
  };
  const key=await bytes(path.join(intake,'receiver.key'));need(/^[a-f0-9]{64}$/.test(key.toString()),'unsafe_receiver_key');await add(path.join(intake,'receiver.key'),'receiver.key');
  for(const r of receivers){
   const config=r.value,a=config.admission;
   need(config.schema==='zenith.hub-inbox-receiver.v2'&&config.enabled===false&&a.keyId===sha(key)&&['receiver-policy.json','policies/'+config.id+'.json'].includes(a.policyId),'case_backup_policy_changed');
   const policy=JSON.parse(await bytes(path.join(intake,a.policyId)));
   need(same(policy,{schema:'zenith.hub-local-receiver-policy.v2',receiverId:config.id,binding:config.binding,activationId:config.activationId,admission:a,allowCreate:false,allowRead:true}),'case_backup_policy_changed');
   // Do not call admission(): old, preserved store aliases must survive a path move.
   const owner=await receiverOwnerBinding(intake,config.software);
   if(owner){need(!bootstrap,'case_backup_service_store_not_absent');need(owner.receiverId===config.id&&same(owner.admission,a),'case_backup_owner_binding_changed');if(owner.semanticRoot!==null){need(absolute(owner.semanticRoot),'case_backup_owner_binding_changed');semanticRoots.add(owner.semanticRoot);}}
   await add(path.join(intake,a.policyId),a.policyId==='receiver-policy.json'?'receiver-policy.json':'policies/'+config.id+'.json');
   need(absolute(config.software.root),'case_backup_unsafe_source');softwareRoots.add(config.software.root);
  }
  let installed=0;for(const directory of [...softwareRoots].sort()){
   await add(path.join(directory,'installed.json'),installed++===0?'installed.json':'software/'+sha(directory)+'/installed.json',{privateFile:false});
   await add(path.join(directory,'package.json'),'software/'+sha(directory)+'/package.json',{privateFile:false,optional:true});
  }
  // A cutover leaves earlier installation roots in validated receiver history.
  // Preserve any retained receipts there; neither rebind nor recreate old roots.
  const historicalRoots=new Set();
  for(const commit of read.state.commits||[])for(const d of commit.result?.manifest?.documents||[]){if((d.key==='requests:receiver'||d.key.startsWith('requests:receiver-v2:'))&&absolute(d.value?.software?.root)&&!softwareRoots.has(d.value.software.root))historicalRoots.add(d.value.software.root);}
  for(const directory of [...historicalRoots].sort()){
   await add(path.join(directory,'installed.json'),'software/'+sha(directory)+'/installed.json',{privateFile:false,optional:true});
   await add(path.join(directory,'package.json'),'software/'+sha(directory)+'/package.json',{privateFile:false,optional:true});
  }
  const representations=await readOnly(hub,selected=>{selected.exec('BEGIN');return select(selected).representations;});
  for(const f of representations){need(/^(objects|bindings|definitions)\/[a-f0-9]{64}\.(json|jsonld)$/.test(f.storage_key),'case_backup_unsafe_source');await add(path.join(app.repository.dataDir,'representations',f.storage_key),'application/representations/'+f.storage_key);const e=files.at(-1);need(e.sha256===f.sha256&&e.byteLength===f.byte_length,'case_backup_source_changed');}
  for(const receipt of await caseSourceEvidenceFiles(app.repository.dataDir,read.state.documents))await add(receipt.path,'application/'+receipt.relative);
  for(const [directory,pattern]of [['policies',/^[a-f0-9]{20}\.json$/],['case-policies',/^[a-f0-9-]{36}\.json$/],['owner-bindings',/^[a-f0-9-]{36}\.json$/]]){
   const folder=path.join(intake,directory);let names;try{await safeDirectory(folder);names=await fs.readdir(folder);}catch(e){if(e.code==='ENOENT')continue;throw e;}
   if(bootstrap&&directory!=='policies')need(names.length===0,'case_backup_service_store_not_absent');
   for(const name of names.sort()){need(pattern.test(name),'case_backup_unsafe_source');await add(path.join(folder,name),directory==='policies'?'policies/'+name:'private/'+directory+'/'+name);}
  }
  for(const directory of ['bindings','readers']){
   const folder=path.join(root,'case-readers',directory);let names;try{await safeDirectory(folder);names=await fs.readdir(folder);}catch(e){if(e.code==='ENOENT')continue;throw e;}
   for(const name of names.sort()){need(/^[a-z0-9][a-z0-9._-]{0,127}\.json$/.test(name),'case_backup_unsafe_source');await add(path.join(folder,name),'private/case-readers/'+directory+'/'+name);}
  }
  await add(path.join(root,'case-readers/reader.key'),'private/case-readers/reader.key',{optional:true});
  // The immutable receipt retains original reviewed publication bytes/hashes.
  // Current private policies are copied independently: revocation, narrowing or
  // removal must not rewrite history or make a rollback capture unavailable.
  if(!bootstrap)for(const name of ['owner-registry.json','service.sqlite.activation.json','service.sqlite.identity-journal.json','service.sqlite.initialize-plan.json','service.sqlite.initialize-plan.json.backup.sqlite','service.sqlite.hub-initialize-intent.json','service.sqlite.hub-initialize-receipt.json'])await add(path.join(intake,name),'private/'+name,{optional:true});
  for(const directory of [...semanticRoots].sort()){
   await safeDirectory(directory);for(const name of (await fs.readdir(directory)).sort()){need(/^[a-f0-9]{64}\.(jsonld|definition\.json)$/.test(name),'case_backup_unsafe_source');await add(path.join(directory,name),'semantic/'+sha(directory)+'/'+name);}
  }
  const owner=bootstrap?{state:'absent',database}:await ownerState(database);
  if(bootstrap)await requireAbsentServiceStore(database);
  else {need(owner.inventory.schemaVersion!==5||semanticRoots.size>0,'case_backup_semantic_binding_required');need(owner.inventory.pendingHandoffs.length===0,'intake_cutover_pending_reconciliation_required');}
  return {read,source:source(read),receivers:receivers.map(r=>({key:r.key,revision:r.revision,id:r.value.id,inboxId:r.value.inboxId,admission:structuredClone(r.value.admission)})),files:files.sort((a,b)=>a.path.localeCompare(b.path)),owner,pendingIds};
 }
 function match(plan,current){need(plan.definitionSetId===app.repository.definitionSetId&&same(plan.source,current.source)&&same(plan.receivers,current.receivers)&&same(plan.files,current.files)&&same(plan.owner,current.owner)&&same(plan.pendingIds,current.pendingIds),'case_backup_source_changed');}
 async function verifyCompleted(plan,bootstrap){
  const current=await app.repository.applicationState();need(current.state.repositoryId===plan.source.repositoryId&&app.repository.definitionSetId===plan.definitionSetId,'case_backup_source_changed');
  await safeDirectory(plan.destination);const manifestFile=path.join(plan.destination,'manifest.json');let raw;try{raw=await bytes(manifestFile);}catch(e){if(e.code==='ENOENT')fail('case_backup_incomplete');throw e;}
  const descriptor={path:manifestFile,sha256:sha(raw)},manifest=await verifyCaseReaderBackupFiles(descriptor,{allowMissingService:bootstrap,serviceDatabase:database});
  need(manifest.schema===(bootstrap?CASE_READER_BOOTSTRAP_BACKUP:'zenith.hub-case-reader-backup.v1')&&manifest.repositoryId===plan.source.repositoryId&&manifest.definitionSetId===plan.definitionSetId&&manifest.sourceDocumentsSha256===plan.source.requestsSha256&&manifest.createdAt===plan.preparedAt,'case_backup_provenance_changed');
  if(bootstrap)need(same(manifest.serviceStore,plan.owner),'case_backup_provenance_changed');
  need(same(JSON.parse(await bytes(path.join(plan.destination,'review.json'))),plan),'case_backup_provenance_changed');
  const databaseEntries=[['application/objects.sqlite',hub],...(bootstrap?[]:[['service.sqlite',database]])];
  const generated=[...databaseEntries.map(([name])=>name),'review.json','requests.json','pending.json'];
  need(same(manifest.files.map(f=>f.path).sort(),[...plan.files.map(f=>f.path),...generated].sort()),'case_backup_provenance_changed');
  for(const f of plan.files){const saved=manifest.files.find(s=>s.path===f.path);need(same(saved,{path:f.path,source:f.source,sha256:f.sha256,byteLength:f.byteLength}),'case_backup_provenance_changed');}
  for(const [name,original]of databaseEntries)need(manifest.files.find(f=>f.path===name)?.source===original,'case_backup_provenance_changed');
  const db=new DatabaseSync(path.join(plan.destination,'application/objects.sqlite'),{readOnly:true,allowExtension:false});let snapshot;
  try{integrity(db);snapshot=select(db);need(snapshot.state.repositoryId===manifest.repositoryId&&snapshot.state.generation===manifest.generation&&same(source(snapshot),plan.source)&&db.prepare('SELECT 1 FROM hub_definition_sets WHERE id=?').get(plan.definitionSetId),'case_backup_provenance_changed');}finally{db.close();}
  need(same(snapshot.representations.map(f=>({path:'application/representations/'+f.storage_key,sha256:f.sha256,byteLength:f.byte_length})),plan.files.filter(f=>f.path.startsWith('application/representations/')).map(({path,sha256,byteLength})=>({path,sha256,byteLength})).sort((a,b)=>a.path.localeCompare(b.path))),'case_backup_provenance_changed');
  for(const receipt of await caseSourceEvidenceFiles(path.join(plan.destination,'application'),snapshot.state.documents))need(manifest.files.some(f=>f.path==='application/'+receipt.relative&&f.sha256===sha(receipt.raw)),'case_backup_provenance_changed');
  if(bootstrap)requireNeverUsed(snapshot,pending(snapshot,true));
  else need(same(await ownerState(path.join(plan.destination,'service.sqlite')),plan.owner),'case_backup_provenance_changed');
  need(sha(stableJSON(JSON.parse(await bytes(path.join(plan.destination,'requests.json')))))===plan.source.requestsSha256&&same(JSON.parse(await bytes(path.join(plan.destination,'pending.json'))),{application:plan.pendingIds,owner:plan.owner.inventory?.pendingHandoffs??[]}),'case_backup_provenance_changed');
  return {schema:'zenith.hub-case-reader-backup-result.v1',reviewId:plan.reviewId,state:'complete',backupManifest:descriptor,generation:manifest.generation};
 }
 return {
  async prepare(input){
   input=structuredClone(input);const bootstrap=input?.serviceStore==='absent';
   need(closed(input,bootstrap?'destination serviceStore':'destination')&&absolute(input.destination)&&input.destination!==root);await safeDirectory(path.dirname(input.destination));
   const parentWitness=await metadataWitness(path.dirname(input.destination),{directory:true});let exists=false;try{await fs.lstat(input.destination);exists=true;}catch(e){if(e.code!=='ENOENT')throw e;}need(!exists,'case_backup_destination_exists');
   const current=await inventory(bootstrap),lockWitness=await metadataWitness(lockFile);
   destinationScope(input.destination,current.files);
   const body={schema:bootstrap?bootstrapPlanSchema:'zenith.hub-case-reader-backup-plan.v1',root,destination:input.destination,parentWitness,lockWitness,source:current.source,definitionSetId:app.repository.definitionSetId,receivers:current.receivers,files:current.files,owner:current.owner,pendingIds:current.pendingIds,preparedAt:new Date(clock()).toISOString(),driverSha256:await driver(),actions:bootstrap?bootstrapActions:actions};
   const plan=validatePlan({...body,reviewId:sha(stableJSON(body))},root);match(plan,await inventory(bootstrap));await checkWitness({files:[parentWitness,lockWitness]});return plan;
  },
  async apply(review,{reviewId}={}){
   // Snapshot and validate before the first await; caller mutation cannot amend approval.
   const plan=validatePlan(structuredClone(review),root,reviewId),bootstrap=plan.schema===bootstrapPlanSchema;need(reviewId!==undefined,'case_backup_review_required');
   destinationScope(plan.destination,plan.files);
   // Recovery checks the sealed archived output without writing; only new
   // captures require the still-current reviewed driver bytes.
   let exists=false;try{await fs.lstat(plan.destination);exists=true;}catch(e){if(e.code!=='ENOENT')throw e;}if(exists)return verifyCompleted(plan,bootstrap);
   need(plan.driverSha256===await driver(),'case_backup_driver_changed');
   return withIntakeLock({root,env:python?{...env,ZENITH_SETUP_PYTHON:python}:env},async signal=>{
    const check=()=>need(!signal.aborted,'intake_lock_lost');check();await checkWitness({files:[plan.parentWitness,plan.lockWitness]});
    match(plan,await inventory(bootstrap));check();
    try{await fs.mkdir(plan.destination,{mode:0o700});}catch(e){if(e.code==='EEXIST')return verifyCompleted(plan,bootstrap);throw e;}await syncDirectory(path.dirname(plan.destination));
    const entries=[],mkdir=async dir=>{await fs.mkdir(dir,{recursive:true,mode:0o700});await safeDirectory(dir);};
    const register=async(relative,original)=>{const raw=await bytes(path.join(plan.destination,relative));entries.push({path:relative,...(original?{source:original}:{}),sha256:sha(raw),byteLength:raw.length});};
    const registerSnapshot=async(relative,original)=>entries.push({path:relative,source:original,...await sqliteSnapshotDigest(path.join(plan.destination,relative))});
    const save=async(relative,value)=>{await mkdir(path.dirname(path.join(plan.destination,relative)));await saveNew(path.join(plan.destination,relative),value);await register(relative);};
    await save('review.json',plan);await fault('after-review');check();
    await mkdir(path.join(plan.destination,'application'));await sqlite(hub,path.join(plan.destination,'application/objects.sqlite'));await registerSnapshot('application/objects.sqlite',hub);await fault('after-hub-snapshot');check();
    if(!bootstrap){await sqlite(database,path.join(plan.destination,'service.sqlite'));await registerSnapshot('service.sqlite',database);await fault('after-service-snapshot');check();}
    for(const f of plan.files){const raw=await bytes(f.source,{privateFile:f.privateFile});need(sha(raw)===f.sha256&&raw.length===f.byteLength,'case_backup_source_changed');await mkdir(path.dirname(path.join(plan.destination,f.path)));await saveNew(path.join(plan.destination,f.path),raw);await register(f.path,f.source);}
    const current=await inventory(bootstrap);match(plan,current);check();
    const snapshot=new DatabaseSync(path.join(plan.destination,'application/objects.sqlite'),{readOnly:true,allowExtension:false});let captured;
    try{integrity(snapshot);captured=select(snapshot);need(same(source(captured),plan.source)&&captured.state.repositoryId===plan.source.repositoryId,'case_backup_source_changed');}finally{snapshot.close();}
    if(bootstrap)requireNeverUsed(captured,pending(captured,true));
    else need(same(await ownerState(path.join(plan.destination,'service.sqlite')),plan.owner),'case_backup_source_changed');
    await save('requests.json',requestsInventory(captured));await save('pending.json',{application:plan.pendingIds,owner:plan.owner.inventory?.pendingHandoffs??[]});
    const manifest=validateCaseReaderBackupManifest({schema:bootstrap?CASE_READER_BOOTSTRAP_BACKUP:'zenith.hub-case-reader-backup.v1',repositoryId:captured.state.repositoryId,generation:captured.state.generation,definitionSetId:plan.definitionSetId,sourceDocumentsSha256:plan.source.requestsSha256,createdAt:plan.preparedAt,files:entries.sort((a,b)=>a.path.localeCompare(b.path)),...(bootstrap?{serviceStore:plan.owner}:{})});
    // Publish completion only after validating the complete snapshot/representation set.
    need(same(captured.representations.map(f=>'application/representations/'+f.storage_key).sort(),plan.files.filter(f=>f.path.startsWith('application/representations/')).map(f=>f.path).sort()),'case_backup_source_changed');
    match(plan,await inventory(bootstrap));await checkWitness({files:[plan.lockWitness]});check();await saveNew(path.join(plan.destination,'manifest.json'),manifest);
    const result=await verifyCompleted(plan,bootstrap);await fault('after-complete');return result;
   });
  },
 };
}
