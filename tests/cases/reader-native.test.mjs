import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync,backup} from 'node:sqlite';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {testPythonExecutable} from './fixtures/test-python.mjs';
import {run} from '../../src/lib/requests/service.mjs';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {closeApplication} from '../../src/lib/application/owner.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {InboxRepository,inboxRequestId} from '../../src/lib/requests/inbox-repository.mjs';
import {matrixIntent} from '../../src/lib/requests/controller.mjs';
import {sourceIdentity} from '../../src/lib/requests/contracts.mjs';
import {newCaseOperation,publishCase,caseOperationKey} from '../../src/lib/requests/case-conversion.mjs';
import {RequestsStore} from '../../src/lib/requests/store.mjs';
import {healthKey,roomKey,receiverKey,operationKey} from '../../src/lib/requests/operations.mjs';
import {withIntakeLock} from '../../src/lib/requests/operation-lock.mjs';
import {createNativeCaseReaderBackup} from '../../src/lib/cases/reader-backup.mjs';
import {CaseSourceRepository} from '../../src/lib/cases/source-repository.mjs';
import {createLocalCaseAccess} from '../../src/lib/cases/local-access.mjs';
import {casesControllerForEnv} from '../../src/lib/cases/runtime.mjs';
import {retainedCaseReaderMappings} from '../../src/lib/cases/reader-setup.mjs';
import {createNativeFreshCaseStoreSetup} from '../../src/lib/cases/fresh-store-setup.mjs';
import {createCaseReaderNativePorts,createNativeCaseReaderSetup,retainedNativeCaseReaderState} from '../../src/lib/cases/reader-native.mjs';
import {casesCLI} from '../../scripts/cases.mjs';
import {stableJSON} from '../../src/lib/objects/bundle.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex');
const wheelDir=process.env.ZENITH_CASE_READER_TEST_WHEELS;
const realTest={skip:!wheelDir};
const r5WheelDir=process.env.ZENITH_CASE_READER_TEST_R5_WHEELS;
const namespace='f'.repeat(20);
async function write(file,value){await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});await fs.writeFile(file,value,{mode:0o600});}
async function softwareFixture(t,selectedWheelDir=wheelDir){
 const parent=process.env.ZENITH_CASE_READER_TEST_ROOT||await fs.realpath(os.tmpdir());assert.equal(await fs.realpath(parent),parent);const parentStat=await fs.lstat(parent);if(process.env.ZENITH_CASE_READER_TEST_ROOT){assert.equal(parentStat.mode&0o022,0);assert.equal(parentStat.uid,process.getuid());}
 const root=await fs.realpath(await fs.mkdtemp(path.join(parent,'hub-native-reader-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.chmod(root,0o700);
 const ports=createCaseReaderNativePorts(),wheels=[];
 for(const name of (await fs.readdir(selectedWheelDir)).filter(n=>n.endsWith('.whl')).sort()){const file=path.join(selectedWheelDir,name);wheels.push({path:file,sha256:sha(await fs.readFile(file))});}
 const input={destination:path.join(root,'installed'),python:testPythonExecutable(),wheels,source:{kind:'unknown'}};
 await assert.rejects(ports.packagePlan({...input,source:{repository:'test://unverified-label',commit:'a'.repeat(40)}}),{code:'case_reader_source_evidence_invalid'});
 const plan=await ports.packagePlan(input);assert.deepEqual(plan.source,{kind:'unknown'});
 assert.deepEqual(await fs.readdir(root),[]);
 await assert.rejects(ports.packageApply(plan,'0'.repeat(64)),{code:'case_reader_package_review_required'});assert.deepEqual(await fs.readdir(root),[]);
 const selection=await ports.packageApply(plan,plan.reviewId),verified=await ports.verifySoftware(selection);
 assert.deepEqual(verified.provenance.source,{kind:'unknown'});
 assert.ok(verified.files.some(f=>f.path.endsWith('service_management/store_identity.py')));
 assert.deepEqual(await ports.packageApply(plan,plan.reviewId),selection);
 await write(path.join(root,'.native-test-root.json'),JSON.stringify({schema:'zenith.hub-native-test-root.v1',root}));
 return {root,ports,plan,selection,python:verified.software.python,verified};
}
async function appFixture(t,{emptyIntake=null,missingStore=false,bootstrapBackup=false,wheelsDirectory=wheelDir}={}){
 if(bootstrapBackup)assert.ok(missingStore&&emptyIntake==='configured-receiver');
 const f=await softwareFixture(t,wheelsDirectory),app=await HubApplication.open({setupRoot:f.root,dataDir:path.join(f.root,'hub-objects')});await app.initialize({setup:emptySetup(),resources:emptyResources()});t.after(()=>app.close());
 const repo=new InboxRepository(app),inboxId='urn:test:inbox:reader',source={homeserverId:'urn:test:homeserver',roomId:'!reader:example.test',eventId:'$request'};
 const database=path.join(f.root,bootstrapBackup?'request-intake/service.sqlite':'service.sqlite'),admission={namespace,subject:'hub-matrix-'+namespace,storeId:'urn:zenith:hub:service-store:'+(emptyIntake?'d'.repeat(64):sha(database)),keyId:sha('e'.repeat(64)),policyId:'policies/'+namespace+'.json',requestIriBase:'urn:zenith:hub:receiver:'+namespace+':requests:'};
 const receiver={id:namespace,admission,activationId:'fixture-activation',binding:'fixture-binding',software:{python:f.python,root:f.selection.root},instanceId:'fixture-matrix',accountKey:'fixture-account',roomId:source.roomId,userId:'@fixture:example.test'};
 const native=async(subject,commands)=>run(f.python,['-I','-B',path.resolve('tests/cases/fixtures/reader-native-owner.py')],{operation:'commands',database,subject,commands});
 let op=null;
 if(emptyIntake){
  // Create only a disposable legacy-schema store, with no business command.
  if(!missingStore)assert.deepEqual(await native(admission.subject,[]),[]);
  if(['legacy-migration','unmigrated-legacy'].includes(emptyIntake)){
   await new RequestsStore(app).saveConfig({id:namespace,instanceId:receiver.instanceId,roomId:source.roomId,roomName:'Disposable intake',binding:receiver.binding,accountKey:receiver.accountKey,userId:receiver.userId,deviceId:'PRESERVED',software:receiver.software,cursor:'empty-original-cursor',enabled:false,enabledAt:new Date().toISOString(),includeOwnMessages:false});
   if(emptyIntake==='legacy-migration')await repo.migrateLegacy({inboxId,label:'Disposable intake',homeserverId:source.homeserverId,admission});
  }else{
   const view=await repo.create({id:inboxId,label:'Disposable intake'}),createdAt=new Date().toISOString(),operation={schema:'zenith.hub-inbox-operation.v2',id:'empty-room-provision',kind:'room',state:'complete',inboxId,instanceId:receiver.instanceId,label:'Disposable intake',reviewId:'empty-room-review',createdAt,roomId:source.roomId};
   await repo.update((_read,c)=>{
    c.document(operationKey(operation.id),'application',operation);
    c.document(roomKey(inboxId),'application',{schema:'zenith.hub-inbox-room.v2',inboxRef:view.inboxRef,homeserverId:source.homeserverId,roomId:source.roomId,roomName:'Disposable intake',encrypted:true,endpoint:'https://matrix.example.test',instanceId:receiver.instanceId,provisionOperationId:operation.id});
    c.document(receiverKey(inboxId),'application',{schema:'zenith.hub-inbox-receiver.v2',policyVersion:2,...receiver,inboxId,homeserverId:source.homeserverId,roomName:'Disposable intake',deviceId:'PRESERVED',includeOwnMessages:false,cursor:'empty-original-cursor',enabled:!bootstrapBackup,enabledAt:createdAt});
    if(bootstrapBackup)c.document(healthKey(inboxId),'application',{state:'receiving',error:null,checkedAt:createdAt});
   });
  }
 }else{
 await repo.create({id:inboxId,label:'Disposable intake'});
 const pending=matrixIntent(receiver,{event_id:source.eventId,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:1,content:{msgtype:'m.text',body:'Prepare a synthetic quote'}});
 const identity=await sourceIdentity(source),requestId=inboxRequestId(identity,admission);pending.id=requestId;pending.command.request_id=requestId;pending.command.resource.id=requestId;
 await repo.claim({inboxId,source,admission,candidate:pending});
 const [receipt]=await native(admission.subject,[pending.command]),received=await repo.publish(identity.key,receipt);
 op=newCaseOperation({record:received,receiver,inboxId,status:{request_state:'intake',request_version:1,case_id:null},qualification:'Fits',acceptance:'Accepted',obligation:'Prepare a synthetic quote',now:Date.now()});
 await repo.update((_read,c)=>c.document(caseOperationKey(op.id),'application',{...op,state:'applying'}));
 const results=await native('hub-case-'+namespace,op.commands);
 await repo.update(async(read,c)=>{const claim=read.state.documents.find(d=>d.key===identity.key).value,completed=await publishCase(c,{...op,state:'applying',receipts:results},received,claim);c.document(caseOperationKey(op.id),'application',completed);});
 }
 const backupDir=path.join(f.root,'rollback');
 let backupManifest,backupReview,backupCapture;
 if(bootstrapBackup){
  const directory=path.dirname(database);
  await write(path.join(directory,'receiver.key'),'e'.repeat(64));
  await write(path.join(directory,'receiver-operations.lock'),'');
  await write(path.join(directory,admission.policyId),JSON.stringify({schema:'zenith.hub-local-receiver-policy.v2',receiverId:namespace,binding:receiver.binding,activationId:receiver.activationId,admission,allowCreate:false,allowRead:true}));
  backupCapture=createNativeCaseReaderBackup({root:f.root,app});
  backupReview=await backupCapture.prepare({destination:backupDir,serviceStore:'absent'});
  ({backupManifest}=await backupCapture.apply(backupReview,{reviewId:backupReview.reviewId}));
 }else{
 const applicationCopy=path.join(backupDir,'application/objects.sqlite');await fs.mkdir(path.dirname(applicationCopy),{recursive:true,mode:0o700});
 const hub=new DatabaseSync(path.join(app.repository.dataDir,'objects.sqlite'),{readOnly:true,allowExtension:false});try{await backup(hub,applicationCopy);}finally{hub.close();}await fs.chmod(applicationCopy,0o600);
 const entries=[],save=async(relative,data)=>{await write(path.join(backupDir,relative),data);entries.push({path:relative,sha256:sha(data),byteLength:data.length});};
 const appBytes=await fs.readFile(applicationCopy);entries.push({path:'application/objects.sqlite',sha256:sha(appBytes),byteLength:appBytes.length});
 const saved=new DatabaseSync(applicationCopy,{readOnly:true,allowExtension:false});try{for(const file of saved.prepare('SELECT storage_key FROM hub_files').all())await save('application/representations/'+file.storage_key,await fs.readFile(path.join(app.repository.dataDir,'representations',file.storage_key)));}finally{saved.close();}
 if(!missingStore)await save('service.sqlite',await fs.readFile(database));await save('receiver.key',Buffer.from('e'.repeat(64)));await save('installed.json',await fs.readFile(path.join(f.selection.root,'installed.json')));await save('receiver-policy.json',Buffer.from('{"synthetic":true}'));
 const state=await app.repository.applicationState(),sourceDocs=state.state.documents.filter(d=>d.key.startsWith('requests:')).map(d=>({key:d.key,revision:d.revision,value:d.value})).sort((a,b)=>a.key.localeCompare(b.key));
 const manifestFile=path.join(backupDir,'manifest.json'),manifest={schema:'zenith.hub-case-reader-backup.v1',repositoryId:state.state.repositoryId,generation:state.state.generation,definitionSetId:app.repository.definitionSetId,sourceDocumentsSha256:sha(stableJSON(sourceDocs)),createdAt:new Date().toISOString(),files:entries};await write(manifestFile,JSON.stringify(manifest));
 backupManifest={path:manifestFile,sha256:sha(JSON.stringify(manifest))};
 }
 const sources=new CaseSourceRepository(app),setup=createNativeCaseReaderSetup({root:f.root,app,sources});
 const derived=await retainedNativeCaseReaderState(app,backupManifest,bootstrapBackup?{serviceDatabase:database}:{}),mappings=retainedCaseReaderMappings(derived.retained),identityPlanFile=missingStore?database+'.initialize-plan.json':path.join(f.root,'identity-plan.json');
 if(!missingStore)await f.ports.ownerCall(f.selection,'identity-plan',{database,planFile:identityPlanFile,aliases:mappings.aliases,iriAssignments:mappings.iriAssignments});
 const input={identityPlanFile,backupManifest,software:f.selection,source:{sourceKey:'intake',label:'Disposable intake',bindingRef:'test-reader-binding'},reader:{id:'test-reader',subject:'test-reader',authorityEpoch:'test-authority',expiresAt:null,namespaceIds:[namespace],operations:['store.describe','case.list','case.inspect','case.activity','request.inspect']},semanticRoot:null};
 return {...f,app,sources,setup,input,database,caseId:op?.caseId??null,mappings,admission,inboxId,backupReview,backupCapture,fresh:createNativeFreshCaseStoreSetup({root:f.root,app,sources}),freshInput:{database,backupManifest,software:f.selection,source:input.source}};
}

test('CLI refuses an implicit root before touching application or software',async()=>{await assert.rejects(casesCLI(['prepare']),{code:'case_reader_explicit_root_required'});});

test('pinned wheel installation is real, offline at apply, and detects installed-byte changes',realTest,async t=>{
 const f=await softwareFixture(t),module=f.verified.files.find(file=>file.path.endsWith('service_management/store_identity.py')).path;
 await assert.rejects(f.ports.verifySoftware({kind:'source',root:f.root}),{code:'case_reader_installation_kind_unsupported'});
 await fs.appendFile(module,'\n# tampered\n');await assert.rejects(f.ports.verifySoftware(f.selection),{code:'case_reader_installation_changed'});
});

for(const mode of ['configured-receiver','legacy-migration'])test('empty '+mode+' retains its admitted namespace and reads an authorized empty Cases source',realTest,async t=>{
 const f=await appFixture(t,{emptyIntake:mode}),before=await f.app.repository.applicationState(),receiving=before.state.documents.filter(d=>d.key===receiverKey(f.inboxId)||d.key==='requests:receiver'||d.key==='requests:legacy-migration');
 assert.equal(before.state.documents.some(d=>d.key.startsWith('requests:source:')||d.key.startsWith('requests:record:')||d.key.startsWith('requests:case-operation:')),false);
 const derived=await retainedNativeCaseReaderState(f.app,f.input.backupManifest);assert.deepEqual(derived.retained.admissions,[f.admission]);assert.deepEqual(derived.retained.requests,[]);assert.deepEqual(derived.retained.cases,[]);
 const review=await f.setup.prepare(f.input);assert.deepEqual(review.identity.plan.iri_assignments,[]);assert.deepEqual(review.mappings.namespaces,[{namespaceId:namespace,requestPrefix:'matrix-'+namespace+'-',requestIriBase:f.admission.requestIriBase,caseIriBase:f.admission.storeId+':cases:'}]);assert.notEqual(f.admission.storeId,'urn:zenith:hub:service-store:'+sha(f.database));
 await f.setup.apply(review,{reviewId:review.reviewId});
 const source=(await f.sources.read()).sources[0].value,access=createLocalCaseAccess({root:f.root}),reader=await access.resolveReader(source.readerRef,source),adapter=await access.resolveAdapter(source.bindingRef,source.adapter);await adapter.identity({source,reader});
 const result=await adapter.read({source,reader,action:{operation:'case.list',resourceId:null,payload:{limit:25,cursor:null,state:null}}});assert.deepEqual(result.data.rows,[]);assert.equal(result.data.coverage,'authorized_scope');assert.equal(result.data.complete,true);assert.equal(result.data.next_cursor,null);
 const after=await f.app.repository.applicationState();assert.deepEqual(after.state.documents.filter(d=>receiving.some(old=>old.key===d.key)),receiving);assert.equal([...after.validation.entries.values()].some(e=>e.object.types.some(type=>['https://zenith-research.ca/ontology/terms/Request','https://zenith-research.ca/ontology/terms/Case'].includes(type))),false);
 const db=new DatabaseSync(f.database,{readOnly:true,allowExtension:false});try{for(const table of ['service_requests','cases','command_results','audit_events'])assert.equal(db.prepare('SELECT count(*) AS count FROM '+table).get().count,0);}finally{db.close();}
});

test('empty unmigrated legacy config cannot invent a source alias from its database path',realTest,async t=>{
 await assert.rejects(appFixture(t,{emptyIntake:'unmigrated-legacy'}),{code:'case_reader_retained_source_missing'});
});

test('reviewed missing-store initialization uses the owner initializer and then admits an empty reader',realTest,async t=>{
 const f=await appFixture(t,{emptyIntake:'configured-receiver',missingStore:true}),before=await fs.readdir(f.root),review=await f.fresh.plan(f.freshInput);
 assert.deepEqual(await fs.readdir(f.root),before);await assert.rejects(fs.lstat(f.database),{code:'ENOENT'});assert.ok(review.absentPaths.includes(f.database));
 const initialized=await f.fresh.apply(review,{reviewId:review.reviewId});assert.equal(initialized.state,'initialized');assert.equal(initialized.ownerPlanFile,f.database+'.initialize-plan.json');
 assert.deepEqual(await f.fresh.recover(review,{reviewId:review.reviewId}),initialized);assert.deepEqual(await f.fresh.apply(review,{reviewId:review.reviewId}),initialized);
 const readerReview=await f.setup.prepare(f.input);assert.equal(readerReview.native.freshInitialization.reviewId,review.reviewId);await f.setup.apply(readerReview,{reviewId:readerReview.reviewId});
 const source=(await f.sources.read()).sources[0].value,access=createLocalCaseAccess({root:f.root}),reader=await access.resolveReader(source.readerRef,source),adapter=await access.resolveAdapter(source.bindingRef,source.adapter);
 assert.equal(source.store.storeId,initialized.metadata.store_id);const result=await adapter.read({source,reader,action:{operation:'case.list',resourceId:null,payload:{limit:25,cursor:null,state:null}}});assert.deepEqual(result.data.rows,[]);assert.equal(result.data.coverage,'authorized_scope');
 const db=new DatabaseSync(f.database,{readOnly:true,allowExtension:false});try{for(const table of ['service_requests','cases','command_results','audit_events'])assert.equal(db.prepare('SELECT count(*) AS count FROM '+table).get().count,0);}finally{db.close();}
 assert.deepEqual(await f.fresh.recover(review,{reviewId:review.reviewId}),initialized);
});

test('producer bootstrap backup binds fresh initialization and the reader exposes its first unplanned Case after restart',realTest,async t=>{
 const f=await appFixture(t,{emptyIntake:'configured-receiver',missingStore:true,bootstrapBackup:true});
 const wrong=path.join(f.root,'other-service.sqlite');
 await assert.rejects(f.fresh.plan({...f.freshInput,database:wrong}),{code:'case_reader_bootstrap_backup_target_changed'});
 const review=await f.fresh.plan(f.freshInput);
 await withIntakeLock({root:f.root},async()=>{
  await assert.rejects(f.fresh.apply(review,{reviewId:review.reviewId}),{code:'intake_busy'});
 });
 await assert.rejects(fs.lstat(f.database),{code:'ENOENT'});
 const initialized=await f.fresh.apply(review,{reviewId:review.reviewId});
 assert.equal(initialized.state,'initialized');
 assert.deepEqual(await f.fresh.recover(review,{reviewId:review.reviewId}),initialized);
 const readerReview=await f.setup.prepare(f.input);
 assert.equal(readerReview.native.freshInitialization.reviewId,review.reviewId);
 await f.setup.apply(readerReview,{reviewId:readerReview.reviewId});
 assert.deepEqual((await f.backupCapture.apply(f.backupReview,{reviewId:f.backupReview.reviewId})).backupManifest,f.freshInput.backupManifest);

 const database=new DatabaseSync(f.database,{readOnly:true,allowExtension:false});
 try{for(const table of ['service_requests','cases','command_results','audit_events'])assert.equal(database.prepare('SELECT count(*) AS count FROM '+table).get().count,0);}
 finally{database.close();}

 const reopened=await HubApplication.open({setupRoot:f.root,dataDir:f.app.repository.dataDir});
 try{
  const source=(await new CaseSourceRepository(reopened).read()).sources[0].value;
  const access=createLocalCaseAccess({root:f.root}),reader=await access.resolveReader(source.readerRef,source),adapter=await access.resolveAdapter(source.bindingRef,source.adapter);
  assert.equal(source.store.storeId,initialized.metadata.store_id);
  const result=await adapter.read({source,reader,action:{operation:'case.list',resourceId:null,payload:{limit:25,cursor:null,state:null}}});
  assert.deepEqual(result.data.rows,[]);
  assert.equal(result.data.coverage,'authorized_scope');
  assert.equal(result.data.complete,true);

  const repo=new InboxRepository(reopened),receiver=(await repo.read()).state.documents.find(row=>row.key===receiverKey(f.inboxId)).value;
  const requestSource={homeserverId:receiver.homeserverId,roomId:receiver.roomId,eventId:'$first-bootstrap-request'};
  const identity=await sourceIdentity(requestSource),requestId=inboxRequestId(identity,f.admission);
  const intent=matrixIntent(receiver,{event_id:requestSource.eventId,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:1,content:{msgtype:'m.text',body:'Prepare the first synthetic quote'}});
  intent.id=requestId;intent.command.request_id=requestId;intent.command.resource.id=requestId;
  await repo.claim({inboxId:f.inboxId,source:requestSource,admission:f.admission,candidate:intent});
  const commands=(subject,items)=>run(f.python,['-I','-B',path.resolve('tests/cases/fixtures/reader-native-owner.py')],{operation:'commands',database:f.database,expectedMetadata:initialized.metadata,subject,commands:items});
  const [receipt]=await commands(f.admission.subject,[intent.command]);
  const record=await repo.publish(identity.key,receipt);
  const operation=newCaseOperation({record,receiver,inboxId:f.inboxId,status:{request_state:'intake',request_version:1,case_id:null},qualification:'Fits',acceptance:'Accepted',obligation:'Prepare the first synthetic quote',now:Date.now()});
  await repo.update((_read,compiler)=>compiler.document(caseOperationKey(operation.id),'application',{...operation,state:'applying'}));
  const receipts=await commands('hub-case-'+namespace,operation.commands);
  await repo.update(async(read,compiler)=>{
   const claim=read.state.documents.find(row=>row.key===identity.key).value;
   const completed=await publishCase(compiler,{...operation,state:'applying',receipts},record,claim);
   compiler.document(caseOperationKey(operation.id),'application',completed);
  });
  const detail=await adapter.read({source,reader,action:{operation:'case.inspect',resourceId:operation.caseId,payload:{}}});
  assert.equal(detail.data.case.state,'open');
  assert.equal(detail.data.case.current_plan_revision_id,null);
  assert.equal(detail.data.case_ref.iri,f.admission.storeId+':cases:'+operation.caseId);
  assert.equal(detail.data.source_request_ref.iri,f.admission.requestIriBase+requestId);
 }finally{await reopened.close();}
});

test('a competing owner creation cannot be adopted by initialization apply or recovery',realTest,async t=>{
 const f=await appFixture(t,{emptyIntake:'configured-receiver',missingStore:true}),review=await f.fresh.plan(f.freshInput);
 const competitor=await run(f.python,['-I','-B',path.resolve('tests/cases/fixtures/reader-native-owner.py')],{operation:'owner-initialize',database:f.database});
 await assert.rejects(f.fresh.apply(review,{reviewId:review.reviewId}),{code:'case_reader_initialize_target_exists'});await assert.rejects(f.fresh.recover(review,{reviewId:review.reviewId}),{code:'case_reader_initialize_intent_missing'});
 assert.deepEqual((await f.ports.ownerCall(f.selection,'identity-read',{database:f.database,semanticRoot:null})).metadata,competitor);assert.deepEqual((await f.sources.read()).sources,[]);
});

test('a lost initialization acknowledgement recovers its exact durable receipt without allocating another identity',realTest,async t=>{
 const f=await appFixture(t,{emptyIntake:'configured-receiver',missingStore:true});let lose=true;
 const uncertain=createNativeFreshCaseStoreSetup({root:f.root,app:f.app,sources:f.sources,execute:async(python,args,input,env,timeout)=>{const result=await run(python,args,input,env,timeout);if(lose&&args.includes('initialize-apply')){lose=false;throw Object.assign(Error('ack lost'),{code:'synthetic_initialize_ack_lost'});}return result;}}),review=await uncertain.plan(f.freshInput);
 await assert.rejects(uncertain.apply(review,{reviewId:review.reviewId}),{code:'synthetic_initialize_ack_lost'});
 const bytes=await fs.readFile(f.database+'.initialize-plan.json'),recovered=await f.fresh.recover(review,{reviewId:review.reviewId});assert.deepEqual(await f.fresh.apply(review,{reviewId:review.reviewId}),recovered);assert.equal(sha(await fs.readFile(f.database+'.initialize-plan.json')),sha(bytes));assert.equal(recovered.ownerPlanSha256,sha(bytes));assert.deepEqual((await f.sources.read()).sources,[]);
 await fs.rename(f.database+'.hub-initialize-receipt.json',f.database+'.hub-initialize-receipt.saved.json');await assert.rejects(f.fresh.recover(review,{reviewId:review.reviewId}),{code:'case_reader_initialize_uncertain'});assert.equal(sha(await fs.readFile(f.database+'.initialize-plan.json')),sha(bytes));
});

test('fresh initialization rejects a replaced parent directory before owner creation',realTest,async t=>{
 const f=await appFixture(t,{emptyIntake:'configured-receiver',missingStore:true}),directory=path.join(f.root,'fresh-parent');await fs.mkdir(directory,{mode:0o700});const database=path.join(directory,'service.sqlite'),review=await f.fresh.plan({...f.freshInput,database});
 await fs.rename(directory,directory+'-retained');await fs.mkdir(directory,{mode:0o700});await assert.rejects(f.fresh.apply(review,{reviewId:review.reviewId}),{code:'case_reader_initialize_parent_changed'});await assert.rejects(fs.lstat(database),{code:'ENOENT'});assert.deepEqual(await fs.readdir(directory),[]);
});

test('native schema3 identity setup preserves legacy IRIs and makes the retained Case readable with separate authority',realTest,async t=>{
 const f=await appFixture(t);const foreign=JSON.parse(await fs.readFile(f.input.backupManifest.path));foreign.repositoryId='urn:test:foreign-hub';const foreignFile=path.join(path.dirname(f.input.backupManifest.path),'foreign-manifest.json');await write(foreignFile,JSON.stringify(foreign));
 await assert.rejects(f.setup.prepare({...f.input,backupManifest:{path:foreignFile,sha256:sha(JSON.stringify(foreign))}}),{code:'case_reader_backup_source_mismatch'});
 await assert.rejects(f.setup.prepare({...f.input,reader:{...f.input.reader,operations:[...f.input.reader.operations,'case.handling.inspect']}}),{code:'case_reader_permission_invalid'});
 const review=await f.setup.prepare(f.input);assert.equal(review.native.schemaVersion,3);assert.equal(review.binding.schema,'zenith.hub-case-adapter-binding.v1');
 assert.equal((await f.setup.apply(review,{reviewId:review.reviewId})).state,'reader-configured');
 const source=(await f.sources.read()).sources[0].value,access=createLocalCaseAccess({root:f.root}),reader=await access.resolveReader(source.readerRef,source),adapter=await access.resolveAdapter(source.bindingRef,source.adapter);
 await adapter.identity({source,reader});const list=await adapter.read({source,reader,action:{operation:'case.list',resourceId:null,payload:{limit:25,cursor:null,state:null}}});
 assert.equal(list.data.rows.length,1);assert.equal(list.data.rows[0].id,f.caseId);assert.equal(list.data.rows[0].case_ref.iri,f.input.source?f.mappings.namespaces[0].caseIriBase+f.caseId:null);
 assert.deepEqual(await f.setup.apply(review,{reviewId:review.reviewId}),{schema:'zenith.hub-case-reader-setup-result.v1',reviewId:review.reviewId,sourceKey:'intake',store:source.store,readerRef:'test-reader',state:'reader-configured'});
});

test('native schema5 uses explicit binding.v2 and existing semantic storage; no read creates a semantic directory',realTest,async t=>{
 const f=await appFixture(t),planBytes=await fs.readFile(f.input.identityPlanFile);await f.ports.ownerCall(f.selection,'identity-apply',{planFile:f.input.identityPlanFile,sha256:sha(planBytes)});
 const plan=JSON.parse(planBytes);for(const namespace of f.mappings.namespaces)await f.ports.ownerCall(f.selection,'namespace-register',{database:f.database,metadata:plan.metadata,...namespace});
 const semanticRoot=path.join(f.root,'semantic');await run(f.python,['-I','-B',path.resolve('tests/cases/fixtures/reader-native-owner.py')],{operation:'semantic-setup',database:f.database,subject:'fixture',semanticRoot,planFile:path.join(f.root,'semantic-plan.json')});
 const requested=[...f.input.reader.operations,'case.handling.inspect','case.object.read','case.plan.inspect','case.release.inspect','case.replacement.inspect'];
 const before=(await fs.readdir(semanticRoot)).sort(),review=await f.setup.prepare({...f.input,semanticRoot,reader:{...f.input.reader,operations:requested}});assert.equal(review.native.schemaVersion,5);assert.equal(review.binding.schema,'zenith.hub-case-adapter-binding.v2');assert.deepEqual(review.permission.operations,requested);
 await f.setup.apply(review,{reviewId:review.reviewId});const source=(await f.sources.read()).sources[0].value,access=createLocalCaseAccess({root:f.root}),reader=await access.resolveReader(source.readerRef,source),adapter=await access.resolveAdapter(source.bindingRef,source.adapter);
 await adapter.identity({source,reader});const detail=await adapter.read({source,reader,action:{operation:'case.inspect',resourceId:f.caseId,payload:{}}});assert.equal(detail.data.case.id,f.caseId);assert.deepEqual((await fs.readdir(semanticRoot)).sort(),before);
 const handling=await adapter.read({source,reader,action:{operation:'case.handling.inspect',resourceId:f.caseId,payload:{}}});assert.equal(handling.data.case_id,f.caseId);
 const object=await adapter.read({source,reader,action:{operation:'case.object.read',resourceId:f.caseId,payload:{ref:handling.data.case_ref}}});assert.equal(object.data.object_ref.object_id,handling.data.case_ref.object_id);
 await assert.rejects(f.setup.prepare({...f.input,semanticRoot:path.join(f.root,'missing-semantic')}));await assert.rejects(fs.lstat(path.join(f.root,'missing-semantic')),{code:'ENOENT'});
});

test('installed R5 maps require explicit SDK admission and preserve full Unicode plan content above 2 MiB', {skip:!r5WheelDir}, async t=>{
 const closure=JSON.parse(await fs.readFile(path.join(r5WheelDir,'manifest.json'),'utf8'));
 assert.equal(closure.schema,'zenith.qualification-wheel-closure.v1');assert.equal(closure.buildProvenance,'unattested');
 assert.equal(closure.sourceCommits['service-management'],'8e4498616faebbbd27388da1f61ff2ca591b7068');assert.equal(closure.sourceCommits['process-runtime'],'19c5bb3453d14e405a26035df491c261e1da6be0');
 assert.deepEqual((await fs.readdir(r5WheelDir)).filter(name=>name.endsWith('.whl')).sort(),closure.wheels.map(w=>w.filename).sort());
 for(const wheel of closure.wheels){const bytes=await fs.readFile(path.join(r5WheelDir,wheel.filename));assert.equal(bytes.length,wheel.bytes);assert.equal(sha(bytes),wheel.sha256);}
 const f=await appFixture(t,{wheelsDirectory:r5WheelDir}),planBytes=await fs.readFile(f.input.identityPlanFile);
 await f.ports.ownerCall(f.selection,'identity-apply',{planFile:f.input.identityPlanFile,sha256:sha(planBytes)});const plan=JSON.parse(planBytes);
 for(const namespace of f.mappings.namespaces)await f.ports.ownerCall(f.selection,'namespace-register',{database:f.database,metadata:plan.metadata,...namespace});
 const semanticRoot=path.join(f.root,'semantic');await run(f.python,['-I','-B',path.resolve('tests/cases/fixtures/reader-native-owner.py')],{operation:'semantic-setup',database:f.database,subject:'fixture',semanticRoot,planFile:path.join(f.root,'semantic-plan.json')});
 const requested=[...f.input.reader.operations,'case.handling.inspect','case.object.read','case.plan.inspect','case.execution-map.list','case.execution-map.inspect'];
 const before=await f.ports.ownerCall(f.selection,'identity-read',{database:f.database,semanticRoot});assert.equal(before.schemaVersion,5);assert.equal(before.operations.includes('case.execution-map.list'),false);
 await assert.rejects(f.setup.prepare({...f.input,semanticRoot,reader:{...f.input.reader,operations:requested}}),{code:'case_reader_permission_invalid'});assert.deepEqual((await f.sources.read()).sources,[]);
 const seed=await run(f.python,['-I','-B',path.resolve('tests/cases/fixtures/reader-native-r5.py')],{database:f.database,semanticRoot,caseId:f.caseId,namespace,extensionPlan:path.join(f.root,'execution-map-plan.json')},process.env,90000);
 assert.equal(seed.extensionSchema,'service.semantic-setup-plan.v2');assert.ok(seed.sdkModule.startsWith(path.join(f.root,'installed')));assert.equal(seed.sdkSchemaSha256,'57f1afd8d3fa4a1f8b37ec916ce31e6e606d921cb95e13600aeab462c6cfa376');assert.equal(seed.graphSdkReads,2);assert.deepEqual(seed.providerEffects,[]);assert.ok(seed.typedPlanBytes>2*1024**2);
 const after=await f.ports.ownerCall(f.selection,'identity-read',{database:f.database,semanticRoot});assert.ok(after.operations.includes('case.execution-map.list')&&after.operations.includes('case.execution-map.inspect'));
 const review=await f.setup.prepare({...f.input,semanticRoot,reader:{...f.input.reader,operations:requested}});assert.deepEqual(review.permission.operations,requested);await f.setup.apply(review,{reviewId:review.reviewId});
 const source=(await f.sources.read()).sources[0].value,limits=[],access=createLocalCaseAccess({root:f.root,execute:async(...args)=>{limits.push(args[5]?.maxOutputBytes);return run(...args);}}),reader=await access.resolveReader(source.readerRef,source),adapter=await access.resolveAdapter(source.bindingRef,source.adapter);
 const files=(await fs.readdir(semanticRoot)).sort(),first=await adapter.read({source,reader,action:{operation:'case.execution-map.list',resourceId:f.caseId,payload:{plan_ref:seed.planRef,limit:1,cursor:null}}});
 assert.deepEqual(first.data.map_refs,[seed.mapRefs[0]]);assert.equal(first.data.complete,false);assert.ok(first.data.next_cursor);
 const second=await adapter.read({source,reader,action:{operation:'case.execution-map.list',resourceId:f.caseId,payload:{plan_ref:seed.planRef,limit:1,cursor:first.data.next_cursor}}});assert.deepEqual(second.data.map_refs,[seed.mapRefs[1]]);assert.equal(second.data.complete,true);assert.equal(second.data.visibility_revision,first.data.visibility_revision);
 const map=await adapter.read({source,reader,action:{operation:'case.execution-map.inspect',resourceId:f.caseId,payload:{map_ref:seed.mapRefs[0]}}});assert.deepEqual(map.data.unmapped_node_ids,['unmapped']);assert.equal(map.data.document.record.completion_semantics,'runtime-support-only');assert.deepEqual(map.data.document.record.plan_ref,seed.planRef);
 await assert.rejects(adapter.read({source,reader,action:{operation:'case.execution-map.inspect',resourceId:f.caseId,payload:{map_ref:{...seed.mapRefs[0],profile_sha256:'0'.repeat(64)}}}}));
 const nativePlan=await adapter.read({source,reader,action:{operation:'case.plan.inspect',resourceId:f.caseId,payload:{plan_id:'native-r5-plan'}}});assert.deepEqual(nativePlan.data.plan_ref,seed.planRef);
 const capped=createLocalCaseAccess({root:f.root,execute:(python,args,input,env,timeout)=>run(python,args,input,env,timeout)}),cappedReader=await capped.resolveReader(source.readerRef,source),cappedAdapter=await capped.resolveAdapter(source.bindingRef,source.adapter),action={operation:'case.object.read',resourceId:f.caseId,payload:{ref:seed.planRef}};
 await assert.rejects(cappedAdapter.read({source,reader:cappedReader,action}),/service_intake_output_limit/);
 const full=await adapter.read({source,reader,action}),content=full.data.document.record.content.value,expected='界🙂'.repeat(110000);
 assert.ok(Buffer.byteLength(JSON.stringify(full),'utf8')>2*1024**2);assert.equal(content.inputs.unicodeLong,expected);assert.equal(sha(Buffer.from(content.inputs.unicodeLong)),seed.unicodeSha256);assert.equal(Buffer.byteLength(content.inputs.unicodeLong),seed.unicodeBytes);assert.equal(content.instructions,'Keep complete handling content – 読む 🙂');assert.equal(content.handling_graph.nodes[0].label,'Same label – 同じ 🙂');assert.deepEqual(content.source_refs,full.data.document.content.value.source_refs);assert.ok(limits.every(limit=>limit===8*1024**2));assert.deepEqual((await fs.readdir(semanticRoot)).sort(),files);
 await verifyRuntimeEntry(t,f,source,reader,adapter,map.data.document.record,seed.mapRefs[0]);
 const db=new DatabaseSync(f.database,{readOnly:true,allowExtension:false});try{assert.equal(db.prepare('SELECT count(*) AS count FROM owner_execution_maps').get().count,2);assert.equal(db.prepare("SELECT count(*) AS count FROM service_outbox WHERE state='started'").get().count,0);}finally{db.close();}
 t.diagnostic(JSON.stringify({serviceWheel:closure.wheels.find(w=>w.filename.startsWith('service_management-')).sha256,runtimeWheel:closure.wheels.find(w=>w.filename.startsWith('process_runtime-')).sha256,buildProvenance:closure.buildProvenance,typedPlanBytes:seed.typedPlanBytes,bridgeResultBytes:Buffer.byteLength(JSON.stringify(full),'utf8'),unicodeBytes:seed.unicodeBytes,runtimeDaemon:false}));
});

async function verifyRuntimeEntry(t,f,source,reader,adapter,mapping,mapRef){
 const graph=await adapter.read({source,reader,action:{operation:'case.object.read',resourceId:f.caseId,payload:{ref:mapping.runtime_graph_ref}}});
 const retained=graph.data.document.record.body.observation;
 const {dataDir,definitionSetId}=f.app.repository,{repositoryId}=await f.app.status();
 await write(path.join(f.root,'application.json'),JSON.stringify({schema:'zenith.hub-application-activation.v1',setupRoot:f.root,dataDir,definitionSetId,repositoryId,resourcesFile:null}));
 const origin='http://127.0.0.1:4318',env={...process.env,ZENITH_HUB_SETUP_DIR:f.root,ZENITH_HUB_DATA_DIR:dataDir,ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin};
 const cases=await casesControllerForEnv(env);
 try{
  const get=params=>cases.get(new Request(origin+'/api/cases?'+new URLSearchParams({source:source.sourceKey,...params}),{headers:{host:new URL(origin).host}}));
  const {scope}=await get({operation:'scope'});
  const query={operation:'graph',plan:mapping.plan_ref.canonical_id,id:f.caseId,map:Buffer.from(JSON.stringify(mapRef)).toString('base64url')};
  assert.equal((await get(query)).runtimeObservation.state,'unavailable');
  const directory=path.join(f.root,'case-readers'),bindings=path.join(directory,'runtime-observation-bindings.json');
  const executable=path.join(directory,'synthetic-wallet-command'),configuration=path.join(directory,'synthetic-wallet-config.json');
  const script=`#!${process.execPath}\nrequire('node:fs').readFileSync(0);process.stdout.write(JSON.stringify({schema:'runtime.secs-envelope.v1',packet_hex:'00',signed_context_hex:'00'}));\n`;
  await fs.writeFile(executable,script,{mode:0o700});await write(configuration,'{}');
  let revoke=false;const operations=[];
  const runtime=createServer(async(req,res)=>{
   try{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const query=JSON.parse(Buffer.concat(chunks)).request;
    operations.push(query.operation);
    const info={schema:'owner.store-info.v1',service:'process-runtime',...retained.data.store,capabilities:['version.graph']};
    const result=query.operation==='store.describe'?info:structuredClone(retained);
    result.request_id=query.request_id;
    if(result.data)result.data.observed_at_ms=Date.now();
    if(revoke&&query.operation==='version.graph')await fs.unlink(bindings);
    res.setHeader('content-type','application/json');res.end(JSON.stringify(result));
   }catch{res.writeHead(500).end();}
  });
  runtime.listen(0,'127.0.0.1');await once(runtime,'listening');
  t.after(()=>new Promise(resolve=>runtime.close(resolve)));
  await write(bindings,JSON.stringify({schema:'zenith.hub-runtime-observation-bindings.v1',bindings:[{
   scope,runtimeStore:retained.data.store,endpoint:'http://127.0.0.1:'+runtime.address().port,
   bridgeSha256:sha(await fs.readFile('profiles/cases/runtime_observation.py')),
   issuer:{executable,executableSha256:sha(script),configuration,configurationSha256:sha('{}')},
  }]}));
  const available=await get(query);
  assert.equal(available.runtimeObservation.state,'available');
  assert.equal(available.runtimeObservation.graph.graphSha256,retained.data.graph_sha256);
  assert.deepEqual(operations,['store.describe','version.graph']);
  assert.ok(!JSON.stringify(available).includes(executable));
  revoke=true;
  const denied=await get(query);
  assert.equal(denied.runtimeObservation.state,'forbidden');
  assert.equal(denied.model.execution.referenceRole,'retained-runtime-graph');
  assert.equal(denied.runtimeObservation.graph,undefined);
 }finally{await closeApplication(f.root);}
}
