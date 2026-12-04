import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {ApplicationCompiler} from '../../src/lib/application/compiler.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {CaseSourceRepository} from '../../src/lib/cases/source-repository.mjs';
import {caseSourceKey,caseSourceTransitionKey} from '../../src/lib/cases/sources.mjs';
import {createCaseSourceReconciliation} from '../../src/lib/cases/source-reconciliation.mjs';
import {transitionFromReview} from '../../src/lib/cases/source-transition.mjs';
import {caseSourceEvidenceFiles} from '../../src/lib/cases/source-evidence.mjs';
import {createLocalCaseAccess} from '../../src/lib/cases/local-access.mjs';
import {captureCaseReaderSoftware} from '../../src/lib/cases/reader-setup.mjs';
import {stableJSON} from '../../src/lib/objects/bundle.mjs';
import {backupCutover} from '../../src/lib/requests/cutover-backup.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex'),bytes=v=>stableJSON(v)+'\n';
const uuid=n=>n.repeat(8)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(12);
async function write(file,value){await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});await fs.writeFile(file,value,{mode:0o600});}
async function fixture(t,{operation='move',reader=true,expired=false}={}){
 let now=Date.now();const clock=()=>now;
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-source-transition-'))),options={dataDir:path.join(root,'objects'),setupRoot:root,clock};let lose=false,mutate=null;
 options.fault=point=>{if(point==='acknowledgement'&&lose){lose=false;throw Object.assign(Error('lost acknowledgement'),{code:'synthetic_ack_loss'});}if(point==='before-database'&&mutate){const fn=mutate;mutate=null;return fn();}};
 let app=await HubApplication.open(options);await app.initialize({setup:emptySetup(),resources:emptyResources()});
 t.after(async()=>{await app.close();await fs.rm(root,{recursive:true,force:true});});
 const sources=()=>new CaseSourceRepository(app),workspaceId=(await sources().read()).workspaceId;
 const packageRoot=path.join(root,'owner-package'),ownerFile=path.join(packageRoot,'owner.py');await write(ownerFile,'# deterministic fake owner port\n');
 const python=path.join(root,'fixture-python'),upgradedPython=path.join(root,'fixture-upgraded-python'),bridge=path.resolve('profiles/cases/bridge.py');
 await fs.writeFile(python,'#!/bin/sh\n# original fixture owner\nexit 127\n',{mode:0o700});
 await fs.writeFile(upgradedPython,'#!/bin/sh\n# upgraded fixture owner\nexit 127\n',{mode:0o700});
 const verifySoftware=async selected=>{const admittedPython=selected.upgrade?upgradedPython:python;return {software:{python:admittedPython},provenance:{kind:'synthetic-owner-port'},files:await Promise.all([admittedPython,bridge,ownerFile].map(async file=>({path:file,sha256:sha(await fs.readFile(file))}))),packageRoots:[packageRoot],links:[]};};
 const software=await captureCaseReaderSoftware({},verifySoftware),before={schema:'owner.store-metadata.v1',service:'service-management',store_id:uuid('1'),dataset_epoch:uuid('2'),activation_id:uuid('3'),created_at:'2026-12-02T12:00:00.000Z',iri_namespace:'urn:test:source:'},after={...before,activation_id:uuid('4'),dataset_epoch:operation==='restore'?uuid('5'):before.dataset_epoch};
 const database=path.join(root,'moved.sqlite'),oldDatabase=path.join(root,'original.sqlite');
 const plan={schema:'owner.identity-transition-plan.v1',plan_id:uuid('6'),operation,database,device:1,inode:2,source_sha256:'a'.repeat(64),backup:path.join(root,'owner-plan.json.backup.sqlite'),backup_sha256:'b'.repeat(64),before,metadata:after,prior_activation:{database:oldDatabase,activation_id:before.activation_id}};
 const ownerPlanFile=path.join(root,'owner-plan.json');await write(ownerPlanFile,bytes(plan));
 for(const suffix of ['','.activation.json','.identity-journal.json'])await write(database+suffix,'synthetic owner artifact '+suffix);
 const inspection={schema:'owner.identity-transition-inspection.v1',plan_id:plan.plan_id,plan_sha256:sha(bytes(plan)),operation,state:'activated',before,after,journal_sha256:'c'.repeat(64),lineage_sha256:'d'.repeat(64),activation_sha256:'e'.repeat(64)};
 const source={schema:'zenith.hub-case-source.v1',sourceKey:'intake',workspaceId,kind:'local_intake',label:'Company cases',store:{storeId:before.store_id,datasetEpoch:before.dataset_epoch},activationId:before.activation_id,adapter:'service-local-v2',bindingRef:'old-binding',readerRef:reader?'old-reader':null,registeredAt:'2026-12-02T12:00:00.000Z',retired:false};
 const binding={schema:'zenith.hub-case-adapter-binding.v1',id:source.bindingRef,sourceKey:source.sourceKey,workspaceId,store:{store_id:before.store_id,dataset_epoch:before.dataset_epoch},activationId:before.activation_id,database:oldDatabase,software:software.software,softwareWitness:software.witness};
 await write(path.join(root,'case-readers/bindings/old-binding.json'),bytes(binding));
 const permission={schema:'zenith.hub-case-read-permission.v1',id:'old-reader',subject:'reviewer-one',sourceKey:source.sourceKey,workspaceId,store:binding.store,activationId:binding.activationId,authorityEpoch:'original-read-authority',bindingSha256:sha(bytes(binding)),allowRead:true,expiresAt:expired?now-1000:now+3600000,namespaceIds:['company'],storeWide:false,operations:['store.describe','case.list','case.inspect']};
 const policyFile=path.join(root,'case-readers/readers/old-reader.json');
 if(reader){await write(policyFile,bytes(permission));await write(path.join(root,'case-readers/reader.key'),'f'.repeat(64));}else await fs.mkdir(path.join(root,'case-readers/readers'),{mode:0o700});
 await sources().register(source);let ownerCalls=0;
 const create=(extra={})=>createCaseSourceReconciliation({root,app,sources:sources(),clock,verifySoftware,inspectTransition:async()=>{ownerCalls++;return structuredClone(inspection);},...extra});
 return {root,get app(){return app;},sources,create,source,permission,policyFile,inspection,input:{sourceKey:'intake',expectedRevision:1,ownerPlan:{path:ownerPlanFile,planId:plan.plan_id,sha256:inspection.plan_sha256},software:{fixture:true},readmission:'none'},get ownerCalls(){return ownerCalls;},advance(ms){now+=ms;},lose(){lose=true;},beforeCommit(fn){mutate=fn;},async reopen(){await app.close();app=await HubApplication.open(options);}};
}
async function raw(f,source,edge){const read=await f.app.repository.applicationState(),c=new ApplicationCompiler(f.app.repository,read);if(edge)c.document(caseSourceTransitionKey(edge.id),'application',edge);c.document(caseSourceKey(source.workspaceId,source.sourceKey),'application',source);return f.app.repository.commitBatch(await c.finish());}

