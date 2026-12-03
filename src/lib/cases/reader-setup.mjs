/** Explicit owner-reviewed setup. Never imported by a route, startup or read adapter. */
import fs from 'node:fs/promises';
import {constants} from 'node:fs';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {stableJSON} from '../objects/bundle.mjs';
import {metadataWitness,checkWitness} from '../objects/file-witness.mjs';
import {privateDirectory,readPrivate} from '../setup/state.mjs';
import {sqliteSnapshotDigest} from '../requests/cutover-backup.mjs';
import {validateCaseSource} from './sources.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
const require=(value,code='case_reader_setup_invalid')=>{if(!value)fail(code);};
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const id=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v);
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const absolute=v=>typeof v==='string'&&path.isAbsolute(v)&&path.normalize(v)===v&&!v.includes('\0');
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const operations=['store.describe','case.list','case.inspect','case.activity','request.inspect'];
const guardedOperations=['case.handling.inspect','case.object.read','case.plan.inspect','case.release.inspect','case.replacement.inspect','case.execution-map.list','case.execution-map.inspect','case.plan.proposal.list'];
const supportedOperations=[...operations,...guardedOperations];
const bridge=path.resolve('profiles/cases/bridge.py');
const bytes=v=>stableJSON(v)+'\n';
export const CASE_READER_BOOTSTRAP_BACKUP='zenith.hub-case-reader-bootstrap-backup.v1';

export function isPendingCaseReaderDocument({key,value},{bootstrap=false}={}){
 return key.startsWith('requests:')&&typeof value.state==='string'&&!['received','complete','rejected'].includes(value.state)&&
  (!bootstrap||key!=='requests:health'&&!key.startsWith('requests:health-v2:'));
}

async function existing(file){try{await safeParents(path.dirname(file),{privateLeaf:true});return await readPrivate(file,16*1024**2);}catch(error){if(error.code==='ENOENT')return null;throw error;}}
async function safeParents(file,{privateLeaf=false}={}){
 require(absolute(file));
 for(let current=file;;current=path.dirname(current)){
  const info=await fs.lstat(current);
  require(info.isDirectory()&&!info.isSymbolicLink(),'case_reader_setup_unsafe_path');
  if(current===file)require((info.uid===process.getuid()||!privateLeaf&&info.uid===0)&&(info.mode&(privateLeaf?0o077:0o022))===0,'case_reader_setup_unsafe_path');
  if(path.dirname(current)===current)break;
 }
}
async function fileDigest(file){
 require(absolute(file));await safeParents(path.dirname(file));
 const handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const before=await handle.stat({bigint:true}),named=await fs.lstat(file,{bigint:true});
  require(before.isFile()&&!named.isSymbolicLink()&&before.dev===named.dev&&before.ino===named.ino&&before.nlink===1n&&before.size<=64n*1024n**2n,'case_reader_setup_unsafe_file');
  const data=await handle.readFile(),after=await handle.stat({bigint:true}),current=await fs.lstat(file,{bigint:true});
  require(['dev','ino','size','mtimeNs','ctimeNs'].every(k=>before[k]===after[k]&&before[k]===current[k]),'case_reader_setup_files_changed');
  return {path:file,sha256:sha(data),byteLength:data.length};
 }finally{await handle.close();}
}

