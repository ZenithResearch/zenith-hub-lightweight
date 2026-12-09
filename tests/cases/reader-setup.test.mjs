import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {CaseSourceRepository} from '../../src/lib/cases/source-repository.mjs';
import {createLocalCaseAccess} from '../../src/lib/cases/local-access.mjs';
import {createCaseReaderSetup,retainedCaseReaderMappings} from '../../src/lib/cases/reader-setup.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const namespace='abcdeabcdeabcdeabcde',requestId='matrix-'+namespace+'-one';
const fixed=Date.parse('2026-12-02T15:00:00.000Z');
async function write(file,value){await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});await fs.writeFile(file,value,{mode:0o600});}
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-reader-setup-')));
 const app=await HubApplication.open({dataDir:path.join(root,'objects'),setupRoot:root});await app.initialize({setup:emptySetup(),resources:emptyResources()});
 t.after(async()=>{await app.close();await fs.rm(root,{recursive:true,force:true});});
 const sources=new CaseSourceRepository(app),installed=path.join(root,'installed'),packageRoot=path.join(installed,'site'),python=path.join(installed,'python'),module=path.join(packageRoot,'service_management','__init__.py');
 await write(python,'synthetic interpreter; never executed');await write(module,'# sealed disposable software\n');
 const software={installation:'test-installation-only'},files=[];
 for(const file of [python,module,path.resolve('profiles/cases/bridge.py')])files.push({path:file,sha256:sha(await fs.readFile(file))});
 let verifies=0;
 const verifySoftware=async selected=>{verifies++;assert.deepEqual(selected,software);return {software:{python},provenance:{repository:'test://disposable-installed-fixture',commit:'a'.repeat(40),artifactSha256:'b'.repeat(64)},files,packageRoots:[packageRoot],links:[]};};
 const backup=path.join(root,'rollback'),entries=[];
 for(const name of ['application/objects.sqlite','service.sqlite','receiver.key','installed.json','receiver-policy.json']){const value=Buffer.from('saved '+name);await write(path.join(backup,name),value);entries.push({path:name,sha256:sha(value),byteLength:value.length});}
 const applicationState=await sources.read(),manifestFile=path.join(backup,'manifest.json'),manifestBytes=JSON.stringify({schema:'zenith.hub-case-reader-backup.v1',repositoryId:applicationState.workspaceId,generation:applicationState.generation,definitionSetId:app.repository.definitionSetId,sourceDocumentsSha256:sha('[]'),createdAt:new Date(fixed).toISOString(),files:entries});await write(manifestFile,manifestBytes);
 const admission={namespace,subject:'hub-matrix-'+namespace,storeId:'urn:zenith:hub:service-store:'+'d'.repeat(64),keyId:'e'.repeat(64),policyId:'policies/'+namespace+'.json',requestIriBase:'urn:zenith:hub:receiver:'+namespace+':requests:'};
 const pendingValue={id:'retained-command-one',state:'unknown',commandJson:'{"schema":"service.command.v1"}'};
 const retained={admissions:[admission],requests:[{id:requestId,namespace,iri:admission.requestIriBase+requestId}],cases:[{id:'case-one',requestId,namespace,iri:admission.storeId+':cases:case-one'}],pendingOperations:[{key:'requests:case-operation:fixture',revision:1,sha256:sha(JSON.stringify(Object.fromEntries(Object.entries(pendingValue).sort(([a],[b])=>a.localeCompare(b))))),value:pendingValue}],backupManifest:{path:manifestFile,sha256:sha(manifestBytes)}};
 const mappings=retainedCaseReaderMappings(retained),database=path.join(root,'request-intake','service.sqlite'),identityPlanFile=path.join(root,'identity.json');await write(database,'synthetic database; never opened');
 const identityBackup=Buffer.from([0,255,1,128,2]);await write(identityPlanFile+'.backup.sqlite',identityBackup);
 const metadata={schema:'owner.store-metadata.v1',service:'service-management',store_id:'11111111-1111-4111-8111-111111111111',dataset_epoch:'22222222-2222-4222-8222-222222222222',activation_id:'33333333-3333-4333-8333-333333333333',created_at:new Date(fixed).toISOString(),iri_namespace:'urn:zenith:service-store:11111111-1111-4111-8111-111111111111:'};
 const plan={schema:'owner.identity-plan.v1',plan_id:'44444444-4444-4444-8444-444444444444',database,source_sha256:'f'.repeat(64),backup:identityPlanFile+'.backup.sqlite',backup_sha256:sha(identityBackup),metadata,aliases:mappings.aliases,iri_assignments:mappings.iriAssignments,source_schema:3,inventory:{counts:{service_requests:1,cases:1,command_results:4,audit_events:4},audit_high_watermark:4,pending_handoffs:[{event_id:'outbox-one',case_id:'case-one',revision_id:'revision-one',state:'pending',version:1}]}};
 await write(identityPlanFile,JSON.stringify(plan));
 const ownerCalls=[],owner={applyIdentity:async input=>{ownerCalls.push(['applyIdentity',input]);},registerNamespace:async input=>{ownerCalls.push(['registerNamespace',input]);},readIdentity:async input=>{ownerCalls.push(['readIdentity',input]);return structuredClone(metadata);}};
 const source={sourceKey:'local-intake',label:'Requests intake',bindingRef:'local-intake-binding-one'},reader={id:'local-intake-reader-one',subject:'hub-cases-reader',authorityEpoch:'authority-one',expiresAt:null,namespaceIds:[namespace],operations:['store.describe','case.list','case.inspect','case.activity','request.inspect']};
 const setup=createCaseReaderSetup({root,sources,verifySoftware,owner,clock:()=>fixed});
 const input={identityPlanFile,retained,software,source,reader};
 return {root,app,sources,setup,input,metadata,plan,owner,ownerCalls,verifySoftware,verifies:()=>verifies,module,packageRoot,manifestFile};
}
async function prepared(f){return f.setup.prepare(f.input);}

