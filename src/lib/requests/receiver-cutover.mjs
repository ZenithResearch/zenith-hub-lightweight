/** Reviewed software/owner handover. No implicit migration, resume or Matrix operation. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {atomic} from '../setup/state.mjs';
import {ApplicationCompiler} from '../application/compiler.mjs';
import {decodeSetup} from '../application/model.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {checkWitness} from '../objects/file-witness.mjs';
import {captureCaseReaderSoftware} from '../cases/reader-setup.mjs';
import {createCaseReaderNativePorts} from '../cases/reader-native.mjs';
import {receiverKey} from './operations.mjs';
import {withIntakeLock} from './operation-lock.mjs';
import {createServiceReceiver} from './service.mjs';
import {OWNER_BINDING,OWNER_SOFTWARE} from './owner-binding.mjs';
import {backupCutover,verifyCutoverBackup,requestsInventory,ownerInventory,saveNew,bytes,safeDirectory} from './cutover-backup.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
const need=(v,code='intake_cutover_invalid')=>{if(!v)fail(code);};
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.split(' ').sort().join(',');
const source=read=>({repositoryId:read.state.repositoryId,requestsSha256:sha(stableJSON(requestsInventory(read)))});
const receivers=read=>read.state.documents.filter(d=>d.key.startsWith('requests:receiver-v2:'));
export function requireReceiverCutoverQuiescence(read){
 const all=receivers(read);need(all.length>0,'intake_cutover_receivers_missing');
 need(all.every(d=>d.value.policyVersion===2&&d.value.enabled===false)&&!read.state.documents.some(d=>d.key==='requests:receiver'&&d.value.enabled),'intake_cutover_pause_required');
 const operations=read.state.documents.filter(d=>d.key.startsWith('requests:operation:')).map(d=>d.value),resolved=new Set(operations.filter(v=>v.state==='complete'&&v.recoveryOperationId).map(v=>v.recoveryOperationId)),noEffects=new Set(['matrix_permission_denied','matrix_session_expired','matrix_account_changed','matrix_review_changed','matrix_review_expired','matrix_review_implementation_changed','matrix_sign_in_required','matrix_connection_disabled']);
 for(const d of read.state.documents){const v=d.value;
  if(d.key.startsWith('requests:source:')||d.key.startsWith('requests:record:'))need(v.state!=='pending','intake_cutover_pending_reconciliation_required');
  if(d.key.startsWith('requests:case-operation:'))need(v.state==='complete'||v.state==='prepared'&&!v.receipts.length,'intake_cutover_pending_reconciliation_required');
  if(d.key.startsWith('requests:operation:'))need(v.state==='complete'||resolved.has(v.id)||v.state==='failed'&&(v.kind==='enable'||v.kind==='migration'||v.kind==='room'&&noEffects.has(v.error)),'intake_cutover_pending_reconciliation_required');
 }
 const setup=decodeSetup(read);for(const op of Object.values(setup.operations||{}))need(!op||typeof op!=='object'||['complete','failed','cancelled'].includes(op.state),'intake_cutover_hub_operation_pending');
 return all;
}
export function validateReceiverCutoverPlan(plan,root){
 const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v),digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
 need(closed(plan,'schema id root definitionSetId afterRequestsSha256 preparedAt source keySha256 ownerInventory metadata semanticRoot identityPlan selection software adapter driverSha256 backup targets actions excluded registry ownerRegistryBeforeSha256 reviewId')&&plan.schema==='zenith.hub-receiver-cutover-plan.v1'&&plan.root===root&&uuid(plan.id),'intake_cutover_review_changed');
 const {reviewId,...body}=plan;need(digest(reviewId)&&sha(stableJSON(body))===reviewId,'intake_cutover_review_changed');
 need(closed(plan.source,'repositoryId requestsSha256')&&digest(plan.source.requestsSha256)&&digest(plan.afterRequestsSha256)&&digest(plan.keySha256)&&digest(plan.driverSha256)&&Array.isArray(plan.targets)&&plan.targets.length>0&&plan.targets.length<=64,'intake_cutover_review_changed');
 need(closed(plan.backup,'path sha256')&&plan.backup.path===path.join(root,'request-intake/software-cutovers',plan.id,'manifest.json')&&digest(plan.backup.sha256),'intake_cutover_review_changed');
 need(closed(plan.metadata,'schema service store_id dataset_epoch activation_id created_at iri_namespace')&&plan.metadata.schema==='owner.store-metadata.v1'&&plan.metadata.service==='service-management'&&['store_id','dataset_epoch','activation_id'].every(k=>uuid(plan.metadata[k])),'intake_cutover_review_changed');
 need(plan.semanticRoot===null||typeof plan.semanticRoot==='string'&&path.isAbsolute(plan.semanticRoot)&&path.normalize(plan.semanticRoot)===plan.semanticRoot,'intake_cutover_review_changed');
 need(closed(plan.registry,'schema cutoverId metadata semanticRoot softwareSelection software storeAlias retainedAliases adapter')&&plan.registry.schema==='zenith.hub-receiver-owner-registry.v1'&&plan.registry.cutoverId===plan.id&&same(plan.registry.metadata,plan.metadata)&&same(plan.registry.semanticRoot,plan.semanticRoot)&&same(plan.registry.softwareSelection,plan.selection)&&same(plan.registry.adapter,plan.adapter)&&same(plan.registry.software,{root:plan.selection.root,python:plan.software.software.python})&&Array.isArray(plan.registry.retainedAliases)&&same(plan.registry.retainedAliases,[...new Set(plan.registry.retainedAliases)].sort())&&plan.registry.storeAlias===plan.registry.retainedAliases[0]&&(plan.ownerRegistryBeforeSha256===null||digest(plan.ownerRegistryBeforeSha256)),'intake_cutover_review_changed');
 const seen=new Set(),bindingIds=new Set();for(const t of plan.targets){
  need(closed(t,'key revision before after binding')&&t.before?.enabled===false&&t.before?.policyVersion===2&&t.key===receiverKey(t.before.inboxId)&&!seen.has(t.key)&&Number.isSafeInteger(t.revision)&&t.revision>0&&uuid(t.after?.activationId)&&t.after.activationId!==t.before.activationId,'intake_cutover_review_changed');seen.add(t.key);
  const b=t.binding;need(closed(b,'schema id receiverId admission database metadata semanticRoot softwareSelection adapter')&&b.schema===OWNER_BINDING&&uuid(b.id)&&!bindingIds.has(b.id)&&b.receiverId===t.before.id&&b.database===path.join(root,'request-intake/service.sqlite')&&same(b.metadata,plan.metadata)&&same(b.admission,t.before.admission)&&same(b.softwareSelection,plan.selection)&&same(b.semanticRoot,plan.semanticRoot)&&same(b.adapter,plan.adapter),'intake_cutover_review_changed');
  bindingIds.add(b.id);
  const software={schema:OWNER_SOFTWARE,root:plan.selection.root,python:plan.software.software.python,selection:plan.selection,ownerBinding:{id:b.id,sha256:sha(stableJSON(b)+'\n')}};
  need(same(t.after,{...t.before,enabled:false,activationId:t.after.activationId,software}),'intake_cutover_review_changed');
 }
 return plan;
}
async function pausedPolicy(root,config,service){
 if(config.software?.schema===OWNER_SOFTWARE)return service.verifyPolicy(config);
 const raw=await bytes(path.join(root,'request-intake',config.admission.policyId)),value=JSON.parse(raw);
 const expected={schema:'zenith.hub-local-receiver-policy.v2',receiverId:config.id,binding:config.binding,activationId:config.activationId,admission:config.admission,allowCreate:false,allowRead:true};
 need(config.enabled===false&&same(value,expected)&&sha(await bytes(path.join(root,'request-intake/receiver.key')))===config.admission.keyId,'intake_cutover_policy_changed');
}
function retainedAliases(read){return [...new Set(read.state.documents.flatMap(d=>d.key.startsWith('requests:receiver-v2:')||d.key.startsWith('requests:source:')||d.key==='requests:legacy-migration'?[d.value.admission?.storeId]:[]).filter(Boolean))].sort();}
async function adapterHashes(){const list=[['profiles/request-intake/bridge.py','bridgeSha256'],['profiles/request-intake/owner_binding.py','bindingModuleSha256'],['profiles/request-intake/software.py','softwareModuleSha256']];return Object.fromEntries(await Promise.all(list.map(async([f,k])=>[k,sha(await bytes(path.resolve(f),{privateFile:false}))])));}
async function driver(){const files=['src/lib/requests/receiver-cutover.mjs','src/lib/requests/cutover-backup.mjs','src/lib/requests/owner-binding.mjs','src/lib/requests/service.mjs','src/lib/requests/operations.mjs','profiles/request-intake/receiver-lock.py','profiles/request-intake/software.py','profiles/request-intake/bridge.py','profiles/request-intake/owner_binding.py'];return sha(stableJSON(await Promise.all(files.map(async f=>[f,sha(await bytes(path.resolve(f),{privateFile:false}))]))));}
export function createReceiverCutover({root,app,ports=createCaseReaderNativePorts(),service=createServiceReceiver({root}),env=process.env,clock=Date.now,fault=()=>{}}={}){
 need(app?.root===root&&path.isAbsolute(root));const database=path.join(root,'request-intake/service.sqlite');
 const pendingFile=path.join(root,'request-intake/receiver-cutover-pending.json'),registryFile=path.join(root,'request-intake/owner-registry.json');
 async function registryChecksum(){try{return sha(await bytes(registryFile));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 async function pending(){try{const v=JSON.parse(await bytes(pendingFile));need(closed(v,'schema reviewId planId')&&v.schema==='zenith.hub-receiver-cutover-pending.v1'&&/^[a-f0-9]{64}$/.test(v.reviewId)&&/^[a-f0-9-]{36}$/.test(v.planId),'intake_cutover_recovery_required');return v;}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 async function finish(plan,result,journalPath){await atomic(journalPath,{schema:'zenith.hub-receiver-cutover-journal.v1',reviewId:plan.reviewId,state:'complete',result});const marker=await pending();if(marker){need(marker.reviewId===plan.reviewId,'intake_cutover_recovery_required');await fs.unlink(pendingFile);}return result;}
 const lock=fn=>withIntakeLock({root,env,allowCutoverRecovery:true},async signal=>{const check=()=>need(!signal.aborted,'intake_lock_lost');check();return fn(check);});
 async function validateCurrent(plan,{completed=false}={}){
  need(plan.root===root&&plan.definitionSetId===app.repository.definitionSetId&&plan.driverSha256===await driver(),'intake_cutover_review_changed');
  const saved=await verifyCutoverBackup(plan.backup);
  for(const f of saved.files.filter(f=>f.path.startsWith('software/'))){need(sha(await bytes(f.source,{privateFile:false}))===f.sha256,'intake_cutover_software_changed');}
  need(same(await adapterHashes(),plan.adapter),'intake_cutover_review_changed');
  const capture=await captureCaseReaderSoftware(plan.selection,ports.verifySoftware);need(same(capture,plan.software),'intake_cutover_software_changed');await checkWitness(capture.witness);
  const inventory=await ownerInventory(database);need(inventory.businessSha256===plan.ownerInventory.businessSha256&&!inventory.pendingHandoffs.length,'intake_cutover_owner_changed');
  const observed=await ports.ownerCall(plan.selection,'identity-read',{database,semanticRoot:plan.semanticRoot});need([4,5].includes(observed.schemaVersion)&&same(observed.metadata,plan.metadata)&&observed.semanticRoot===plan.semanticRoot,'intake_cutover_owner_changed');
  if(plan.identityPlan){const raw=await bytes(plan.identityPlan.path);need(sha(raw)===plan.identityPlan.sha256&&same(JSON.parse(raw).metadata,plan.metadata),'intake_cutover_identity_plan_changed');}
  const read=await app.repository.applicationState();requireReceiverCutoverQuiescence(read);
  need(same(retainedAliases(read),plan.registry.retainedAliases),'intake_cutover_source_changed');
  const registrySha=await registryChecksum(),expectedRegistrySha=sha(JSON.stringify(plan.registry,null,2)+'\n'),marker=await pending();
  need(registrySha===expectedRegistrySha&&(completed||marker?.reviewId===plan.reviewId)||!completed&&registrySha===plan.ownerRegistryBeforeSha256,'intake_cutover_owner_registry_changed');
  need(read.state.repositoryId===plan.source.repositoryId&&same(receivers(read).map(d=>d.key).sort(),plan.targets.map(t=>t.key).sort()),'intake_cutover_source_changed');
  if(completed){need(source(read).requestsSha256===plan.afterRequestsSha256,'intake_cutover_source_changed');for(const target of plan.targets)need(same(read.state.documents.find(d=>d.key===target.key)?.value,target.after),'intake_cutover_source_changed');}
  else need(source(read).repositoryId===plan.source.repositoryId&&source(read).requestsSha256===plan.source.requestsSha256,'intake_cutover_source_changed');
  const key=await bytes(path.join(root,'request-intake/receiver.key'));need(sha(key)===plan.keySha256,'intake_cutover_key_changed');
  return read;
 }
 return {
  async prepare(input){input=structuredClone(input);return lock(async check=>{
   need(await pending()===null,'intake_cutover_recovery_required');
   need(closed(input,'selection metadata semanticRoot identityPlan')&&input.selection?.kind==='case_reader');await safeDirectory(root);
   const read=await app.repository.applicationState(),active=requireReceiverCutoverQuiescence(read);for(const r of active){await pausedPolicy(root,r.value,service);await service.inspectSoftware(r.value.software);}
   const capture=await captureCaseReaderSoftware(input.selection,ports.verifySoftware);await checkWitness(capture.witness);
   const inventory=await ownerInventory(database);need(!inventory.pendingHandoffs.length,'intake_cutover_pending_reconciliation_required');
   const observed=await ports.ownerCall(input.selection,'identity-read',{database,semanticRoot:inventory.schemaVersion===5?input.semanticRoot:null});
   if(observed.metadata===null){need(input.identityPlan&&input.semanticRoot===null,'intake_cutover_identity_required');const raw=await bytes(input.identityPlan.path);need(sha(raw)===input.identityPlan.sha256&&same(JSON.parse(raw).metadata,input.metadata)&&JSON.parse(raw).database===database,'intake_cutover_identity_plan_changed');}
   else need(same(observed.metadata,input.metadata)&&observed.semanticRoot===input.semanticRoot,'intake_cutover_owner_changed');
   need(input.metadata&&input.metadata.service==='service-management'&&typeof input.metadata.activation_id==='string','intake_cutover_identity_required');
   const directory=path.join(root,'request-intake/software-cutovers');await fs.mkdir(directory,{recursive:true,mode:0o700});await safeDirectory(directory);const id=randomUUID(),destination=path.join(directory,id);await fs.mkdir(destination,{mode:0o700});
   const backup=await backupCutover({app,root,destination,read,receivers:active,newSelection:input.selection,semanticRoot:input.semanticRoot,identityPlan:input.identityPlan});check();
   const adapter=await adapterHashes(),targets=[];
   for(const row of active){
    const binding={schema:OWNER_BINDING,id:randomUUID(),receiverId:row.value.id,admission:structuredClone(row.value.admission),database,metadata:structuredClone(input.metadata),semanticRoot:input.semanticRoot,softwareSelection:structuredClone(input.selection),adapter};
    const software={schema:OWNER_SOFTWARE,root:input.selection.root,python:capture.software.python,selection:structuredClone(input.selection),ownerBinding:{id:binding.id,sha256:sha(stableJSON(binding)+'\n')}};
    targets.push({key:row.key,revision:row.revision,before:row.value,after:{...row.value,enabled:false,activationId:randomUUID(),software},binding});
   }
   const afterRequestsSha256=sha(stableJSON(requestsInventory(read).map(d=>{const target=targets.find(t=>t.key===d.key);return target?{...d,revision:d.revision+1,value:target.after}:d;})));
   const aliases=retainedAliases(read),registry={schema:'zenith.hub-receiver-owner-registry.v1',cutoverId:id,metadata:input.metadata,semanticRoot:input.semanticRoot,softwareSelection:input.selection,software:{root:input.selection.root,python:capture.software.python},storeAlias:aliases[0],retainedAliases:aliases,adapter},ownerRegistryBeforeSha256=await registryChecksum();
   const body={schema:'zenith.hub-receiver-cutover-plan.v1',id,root,definitionSetId:app.repository.definitionSetId,afterRequestsSha256,preparedAt:new Date(clock()).toISOString(),source:source(read),keySha256:sha(await bytes(path.join(root,'request-intake/receiver.key'))),ownerInventory:inventory,metadata:input.metadata,semanticRoot:input.semanticRoot,identityPlan:input.identityPlan,selection:input.selection,software:capture,adapter,driverSha256:await driver(),backup,targets,registry,ownerRegistryBeforeSha256,actions:['publish-reviewed-owner-software-registry','verify-paused-receivers-and-pending-operations','verify-installed-wheel-closure','verify-current-owner-metadata','register-preserved-namespace-policy','create-private-owner-bindings','replace-paused-receiver-activation-and-software','write-paused-local-policy'],excluded:['identity migration','intake resume','Matrix changes or sends','Case acceptance, execution, closure','Wallet/Devgraph operations']};
   const plan=validateReceiverCutoverPlan({...body,reviewId:sha(stableJSON(body))},root);
   need(same(source(await app.repository.applicationState()),body.source)&&(await ownerInventory(database)).businessSha256===inventory.businessSha256,'intake_cutover_source_changed');
   await saveNew(path.join(destination,'plan.json'),plan);return plan;
  });},
  async apply(plan,{reviewId}={}){plan=structuredClone(plan);return lock(async check=>{
   validateReceiverCutoverPlan(plan,root);
   need(plan?.reviewId===reviewId&&plan.schema==='zenith.hub-receiver-cutover-plan.v1','intake_cutover_review_required');const {reviewId:seal,...body}=plan;need(sha(stableJSON(body))===seal,'intake_cutover_review_changed');
   const marker=await pending();if(marker)need(marker.reviewId===reviewId&&marker.planId===plan.id,'intake_cutover_recovery_required');
   const journalPath=path.join(root,'request-intake/software-cutovers',plan.id,'journal.json');let journal;try{journal=JSON.parse(await bytes(journalPath));}catch(e){if(e.code!=='ENOENT')throw e;}
   if(journal)need((closed(journal,'schema reviewId state')||closed(journal,'schema reviewId state result'))&&journal.schema==='zenith.hub-receiver-cutover-journal.v1'&&['prepared','complete'].includes(journal.state)&&journal.reviewId===reviewId,'intake_cutover_recovery_required');
   const current=await app.repository.applicationState(),committed=plan.targets.every(t=>same(current.state.documents.find(d=>d.key===t.key)?.value,t.after));
   await validateCurrent(plan,{completed:committed});check();
   if(committed){for(const t of plan.targets)await service.verifyPolicy(t.after);return finish(plan,{schema:'zenith.hub-receiver-cutover-result.v1',reviewId,state:'complete',receiverIds:plan.targets.map(t=>t.before.id),enabled:false},journalPath);}
   for(const t of plan.targets)try{await pausedPolicy(root,t.before,service);}catch(e){if(!journal)throw e;await service.verifyPolicy(t.after);}
   if(!marker)await saveNew(pendingFile,{schema:'zenith.hub-receiver-cutover-pending.v1',reviewId,planId:plan.id});
   if(!journal)await saveNew(journalPath,{schema:'zenith.hub-receiver-cutover-journal.v1',reviewId,state:'prepared'});fault('after-journal');check();
   const bindings=path.join(root,'request-intake/owner-bindings');await fs.mkdir(bindings,{mode:0o700,recursive:true});await safeDirectory(bindings);
   for(const t of plan.targets){
    const file=path.join(bindings,t.binding.id+'.json');try{await saveNew(file,t.binding);}catch(e){if(e.code!=='EEXIST')throw e;need((await bytes(file)).toString()===stableJSON(t.binding)+'\n','intake_cutover_binding_changed');}
    await ports.ownerCall(plan.selection,'namespace-register',{database,metadata:plan.metadata,namespaceId:t.before.id,requestPrefix:'matrix-'+t.before.id+'-',requestIriBase:t.before.admission.requestIriBase,caseIriBase:t.before.admission.storeId+':cases:'});check();
   }
   fault('after-bindings');await atomic(registryFile,plan.registry);fault('after-registry');
   // Policy is paused before the app CAS. Any crash is unavailable until exact
   // reviewed recovery; no cleanup restores an old writer permission.
   for(const t of plan.targets)await service.policy(t.after);fault('after-policies');check();
   await app.serialize(async()=>{
    const read=await validateCurrent(plan),compiler=new ApplicationCompiler(app.repository,read);check();
    for(const t of plan.targets){const old=read.state.documents.find(d=>d.key===t.key);need(old?.revision===t.revision&&same(old.value,t.before),'intake_cutover_source_changed');compiler.document(t.key,'application',t.after);}
    await app.repository.commitBatch(await compiler.finish());
   });fault('after-commit');
   await validateCurrent(plan,{completed:true});
   return finish(plan,{schema:'zenith.hub-receiver-cutover-result.v1',reviewId,state:'complete',receiverIds:plan.targets.map(t=>t.before.id),enabled:false},journalPath);
  });},
 };
}
