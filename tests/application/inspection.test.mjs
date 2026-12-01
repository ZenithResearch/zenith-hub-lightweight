import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {sha256} from '../../src/lib/objects/registry.mjs';
import {verifyHermesCopy} from '../../src/lib/application/native-inspection.mjs';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {closeApplication} from '../../src/lib/application/owner.mjs';
async function fixture(t){const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-native-proof-'))),source=path.join(root,'source'),environment=path.join(root,'environment'),runtimeRoot=path.join(root,'runtime');for(const p of [path.join(source,'hermes_cli'),path.join(environment,'bin'),runtimeRoot])await fs.mkdir(p,{recursive:true,mode:0o700});const bytes='synthetic entry point, never executed',python=path.join(runtimeRoot,'python');await fs.writeFile(path.join(source,'hermes_cli/main.py'),bytes,{mode:0o600});await fs.writeFile(python,'synthetic runtime, never executed',{mode:0o600});await fs.symlink(python,path.join(environment,'bin/python'));await fs.writeFile(path.join(environment,'pyvenv.cfg'),'home = synthetic',{mode:0o600});await fs.writeFile(path.join(source,'install-stamp.json'),JSON.stringify({commit:'a'.repeat(40)}),{mode:0o600});const release={digest:sha256('synthetic pinned inspector'),repository:'https://github.com/NousResearch/hermes-agent',commit:'a'.repeat(40),inventory:[{path:'hermes_cli/main.py',sha256:sha256(bytes)}],pythonHashes:[sha256('synthetic runtime, never executed')]},software={source,environment,runtimeRoot,python};const app=await HubApplication.open({dataDir:path.join(root,'objects'),setupRoot:root,release,candidateProvider:async()=>[{id:'synthetic-copy',software}]});t.after(async()=>{await closeApplication(root);await app.close();await fs.rm(root,{recursive:true,force:true});});await app.initialize({setup:emptySetup(),resources:emptyResources()});return {root,app,release,software};}
test('pinned copy inspection is read-only and identity/hash mismatch yields unknown',async t=>{const f=await fixture(t);const present=await verifyHermesCopy(f.software,{release:f.release});assert.equal(present.state,'present');await fs.appendFile(path.join(f.software.source,'hermes_cli/main.py'),'changed');const unknown=await verifyHermesCopy(f.software,{release:f.release});assert.equal(unknown.state,'unknown');assert.deepEqual(unknown.reasons,['installed_source_unverified']);});
test('explicit inspection creates no placeholder; registration stores exact evidence and source once',async t=>{const {app}=await fixture(t);const hostRef=(await app.status()).hostRef,softwareRef='urn:zenith:software:hermes';const inspected=await app.inventory.inspect({softwareRef,hostRef});assert.equal(inspected.proof.state,'present');assert.equal((await app.repository.readSnapshot()).snapshot.installations.length,0);await app.inventory.register(inspected.inspectionHandle);let inventory=await app.inventory.read();assert.equal(inventory.installations.length,1);assert.equal(inventory.effectivePresence[inventory.installations[0].id],'present');assert.equal((await app.repository.get(inventory.installations[0].id)).referenceBindings[0].mode,'object-version');const next=await app.inventory.inspect({softwareRef,hostRef});assert.equal(next.proof.subject.kind,'installation');await app.inventory.register(next.inspectionHandle);assert.equal((await app.inventory.read()).installations.length,1);});
test('Continue requires verified local software and does not require a guide or inference backend',async t=>{const {app}=await fixture(t);await app.inventory.enter({expectedRevision:0});const setup=await app.readSetup();assert.equal(setup.instances.length,0);assert.ok(setup.welcomeEnteredAt);assert.equal((await app.repository.readSnapshot()).snapshot.profiles.length,0);});
test('remote connection or failed inspection cannot substitute for local installation presence',async t=>{const {app,software}=await fixture(t);await app.writeSetup(s=>s.instances.push({instanceId:'remote',componentId:'hermes',mode:'connect',config:{endpoint:'http://127.0.0.1:8642'}}));await fs.rm(path.join(software.source,'hermes_cli/main.py'));await assert.rejects(app.inventory.enter({expectedRevision:1}),{code:'hermes_installation_required'});assert.equal((await app.readSetup()).welcomeEnteredAt,undefined);assert.equal((await app.repository.readSnapshot()).snapshot.installations.length,0);});
test('changed fingerprints and fabricated handles cannot publish a registration',async t=>{const {app,software}=await fixture(t),hostRef=(await app.status()).hostRef;const inspected=await app.inventory.inspect({softwareRef:'urn:zenith:software:hermes',hostRef});await fs.appendFile(path.join(software.source,'hermes_cli/main.py'),'changed');await assert.rejects(app.inventory.register(inspected.inspectionHandle),{code:'inspection_files_changed'});await assert.rejects(app.inventory.register('invented'),{code:'inspection_handle_unknown'});assert.equal((await app.repository.readSnapshot()).snapshot.installations.length,0);});

async function managedFixture(t, configured = false) {
 const f=await fixture(t),instanceId='fresh-hermes',instanceRoot=path.join(f.root,'instances',instanceId),manifest=JSON.parse(await fs.readFile('profiles/setup/hermes-installer.json'));
 const source=path.join(instanceRoot,'source'),environment=path.join(instanceRoot,'environment-deadbeef'),runtimeRoot=path.join(instanceRoot,'tools'),python=path.join(runtimeRoot,manifest.tools.python.directory,'bin/python3.14');
 for(const p of [path.join(source,'hermes_cli'),path.join(environment,'bin'),path.dirname(python),path.join(instanceRoot,'data')])await fs.mkdir(p,{recursive:true,mode:0o700});
 await fs.copyFile(path.join(f.software.source,'hermes_cli/main.py'),path.join(source,'hermes_cli/main.py'));await fs.copyFile(path.join(f.software.source,'install-stamp.json'),path.join(source,'install-stamp.json'));await fs.copyFile(f.software.python,python);await fs.copyFile(path.join(f.software.environment,'pyvenv.cfg'),path.join(environment,'pyvenv.cfg'));await fs.symlink(python,path.join(environment,'bin/python'));
 const config={port:18642,...(configured?{providerId:'openai-codex',modelName:'fixture-model'}:{})},receipt={schema:'zenith.hub-component-receipt.v1',componentId:'hermes',instanceId,installed:true,configured,backendConfigured:configured,root:instanceRoot,source:{repository:'NousResearch/hermes-agent',commit:f.release.commit},environment:path.basename(environment)};
 await fs.writeFile(path.join(instanceRoot,'receipt.json'),JSON.stringify(receipt),{mode:0o600});
 const settings=JSON.stringify({model:{provider:'fixture',default:'retained'},unrelated:'keep'});await fs.writeFile(path.join(instanceRoot,'data/config.yaml'),settings,{mode:0o600});
 await f.app.writeSetup(s=>s.instances.push({instanceId,componentId:'hermes',mode:'install',root:instanceRoot,source:receipt.source,installed:true,configured,backendConfigured:configured,configurationHome:path.join(instanceRoot,'data'),config}));
 const status=await f.app.status();await f.app.close();
 await fs.writeFile(path.join(f.root,'application.json'),JSON.stringify({schema:'zenith.hub-application-activation.v1',setupRoot:f.root,dataDir:path.join(f.root,'objects'),repositoryId:status.repositoryId,definitionSetId:status.definitionSetId}),{mode:0o600});
 const {applicationForRoot,closeApplication}=await import('../../src/lib/application/owner.mjs');
 const app=await applicationForRoot(f.root,{release:f.release,env:{HOME:path.join(f.root,'empty-home'),PATH:''}});t.after(()=>closeApplication(f.root));
 const {createSetupController}=await import('../../src/lib/setup/controller.mjs');const origin='http://127.0.0.1:4308';
 const controller=createSetupController({env:{ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin,ZENITH_HUB_SETUP_DIR:f.root},adapterFactory:()=>({observe:async()=>({reachable:configured,chatAvailable:configured,observedAt:new Date().toISOString()}),status:async()=>configured}),projector:async()=>{}});
 const request=csrf=>new Request(origin+'/api/setup',{headers:{host:'127.0.0.1:4308',origin,'content-type':'application/json',...(csrf?{'x-zenith-csrf':csrf}:{})}});
 return {...f,app,instanceId,instanceRoot,source,environment,settings,receipt,controller,request};
}
for(const configured of [false,true])test('database-backed Continue recognizes a fresh installer receipt without a guide: configured='+configured,async t=>{
 const f=await managedFixture(t,configured),before=await f.controller.get(f.request());assert.equal(before.instances[0].profile,null);assert.equal((await f.app.inventory.read()).installations.length,0);
 const after=await f.controller.post(f.request(before.csrf),{schema:'zenith.hub-setup-action.v1',operation:'finish-welcome',instanceId:f.instanceId,expectedRevision:before.revision});assert.ok(after.welcomeEnteredAt);
 const inventory=await f.app.inventory.read(),installation=inventory.installations[0];assert.equal(inventory.entry.allowed,true);assert.equal(installation.management,'hub-managed');assert.equal(installation.locations.source,f.source);assert.equal(inventory.installations.length,1);
 const stored=await f.app.readSetup();assert.equal(stored.instances[0].software.source,f.source);assert.deepEqual(stored.instances[0].config,before.instances[0].config);assert.equal(Boolean(stored.instances[0].profile),false);
 const observed=await f.controller.get(f.request());assert.equal(observed.instances[0].software.source,f.source);
 await f.controller.post(f.request(observed.csrf),{schema:'zenith.hub-setup-action.v1',operation:'save',step:'welcome',selection:[],expectedRevision:observed.revision});
 await f.app.inventory.enter({instanceId:f.instanceId,expectedRevision:(await f.app.readSetup()).revision});assert.equal((await f.app.inventory.read()).installations.length,1);assert.equal((await f.app.inventory.read()).installations[0].id,installation.id);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.instanceRoot,'receipt.json'))),f.receipt);assert.equal(await fs.readFile(path.join(f.instanceRoot,'data/config.yaml'),'utf8'),f.settings);assert.equal(Boolean((await f.app.readSetup()).instances[0].profile),false);
});
test('a running backend and installed flag cannot qualify a tampered fresh copy or unsafe environment path',async t=>{
 const f=await managedFixture(t,true),s=await f.app.readSetup();await fs.appendFile(path.join(f.source,'hermes_cli/main.py'),'tampered');
 await assert.rejects(f.app.inventory.enter({instanceId:f.instanceId,expectedRevision:s.revision}),{code:'hermes_installation_required'});assert.equal((await f.app.readSetup()).welcomeEnteredAt,undefined);assert.equal((await f.app.inventory.read()).installations.length,0);
 await fs.writeFile(path.join(f.instanceRoot,'receipt.json'),JSON.stringify({...f.receipt,environment:'../../outside'}),{mode:0o600});
 const candidates=await f.app.inventory.candidatesFor(await f.app.readSetup());assert.equal(candidates.length,0);
});