export function validateCaseReaderBackupManifest(manifest){
 const modern=['schema','repositoryId','generation','definitionSetId','sourceDocumentsSha256','createdAt','files'];
 const legacy=['schema','reviewId','repositoryId','generation','definitionSetId','sourceConfigSha256','sourceInventorySha256','sourceReceiverId','sourceDocumentRevision','accountKey','instanceId','userId','deviceId','roomId','cursor','keyId','serviceStoreId','recordIds','createdAt','consistency','files'];
 const bootstrap=manifest?.schema===CASE_READER_BOOTSTRAP_BACKUP;
 require((bootstrap&&closed(manifest,[...modern,'serviceStore'])&&digest(manifest.sourceDocumentsSha256)&&closed(manifest.serviceStore,['state','database'])&&manifest.serviceStore.state==='absent'&&absolute(manifest.serviceStore.database))||
  (manifest?.schema==='zenith.hub-case-reader-backup.v1'&&closed(manifest,modern)&&digest(manifest.sourceDocumentsSha256))||
  (manifest?.schema==='zenith.hub-request-intake-backup.v2'&&closed(manifest,legacy)&&['sourceConfigSha256','sourceInventorySha256','keyId'].every(k=>digest(manifest[k]))&&Number.isSafeInteger(manifest.sourceDocumentRevision)&&manifest.sourceDocumentRevision>0&&Array.isArray(manifest.recordIds)),'case_reader_backup_manifest_invalid');
 require(typeof manifest.repositoryId==='string'&&manifest.repositoryId.length>0&&Number.isSafeInteger(manifest.generation)&&manifest.generation>=0&&typeof manifest.definitionSetId==='string'&&manifest.definitionSetId.length>0&&Number.isFinite(Date.parse(manifest.createdAt))&&Array.isArray(manifest.files)&&manifest.files.length>0,'case_reader_backup_manifest_invalid');
 const names=new Set();for(const file of manifest.files){require(closed(file,['path','sha256','byteLength',...(Object.hasOwn(file??{},'source')?['source']:[])])&&typeof file.path==='string'&&!path.isAbsolute(file.path)&&file.path.split('/').every(p=>p&&p!=='.'&&p!=='..')&&!names.has(file.path)&&digest(file.sha256)&&Number.isSafeInteger(file.byteLength)&&file.byteLength>=0&&(!Object.hasOwn(file,'source')||absolute(file.source)),'case_reader_backup_manifest_invalid');names.add(file.path);}
 if(bootstrap)require(![...names].some(name=>name==='service.sqlite'||name.startsWith('service.sqlite-')||name.startsWith('private/service.sqlite.')||name==='private/owner-registry.json'||name.startsWith('private/owner-bindings/')||name.startsWith('private/case-policies/')),'case_reader_backup_manifest_invalid');
 return manifest;
}

export async function readCaseReaderBackupManifest(descriptor){
 require(closed(descriptor,['path','sha256'])&&absolute(descriptor.path)&&digest(descriptor.sha256),'case_reader_backup_manifest_invalid');
 await safeParents(path.dirname(descriptor.path),{privateLeaf:true});
 const raw=await readPrivate(descriptor.path,16*1024**2);require(sha(raw)===descriptor.sha256,'case_reader_backup_manifest_changed');
 return validateCaseReaderBackupManifest(JSON.parse(raw));
}

export function assertCaseReaderBackupTarget(manifest,serviceDatabase){
 if(manifest.schema===CASE_READER_BOOTSTRAP_BACKUP)require(manifest.serviceStore.database===serviceDatabase,'case_reader_bootstrap_backup_target_changed');
}

export async function verifyCaseReaderBackupFiles(descriptor,{allowMissingService=false,serviceDatabase}={}){
 const manifest=await readCaseReaderBackupManifest(descriptor),directory=path.dirname(descriptor.path),bootstrap=manifest.schema===CASE_READER_BOOTSTRAP_BACKUP;
 if(bootstrap){
  require(allowMissingService,'case_reader_backup_manifest_incomplete');
  assertCaseReaderBackupTarget(manifest,serviceDatabase);
  for(const name of ['service.sqlite','service.sqlite-wal','service.sqlite-shm','service.sqlite-journal']){
   try{await fs.lstat(path.join(directory,name));fail('case_reader_backup_manifest_changed');}catch(error){if(error.code!=='ENOENT')throw error;}
  }
 }
 const names=new Set(manifest.files.map(file=>file.path));
 const required=['application/objects.sqlite','receiver.key','installed.json',...(allowMissingService?[]:['service.sqlite']),...(bootstrap?['review.json','requests.json','pending.json']:[])];
 require(required.every(name=>names.has(name)),'case_reader_backup_manifest_incomplete');
 for(const file of manifest.files){
  const full=path.join(directory,file.path),info=await fs.lstat(full);require(info.uid===process.getuid()&&(info.mode&0o077)===0,'case_reader_backup_manifest_invalid');
  const observed=['application/objects.sqlite','service.sqlite'].includes(file.path)?await sqliteSnapshotDigest(full):await fileDigest(full);require(observed.sha256===file.sha256&&observed.byteLength===file.byteLength,'case_reader_backup_manifest_changed');
 }
 return manifest;
}

/** The verifier is a trusted installation-owner port, not browser-supplied evidence.
 * It must freshly authenticate the installed closure against the pinned owner
 * package/receipt (as existing.inspect / inspect_owned do), including transitive
 * packages. A checkout, receipt label or metadata witness is insufficient.
 * We independently hash its exact closure and fence package-directory additions.
 */
