/** Design-level synthetic verification only. SQL is :memory:; no live files/credentials/services are opened. */
import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';
import Ajv2020 from 'ajv/dist/2020.js';import addFormats from 'ajv-formats';
import {classifyPresence,effectivePresence} from './presence-prototype.mjs';
import {planLegacy,applySyntheticPlan} from './migration-prototype.mjs';
import {schemaDescriber} from './schema-shapes.mjs';import {digest} from './rdf-contract.mjs';
const root=path.resolve('docs/hub-application-db-draft'),read=async f=>JSON.parse(await fs.readFile(path.join(root,f),'utf8')),checks=[];
async function check(name,fn){await fn();checks.push({name,passed:true});}
const schema=await read('schema.json'),api=await read('api.schema.json'),commit=await read('commit.schema.json'),core=JSON.parse(await fs.readFile('profiles/object-store/ontology/zenith-0.1.0/schemas/core.schema.json','utf8'));
const ajv=addFormats(new Ajv2020({strictSchema:true,strictTypes:false,allowUnionTypes:true,allErrors:true}));for(const doc of [core,schema,api,commit])ajv.addSchema(doc);
await check('all API and internal commit schema definitions compile',()=>{for(const doc of [api,commit])for(const key of Object.keys(doc.$defs))ajv.compile({$ref:doc.$id+'#/$defs/'+key});ajv.compile({$ref:commit.$id});});
const review={schema:'zenith.hub.review-request.v2',idempotencyKey:'example-review',expectedGeneration:1,expectedObjects:[],expectedRecords:[],command:{action:'register-existing',payload:{softwareRef:'urn:example:software:hermes',inspectionHandle:'opaque-inspection'}}};
const validReview=ajv.compile({$ref:api.$id+'#/$defs/ReviewRequest'});
await check('register-existing request is closed and carries no storage root',()=>{assert.ok(validReview(review));assert.equal(validReview({...review,root:'/untrusted'}),false);assert.equal(validReview({...review,command:{...review.command,payload:{...review.command.payload,present:true}}}),false);});
await check('generic profile request rejects AI-specific fields',()=>{const request=structuredClone(review);request.command={action:'upsert-profile',payload:{softwareRef:'urn:example:software:generic',name:'config',profileKind:'generic',mode:'create-managed',modelBinding:{modelName:'synthetic',providerId:'example'}}};assert.equal(validReview(request),false);request.command.payload.profileKind='hermes';assert.ok(validReview(request));});
await check('connection credential handles stay opaque strings',()=>{const request=structuredClone(review);request.command={action:'save-connection',payload:{label:'Connection',targetRef:'urn:example:service',targetScope:'external-unresolved',adapterRef:'devgraph',endpoint:'http://127.0.0.1:4220',enabled:false,credentialRef:'private-handle'}};assert.ok(validReview(request));request.command.payload.credentialRef={secret:'not-allowed'};assert.equal(validReview(request),false);});
await check('client cannot submit a managed installer outcome as a public command',()=>{assert.equal(validReview({...review,command:{action:'record-install-outcome',payload:{installed:true}}}),false);});
await check('internal operational-only batch is specified independently of RDF units',()=>{const validate=ajv.compile({$ref:commit.$id});assert.ok(validate({schema:'zenith.hub-repository-batch.draft.v6',idempotencyKey:'example',expectedGeneration:1,definitionSetId:'urn:example:definitions',unitWrites:[],retireUnits:[],objectWrites:[],appWrites:[],referenceBindings:[],inspectionWrites:[]}));});
const describe=schemaDescriber(new Map([schema,core].map(d=>[d.$id,d]))),shape=n=>describe.describe({$ref:'#/$defs/'+n},schema);
await check('every logical record field has an explicit physical mapping',async()=>{const mapping=await read('physical-mapping.json');for(const [name,columns]of Object.entries(mapping.records))assert.deepEqual(Object.keys(columns).sort(),Object.keys(shape(name).fields).sort(),name);});
await check('diagram scalar types follow schemas rather than Ref suffixes',()=>{assert.equal(shape('SoftwareCatalogEntry').fields.catalogId.label,'IRI');for(const field of ['adapterRef','credentialRef','endpointPolicyRef'])assert.equal(shape('Connection').fields[field].label,'string');});
await check('diagram arrays and external schema structures are resolved',()=>{assert.equal(shape('ServiceInstance').fields.hostRefs.label,'IRI[]');assert.equal(shape('SoftwareBuild').fields.content.label,'ArtifactRef');});
await check('diagram composition preserves optional Hermes specialization',()=>{const combined=describe.describe({oneOf:[{$ref:'#/$defs/ConfigurationProfile'},{$ref:'#/$defs/HermesConfigurationProfile'}]},schema);assert.ok(combined.fields.modelBinding);assert.ok(!combined.required.has('modelBinding'));assert.ok(combined.required.has('name'));});
await check('diagram union, cycle and unresolved-reference fallbacks are honest',()=>{const recursive={$id:'urn:example:recursive',$defs:{Node:{type:'object',properties:{next:{$ref:'#/$defs/Node'}}}}};const resolver=schemaDescriber(new Map([[recursive.$id,recursive]]));assert.equal(resolver.describe({$ref:'#/$defs/Node'},recursive).fields.next.kind,'recursive');assert.equal(resolver.describe({$ref:'urn:missing'},recursive).kind,'unknown');assert.equal(resolver.describe({oneOf:[{type:'string'},{type:'integer'}]},recursive).label,'string_or_integer');});
const now=Date.parse('2026-11-22T19:00:00Z'),proof={bootId:'boot',observedAt:new Date(now).toISOString(),validUntil:new Date(now+30000).toISOString(),state:'present'};
await check('inspection errors and incomplete scopes mean unknown, not absent',()=>{for(const outcome of ['inaccessible','partial','unsupported-format'])assert.equal(classifyPresence({completeScope:true,candidates:[{outcome}]}),'unknown');assert.equal(classifyPresence({completeScope:false,candidates:[{outcome:'not-found'}]}),'unknown');});
await check('presence classification distinguishes verified copy and scoped absence',()=>{assert.equal(classifyPresence({completeScope:true,candidates:[{outcome:'not-found'}]}),'absent');assert.equal(classifyPresence({completeScope:false,candidates:[{outcome:'verified'}]}),'present');});
await check('fresh inspection permits presence without profiles or running service',()=>{assert.equal(effectivePresence(proof,{bootId:'boot',wallNow:now+1000,monotonicAgeMs:1000,fingerprintMatches:true}),'present');});
await check('expired, changed, rebooted or clock-anomalous proof is unknown',()=>{const opts={bootId:'boot',wallNow:now+1000,monotonicAgeMs:1000,fingerprintMatches:true};for(const change of [{bootId:'new'},{wallNow:now+30001},{monotonicAgeMs:-1},{fingerprintMatches:false},{wallNow:now-6000}])assert.equal(effectivePresence(proof,{...opts,...change}),'unknown');});
const legacy=await read('legacy-example.json'),before=JSON.stringify(legacy),plan=planLegacy(legacy);
await check('migration planning is deterministic and does not mutate legacy metadata',()=>{assert.deepEqual(planLegacy(legacy),plan);assert.equal(JSON.stringify(legacy),before);});
await check('legacy receipt and partial install never become fresh presence proof',()=>{assert.ok(plan.installations.every(i=>i.presence==='unknown'&&i.needsInspection&&i.management==='external'));assert.ok(plan.installations.some(i=>i.partial));});
await check('migration retains native handles and external ownership without fake services',()=>{assert.equal(plan.profiles[0].credentialHandle,legacy.nativeProfiles[0].credentialHandle);assert.equal(plan.profiles[0].historyOwner,'hermes');assert.ok(plan.connections.every(c=>c.lifecycle==='external'&&c.processControl===false&&c.localInstallationRef===null));assert.deepEqual(plan.ordinaryObjects,legacy.ordinaryObjects);assert.deepEqual(plan.legacyObservations,legacy.legacyProjectionObjects);assert.equal(plan.services.length,0);});
await check('synthetic migration replay survives restart without duplicate identities',()=>{const first=applySyntheticPlan({},plan),restarted=JSON.parse(JSON.stringify(first)),second=applySyntheticPlan(restarted,plan);assert.equal(second.replayed,true);assert.deepEqual(second.aliases,first.aliases);assert.deepEqual(second.installations,first.installations);});
await check('conflicting legacy identities and changed-source apply require review',()=>{const copy=structuredClone(legacy);copy.setup.instances.push(copy.setup.instances[0]);assert.throws(()=>planLegacy(copy),/legacy_identity_conflict/);assert.throws(()=>applySyntheticPlan({sourceDigest:'other'},plan),/migration_delta_requires_review/);});
const db=new DatabaseSync(':memory:');db.exec('PRAGMA foreign_keys=ON; CREATE TABLE objects(id TEXT PRIMARY KEY); CREATE TABLE units(id TEXT PRIMARY KEY); INSERT INTO objects VALUES(\'urn:legacy:preserve\'); PRAGMA user_version=2;');
for(const file of ['migrations/003-revision-ledger.sql','migrations/004-application-projections.sql','migrations/005-application-state.sql'])db.exec(await fs.readFile(path.join(root,file),'utf8'));
await check('proposed additive DDL preserves legacy tables and reaches user_version 5 in memory',()=>{assert.equal(db.prepare('PRAGMA user_version').get().user_version,5);assert.equal(db.prepare('SELECT id FROM objects').get().id,'urn:legacy:preserve');});
const H='a'.repeat(64),B='b'.repeat(64),C='c'.repeat(64);
db.prepare('INSERT INTO hub_commits VALUES(?,?,?,?,?,?)').run('urn:commit:1','key',H,1,'{}','2026-11-22T19:00:00Z');for(const h of [H,B,C])db.prepare('INSERT INTO hub_files VALUES(?,?,?,?)').run(h,h+'.json',0,'application/json');
db.prepare('INSERT INTO hub_definition_sets VALUES(?,?)').run('urn:defs',H);db.prepare('INSERT INTO hub_object_identities VALUES(?)').run('urn:object');db.prepare('INSERT INTO hub_rdf_unit_versions VALUES(?,?,?,?,?,?)').run('urn:unit',1,H,H,'synthetic only','urn:commit:1');db.prepare('INSERT INTO hub_rdf_unit_members VALUES(?,?,?)').run('urn:unit',1,'urn:object');db.prepare('INSERT INTO hub_object_versions(object_id,object_revision,unit_id,unit_revision,jsonld_sha256,bindings_sha256,definition_set_id,admission,mapping_id,mapping_sha256,commit_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)').run('urn:object',1,'urn:unit',1,H,B,'urn:defs','observation',null,null,'urn:commit:1');
await check('exact object and unit composite foreign keys reject dangling/mismatched versions',()=>{assert.throws(()=>db.prepare('INSERT INTO hub_current_objects VALUES(?,?,?,?)').run('urn:object',2,'urn:unit',1));db.prepare('INSERT INTO hub_current_units VALUES(?,?)').run('urn:unit',1);db.prepare('INSERT INTO hub_current_objects VALUES(?,?,?,?)').run('urn:object',1,'urn:unit',1);});
await check('commit idempotency and alias uniqueness are physical constraints',()=>{assert.throws(()=>db.prepare('INSERT INTO hub_commits VALUES(?,?,?,?,?,?)').run('urn:commit:2','key',H,2,'{}','now'));db.prepare('INSERT INTO hub_identity_aliases VALUES(?,?,?,?)').run('legacy','same','urn:object',H);assert.throws(()=>db.prepare('INSERT INTO hub_identity_aliases VALUES(?,?,?,?)').run('legacy','same','urn:object',H));});
await check('exact historical reference cannot name a missing stored revision',()=>{assert.throws(()=>db.prepare('INSERT INTO hub_reference_bindings VALUES(?,?,?,?,?,?,?)').run('application','urn:operation',1,'/receiptRefs','urn:object','object-version',9));});
await check('legacy admission is preserved only through explicit read-only carryover',()=>{assert.throws(()=>db.prepare("UPDATE hub_object_versions SET admission='infrastructure'").run());db.prepare("UPDATE hub_object_versions SET admission='infrastructure',legacy_read_only=1").run();assert.equal(db.prepare('SELECT legacy_read_only FROM hub_object_versions').get().legacy_read_only,1);});
await check('external service state cannot claim a managed running target',()=>{db.prepare('INSERT INTO hub_record_heads VALUES(?,?,?)').run('ServiceInstance','urn:object',1);assert.throws(()=>db.prepare('INSERT INTO hub_service_state(object_id,management,desired_state) VALUES(?,?,?)').run('urn:object','external','running'));db.prepare('INSERT INTO hub_service_state(object_id,management,desired_state) VALUES(?,?,?)').run('urn:object','external','unmanaged');});
await check('all physical foreign keys remain consistent in the synthetic database',()=>{assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);});db.close();
const model=await read('diagrams/model.json'),physical=await read('diagrams/physical-model.json');
await check('diagram provenance matches every material schema/generator/ontology/DDL input',async()=>{for(const [name,sha]of Object.entries(model.sourceHashes)){const file=name.startsWith('profiles/')?path.resolve(name):path.join(root,name);assert.equal(digest(await fs.readFile(file)),sha);}assert.equal(model.schemaWarnings.length,0);for(const e of physical.edges){assert.ok(physical.tables.includes(e.from));assert.ok(physical.tables.includes(e.to));}});
await check('unrelated inputs and published ontology remain unchanged; qualified follow-ups retain exact pins',async()=>{const before=await read('integration-inputs.json'),allowed=new Set(['src/lib/setup/catalog.mjs','src/lib/objects/application.mjs','profiles/setup/catalog.schema.json','src/lib/resource-registry.mjs','src/lib/resource-controller.mjs','src/lib/setup/objects.mjs','src/lib/setup/state.mjs','src/lib/setup/controller.d.mts','src/lib/setup/controller.mjs','src/lib/setup/runtime.ts','src/app/api/objects/route.ts','src/app/api/resources/route.ts','src/lib/objects/open-store.mjs','src/lib/objects/read-model.mjs','src/lib/objects/repository.mjs','src/lib/objects/controller.mjs','src/lib/objects/versions.mjs','src/lib/objects/repository-state.mjs','src/lib/objects/application-pin.mjs','src/lib/hub/controller.mjs','profiles/application-db/field-ownership.json','profiles/application-db/api.schema.json','profiles/application-db/commit.schema.json','profiles/application-db/manifest.json','profiles/application-db/schema.json','profiles/application-db/physical-mapping.json','profiles/application-db/004-application-projections.sql','scripts/operator.mjs']);const qualified=await publicationPins('integration-inputs.json',before);for(const [file,sha]of Object.entries(before.inputs))if(!allowed.has(file))assert.equal(digest(await fs.readFile(file)),qualified.get(file)||sha,file);const baseline=await read('source-baseline.json');for(const [file,sha]of Object.entries(baseline.unchangedRuntimeInputs))if(file.startsWith('profiles/object-store/'))assert.equal(digest(await fs.readFile(file)),sha,file);});
await check('catalog slice preserves base definition pins, published ontologies, native adapters and ongoing UI',async()=>{const before=await read('catalog/input-baseline.json'),allowed=new Set(['src/lib/setup/controller.mjs','src/lib/setup/catalog.mjs','src/lib/objects/repository.mjs','src/lib/objects/application.mjs','src/lib/objects/versions.mjs','src/lib/objects/repository-state.mjs','src/lib/application/compiler.mjs','src/lib/application/migration.mjs','src/lib/application/database.mjs','src/lib/hub/controller.mjs','profiles/setup/catalog.schema.json','scripts/hub.mjs','next.config.ts','package.json']);const qualified=await publicationPins('catalog/input-baseline.json',before);for(const [file,sha]of Object.entries(before.inputs))if(!allowed.has(file))assert.equal(digest(await fs.readFile(file)),qualified.get(file)||sha,file);});
await check('runtime contracts mirror review semantics under their separate internal version identifiers',async()=>{const normalize=s=>s.replaceAll(':draft:6',':v1').replaceAll('.draft.v6','.v1');for(const name of ['schema.json','commit.schema.json','api.schema.json','field-ownership.json','reference-policy.json','physical-mapping.json','application-relations.jsonld'])assert.deepEqual(JSON.parse(normalize(await fs.readFile(path.join(root,name),'utf8'))),JSON.parse(await fs.readFile(path.resolve('profiles/application-db',name),'utf8')),name);});
await check('inspection writes require typed server proof metadata and no caller handle field',()=>{const validate=ajv.compile({$ref:commit.$id}),b={schema:'zenith.hub-repository-batch.draft.v6',idempotencyKey:'inspection',expectedGeneration:0,definitionSetId:'urn:defs',unitWrites:[],retireUnits:[],objectWrites:[],appWrites:[],referenceBindings:[],inspectionWrites:[{inspectionHandle:'caller-string',present:true}]};assert.equal(validate(b),false);delete b.inspectionWrites;assert.equal(validate(b),false);});
const report={status:'draft-6-design-synthetic-checks',checks,liveDataTouched:false,sqlExecution:':memory: only',limits:['Pure presence policy, not native installation inspection','Synthetic migration identity/replay, not full conversion','DDL and schema validation, not HTTP integration or crash/power-loss qualification','Mermaid source/type/provenance checks; no layout renderer available']};await fs.writeFile(path.join(root,'design-validation.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({status:report.status,passed:checks.length,limits:report.limits},null,2));

// Keep each historical snapshot intact; exact follow-up pins never grant a broad path exemption.
async function publicationPins(name,before){
 const ledger=await read('publication-inputs.json');assert.equal(ledger.schema,'zenith.hub-publication-input-updates.v1');
 const baseline=ledger.baselines[name];assert.ok(baseline,name);assert.equal(baseline.sha256,digest(await fs.readFile(path.join(root,name))));
 const qualified=new Map();for(const update of baseline.updates){assert.ok(Object.hasOwn(before.inputs,update.path),update.path);assert.equal(update.previousSha256,before.inputs[update.path],update.path);assert.match(update.sha256,/^[a-f0-9]{64}$/);assert.ok(update.reason&&update.evidence?.length,update.path);assert.ok(!qualified.has(update.path),update.path);qualified.set(update.path,update.sha256);}
 const follow=await read('matrix-inputs.json');assert.equal(follow.schema,'zenith.hub-matrix-input-updates.v1');assert.equal(follow.previousLedgerSha256,digest(await fs.readFile(path.join(root,'publication-inputs.json'))));const next=follow.baselines[name];assert.equal(next.sha256,baseline.sha256);for(const update of next.updates){assert.ok(Object.hasOwn(before.inputs,update.path));assert.equal(update.previousSha256,qualified.get(update.path)||before.inputs[update.path]);assert.match(update.sha256,/^[a-f0-9]{64}$/);assert.ok(update.reason&&update.evidence?.length);qualified.set(update.path,update.sha256);}const workspace=await read('workspace-inputs.json');
 assert.equal(workspace.schema,'zenith.hub-workspace-input-updates.v1');
 assert.equal(workspace.previousLedgerSha256,digest(await fs.readFile(path.join(root,'matrix-inputs.json'))));
 const current=workspace.baselines[name];
 assert.equal(current.sha256,baseline.sha256);
 await applyUpdates(current.updates);
 const processInputs=await read('process-inputs.json');
 assert.equal(processInputs.schema,'zenith.hub-process-input-updates.v1');
 assert.equal(processInputs.previousLedgerSha256,digest(await fs.readFile(path.join(root,'workspace-inputs.json'))));
 assert.deepEqual(Object.keys(processInputs.baselines).sort(),Object.keys(workspace.baselines).sort());
 await applyUpdates([...processInputs.shared,...processInputs.baselines[name]]);
 const release=await read('release-inputs.json');
 assert.equal(release.schema,'zenith.hub-release-input-updates.v1');
 assert.equal(release.previousLedgerSha256,digest(await fs.readFile(path.join(root,'process-inputs.json'))));
 assert.deepEqual(Object.keys(release.baselines).sort(),Object.keys(processInputs.baselines).sort());
 await applyUpdates(release.baselines[name]);
 const presentation=await read('presentation-inputs.json');
 assert.equal(presentation.schema,'zenith.hub-presentation-input-updates.v1');
 assert.equal(presentation.previousLedgerSha256,digest(await fs.readFile(path.join(root,'release-inputs.json'))));
 assert.deepEqual(Object.keys(presentation.baselines).sort(),Object.keys(release.baselines).sort());
 await applyUpdates(presentation.baselines[name]);
 const configuration=await read('configuration-inputs.json');
 assert.equal(configuration.schema,'zenith.hub-configuration-input-updates.v1');
 assert.equal(configuration.previousLedgerSha256,digest(await fs.readFile(path.join(root,'presentation-inputs.json'))));
 assert.deepEqual(Object.keys(configuration.baselines).sort(),Object.keys(presentation.baselines).sort());
 await applyUpdates(configuration.baselines[name]);
 const entry=await read('entry-inputs.json');
 assert.equal(entry.schema,'zenith.hub-entry-input-updates.v1');
 assert.equal(entry.previousLedgerSha256,digest(await fs.readFile(path.join(root,'configuration-inputs.json'))));
 assert.deepEqual(Object.keys(entry.baselines).sort(),Object.keys(configuration.baselines).sort());
 await applyUpdates(entry.baselines[name]);
 const readCache=await read('read-cache-inputs.json');
 assert.equal(readCache.schema,'zenith.hub-read-cache-input-updates.v1');
 assert.equal(readCache.previousLedgerSha256,digest(await fs.readFile(path.join(root,'entry-inputs.json'))));
 assert.deepEqual(Object.keys(readCache.baselines).sort(),Object.keys(entry.baselines).sort());
 await applyUpdates(readCache.baselines[name]);
 const navigation=await read('navigation-inputs.json');
 assert.equal(navigation.schema,'zenith.hub-navigation-input-updates.v1');
 assert.equal(navigation.previousLedgerSha256,digest(await fs.readFile(path.join(root,'read-cache-inputs.json'))));
 assert.deepEqual(Object.keys(navigation.baselines).sort(),Object.keys(readCache.baselines).sort());
 await applyUpdates(navigation.baselines[name]);
 const dependencies=await read('dependency-security-inputs.json');
 assert.equal(dependencies.schema,'zenith.hub-dependency-security-input-updates.v1');
 assert.equal(dependencies.previousLedgerSha256,digest(await fs.readFile(path.join(root,'navigation-inputs.json'))));
 assert.deepEqual(Object.keys(dependencies.baselines).sort(),Object.keys(navigation.baselines).sort());
 await applyUpdates(dependencies.baselines[name]);
 const settings=await read('settings-inspector-inputs.json');
 assert.equal(settings.schema,'zenith.hub-settings-inspector-input-updates.v1');
 assert.equal(settings.previousLedgerSha256,digest(await fs.readFile(path.join(root,'dependency-security-inputs.json'))));
 assert.deepEqual(Object.keys(settings.baselines).sort(),Object.keys(dependencies.baselines).sort());
 await applyUpdates(settings.baselines[name]);
 for(const [file,sha] of qualified)assert.equal(digest(await fs.readFile(file)),sha,file);
 return qualified;

 async function applyUpdates(updates){
   const seen=new Set();
   for(const update of updates){
     assert.ok(Object.hasOwn(before.inputs,update.path),update.path);
     assert.ok(!seen.has(update.path),update.path);
     seen.add(update.path);
     assert.equal(update.previousSha256,qualified.get(update.path)||before.inputs[update.path],update.path);
     assert.match(update.sha256,/^[a-f0-9]{64}$/);
     assert.ok(update.reason && update.evidence?.length,update.path);
     for(const file of update.evidence)await fs.access(file);
     qualified.set(update.path,update.sha256);
   }
 }
}