test('entry ignores unrelated setup revisions but still publishes verified installation evidence',async t=>{
 const f=await managedFixture(t,false),old=await f.app.readSetup();
 await f.app.writeSetup(s=>{s.step='matrix-observation';});
 const result=await f.controller.post(f.request((await f.controller.get(f.request())).csrf),{schema:'zenith.hub-setup-action.v1',operation:'finish-welcome',instanceId:f.instanceId,expectedRevision:old.revision,entryOnly:true});
 assert.deepEqual(result,{schema:'zenith.hub-entry.v1',entered:true});
 assert.equal((await f.app.inventory.read()).installations.length,1);
 assert.ok((await f.app.readSetup()).welcomeEnteredAt);
});
test('a selected installation replaced during entry cannot inherit an earlier proof',async t=>{
 const f=await managedFixture(t,false),verify=f.app.inventory.verifier;
 let calls=0;
 f.app.inventory.verifier=async(...args)=>{const evidence=await verify(...args);if(++calls===3)await fs.writeFile(path.join(f.instanceRoot,'receipt.json'),JSON.stringify({...f.receipt,environment:'environment-feedbead'}),{mode:0o600});return evidence;};
 await assert.rejects(f.app.inventory.enter({instanceId:f.instanceId,expectedRevision:(await f.app.readSetup()).revision}),{code:'inspection_subject_changed'});
 assert.equal((await f.app.readSetup()).welcomeEnteredAt,undefined);
 assert.equal((await f.app.inventory.read()).installations.length,0);
});
test('simultaneous Continue actions share one inspection and installation registration',async t=>{
 const f=await managedFixture(t,false),input={instanceId:f.instanceId,expectedRevision:(await f.app.readSetup()).revision};
 const result=await Promise.all([f.app.inventory.enter(input),f.app.inventory.enter(input)]);
 assert.equal(result[0].installationRef,result[1].installationRef);
 assert.equal((await f.app.inventory.read()).installations.length,1);
 assert.equal((await f.app.repository.readSnapshot()).snapshot.inspectionRecords.length,1);
});