test('preparation is read-only and seals exact retained identity, backup, commands and outbox',async t=>{
 const f=await fixture(t),before=await fs.readdir(f.root),state=await f.sources.read(),review=await prepared(f);
 assert.deepEqual(await fs.readdir(f.root),before);assert.deepEqual(await f.sources.read(),state);assert.deepEqual(f.ownerCalls,[]);assert.equal(f.verifies(),1);
 assert.equal(review.source.sourceKey,'local-intake');assert.equal(review.source.readerRef,null);assert.equal(review.permission.storeWide,false);assert.deepEqual(review.permission.namespaceIds,[namespace]);
 assert.deepEqual(review.retained.pendingOperations,f.input.retained.pendingOperations);assert.deepEqual(review.identity.plan.inventory.pending_handoffs,f.plan.inventory.pending_handoffs);
 assert.equal(review.mappings.namespaces[0].caseIriBase,f.input.retained.admissions[0].storeId+':cases:');
 await assert.rejects(fs.lstat(path.join(f.root,'case-readers')),{code:'ENOENT'});
});

test('reviewed apply creates a separate private reader usable by current local access and retries without rotating it',async t=>{
 const f=await fixture(t),review=await prepared(f),result=await f.setup.apply(review,{reviewId:review.reviewId});
 assert.equal(result.state,'reader-configured');assert.equal(f.verifies(),2);
 const directory=path.join(f.root,'case-readers'),key=await fs.readFile(path.join(directory,'reader.key'),'utf8'),policy=await fs.readFile(path.join(directory,'readers',f.input.reader.id+'.json'),'utf8');
 assert.match(key,/^[a-f0-9]{64}$/);assert.equal((await fs.stat(path.join(directory,'reader.key'))).mode&0o777,0o600);
 const source=(await f.sources.read()).sources[0].value,access=createLocalCaseAccess({root:f.root,clock:()=>fixed});
 const reader=await access.resolveReader(f.input.reader.id,source);assert.deepEqual(reader.policy.namespaceIds,[namespace]);assert.equal(reader.binding.database,f.plan.database);
 const provenance=JSON.parse(await fs.readFile(path.join(directory,'provenance',review.reviewId+'.json'),'utf8'));assert.deepEqual(provenance.software.provenance,review.software.provenance);
 const generation=(await f.sources.read()).generation;assert.deepEqual(await f.setup.apply(review,{reviewId:review.reviewId}),result);
 assert.equal((await f.sources.read()).generation,generation);assert.equal(await fs.readFile(path.join(directory,'reader.key'),'utf8'),key);assert.equal(await fs.readFile(path.join(directory,'readers',f.input.reader.id+'.json'),'utf8'),policy);
 assert.deepEqual(f.ownerCalls[1][1],{database:f.plan.database,metadata:f.metadata,...review.mappings.namespaces[0]});
});