export async function captureCaseReaderSoftware(selected,verifySoftware){
 require(typeof verifySoftware==='function','case_reader_software_verifier_required');
 const verified=structuredClone(await verifySoftware(structuredClone(selected)));
 require(closed(verified,['software','provenance','files','packageRoots','links'])&&closed(verified.software,['python'])&&absolute(verified.software.python)&&verified.provenance&&typeof verified.provenance==='object'&&!Array.isArray(verified.provenance)&&Array.isArray(verified.files)&&verified.files.length>0&&verified.files.length<10000&&Array.isArray(verified.packageRoots)&&verified.packageRoots.length>0&&Array.isArray(verified.links),'case_reader_software_unverified');
 const expected=new Map();
 for(const file of verified.files){require(closed(file,['path','sha256'])&&absolute(file.path)&&digest(file.sha256)&&!expected.has(file.path),'case_reader_software_unverified');expected.set(file.path,file.sha256);}
 const python=await fs.realpath(verified.software.python);
 require(expected.has(python)&&expected.has(bridge),'case_reader_software_closure_incomplete');
 const links=[];
 for(const link of verified.links){require(closed(link,['path','real'])&&absolute(link.path)&&absolute(link.real)&&await fs.realpath(link.path)===link.real,'case_reader_software_unverified');links.push({...link});}
 require(verified.software.python===python||links.some(l=>l.path===verified.software.python&&l.real===python),'case_reader_software_closure_incomplete');
 const directories=new Set(),treeWitnesses=[];
 for(const root of verified.packageRoots){
  require(absolute(root));await safeParents(root);
  const walk=async directory=>{
   directories.add(directory);treeWitnesses.push(await metadataWitness(directory));
   for(const name of await fs.readdir(directory)){
    const file=path.join(directory,name),info=await fs.lstat(file);
    require(!info.isSymbolicLink(),'case_reader_software_unverified');
    if(info.isDirectory())await walk(file);
    else {require(info.isFile(),'case_reader_software_unverified');if(path.extname(file)==='.pyc')continue;require(!file.endsWith('.pth')&&!['sitecustomize.py','usercustomize.py'].includes(name)&&expected.has(file),'case_reader_software_closure_incomplete');}
   }
  };
  await walk(root);
 }
 const witnesses=[...treeWitnesses],files=[];
 for(const [file,expectedHash]of expected){const witness=await metadataWitness(file),observed=await fileDigest(file);require(observed.sha256===expectedHash,'case_reader_software_bytes_changed');files.push(observed);witnesses.push(witness);}
 for(const file of [...expected.keys(),...directories,...links.map(l=>l.path)])for(let directory=path.dirname(file);;directory=path.dirname(directory)){directories.add(directory);if(path.dirname(directory)===directory)break;}
 for(const directory of directories)if(!treeWitnesses.some(w=>w.path===directory))witnesses.push(await metadataWitness(directory,{directory:true}));
 for(const link of links)witnesses.push(await metadataWitness(link.path));
 const witness={files:[...new Map(witnesses.map(w=>[w.path,w])).values()].sort((a,b)=>a.path.localeCompare(b.path)),links:links.sort((a,b)=>a.path.localeCompare(b.path))};await checkWitness(witness);
 return {software:structuredClone(verified.software),provenance:structuredClone(verified.provenance),files:files.sort((a,b)=>a.path.localeCompare(b.path)),packageRoots:[...verified.packageRoots].sort(),witness};
}