test('prepared entry reuses an unchanged admitted installation without republishing objects or proof',async t=>{
 const f=await managedFixture(t,true);
 await f.app.inventory.enter({instanceId:f.instanceId});
 const before=await f.app.repository.applicationState(),stored=await f.app.readSetup();
 const prepared=await f.app.inventory.prepareEntry({instanceId:f.instanceId});
 assert.equal(prepared.ready,true);
 assert.equal((await f.app.repository.applicationState()).state.generation,before.state.generation);
 await f.app.writeSetup(s=>{s.step='unrelated-matrix-observation';});
 const observed=await f.app.repository.applicationState();
 await f.app.inventory.enter({instanceId:f.instanceId,inspectionHandle:prepared.inspectionHandle,expectedRevision:stored.revision});
 const after=await f.app.repository.applicationState();
 assert.equal(after.state.generation,observed.state.generation);
 assert.deepEqual(after.snapshot.installations,observed.snapshot.installations);
 assert.deepEqual(after.snapshot.inspectionRecords,observed.snapshot.inspectionRecords);
 assert.equal((await f.app.readSetup()).welcomeEnteredAt,stored.welcomeEnteredAt);
 assert.equal((await f.app.inventory.read()).entry.allowed,true);
 assert.equal(await fs.readFile(path.join(f.instanceRoot,'data/config.yaml'),'utf8'),f.settings);
});
test('preparation cannot enter with a fabricated handle, another target, or modified files',async t=>{
 const f=await managedFixture(t,false);
 const prepared=await f.app.inventory.prepareEntry({instanceId:f.instanceId});
 assert.equal((await f.app.readSetup()).welcomeEnteredAt,undefined);
 assert.equal((await f.app.inventory.read()).installations.length,0);
 await assert.rejects(f.app.inventory.enter({instanceId:f.instanceId,inspectionHandle:'x'.repeat(43)}),{code:'inspection_handle_unknown'});
 await assert.rejects(f.app.inventory.enter({instanceId:'other',inspectionHandle:prepared.inspectionHandle}),{code:'inspection_handle_unknown'});
 await assert.rejects(f.app.inventory.prepareEntry({instanceId:'../outside'}),{code:'invalid_instance_id'});
 await assert.rejects(f.app.inventory.enter({instanceId:f.instanceId,inspectionHandle:{}}),{code:'invalid_inspection_handle'});
 await fs.appendFile(path.join(f.source,'hermes_cli/main.py'),'changed after preparation');
 await assert.rejects(f.app.inventory.enter({instanceId:f.instanceId,inspectionHandle:prepared.inspectionHandle}),{code:'inspection_files_changed'});
 assert.equal((await f.app.readSetup()).welcomeEnteredAt,undefined);
 assert.equal((await f.app.inventory.read()).installations.length,0);
});
test('prepared evidence cannot admit a changed installation object version',async t=>{
 const f=await managedFixture(t,true);
 await f.app.inventory.enter({instanceId:f.instanceId});
 const prepared=await f.app.inventory.prepareEntry({instanceId:f.instanceId});
 const {ApplicationCompiler}=await import('../../src/lib/application/compiler.mjs');
 const read=await f.app.repository.applicationState(),compiler=new ApplicationCompiler(f.app.repository,read);
 await compiler.typed('Host',{...read.snapshot.hosts[0],label:'Corrected host label'});
 await f.app.repository.commitBatch(await compiler.finish());
 await assert.rejects(f.app.inventory.enter({instanceId:f.instanceId,inspectionHandle:prepared.inspectionHandle}),{code:'inspection_subject_changed'});
});