test('directory-only registration creates no key or permission, then an explicit second review admits the reader',async t=>{
 const f=await fixture(t),review=await f.setup.prepare({...f.input,reader:null});
 assert.equal((await f.setup.apply(review,{reviewId:review.reviewId})).state,'source-registered');
 assert.equal((await f.sources.read()).sources[0].value.readerRef,null);await assert.rejects(fs.lstat(path.join(f.root,'case-readers/reader.key')),{code:'ENOENT'});
 const second=await prepared(f);assert.equal(second.sourceRevision,1);assert.equal((await f.setup.apply(second,{reviewId:second.reviewId})).state,'reader-configured');
 assert.equal((await f.sources.read()).sources[0].value.readerRef,f.input.reader.id);
 assert.deepEqual((await fs.readdir(path.join(f.root,'case-readers/provenance'))).sort(),[review.reviewId+'.json',second.reviewId+'.json'].sort());
});

test('altered or unconfirmed review is rejected before owner operations or grants',async t=>{
 const f=await fixture(t),review=await prepared(f);
 await assert.rejects(f.setup.apply(review),{code:'case_reader_review_required'});
 await assert.rejects(f.setup.apply({...review,reader:{...review.reader,namespaceIds:['other']}},{reviewId:review.reviewId}),{code:'case_reader_review_changed'});
 assert.deepEqual(f.ownerCalls,[]);await assert.rejects(fs.lstat(path.join(f.root,'case-readers')),{code:'ENOENT'});
});

test('stale application generation fails before identity mutation, key allocation or source activation',async t=>{
 const f=await fixture(t),review=await prepared(f);
 await f.app.writeSetup(value=>{value.step='changed-after-review';});
 await assert.rejects(f.setup.apply(review,{reviewId:review.reviewId}),{code:'case_reader_source_changed'});assert.deepEqual(f.ownerCalls,[]);
 await assert.rejects(fs.lstat(path.join(f.root,'case-readers')),{code:'ENOENT'});
});

test('fresh package bytes and full directory closure are required even when a verifier returns unchanged labels',async t=>{
 const f=await fixture(t),review=await prepared(f);await fs.writeFile(f.module,'# changed software bytes\n');
 await assert.rejects(f.setup.apply(review,{reviewId:review.reviewId}),{code:'case_reader_software_bytes_changed'});assert.deepEqual(f.ownerCalls,[]);
 await fs.writeFile(f.module,'# sealed disposable software\n');await write(path.join(f.packageRoot,'unlisted.py'),'# unlisted import');
 await assert.rejects(prepared(f),{code:'case_reader_software_closure_incomplete'});
});