for(const operation of ['move','restore'])test(operation+' keeps source key/history and requires explicit reconciliation; default clears access',async t=>{
 const f=await fixture(t,{operation}),setup=f.create(),before=await f.app.repository.applicationState(),review=await setup.prepare(f.input);
 assert.deepEqual((await f.sources().read()).sources[0].value,f.source);await assert.rejects(fs.lstat(path.join(f.root,'objects/case-source-transitions')),{code:'ENOENT'});
 const result=await setup.apply(review,{reviewId:review.reviewId});assert.equal(result.readerRef,null);
 const next=(await f.sources().read()).sources[0];assert.equal(next.revision,2);assert.equal(next.value.sourceKey,f.source.sourceKey);assert.equal(next.value.store.storeId,f.source.store.storeId);assert.equal(next.value.store.datasetEpoch===f.source.store.datasetEpoch,operation==='move');
 assert.equal(next.value.registeredAt,f.source.registeredAt);assert.notEqual(next.value.activationId,f.source.activationId);
 const state=await f.app.repository.applicationState();assert.deepEqual(state.state.commits.slice(0,before.state.commits.length),before.state.commits);
 assert.equal(state.state.documents.filter(d=>d.key.startsWith('cases:source-transition:')).length,1);
 await f.reopen();assert.deepEqual(await f.create().apply(review,{reviewId:review.reviewId}),result);assert.equal((await f.sources().read()).sources[0].revision,2);
 const access=createLocalCaseAccess({root:f.root});assert.equal(await access.resolveReader('old-reader',next.value).catch(()=>null),null);
 assert.equal(await fs.readFile(path.join(f.root,'case-readers/reader.key'),'utf8'),'f'.repeat(64));assert.deepEqual(JSON.parse(await fs.readFile(f.policyFile)),f.permission);
});