/** Derive only from validated retained admission bytes; no pathname-derived alias. */
export function retainedCaseReaderMappings(retained){
 require(closed(retained,['admissions','requests','cases','pendingOperations','backupManifest'])&&Array.isArray(retained.admissions)&&retained.admissions.length>0&&Array.isArray(retained.requests)&&Array.isArray(retained.cases)&&Array.isArray(retained.pendingOperations)&&retained.backupManifest&&typeof retained.backupManifest==='object');
 require(new Set(retained.pendingOperations.map(p=>p.key)).size===retained.pendingOperations.length&&retained.pendingOperations.every(p=>closed(p,['key','revision','sha256','value'])&&typeof p.key==='string'&&p.key.startsWith('requests:')&&Number.isSafeInteger(p.revision)&&p.revision>0&&digest(p.sha256)&&p.value&&typeof p.value==='object'&&!Array.isArray(p.value)&&sha(stableJSON(p.value))===p.sha256),'case_reader_pending_inventory_invalid');
 const admissions=new Map(),aliases=new Set(),namespaces=[];
 for(const a of retained.admissions){
  require(closed(a,['namespace','subject','storeId','keyId','policyId','requestIriBase'])&&/^[a-f0-9]{20}$/.test(a.namespace)&&a.subject==='hub-matrix-'+a.namespace&&/^urn:zenith:hub:service-store:[a-f0-9]{64}$/.test(a.storeId)&&digest(a.keyId)&&['receiver-policy.json','policies/'+a.namespace+'.json'].includes(a.policyId)&&a.requestIriBase==='urn:zenith:hub:receiver:'+a.namespace+':requests:'&&!admissions.has(a.namespace));
  admissions.set(a.namespace,a);for(const alias of [a.storeId,a.storeId+':cases:',a.requestIriBase])aliases.add(alias);
  namespaces.push({namespaceId:a.namespace,requestPrefix:'matrix-'+a.namespace+'-',requestIriBase:a.requestIriBase,caseIriBase:a.storeId+':cases:'});
 }
 const assignments=[],requests=new Map(),seen=new Set();
 for(const r of retained.requests){
  const a=admissions.get(r.namespace);require(closed(r,['id','namespace','iri'])&&a&&r.id.startsWith('matrix-'+a.namespace+'-')&&id(r.id)&&r.iri===a.requestIriBase+r.id&&!requests.has(r.id),'case_reader_legacy_mapping_conflict');
  requests.set(r.id,r);assignments.push({kind:'ServiceRequest',id:r.id,iri:r.iri});
 }
 for(const c of retained.cases){
  const request=requests.get(c.requestId),a=admissions.get(c.namespace);require(closed(c,['id','requestId','namespace','iri'])&&a&&request?.namespace===c.namespace&&id(c.id)&&c.iri===a.storeId+':cases:'+c.id&&!seen.has(c.id),'case_reader_legacy_mapping_conflict');
  seen.add(c.id);assignments.push({kind:'Case',id:c.id,iri:c.iri});
 }
 require(new Set(assignments.map(a=>a.iri)).size===assignments.length,'case_reader_legacy_mapping_conflict');
 return {aliases:[...aliases].sort(),iriAssignments:assignments.sort((a,b)=>(a.kind+'\0'+a.id).localeCompare(b.kind+'\0'+b.id)),namespaces:namespaces.sort((a,b)=>a.namespaceId.localeCompare(b.namespaceId))};
}

function validateIdentityPlan(plan,file,mappings,freshInitialization=null){
 require(closed(plan,['schema','plan_id','database','source_sha256','backup','backup_sha256','metadata','aliases','iri_assignments','source_schema','inventory'])&&plan.schema==='owner.identity-plan.v1'&&uuid(plan.plan_id)&&absolute(plan.database)&&absolute(file)&&plan.backup===file+'.backup.sqlite'&&digest(plan.source_sha256)&&digest(plan.backup_sha256)&&plan.source_schema===3,'case_reader_identity_plan_invalid');
 const m=plan.metadata;
 require(closed(m,['schema','service','store_id','dataset_epoch','activation_id','created_at','iri_namespace'])&&m.schema==='owner.store-metadata.v1'&&m.service==='service-management'&&[m.store_id,m.dataset_epoch,m.activation_id].every(uuid)&&Number.isFinite(Date.parse(m.created_at))&&typeof m.iri_namespace==='string'&&/^\S+[:/]$/.test(m.iri_namespace),'case_reader_identity_plan_invalid');
 if(freshInitialization!==null){
  require(closed(freshInitialization,['reviewId','ownerPlanSha256','metadataSha256','databaseDevice','databaseInode'])&&['reviewId','ownerPlanSha256','metadataSha256'].every(k=>digest(freshInitialization[k]))&&/^\d+$/.test(freshInitialization.databaseDevice)&&/^\d+$/.test(freshInitialization.databaseInode)&&freshInitialization.metadataSha256===sha(stableJSON(plan.metadata))&&file===plan.database+'.initialize-plan.json'&&same(plan.aliases,[])&&same(plan.iri_assignments,[])&&mappings.iriAssignments.length===0,'case_reader_initialize_plan_changed');
 }else require(Array.isArray(plan.aliases)&&same([...plan.aliases].sort(),mappings.aliases)&&Array.isArray(plan.iri_assignments)&&same([...plan.iri_assignments].sort((a,b)=>(a.kind+'\0'+a.id).localeCompare(b.kind+'\0'+b.id)),mappings.iriAssignments),'case_reader_legacy_mapping_conflict');
 require(closed(plan.inventory,['counts','audit_high_watermark','pending_handoffs'])&&closed(plan.inventory.counts,['service_requests','cases','command_results','audit_events'])&&Object.values(plan.inventory.counts).every(v=>Number.isSafeInteger(v)&&v>=0)&&Number.isSafeInteger(plan.inventory.audit_high_watermark)&&plan.inventory.audit_high_watermark>=0&&Array.isArray(plan.inventory.pending_handoffs),'case_reader_identity_inventory_invalid');
 require(plan.inventory.counts.service_requests>=mappings.iriAssignments.filter(a=>a.kind==='ServiceRequest').length&&plan.inventory.counts.cases>=mappings.iriAssignments.filter(a=>a.kind==='Case').length&&new Set(plan.inventory.pending_handoffs.map(h=>h.event_id)).size===plan.inventory.pending_handoffs.length&&plan.inventory.pending_handoffs.every(h=>closed(h,['event_id','case_id','revision_id','state','version'])&&[h.event_id,h.case_id,h.revision_id].every(id)&&['pending','failed'].includes(h.state)&&Number.isSafeInteger(h.version)&&h.version>0),'case_reader_identity_inventory_invalid');
}