test('backup changes, foreign namespaces and legacy IRI substitutions fail closed',async t=>{
 const f=await fixture(t),review=await prepared(f);
 await write(path.join(path.dirname(f.manifestFile),'receiver.key'),'changed');
 await assert.rejects(f.setup.apply(review,{reviewId:review.reviewId}),{code:'case_reader_backup_manifest_changed'});assert.deepEqual(f.ownerCalls,[]);
 for(const retained of [{...f.input.retained,cases:[{...f.input.retained.cases[0],iri:'urn:forged:case'}]},{...f.input.retained,requests:[{...f.input.retained.requests[0],namespace:'foreign'}]}])assert.throws(()=>retainedCaseReaderMappings(retained),{code:'case_reader_legacy_mapping_conflict'});
 const good=await fixture(t);await assert.rejects(good.setup.prepare({...good.input,reader:{...good.input.reader,namespaceIds:['foreign']}}),{code:'case_reader_permission_invalid'});
});

test('a moved database location never recomputes the retained Hub aliases or IRI bases',async t=>{
 const f=await fixture(t),before=retainedCaseReaderMappings(f.input.retained);
 f.plan.database=path.join(f.root,'moved','service.sqlite');await write(f.input.identityPlanFile,JSON.stringify(f.plan));
 const review=await prepared(f);assert.deepEqual(review.mappings,before);assert.equal(review.binding.database,f.plan.database);
 assert.notEqual(review.mappings.namespaces[0].caseIriBase,'urn:zenith:hub:service-store:'+sha(f.plan.database)+':cases:');
});

test('concurrent exact applies serialize without overwriting any reader or source',async t=>{
 const f=await fixture(t),review=await prepared(f),results=await Promise.allSettled([f.setup.apply(review,{reviewId:review.reviewId}),f.setup.apply(review,{reviewId:review.reviewId})]);
 assert.ok(results.some(r=>r.status==='fulfilled'));for(const r of results)if(r.status==='rejected')assert.equal(r.reason.code,'case_reader_setup_busy');
 assert.equal((await f.sources.read()).sources.length,1);const key=await fs.readFile(path.join(f.root,'case-readers/reader.key'),'utf8');assert.match(key,/^[a-f0-9]{64}$/);
 assert.equal((await f.setup.apply(review,{reviewId:review.reviewId})).state,'reader-configured');
});

test('revocation or an existing immutable file conflict is never overwritten by retry',async t=>{
 const f=await fixture(t),review=await prepared(f);await f.setup.apply(review,{reviewId:review.reviewId});
 const file=path.join(f.root,'case-readers/readers',f.input.reader.id+'.json'),revoked=JSON.stringify({...review.permission,allowRead:false});await fs.writeFile(file,revoked);
 const count=f.ownerCalls.length;await assert.rejects(f.setup.apply(review,{reviewId:review.reviewId}),{code:'case_reader_setup_file_conflict'});
 assert.equal(f.ownerCalls.length,count);assert.equal(await fs.readFile(file,'utf8'),revoked);
});

test('apply snapshots the approved review before a paused asynchronous verifier can observe caller mutation',async t=>{
 const f=await fixture(t),review=await prepared(f);let resume,entered;
 const waiting=new Promise(resolve=>{entered=resolve;}),paused=new Promise(resolve=>{resume=resolve;});
 const setup=createCaseReaderSetup({root:f.root,sources:f.sources,owner:f.owner,clock:()=>fixed,verifySoftware:async selected=>{entered();await paused;return f.verifySoftware(selected);}});
 const applying=setup.apply(review,{reviewId:review.reviewId});await waiting;
 review.permission.storeWide=true;review.permission.namespaceIds=[];review.binding.database=path.join(f.root,'unapproved.sqlite');review.permission.bindingSha256=sha(JSON.stringify(review.binding));
 resume();await applying;
 const source=(await f.sources.read()).sources[0].value,reader=await createLocalCaseAccess({root:f.root,clock:()=>fixed}).resolveReader(f.input.reader.id,source);
 assert.equal(reader.policy.storeWide,false);assert.deepEqual(reader.policy.namespaceIds,[namespace]);assert.equal(reader.binding.database,f.plan.database);
});