test('v2 background preparation is read-only; explicit registration precedes fast returning entry',async t=>{
 const f=await managedFixture(t,true),before=await f.app.repository.applicationState();
 const first=await f.app.inventory.prepareWelcome({instanceId:f.instanceId});
 assert.equal(first.registrationRequired,true);assert.equal(first.ready,false);
 const unchanged=await f.app.repository.applicationState();assert.equal(unchanged.state.generation,before.state.generation);assert.equal(unchanged.snapshot.installations.length,0);assert.equal(unchanged.snapshot.sourceSnapshots.length,0);
 assert.equal((await f.app.readSetup()).welcomeEnteredAt,undefined);
 await f.app.inventory.enter({instanceId:f.instanceId});
 const registered=await f.app.repository.applicationState();let scans=0;const verify=f.app.inventory.verifier;f.app.inventory.verifier=(...args)=>{scans++;return verify(...args);};
 const prepared=await f.app.inventory.prepareWelcome({instanceId:f.instanceId});assert.equal(prepared.ready,true);assert.equal(scans,1);assert.ok(prepared.targetBinding);
 const entered=await f.app.inventory.checkWelcome(prepared.entryTicket,{consume:true});assert.equal(entered.entered,true);assert.equal(scans,1);
 assert.ok(!entered.timings.stages.some(s=>/validation|scan\.|Hash|persistence|queue\./.test(s.stage)));
 assert.equal((await f.app.repository.applicationState()).state.generation,registered.state.generation);
 assert.equal(await fs.readFile(path.join(f.instanceRoot,'data/config.yaml'),'utf8'),f.settings);
 assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.instanceRoot,'receipt.json'))),f.receipt);
 const api=await f.controller.get(f.request());
 const response=await f.controller.post(f.request(api.csrf),{schema:'zenith.hub-setup-action.v1',operation:'consume-entry',entryTicket:prepared.entryTicket});assert.equal(response.entered,true);
 await assert.rejects(f.controller.post(f.request(),{schema:'zenith.hub-setup-action.v1',operation:'consume-entry',entryTicket:prepared.entryTicket}));
 await assert.rejects(f.app.inventory.checkWelcome('x'.repeat(43)),{code:'entry_preparation_unknown'});
 await assert.rejects(f.app.inventory.checkWelcome({}),{code:'entry_preparation_unknown'});
 const safe=JSON.stringify(prepared.timings);assert.ok(!safe.includes(f.root));assert.ok(!safe.includes(prepared.entryTicket));
});
test('v2 tickets reject same-size source tampering with restored mtime and retain original evidence',async t=>{
 const f=await managedFixture(t,true);await f.app.inventory.enter({instanceId:f.instanceId});
 const prepared=await f.app.inventory.prepareWelcome({instanceId:f.instanceId}),file=path.join(f.source,'hermes_cli/main.py'),old=await fs.stat(file),bytes=await fs.readFile(file);
 bytes[0]^=1;await fs.writeFile(file,bytes);await fs.utimes(file,old.atime,old.mtime);
 await assert.rejects(f.app.inventory.checkWelcome(prepared.entryTicket,{consume:true}),{code:'entry_files_changed'});
 assert.equal((await f.app.repository.applicationState()).snapshot.installations.length,1);
});
test('v2 tickets reject receipt/config changes, object revisions and expiry without rescanning',async t=>{
 const f=await managedFixture(t,true);await f.app.inventory.enter({instanceId:f.instanceId});
 let p=await f.app.inventory.prepareWelcome({instanceId:f.instanceId});
 await fs.appendFile(path.join(f.instanceRoot,'data/config.yaml'),' ');
 await assert.rejects(f.app.inventory.checkWelcome(p.entryTicket),{code:'entry_files_changed'});
 p=await f.app.inventory.prepareWelcome({instanceId:f.instanceId});
 await fs.writeFile(path.join(f.instanceRoot,'receipt.json'),JSON.stringify({...f.receipt,descriptiveCorrection:true}),{mode:0o600});
 await assert.rejects(f.app.inventory.checkWelcome(p.entryTicket),{code:'entry_files_changed'});
 p=await f.app.inventory.prepareWelcome({instanceId:f.instanceId});
 await f.app.writeSetup(s=>{s.instances[0].config.modelName='changed-model';});
 await assert.rejects(f.app.inventory.checkWelcome(p.entryTicket),{code:'entry_repository_changed'});
 p=await f.app.inventory.prepareWelcome({instanceId:f.instanceId});
 const clock=f.app.clock;f.app.clock=()=>Date.now()+60000;
 await assert.rejects(f.app.inventory.checkWelcome(p.entryTicket),{code:'entry_preparation_expired'});
 f.app.clock=clock;
});
test('entry repository lease rejects representation tampering independently of database generation',async t=>{
 const f=await managedFixture(t,true);await f.app.inventory.enter({instanceId:f.instanceId});
 const {lease,read}=await f.app.repository.prepareEntryLease();
 const file=read.representationWitness.find(w=>!w.directory).path;
 const bytes=await fs.readFile(file);bytes[bytes.length-1]^=1;await fs.writeFile(file,bytes);
 await assert.rejects(f.app.repository.checkEntryLease(lease),{code:'entry_files_changed'});
});
test('entry lease rejects external SQL changes without a generation bump and raw database edits',async t=>{
 const f=await managedFixture(t,true);await f.app.inventory.enter({instanceId:f.instanceId});
 let prepared=await f.app.inventory.prepareWelcome({instanceId:f.instanceId});
 const {DatabaseSync}=await import('node:sqlite'),file=path.join(f.root,'objects/objects.sqlite'),db=new DatabaseSync(file),originalId=db.prepare('SELECT repository_id AS id FROM hub_store_state').get().id;
 try{db.prepare("UPDATE hub_store_state SET repository_id=repository_id||'/external-change'").run();}finally{db.close();}
 await assert.rejects(f.app.inventory.checkWelcome(prepared.entryTicket),{code:'entry_repository_changed'});
 await assert.rejects(f.app.repository.applicationState(),{code:'repository_identity_changed'});
 const restored=new DatabaseSync(file);restored.prepare('UPDATE hub_store_state SET repository_id=?').run(originalId);restored.close();
 // A raw edit bypasses SQLite's data_version: kernel ctime/inode witnesses remain mandatory.
 const {lease}=await f.app.repository.prepareEntryLease();const stat=await fs.stat(file),bytes=await fs.readFile(file);await fs.writeFile(file,bytes);await fs.utimes(file,stat.atime,stat.mtime);
 await assert.rejects(f.app.repository.checkEntryLease(lease),{code:'entry_files_changed'});
});