test('raw compiler cannot retarget with no receipt or a fabricated self-hashed transition',async t=>{
 const f=await fixture(t),review=await f.create().prepare(f.input);
 await assert.rejects(raw(f,review.after),{code:'case_source_identity_changed'});
 await assert.rejects(raw(f,review.after,transitionFromReview(review)),{code:'case_source_transition_evidence_required'});
 assert.deepEqual((await f.sources().read()).sources[0].value,f.source);
});
test('reviewed upgraded software and same-scope readmission preserve expiry, namespace and operation limits',async t=>{
 const f=await fixture(t,{operation:'restore'}),setup=f.create(),review=await setup.prepare({...f.input,software:{upgrade:true},readmission:'same-scope'});
 assert.notEqual(review.binding.software.python,JSON.parse(await fs.readFile(path.join(f.root,'case-readers/bindings/old-binding.json'))).software.python);
 for(const field of ['subject','expiresAt','namespaceIds','storeWide','operations'])assert.deepEqual(review.permission[field],f.permission[field]);
 assert.notEqual(review.permission.authorityEpoch,f.permission.authorityEpoch);assert.notEqual(review.permission.id,f.permission.id);
 await setup.apply(review,{reviewId:review.reviewId});const current=(await f.sources().read()).sources[0].value,access=createLocalCaseAccess({root:f.root}),admitted=await access.resolveReader(current.readerRef,current);
 assert.equal(admitted.policy.activationId,current.activationId);assert.equal(admitted.policy.store.dataset_epoch,current.store.datasetEpoch);
 await assert.rejects(access.resolveReader('old-reader',current),{code:'case_read_forbidden'});
 assert.deepEqual(JSON.parse(await fs.readFile(f.policyFile)),f.permission);
 await fs.writeFile(path.join(f.root,'case-readers/readers',current.readerRef+'.json'),bytes({...review.permission,allowRead:false}));
 assert.deepEqual((await f.sources().read()).sources[0].value,current);await assert.rejects(access.resolveReader(current.readerRef,current),{code:'case_read_forbidden'});
});
test('expired or missing prior permission cannot be reissued',async t=>{
 const expired=await fixture(t,{expired:true});await assert.rejects(expired.create().prepare({...expired.input,readmission:'same-scope'}),{code:'case_read_forbidden'});
 const absent=await fixture(t,{reader:false});await assert.rejects(absent.create().prepare({...absent.input,readmission:'same-scope'}),{code:'case_read_access_required'});
});
test('review identity, owner readback, source CAS and concurrent private policy changes are checked',async t=>{
 const f=await fixture(t),setup=f.create(),review=await setup.prepare(f.input);
 await assert.rejects(setup.apply(review,{reviewId:'0'.repeat(64)}),{code:'case_source_review_required'});
 const corrupt=structuredClone(review);corrupt.after.store.storeId=uuid('9');const {reviewId:ignored,...body}=corrupt;corrupt.reviewId=sha(stableJSON(body));await assert.rejects(setup.apply(corrupt,{reviewId:corrupt.reviewId}));
 const changedOwner=f.create({inspectTransition:async()=>({...f.inspection,activation_sha256:'0'.repeat(64)})});await assert.rejects(changedOwner.apply(review,{reviewId:review.reviewId}),{code:'case_source_owner_changed'});
 await fs.writeFile(f.policyFile,bytes({...f.permission,operations:['store.describe']}));await assert.rejects(setup.apply(review,{reviewId:review.reviewId}),{code:'case_source_permission_changed'});
 await fs.writeFile(f.policyFile,bytes(f.permission));const refreshed=await setup.prepare(f.input);await f.sources().configure('intake',{expectedRevision:1,label:'Changed concurrently'});await assert.rejects(setup.apply(refreshed,{reviewId:refreshed.reviewId}),{code:'case_source_changed'});
});
test('rehashing a review cannot change sealed owner plan contents or introduce a semantic migration',async t=>{
 const f=await fixture(t),setup=f.create(),review=await setup.prepare(f.input);
 for(const change of [v=>{v.ownerPlan.plan.database='/different';v.binding.database='/different';},v=>{v.binding.database='/different';},v=>{v.binding.schema='zenith.hub-case-adapter-binding.v2';v.binding.semanticRoot='/different';}]){
  const altered=structuredClone(review);change(altered);const {reviewId:ignored,...body}=altered;altered.reviewId=sha(stableJSON(body));
  await assert.rejects(setup.apply(altered,{reviewId:altered.reviewId}));assert.deepEqual((await f.sources().read()).sources[0].value,f.source);
 }
});
test('final writer fence rejects a private policy change after owner readback',async t=>{
 const f=await fixture(t),setup=f.create(),review=await setup.prepare(f.input);f.beforeCommit(()=>fs.writeFile(f.policyFile,bytes({...f.permission,allowRead:false})));
 await assert.rejects(setup.apply(review,{reviewId:review.reviewId}),{code:'entry_files_changed'});assert.deepEqual((await f.sources().read()).sources[0].value,f.source);
});
for(const target of ['old-binding','new-binding','new-policy-expiry','new-policy-scope'])test('final writer fence rejects '+target+' substitution after validation',async t=>{
 const f=await fixture(t),setup=f.create(),review=await setup.prepare({...f.input,readmission:'same-scope'});
 const old=path.join(f.root,'case-readers/bindings/old-binding.json'),binding=path.join(f.root,'case-readers/bindings',review.after.bindingRef+'.json'),policy=path.join(f.root,'case-readers/readers',review.after.readerRef+'.json');
 const file=target==='old-binding'?old:target==='new-binding'?binding:policy;
 const changed=target==='old-binding'?{...JSON.parse(await fs.readFile(old)),database:'/different'}:target==='new-binding'?{...review.binding,database:'/different'}:target==='new-policy-expiry'?{...review.permission,expiresAt:review.permission.expiresAt+86400000}:{...review.permission,storeWide:true,namespaceIds:[],operations:[...review.permission.operations,'request.inspect']};
 f.beforeCommit(()=>fs.writeFile(file,bytes(changed)));
 await assert.rejects(setup.apply(review,{reviewId:review.reviewId}),{code:'entry_files_changed'});assert.deepEqual((await f.sources().read()).sources[0].value,f.source);
});
test('final writer admission rejects a review that expires after validation',async t=>{
 const f=await fixture(t),setup=f.create(),review=await setup.prepare(f.input);f.beforeCommit(()=>f.advance(300001));
 await assert.rejects(setup.apply(review,{reviewId:review.reviewId}),{code:'case_source_review_expired'});assert.deepEqual((await f.sources().read()).sources[0].value,f.source);
});
test('lost acknowledgement recovers the original transition, without owner calls or additional source revision',async t=>{
 const f=await fixture(t),setup=f.create(),review=await setup.prepare(f.input);f.lose();await assert.rejects(setup.apply(review,{reviewId:review.reviewId}),{code:'synthetic_ack_loss'});
 const calls=f.ownerCalls,result=await setup.apply(review,{reviewId:review.reviewId});assert.equal(result.reviewId,review.reviewId);assert.equal(f.ownerCalls,calls);assert.equal((await f.sources().read()).sources[0].revision,2);
 await f.sources().configure('intake',{expectedRevision:2,label:'Later configuration'});assert.deepEqual(await setup.apply(review,{reviewId:review.reviewId}),result);assert.equal(result.resultKind,'retained-reconciliation');assert.equal(result.sourceRevision,2);assert.equal((await f.sources().read()).sources[0].revision,3);
});
test('missing or substituted private receipt blocks restored and cached reads; backup inventory contains exact referenced receipt',async t=>{
 const f=await fixture(t),setup=f.create(),review=await setup.prepare(f.input);await setup.apply(review,{reviewId:review.reviewId});const read=await f.app.repository.applicationState();
 const [file]=await caseSourceEvidenceFiles(f.app.repository.dataDir,read.state.documents);assert.equal(file.relative,'case-source-transitions/'+review.reviewId+'.json');
 await fs.rename(file.path,file.path+'.retained');await assert.rejects(f.app.repository.applicationState());await assert.rejects(f.reopen(),{code:'case_source_transition_evidence_required'});
 await fs.rename(file.path+'.retained',file.path);await f.reopen();assert.equal((await f.sources().read()).sources[0].revision,2);
 const substituted=JSON.parse(file.raw);substituted.publication.binding.witness.identity+=':changed';await fs.writeFile(file.path,bytes(substituted));await assert.rejects(f.sources().read());
 await fs.writeFile(file.path,file.raw);await f.reopen();assert.equal((await f.sources().read()).sources[0].revision,2);
 await fs.writeFile(file.path,'{}');await assert.rejects(f.sources().read());
});
test('cutover backup rejects a receipt changed after validation before copy without completing a backup',async t=>{
 const f=await fixture(t),setup=f.create(),review=await setup.prepare(f.input);await setup.apply(review,{reviewId:review.reviewId});const read=await f.app.repository.applicationState(),[receipt]=await caseSourceEvidenceFiles(f.app.repository.dataDir,read.state.documents),destination=path.join(f.root,'backup-copy-race');await fs.mkdir(destination,{mode:0o700});let faulted=false;
 await assert.rejects(backupCutover({app:f.app,root:f.root,destination,read,receivers:[],newSelection:{root:'/not-used'},fault:async point=>{if(point==='source-receipt-verified'){faulted=true;await fs.appendFile(receipt.path,' ');}}}),{code:'intake_cutover_backup_invalid'});
 assert.equal(faulted,true);await assert.rejects(fs.lstat(path.join(destination,'manifest.json')),{code:'ENOENT'});await fs.writeFile(receipt.path,receipt.raw);assert.deepEqual((await f.sources().read()).sources[0].value,review.after);
});