async function writeOnce(file,value){
 const prior=await existing(file);if(prior!==null){require(prior===value,'case_reader_setup_file_conflict');return;}
 const handle=await fs.open(file,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
 try{await handle.writeFile(value);await handle.sync();}finally{await handle.close();}
 const directory=await fs.open(path.dirname(file),constants.O_RDONLY);try{await directory.sync();}finally{await directory.close();}
}

export function createCaseReaderSetup({root,sources,verifySoftware,owner,clock=Date.now}={}){
 require(absolute(root)&&sources&&typeof sources.read==='function'&&typeof sources.register==='function'&&(!sources.app||sources.app.root===root));
 const directory=path.join(root,'case-readers');
 async function prepare(input){
  const {identityPlanFile,retained,software,source,reader=null,semanticRoot=null,native=null}=structuredClone(input);
  await safeParents(root,{privateLeaf:true});require(absolute(identityPlanFile));await safeParents(path.dirname(identityPlanFile),{privateLeaf:true});
  require(closed(source,['sourceKey','label','bindingRef'])&&id(source.bindingRef));
  const freshInitialization=native?.freshInitialization??null;
  const mappings=retainedCaseReaderMappings(retained),raw=await readPrivate(identityPlanFile,16*1024**2),plan=JSON.parse(raw);validateIdentityPlan(plan,identityPlanFile,mappings,freshInitialization);
  if(freshInitialization)require(freshInitialization.ownerPlanSha256===sha(raw),'case_reader_initialize_plan_changed');
  require((await fileDigest(plan.backup)).sha256===plan.backup_sha256,'case_reader_identity_backup_changed');const backupManifest=await verifyCaseReaderBackupFiles(retained.backupManifest,{allowMissingService:freshInitialization!==null,serviceDatabase:plan.database});
  if(reader!==null)require(closed(reader,['id','subject','authorityEpoch','expiresAt','namespaceIds','operations'])&&[reader.id,reader.subject,reader.authorityEpoch].every(id)&&(reader.expiresAt===null||Number.isFinite(reader.expiresAt)&&reader.expiresAt>clock())&&Array.isArray(reader.namespaceIds)&&reader.namespaceIds.length>0&&reader.namespaceIds.length<=64&&new Set(reader.namespaceIds).size===reader.namespaceIds.length&&reader.namespaceIds.every(ns=>mappings.namespaces.some(n=>n.namespaceId===ns))&&Array.isArray(reader.operations)&&reader.operations.includes('store.describe')&&reader.operations.includes('case.list')&&new Set(reader.operations).size===reader.operations.length&&reader.operations.every(op=>supportedOperations.includes(op))&&(!reader.operations.some(op=>guardedOperations.includes(op))||semanticRoot!==null&&native?.schemaVersion===5&&Array.isArray(native.operations)&&reader.operations.every(op=>native.operations.includes(op))),'case_reader_permission_invalid');
  const state=await sources.read(),captured=await captureCaseReaderSoftware(software,verifySoftware),m=plan.metadata;
  require(backupManifest.repositoryId===state.workspaceId&&Number.isSafeInteger(backupManifest.generation)&&backupManifest.generation<=state.generation,'case_reader_backup_source_mismatch');
  const base=validateCaseSource({schema:'zenith.hub-case-source.v1',...source,workspaceId:state.workspaceId,kind:'local_intake',store:{storeId:m.store_id,datasetEpoch:m.dataset_epoch},activationId:m.activation_id,adapter:'service-local-v2',readerRef:null,registeredAt:new Date(clock()).toISOString(),retired:false});
  const prior=state.sources.find(d=>d.value.sourceKey===base.sourceKey);
  require(!state.sources.some(d=>d.value.sourceKey!==base.sourceKey&&d.value.store.storeId===base.store.storeId),'case_reader_source_conflict');
  if(prior){base.registeredAt=prior.value.registeredAt;require(same(prior.value,base),'case_reader_source_conflict');}
  if(semanticRoot!==null){require(absolute(semanticRoot));await safeParents(semanticRoot,{privateLeaf:true});}
  const binding={schema:semanticRoot===null?'zenith.hub-case-adapter-binding.v1':'zenith.hub-case-adapter-binding.v2',id:base.bindingRef,sourceKey:base.sourceKey,workspaceId:base.workspaceId,store:{store_id:m.store_id,dataset_epoch:m.dataset_epoch},activationId:m.activation_id,database:plan.database,software:captured.software,softwareWitness:captured.witness,...(semanticRoot===null?{}:{semanticRoot})};
  const permission=reader===null?null:{schema:'zenith.hub-case-read-permission.v1',id:reader.id,subject:reader.subject,sourceKey:base.sourceKey,workspaceId:base.workspaceId,store:binding.store,activationId:m.activation_id,authorityEpoch:reader.authorityEpoch,bindingSha256:sha(bytes(binding)),allowRead:true,expiresAt:reader.expiresAt,namespaceIds:[...reader.namespaceIds],storeWide:false,operations:[...reader.operations]};
  const key=await existing(path.join(directory,'reader.key'));if(key!==null)require(/^[a-f0-9]{64}$/.test(key),'case_reader_setup_file_conflict');
  const body={schema:'zenith.hub-case-reader-setup-review.v1',root,preparedAt:new Date(clock()).toISOString(),workspaceId:state.workspaceId,generation:state.generation,sourceRevision:prior?.revision??0,source:base,reader:reader===null?null:structuredClone(reader),binding,permission,identity:{planFile:identityPlanFile,planSha256:sha(raw),plan:structuredClone(plan)},retained:structuredClone(retained),mappings,softwareSelection:structuredClone(software),software:captured,keySha256:key===null?null:sha(key),actions:['owner.identity.apply','owner.namespace.register','private.binding.create',...(reader===null?[]:['private.reader-key.create-or-reuse','private.read-permission.create']),'application.source.register',...(reader===null?[]:['application.source.reader.configure'])]};
  if(native!==null)body.native=structuredClone(native);
  return {...body,reviewId:sha(stableJSON(body))};
 }
 async function apply(review,{reviewId}={}){
  // Never retain caller-owned mutable objects across an asynchronous gate.
  // The exact snapshot below is both approved and used for every later write.
  review=structuredClone(review);
  require(closed(review,['schema','root','preparedAt','workspaceId','generation','sourceRevision','source','reader','binding','permission','identity','retained','mappings','softwareSelection','software','keySha256','actions','reviewId',...(Object.hasOwn(review??{},'native')?['native']:[])]),'case_reader_review_changed');
  require(review&&review.reviewId===reviewId,'case_reader_review_required');
  const {reviewId:seal,...body}=review;require(seal===sha(stableJSON(body))&&review.schema==='zenith.hub-case-reader-setup-review.v1'&&review.root===root,'case_reader_review_changed');
  if(review.native)require(closed(review.native,['schema','schemaVersion','backupAssociation','operations',...(Object.hasOwn(review.native,'freshInitialization')?['freshInitialization']:[])])&&review.native.schema==='zenith.hub-case-reader-native-review.v1'&&[3,4,5].includes(review.native.schemaVersion)&&Array.isArray(review.native.operations)&&review.native.operations.every(op=>supportedOperations.includes(op))&&closed(review.native.backupAssociation,['repositoryId','generation','sourceDocumentsSha256'])&&review.native.backupAssociation.repositoryId===review.workspaceId&&Number.isSafeInteger(review.native.backupAssociation.generation)&&digest(review.native.backupAssociation.sourceDocumentsSha256),'case_reader_review_changed');
  const mappings=retainedCaseReaderMappings(review.retained);require(same(mappings,review.mappings),'case_reader_review_changed');
  const freshInitialization=review.native?.freshInitialization??null;
  require(closed(review.identity,['planFile','planSha256','plan'])&&digest(review.identity.planSha256),'case_reader_review_changed');validateIdentityPlan(review.identity.plan,review.identity.planFile,mappings,freshInitialization);if(freshInitialization)require(freshInitialization.ownerPlanSha256===review.identity.planSha256,'case_reader_initialize_plan_changed');validateCaseSource(review.source);
  require(Number.isSafeInteger(review.generation)&&review.generation>=0&&Number.isSafeInteger(review.sourceRevision)&&review.sourceRevision>=0&&review.source.readerRef===null&&review.source.workspaceId===review.workspaceId,'case_reader_review_changed');
  require(closed(review.software,['software','provenance','files','packageRoots','witness'])&&closed(review.software.software,['python'])&&absolute(review.software.software.python)&&closed(review.software.witness,['files','links'])&&Array.isArray(review.software.witness.files)&&Array.isArray(review.software.witness.links)&&(review.keySha256===null||digest(review.keySha256))&&same(review.actions,['owner.identity.apply','owner.namespace.register','private.binding.create',...(review.reader===null?[]:['private.reader-key.create-or-reuse','private.read-permission.create']),'application.source.register',...(review.reader===null?[]:['application.source.reader.configure'])]),'case_reader_review_changed');
  const binding=review.binding,m=review.identity.plan.metadata;
  require(closed(binding,['schema','id','sourceKey','workspaceId','store','activationId','database','software','softwareWitness',...(binding?.schema==='zenith.hub-case-adapter-binding.v2'?['semanticRoot']:[])])&&['zenith.hub-case-adapter-binding.v1','zenith.hub-case-adapter-binding.v2'].includes(binding.schema)&&binding.id===review.source.bindingRef&&binding.sourceKey===review.source.sourceKey&&binding.workspaceId===review.workspaceId&&same(binding.store,{store_id:m.store_id,dataset_epoch:m.dataset_epoch})&&binding.activationId===m.activation_id&&binding.database===review.identity.plan.database&&same(binding.software,review.software.software)&&same(binding.softwareWitness,review.software.witness)&&(binding.schema!=='zenith.hub-case-adapter-binding.v2'||absolute(binding.semanticRoot)),'case_reader_review_changed');
  if(review.reader===null)require(review.permission===null,'case_reader_review_changed');
  else {const r=review.reader;require(closed(r,['id','subject','authorityEpoch','expiresAt','namespaceIds','operations'])&&[r.id,r.subject,r.authorityEpoch].every(id)&&(r.expiresAt===null||Number.isFinite(r.expiresAt))&&Array.isArray(r.namespaceIds)&&r.namespaceIds.length>0&&r.namespaceIds.length<=64&&new Set(r.namespaceIds).size===r.namespaceIds.length&&r.namespaceIds.every(ns=>mappings.namespaces.some(n=>n.namespaceId===ns))&&Array.isArray(r.operations)&&new Set(r.operations).size===r.operations.length&&r.operations.includes('store.describe')&&r.operations.includes('case.list')&&r.operations.every(op=>supportedOperations.includes(op))&&(!r.operations.some(op=>guardedOperations.includes(op))||binding.schema==='zenith.hub-case-adapter-binding.v2'&&review.native?.schemaVersion===5&&r.operations.every(op=>review.native.operations.includes(op))),'case_reader_review_changed');require(same(review.permission,{schema:'zenith.hub-case-read-permission.v1',id:r.id,subject:r.subject,sourceKey:review.source.sourceKey,workspaceId:review.workspaceId,store:binding.store,activationId:m.activation_id,authorityEpoch:r.authorityEpoch,bindingSha256:sha(bytes(binding)),allowRead:true,expiresAt:r.expiresAt,namespaceIds:r.namespaceIds,storeWide:false,operations:r.operations}),'case_reader_review_changed');}
  require(review.reader===null||review.reader.expiresAt===null||review.reader.expiresAt>clock(),'case_reader_permission_expired');
  require(owner&&['applyIdentity','registerNamespace','readIdentity'].every(k=>typeof owner[k]==='function'),'case_reader_owner_setup_required');
  await safeParents(root,{privateLeaf:true});
  const state=await sources.read(),target={...review.source,readerRef:review.reader?.id??null},current=state.sources.find(d=>d.value.sourceKey===target.sourceKey);
  const completed=current&&same(current.value,target);
  require(state.workspaceId===review.workspaceId&&(completed||state.generation===review.generation),'case_reader_source_changed');
  require(sha(await readPrivate(review.identity.planFile,16*1024**2))===review.identity.planSha256&&(await fileDigest(review.identity.plan.backup)).sha256===review.identity.plan.backup_sha256,'case_reader_identity_plan_changed');const manifest=await verifyCaseReaderBackupFiles(review.retained.backupManifest,{allowMissingService:freshInitialization!==null,serviceDatabase:review.identity.plan.database});require(manifest.repositoryId===review.workspaceId&&Number.isSafeInteger(manifest.generation)&&manifest.generation<=review.generation,'case_reader_backup_source_mismatch');
  const software=await captureCaseReaderSoftware(review.softwareSelection,verifySoftware);require(same(software,review.software),'case_reader_software_changed');
  await privateDirectory(directory);await privateDirectory(path.join(directory,'setups'));
  let lock;try{lock=await fs.open(path.join(directory,'setup.lock'),'wx',0o600);}catch(error){if(error.code==='EEXIST')fail('case_reader_setup_busy');throw error;}
  try{
   const journalFile=path.join(directory,'setups',seal+'.json'),rawJournal=await existing(journalFile);
   let journal=rawJournal===null?null:JSON.parse(rawJournal);
   if(journal)require(closed(journal,['schema','reviewId','key'])&&journal.schema==='zenith.hub-case-reader-setup-intent.v1'&&journal.reviewId===seal&&(journal.key===null||/^[a-f0-9]{64}$/.test(journal.key)),'case_reader_setup_file_conflict');
   const key=await existing(path.join(directory,'reader.key'));
   require(key===null?review.keySha256===null:(journal?.key===key||sha(key)===review.keySha256),'case_reader_setup_key_changed');
   // Recheck CAS under our cross-process setup lock before invoking any owner write.
   const fresh=await sources.read(),old=fresh.sources.find(d=>d.value.sourceKey===target.sourceKey),done=old&&same(old.value,target);
   require(fresh.workspaceId===review.workspaceId&&(done||fresh.generation===review.generation),'case_reader_source_changed');
   // Existing immutable names are checked before any owner activation or grant.
   const artifacts=[['bindings/'+target.bindingRef+'.json',bytes(review.binding)],['provenance/'+seal+'.json',bytes({schema:'zenith.hub-case-reader-provenance.v1',reviewId:seal,bindingRef:target.bindingRef,identityPlanSha256:review.identity.planSha256,legacyMappings:review.mappings,retained:review.retained,software:review.software})],...(review.reader?[['readers/'+review.reader.id+'.json',bytes(review.permission)]]:[])];
   for(const [relative,wanted]of artifacts){const value=await existing(path.join(directory,relative));require(value===null||value===wanted,'case_reader_setup_file_conflict');}
   if(!journal){journal={schema:'zenith.hub-case-reader-setup-intent.v1',reviewId:seal,key:review.reader?(key??randomBytes(32).toString('hex')):null};await writeOnce(journalFile,bytes(journal));}
   await owner.applyIdentity({planFile:review.identity.planFile,sha256:review.identity.planSha256});
   for(const namespace of review.mappings.namespaces)await owner.registerNamespace({database:review.identity.plan.database,metadata:structuredClone(review.identity.plan.metadata),...structuredClone(namespace)});
   require(same(await owner.readIdentity({database:review.identity.plan.database}),review.identity.plan.metadata),'case_reader_store_identity_changed');
   await checkWitness(review.software.witness);
   for(const name of ['bindings','provenance',...(review.reader?['readers']:[])])await privateDirectory(path.join(directory,name));
   for(const [relative,wanted]of artifacts)await writeOnce(path.join(directory,relative),wanted);
   if(review.reader)await writeOnce(path.join(directory,'reader.key'),journal.key);
   if(!done){
    const guard=read=>{require(read.state.repositoryId===review.workspaceId&&read.state.generation===review.generation,'case_reader_source_changed');};
    if(review.sourceRevision===0)await sources.register(target,{guard});
    else {require(typeof sources.configure==='function');await sources.configure(target.sourceKey,{expectedRevision:review.sourceRevision,readerRef:target.readerRef,guard});}
   }
   return {schema:'zenith.hub-case-reader-setup-result.v1',reviewId:seal,sourceKey:target.sourceKey,store:structuredClone(target.store),readerRef:target.readerRef,state:review.reader?'reader-configured':'source-registered'};
  }finally{await lock.close();await fs.unlink(path.join(directory,'setup.lock'));}
 }
 return {prepare,apply};
}
