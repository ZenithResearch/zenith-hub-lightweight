import {createInstallationReadCache} from './installation-read-cache.mjs';
import {entryTargetKey} from '../setup/entry-target.mjs';
import {timeEntry,traceEntry} from './entry-timing.mjs';
import {checkWitness,metadataWitness} from '../objects/file-witness.mjs';
/** Software inventory/inspection facades. A configured guide or reachable API is not installation evidence. */
import path from 'node:path';
import fs from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {readPrivate} from '../setup/state.mjs';
import {hermesInstallations} from '../setup/hermes-installations.mjs';
import {softwareFromHermesReceipt} from '../setup/hermes-receipt.mjs';
import {verifyHermesCopy,inspectionRelease,inspectedReceipt} from './native-inspection.mjs';
import {ApplicationCompiler,identity,softwareId,unknown,timestamp} from './compiler.mjs';
import {compileSetup,decodeSetup} from './model.mjs';
import {presenceFromProof} from '../objects/inspections.mjs';
import {sha256,closed,reject} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
const validEntryInput=({instanceId,inspectionHandle})=>{
 if(instanceId!==undefined&&(typeof instanceId!=='string'||! /^[a-z][a-z0-9-]{0,47}$/.test(instanceId)))reject('invalid_instance_id',400);
 if(inspectionHandle!==undefined&&(typeof inspectionHandle!=='string'||! /^[A-Za-z0-9_-]{43}$/.test(inspectionHandle)))reject('invalid_inspection_handle',400);
};
export class ApplicationInventory {
 constructor(app,{env=process.env,release,candidateProvider,verifier=verifyHermesCopy}={}){this.app=app;this.env=env;this.release=release;this.candidateProvider=candidateProvider;this.verifier=verifier;this.bootId=randomUUID();this.candidates=new Map();this.handles=new Map();this.navigationCache=createInstallationReadCache({verify:(...args)=>this.verifier(...args),clock:()=>this.app.clock()});this.navigationTickets=new Map();this.navigationPreparing=new Map();}
 async configure(){if(this.configured)return;this.release ||= await inspectionRelease();const status=await this.app.status();this.hostRef=status.hostRef;
  this.app.repository.configureInspection({inspectionHostRef:this.hostRef,inspectionAdapterDigest:this.release.digest,bootId:this.bootId,inspectSoftware:async({candidateHandle})=>{
   const item=this.candidates.get(candidateHandle);if(!item)return {state:'unknown',scope:{key:'configured',complete:false},fingerprint:{kind:'unavailable',reason:'candidate_handle_unknown'},reasons:['candidate_handle_unknown']};
   let facts;if(item.reuseWitness&&item.facts.witness){try{await timeEntry('filesystem.authorityWitness',()=>checkWitness(item.facts.witness));facts=item.facts;}catch{return {state:'unknown',scope:item.facts.scope,fingerprint:{kind:'unavailable',reason:'inspection_files_changed'},reasons:['inspection_files_changed']};}}else facts=item.software?await timeEntry('scan.authorityOrFinal',()=>this.verifier(item.software,{release:this.release})):item.facts;
   if(facts.state!=='present')return facts;
   if(item.facts.fingerprint.sha256!==facts.fingerprint.sha256)return {state:'unknown',scope:facts.scope,fingerprint:{kind:'unavailable',reason:'inspection_files_changed'},reasons:['inspection_files_changed']};
   return {...facts,...(item.sourceVersion?{sourceVersion:item.sourceVersion}:{})};
  }});this.configured=true;
 }
 async candidatesFor(setup,{instanceId}={}){if(this.candidateProvider)return (await this.candidateProvider(setup)).filter(c=>!instanceId||c.instanceId===instanceId);
  const result=[];
  for(const i of setup.instances.filter(i=>(!instanceId||i.instanceId===instanceId)&&i.componentId==='hermes'&&i.mode==='install'&&/^[a-z][a-z0-9-]{0,47}$/.test(i.instanceId))){try{const root=path.join(this.app.root,'instances',i.instanceId);if(i.root!==root)continue;const receipt=JSON.parse(await readPrivate(path.join(root,'receipt.json')));if(receipt.componentId!=='hermes'||receipt.instanceId!==i.instanceId)continue;const software=await softwareFromHermesReceipt(root,receipt);result.push({id:sha256(software.source),instanceId:i.instanceId,software});}catch{}}
  if(instanceId)return result;
  try{const rows=await hermesInstallations({env:this.env,setupRoot:this.app.root}).discover({fresh:true});for(const r of rows)if(r.software&&!result.some(c=>c.software.source===r.software.source))result.push({id:r.id,software:r.software});}catch{}
  return result.slice(0,32);
 }
 async read(){const read=await this.app.repository.applicationState({scope:'application'}),now=this.app.clock();const effectivePresence={};for(const i of read.snapshot.installations){const evidence=read.snapshot.inspectionRecords.find(r=>r.proof.id===i.presence.inspectionId)?.proof;effectivePresence[i.id]=evidence&&evidence.bootId===this.bootId&&Date.parse(evidence.validUntil)>now?evidence.state:'unknown';}let recent=false;try{const proof=this.lastEntryHandle&&this.app.repository.inspections.current(this.lastEntryHandle);recent=proof?.state==='present'&&proof.subject.kind==='installation'&&[proof.softwareVersion,proof.hostVersion,proof.subject.installationVersion].every(v=>read.state.selectedObjects.some(s=>s.objectId===v.objectId&&s.objectRevision===v.objectRevision))&&read.snapshot.installations.some(i=>i.id===proof.subject.installationVersion.objectId&&i.objectVersion.objectRevision===proof.subject.installationVersion.objectRevision);}catch{}const allowed=Boolean(recent)||read.snapshot.installations.some(i=>i.softwareRef===softwareId('hermes')&&i.hostRef===read.snapshot.hub.localHostRef&&effectivePresence[i.id]==='present');return {schema:'zenith.hub.inventory.v2',generation:read.state.generation,validation:'committed-verified',entry:{allowed,reason:allowed?'verified-local-software':'presence-unknown'},next:null,softwareDescriptors:read.snapshot.softwareDescriptors,catalogEntries:read.snapshot.catalogEntries,installations:read.snapshot.installations,effectivePresence};}
 async inspect(input,options={}){closed(input,['softwareRef','hostRef'],['installationRef','candidateHandle','scopeHandle']);return this.app.serialize(async()=>{
  await this.configure();if(input.scopeHandle)reject('inspection_scope_unknown',422);if(input.hostRef!==this.hostRef)reject('local_inspection_host_mismatch',403);let read=await this.app.repository.applicationState({scope:'application'});const descriptor=read.snapshot.softwareDescriptors.find(s=>s.id===input.softwareRef);if(!descriptor)reject('software_not_registered',404);
  let chosen,facts;
  if(descriptor.key==='hermes'){
   const setup=decodeSetup(read),selected=input.candidateHandle&&setup.instances.find(i=>i.instanceId===input.candidateHandle);
   let candidates=await this.candidatesFor(setup,{instanceId:selected?.instanceId});
   if(input.candidateHandle)candidates=candidates.filter(c=>c.id===input.candidateHandle||c.instanceId===input.candidateHandle);
   if(input.installationRef){const install=read.snapshot.installations.find(i=>i.id===input.installationRef);if(!install||install.softwareRef!==input.softwareRef)reject('inspection_subject_mismatch',422);candidates=candidates.filter(c=>c.software.source===install.locations.source);}
   for(const candidate of candidates){const inspected=await timeEntry('scan.candidate',()=>this.verifier(candidate.software,{release:this.release,captureWitness:options.prepared===true}));chosen=candidate;facts=inspected;if(facts.state==='present')break;}
  }
  facts ||= {state:'unknown',scope:{key:'configured-software-locations',complete:false},fingerprint:{kind:'unavailable',reason:descriptor.key==='hermes'?'no_verified_copy_in_scope':'inspector_not_available'},reasons:[descriptor.key==='hermes'?'No verified local copy in the inspected scope.':'No native inspector is registered for this software.']};
  let sourceVersion,known;
  if(facts.state==='present'){
   const sourceId=identity('source-snapshot',input.softwareRef+'|'+facts.repository+'|'+facts.commit);
   const source=read.snapshot.sourceSnapshots.find(s=>s.id===sourceId);
   if(!source&&options.readOnly)return {registrationRequired:true,ready:false};
   if(!source){const compiler=new ApplicationCompiler(this.app.repository,read);await compiler.typed('SoftwareSourceSnapshot',{id:sourceId,softwareRef:input.softwareRef,repository:facts.repository,commit:facts.commit});await this.app.repository.commitBatch(await compiler.finish());read=await this.app.repository.applicationState({scope:'application'});}
   const id=identity('installed-version',input.softwareRef+'|'+input.hostRef+'|'+facts.copyIdentity+'|'+sourceId);
   known=read.snapshot.installations.find(i=>i.id===id);
   const pin=known&&read.state.referenceBindings.find(b=>b.ownerKind==='object'&&b.ownerRef===known.id&&b.ownerRevision===known.objectVersion.objectRevision&&b.field==='/sourceSnapshotRef');
   sourceVersion={objectId:sourceId,objectRevision:pin?.objectRevision||read.snapshot.sourceSnapshots.find(s=>s.id===sourceId).objectVersion.objectRevision};
  }
  const candidateHandle=randomBytes(24).toString('base64url');this.candidates.set(candidateHandle,{software:chosen?.software,facts,sourceVersion,reuseWitness:options.prepared===true});
  const inspected=await this.app.repository.inspections.inspect({softwareRef:input.softwareRef,hostRef:input.hostRef,candidateHandle,...(known?{installationRef:known.id}:{})});
  this.handles.set(inspected.inspectionHandle,{...inspected,software:chosen?.software,instanceId:chosen?.instanceId,sourceVersion,facts,installationId:known?.id||identity('installed-version',input.softwareRef+'|'+input.hostRef+'|'+facts.copyIdentity+'|'+sourceVersion?.objectId),at:this.app.clock()});
  for(const [handle,record]of this.handles)if(this.app.clock()-record.at>=30000)this.handles.delete(handle);
  if(this.candidates.size>64)this.candidates.delete(this.candidates.keys().next().value);
  return {schema:'zenith.hub.inspection-response.v2',...inspected};
 });}
 async register(handle,{enterHub=false,expectedSetupRevision,instanceId}={}){return this.app.serialize(async()=>{
  const item=this.handles.get(handle);if(!item)reject('inspection_handle_unknown',409);if(item.proof.state!=='present')reject('hermes_installation_required',409);
  const fresh=await timeEntry('scan.authorityOrFinal',()=>this.verifier(item.software,{release:this.release}));if(fresh.state!=='present'||fresh.fingerprint.sha256!==item.proof.fingerprint.sha256)reject('inspection_files_changed',409);
  const read=await this.app.repository.applicationState({scope:'application'}),setup=decodeSetup(read);if(enterHub&&instanceId){if(item.entryBinding!==await this.entryBinding(setup,instanceId))reject('inspection_subject_changed',409);}else if(expectedSetupRevision!==undefined&&setup.revision!==expectedSetupRevision)reject('setup_revision_changed',409);
  const existing=read.snapshot.installations.find(i=>i.id===item.installationId);if(existing&&item.proof.subject.kind==='candidate')reject('inspection_requires_refresh',409);
  const compiler=new ApplicationCompiler(this.app.repository,read),i={id:item.installationId,softwareRef:item.proof.softwareVersion.objectId,hostRef:this.hostRef,management:existing?.management||(item.instanceId?'hub-managed':'external'),locations:item.facts.locations,sourceSnapshotRef:item.sourceVersion.objectId,presence:existing?.presence||presenceFromProof(item.proof),compatibility:existing?.compatibility||unknown('Installation presence does not establish adapter or inference readiness.')};
  if(!existing)await compiler.typed('SoftwareInstallationRecord',i,{references:[{field:'/sourceSnapshotRef',targetRef:item.sourceVersion.objectId,mode:'object-version',objectRevision:item.sourceVersion.objectRevision}]});
  const overrides=new Map();for(const s of setup.instances)if(s.componentId==='hermes'&&s.mode==='install'&&(s.instanceId===item.instanceId||s.software?.source===i.locations.source)){s.software={...(s.software||{}),source:i.locations.source};overrides.set(s.instanceId,i);}
  if(enterHub){setup.welcomeEnteredAt=timestamp();if(instanceId){const target=setup.instances.find(s=>s.instanceId===instanceId&&s.componentId==='hermes');if(!target)reject('unknown_hermes_instance',404);target.welcomeEnteredAt=setup.welcomeEnteredAt;}}
  if(overrides.size||enterHub){setup.revision++;await compileSetup(compiler,setup,await this.app.registry(),{hostRef:this.hostRef,root:this.app.root,installationOverrides:overrides});}
  const batch=await compiler.finish(),write=this.app.repository.inspections.write(handle,{objectId:i.id,objectRevision:existing?.objectVersion.objectRevision||1});batch.inspectionWrites.push(write);await this.app.repository.commitBatch(batch);this.handles.delete(handle);return {installationRef:i.id,registered:true,...(enterHub?{entered:true}:{})};
 });}
 async entryBinding(setup,instanceId,providedReceipt){
  const target=setup.instances.find(i=>i.instanceId===instanceId);
  if(!target||target.componentId!=='hermes'||target.mode!=='install'||target.partial)reject('hermes_installation_required',409);
  const root=path.join(this.app.root,'instances',instanceId);
  if(target.root!==root)reject('inspection_subject_changed',409);
  const receipt=providedReceipt||JSON.parse(await readPrivate(path.join(root,'receipt.json')));
  if(receipt.instanceId!==instanceId||receipt.componentId!=='hermes')reject('inspection_subject_changed',409);
  return sha256(stableJSON({instanceId,software:await softwareFromHermesReceipt(root,receipt),config:target.config,source:target.source,credentialGeneration:target.credentialGeneration||0,enabled:target.enabled!==false,configurationHome:target.configurationHome||null}));
 }
 async prepareEntry({instanceId}={},options={}){
  validEntryInput({instanceId});
  await this.configure();
  const inspected=await this.inspect({softwareRef:softwareId('hermes'),hostRef:this.hostRef,...(instanceId?{candidateHandle:instanceId}:{})},options);
  if(inspected.registrationRequired)return inspected;
  const current=await this.app.readSetup(),binding=instanceId?await this.entryBinding(current,instanceId):null;
  const item=this.handles.get(inspected.inspectionHandle);if(instanceId){const receipt=JSON.parse(await readPrivate(path.join(this.app.root,'instances',instanceId,'receipt.json'))),actual=await softwareFromHermesReceipt(path.join(this.app.root,'instances',instanceId),receipt);if(stableJSON(actual)!==stableJSON(item.software))reject('inspection_subject_changed',409);}item.entryBinding=binding;item.entryInstanceId=instanceId||null;
  return {schema:'zenith.hub-entry-preparation.v1',inspectionHandle:inspected.inspectionHandle,validUntil:inspected.proof.validUntil,ready:inspected.proof.state==='present'};
 }
 async prepareNavigation({instanceId,fresh=false}={}){
  validEntryInput({instanceId});if(typeof fresh!=='boolean')reject('invalid_entry_recheck',400);
  const key=(instanceId||'any')+'|'+fresh;if(this.navigationPreparing.has(key))return this.navigationPreparing.get(key);
  const work=traceEntry(async()=>{
   await this.configure();const read=await this.app.repository.readNavigationState(),setup=decodeSetup(read);
   const candidates=await this.candidatesFor(setup,{instanceId});let selected,facts;
   for(const candidate of candidates){const cacheKey=sha256(stableJSON({host:this.hostRef,release:this.release.digest,software:candidate.software}));facts=await this.navigationCache.read(cacheKey,candidate.software,this.release,{fresh});if(facts.state==='present'){selected=candidate;break;}}
   if(!selected||!facts?.witness)reject('hermes_installation_required',409);
   const sourceId=identity('source-snapshot',softwareId('hermes')+'|'+facts.repository+'|'+facts.commit),id=identity('installed-version',softwareId('hermes')+'|'+this.hostRef+'|'+facts.copyIdentity+'|'+sourceId);
   const installed=read.snapshot.installations.find(i=>i.id===id&&i.sourceSnapshotRef===sourceId);
   if(installed&&stableJSON(installed.locations)!==stableJSON(facts.locations))reject('inspection_subject_changed',409);
   const selectedId=instanceId||selected.instanceId;
   if(!installed||!setup.welcomeEnteredAt||selectedId&&!setup.instances.find(i=>i.instanceId===selectedId)?.welcomeEnteredAt){const prior=await this.prepareWelcome({instanceId});return {...prior,schema:'zenith.hub-entry-preparation.v3'};}
   const software=read.snapshot.softwareDescriptors.find(i=>i.id===softwareId('hermes')),host=read.snapshot.hosts.find(i=>i.id===this.hostRef);
   const versions=[software?.objectVersion,host?.objectVersion,installed.objectVersion];
   if(versions.some(v=>!v))reject('inspection_subject_changed',409);
   const pin=read.state.referenceBindings.find(b=>b.ownerKind==='object'&&b.ownerRef===id&&b.ownerRevision===installed.objectVersion.objectRevision&&b.field==='/sourceSnapshotRef');
   if(!pin||!read.objectVersions.has(sourceId+'|'+pin.objectRevision))reject('inspection_subject_changed',409);
   const files=[],links=[...(facts.witness.links||[])];let binding=null;
   if(selectedId){const root=path.join(this.app.root,'instances',selectedId),receipt=await inspectedReceipt(path.join(root,'receipt.json'));binding=await this.entryBinding(setup,selectedId,receipt.value);const actual=await softwareFromHermesReceipt(root,receipt.value);if(stableJSON(actual)!==stableJSON(selected.software))reject('inspection_subject_changed',409);files.push(receipt.witness);const config=path.join(setup.instances.find(i=>i.instanceId===selectedId).configurationHome||path.join(root,'data'),'config.yaml'),configWitness=await metadataWitness(config,{optional:true});files.push(configWitness,await metadataWitness(path.dirname(config),{directory:true,optional:true}));if(configWitness.identity!==null){const real=await fs.realpath(config);files.push(await metadataWitness(real));links.push({path:config,real});for(let dir=path.dirname(real);;dir=path.dirname(dir)){files.push(await metadataWitness(dir,{directory:true}));if(path.dirname(dir)===dir)break;}}}
   const entryTicket=randomBytes(32).toString('base64url'),ticket={instanceId:selectedId,welcomeTargetId:instanceId?undefined:setup.welcomeTargetId||null,binding,versions,sourceVersion:{objectId:sourceId,objectRevision:pin.objectRevision},witness:{files:[...facts.witness.files,...files],links},validUntil:new Date(this.app.clock()+30000).toISOString(),expiresAt:this.app.clock()+15*60*1000,contentVerifiedAt:facts.contentVerifiedAt||new Date(this.app.clock()).toISOString()};
   this.navigationTickets.set(entryTicket,ticket);for(const [id,t]of this.navigationTickets)if(t.expiresAt<=this.app.clock())this.navigationTickets.delete(id);while(this.navigationTickets.size>8)this.navigationTickets.delete(this.navigationTickets.keys().next().value);
   const checked=await this.checkNavigation(entryTicket);
   return {schema:'zenith.hub-entry-preparation.v3',ready:true,entryTicket,validUntil:checked.validUntil,contentVerifiedAt:ticket.contentVerifiedAt,targetBinding:sha256(entryTargetKey(setup,instanceId))};
  }).then(({value,timings})=>({...value,timings}));this.navigationPreparing.set(key,work);try{return await work;}finally{if(this.navigationPreparing.get(key)===work)this.navigationPreparing.delete(key);}
 }
 async checkNavigation(entryTicket,{consume=false}={}){
  const ticket=this.navigationTickets.get(entryTicket);if(!ticket)return this.checkWelcome(entryTicket,{consume});
  if(ticket.expiresAt<=this.app.clock()||Date.parse(ticket.validUntil)<=this.app.clock())reject('entry_preparation_expired',409);
  const result=await traceEntry(async()=>{
   const verify=async()=>{const read=await this.app.repository.readNavigationState(),setup=decodeSetup(read);
    if(ticket.welcomeTargetId!==undefined&&ticket.welcomeTargetId!==(setup.welcomeTargetId||null))reject('inspection_subject_changed',409);
    if(!setup.welcomeEnteredAt||!ticket.versions.every(v=>read.state.selectedObjects.some(s=>s.objectId===v.objectId&&s.objectRevision===v.objectRevision))||!read.objectVersions.has(ticket.sourceVersion.objectId+'|'+ticket.sourceVersion.objectRevision))reject('inspection_subject_changed',409);
    if(ticket.instanceId&&(!setup.instances.find(i=>i.instanceId===ticket.instanceId)?.welcomeEnteredAt||ticket.binding!==await this.entryBinding(setup,ticket.instanceId)))reject('inspection_subject_changed',409);
   };
   await verify();await timeEntry('filesystem.navigationWitness',()=>checkWitness(ticket.witness));await verify();await checkWitness(ticket.witness);
   ticket.validUntil=new Date(Math.min(this.app.clock()+30000,ticket.expiresAt)).toISOString();
   return {schema:'zenith.hub-entry-check.v3',ready:true,entered:consume,validUntil:ticket.validUntil,contentVerifiedAt:ticket.contentVerifiedAt};
  });return {...result.value,timings:result.timings};
 }
 close(){this.navigationCache.close();this.navigationTickets.clear();this.welcomeTickets?.clear();this.handles.clear();this.candidates.clear();}
 async prepareWelcome({instanceId}={}){
  validEntryInput({instanceId});this.welcomePreparing ||= new Map();const key=instanceId||'any';if(this.welcomePreparing.has(key))return this.welcomePreparing.get(key);
  const work=traceEntry(async()=>{
   const prepared=await this.prepareEntry({instanceId},{readOnly:true,prepared:true});
   if(prepared.registrationRequired)return {schema:'zenith.hub-entry-preparation.v2',ready:false,registrationRequired:true};
   const item=this.handles.get(prepared.inspectionHandle),proof=this.app.repository.inspections.current(prepared.inspectionHandle);
   if(proof.state!=='present')reject('hermes_installation_required',409);
   const {lease,read}=await this.app.repository.prepareEntryLease(),setup=decodeSetup(read);
   if(instanceId&&item.entryBinding!==await this.entryBinding(setup,instanceId))reject('inspection_subject_changed',409);
   if(proof.subject.kind!=='installation'||!setup.welcomeEnteredAt||instanceId&&!setup.instances.find(i=>i.instanceId===instanceId)?.welcomeEnteredAt)return {schema:'zenith.hub-entry-preparation.v2',ready:false,registrationRequired:true,inspectionHandle:prepared.inspectionHandle,validUntil:proof.validUntil};
   const versions=[proof.softwareVersion,proof.hostVersion,proof.subject.installationVersion];if(!versions.every(v=>read.state.selectedObjects.some(s=>s.objectId===v.objectId&&s.objectRevision===v.objectRevision)))reject('inspection_subject_changed',409);
   if(!item.facts.witness)reject('entry_witness_unavailable',409);
   const files=[];if(instanceId){const root=path.join(this.app.root,'instances',instanceId),receipt=await inspectedReceipt(path.join(root,'receipt.json'));if(item.entryBinding!==await this.entryBinding(setup,instanceId,receipt.value))reject('inspection_subject_changed',409);files.push(receipt.witness);const target=setup.instances.find(i=>i.instanceId===instanceId);files.push(await metadataWitness(path.join(target.configurationHome||path.join(root,'data'),'config.yaml'),{optional:true}));}
   const entryTicket=randomBytes(32).toString('base64url');this.welcomeTickets ||= new Map();this.welcomeTickets.set(entryTicket,{lease,inspectionHandle:prepared.inspectionHandle,instanceId,witness:{files:[...item.facts.witness.files,...files],links:item.facts.witness.links},validUntil:proof.validUntil});
   for(const [k,t]of this.welcomeTickets)if(Date.parse(t.validUntil)<=this.app.clock())this.welcomeTickets.delete(k);while(this.welcomeTickets.size>8)this.welcomeTickets.delete(this.welcomeTickets.keys().next().value);
   await this.checkWelcome(entryTicket);
   return {schema:'zenith.hub-entry-preparation.v2',ready:true,entryTicket,validUntil:proof.validUntil,targetBinding:sha256(entryTargetKey(setup,instanceId))};
  }).then(({value,timings})=>({...value,timings}));this.welcomePreparing.set(key,work);try{return await work;}finally{this.welcomePreparing.delete(key);}
 }
 async checkWelcome(entryTicket,{consume=false}={}){
  if(typeof entryTicket!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(entryTicket))reject('entry_preparation_unknown',409);
  const ticket=this.welcomeTickets?.get(entryTicket);if(!ticket)reject('entry_preparation_unknown',409);if(Date.parse(ticket.validUntil)<=this.app.clock())reject('entry_preparation_expired',409);
  const result=await traceEntry(async()=>{
   this.app.repository.inspections.current(ticket.inspectionHandle);
   await this.app.repository.checkEntryLease(ticket.lease);
   await timeEntry('filesystem.entryWitness',()=>checkWitness(ticket.witness));
   // Fence again after asynchronous filesystem checks; never start a new inspection here.
   await this.app.repository.checkEntryLease(ticket.lease);
   this.app.repository.inspections.current(ticket.inspectionHandle);
   if(consume)this.lastEntryHandle=ticket.inspectionHandle;
   return {schema:'zenith.hub-entry-check.v2',ready:true,entered:consume,validUntil:ticket.validUntil};
  });return {...result.value,timings:result.timings};
 }
 async enter({expectedRevision,instanceId,inspectionHandle}={}){
  validEntryInput({instanceId,inspectionHandle});
  if(expectedRevision!==undefined&&(!Number.isSafeInteger(expectedRevision)||expectedRevision<0))reject('invalid_setup_revision',400);
  const key=instanceId||'any';this.entering ||= new Map();if(this.entering.has(key))return this.entering.get(key);
  const work=(async()=>{
   const prepared=inspectionHandle?{inspectionHandle}:await this.prepareEntry({instanceId});
   const item=this.handles.get(prepared.inspectionHandle);
   if(!item||item.entryInstanceId!==(instanceId||null))reject('inspection_handle_unknown',409);
   const proof=this.app.repository.inspections.current(prepared.inspectionHandle);
   if(proof.state==='present'&&proof.subject.kind==='installation'){
    const fast=await this.app.serialize(async()=>{
     const fresh=await timeEntry('scan.authorityOrFinal',()=>this.verifier(item.software,{release:this.release}));
     if(fresh.state!=='present'||fresh.fingerprint.sha256!==proof.fingerprint.sha256)reject('inspection_files_changed',409);
     const read=await this.app.repository.applicationState({scope:'application'}),setup=decodeSetup(read);
     if(instanceId&&item.entryBinding!==await this.entryBinding(setup,instanceId))reject('inspection_subject_changed',409);
     const versions=[proof.softwareVersion,proof.hostVersion,proof.subject.installationVersion];
     if(!versions.every(v=>read.state.selectedObjects.some(s=>s.objectId===v.objectId&&s.objectRevision===v.objectRevision)))reject('inspection_subject_changed',409);
     this.app.repository.inspections.current(prepared.inspectionHandle);
     if(!setup.welcomeEnteredAt||instanceId&&!setup.instances.find(i=>i.instanceId===instanceId)?.welcomeEnteredAt)return null;
     this.lastEntryHandle=prepared.inspectionHandle;
     return {installationRef:proof.subject.installationVersion.objectId,registered:true,entered:true};
    });
    if(fast)return fast;
   }
   // First admission publishes the stored installation/proof and welcome marker.
   return this.register(prepared.inspectionHandle,{enterHub:true,instanceId});
  })();this.entering.set(key,work);try{return await work;}finally{this.entering.delete(key);}
 }
}