test('v3 navigation reuses one content scan beyond inspection expiry and unrelated generations',async t=>{
 const f=await managedFixture(t,true);await f.app.inventory.enter({instanceId:f.instanceId});
 const verify=f.app.inventory.verifier;let scans=0;f.app.inventory.verifier=(...args)=>{scans++;return verify(...args);};
 const before=await f.app.repository.applicationState();let time=Date.now();f.app.clock=()=>time;
 const p=await f.app.inventory.prepareNavigation({instanceId:f.instanceId});assert.equal(p.schema,'zenith.hub-entry-preparation.v3');assert.equal(p.ready,true);assert.equal(scans,1);
 for(let i=0;i<41;i++){time+=3000;const c=await f.app.inventory.checkNavigation(p.entryTicket);assert.ok(Date.parse(c.validUntil)>time);}
 await f.app.writeSetup(s=>{s.step='unrelated-observation';});
 await f.app.inventory.checkNavigation(p.entryTicket,{consume:true});
 const again=await f.app.inventory.prepareNavigation({instanceId:f.instanceId});assert.equal(again.ready,true);assert.equal(scans,1);assert.equal(again.contentVerifiedAt,p.contentVerifiedAt);
 await assert.rejects(f.app.inventory.register(p.entryTicket),{code:'inspection_handle_unknown'});
 const after=await f.app.repository.applicationState();assert.deepEqual(after.snapshot.inspectionRecords,before.snapshot.inspectionRecords);assert.deepEqual(after.snapshot.installations,before.snapshot.installations);
 assert.equal(await fs.readFile(path.join(f.instanceRoot,'data/config.yaml'),'utf8'),f.settings);
});
test('v3 navigation rejects configuration, version and native metadata changes; explicit recheck scans',async t=>{
 const f=await managedFixture(t,true);await f.app.inventory.enter({instanceId:f.instanceId});let p=await f.app.inventory.prepareNavigation({instanceId:f.instanceId});
 const verify=f.app.inventory.verifier;let scans=0;f.app.inventory.verifier=(...args)=>{scans++;return verify(...args);};
 await f.app.inventory.prepareNavigation({instanceId:f.instanceId,fresh:true});assert.equal(scans,1);
 await fs.appendFile(path.join(f.instanceRoot,'data/config.yaml'),' ');await assert.rejects(f.app.inventory.checkNavigation(p.entryTicket),{code:'entry_files_changed'});
 p=await f.app.inventory.prepareNavigation({instanceId:f.instanceId});await f.app.writeSetup(s=>{s.instances[0].config.modelName='new-model';});await assert.rejects(f.app.inventory.checkNavigation(p.entryTicket),{code:'inspection_subject_changed'});
 p=await f.app.inventory.prepareNavigation({instanceId:f.instanceId});await fs.chmod(path.join(f.source,'hermes_cli'),0o777);await assert.rejects(f.app.inventory.checkNavigation(p.entryTicket),{code:'entry_files_changed'});await assert.rejects(f.app.inventory.prepareNavigation({instanceId:f.instanceId}),{code:'hermes_installation_required'});
});
test('v3 preparation coalesces, stays read-only and retains v1/v2 registration boundaries',async t=>{
 const f=await managedFixture(t,true),api=await f.controller.get(f.request());const before=await f.app.repository.applicationState();
 const first=await f.controller.post(f.request(api.csrf),{schema:'zenith.hub-setup-action.v1',operation:'prepare-entry',entryVersion:3,instanceId:f.instanceId});assert.equal(first.registrationRequired,true);assert.equal((await f.app.repository.applicationState()).state.generation,before.state.generation);
 await f.app.inventory.enter({instanceId:f.instanceId});let scans=0;const verify=f.app.inventory.verifier;f.app.inventory.verifier=(...a)=>{scans++;return verify(...a);};
 const [a,b]=await Promise.all([f.app.inventory.prepareNavigation({instanceId:f.instanceId}),f.app.inventory.prepareNavigation({instanceId:f.instanceId})]);assert.equal(a.entryTicket,b.entryTicket);assert.ok(scans<=1);
 const c=await f.controller.post(f.request(api.csrf),{schema:'zenith.hub-setup-action.v1',operation:'consume-entry',entryTicket:a.entryTicket});assert.equal(c.schema,'zenith.hub-entry-check.v3');assert.equal(c.entered,true);
 await assert.rejects(f.app.inventory.enter({instanceId:f.instanceId,inspectionHandle:a.entryTicket}),{code:'inspection_handle_unknown'});
 const time=f.app.clock;f.app.clock=()=>Date.now()+40000;await assert.rejects(f.app.inventory.checkNavigation(a.entryTicket),{code:'entry_preparation_expired'});f.app.clock=time;
});
