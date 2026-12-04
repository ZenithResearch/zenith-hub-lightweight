import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {InboxRepository,inboxRequestId} from '../../src/lib/requests/inbox-repository.mjs';
import {healthKey,roomKey,receiverKey,operationKey} from '../../src/lib/requests/operations.mjs';
import {matrixIntent} from '../../src/lib/requests/controller.mjs';
import {sourceIdentity} from '../../src/lib/requests/contracts.mjs';
import {newCaseOperation,publishCase,caseOperationKey} from '../../src/lib/requests/case-conversion.mjs';
import {createNativeCaseReaderBackup,requireCaseBackupHubConnection} from '../../src/lib/cases/reader-backup.mjs';
import {retainedNativeCaseReaderState} from '../../src/lib/cases/reader-native.mjs';
import {CASE_READER_BOOTSTRAP_BACKUP,captureCaseReaderSoftware,verifyCaseReaderBackupFiles} from '../../src/lib/cases/reader-setup.mjs';
import {CaseSourceRepository} from '../../src/lib/cases/source-repository.mjs';
import {createCaseSourceReconciliation} from '../../src/lib/cases/source-reconciliation.mjs';
import {caseSourceEvidenceFiles} from '../../src/lib/cases/source-evidence.mjs';
import {withIntakeLock} from '../../src/lib/requests/operation-lock.mjs';
import {backupCutover,verifyCutoverBackup} from '../../src/lib/requests/cutover-backup.mjs';
import {casesCLI} from '../../scripts/cases.mjs';
import {stableJSON} from '../../src/lib/objects/bundle.mjs';
import {metadataWitness} from '../../src/lib/objects/file-witness.mjs';

const sha=v=>createHash('sha256').update(v).digest('hex'),id='a'.repeat(20),at='2026-12-03T00:00:00.000Z';
const env={...process.env,ZENITH_SETUP_PYTHON:process.env.ZENITH_SETUP_PYTHON||'python3.12'};
async function write(file,value){await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});await fs.writeFile(file,typeof value==='string'?value:stableJSON(value)+'\n',{mode:0o600});}
async function fixture(t,{count=2,enabled=false,missingStore=false}={}){
 if(missingStore)assert.equal(count,0);
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-case-backup-'))),app=await HubApplication.open({setupRoot:root,dataDir:path.join(root,'objects')});await app.initialize({setup:emptySetup(),resources:emptyResources()});
 let service; t.after(async()=>{service?.close();await app.close();await fs.rm(root,{recursive:true,force:true});});
 const repo=new InboxRepository(app),intake=path.join(root,'request-intake'),software=path.join(root,'old-installed-software'),database=path.join(intake,'service.sqlite'),destination=path.join(root,'reviewed-backup'),inboxId='urn:test:backup-inbox';
 await write(path.join(intake,'receiver.key'),'1'.repeat(64));await write(path.join(intake,'receiver-operations.lock'),'');await write(path.join(software,'installed.json'),{schema:'explicit-synthetic-old-receipt',root:software,preserve:true});await fs.chmod(path.join(software,'installed.json'),0o644);
 const admission={namespace:id,subject:'hub-matrix-'+id,storeId:'urn:zenith:hub:service-store:'+'d'.repeat(64),keyId:sha('1'.repeat(64)),policyId:'policies/'+id+'.json',requestIriBase:'urn:zenith:hub:receiver:'+id+':requests:'};
 const receiver={schema:'zenith.hub-inbox-receiver.v2',policyVersion:2,id,inboxId,homeserverId:'urn:test:backup-server',roomId:'!backup:example.test',roomName:'Backup requests',instanceId:'matrix-backup',binding:'retained-binding',accountKey:'retained-account',userId:'@operator:example.test',deviceId:'RETAINED',includeOwnMessages:false,software:{root:software,python:'/synthetic/not-executed/python'},cursor:'retained-cursor',enabled,activationId:'retained-activation',admission,enabledAt:at};
 const view=await repo.create({id:inboxId,label:'Backup requests'});
 await repo.update((_r,c)=>{c.document(operationKey('backup-room'),'application',{schema:'zenith.hub-inbox-operation.v2',id:'backup-room',kind:'room',state:'complete',inboxId,instanceId:receiver.instanceId,label:'Backup requests',reviewId:'backup-room-review',createdAt:at,roomId:receiver.roomId});c.document(roomKey(inboxId),'application',{schema:'zenith.hub-inbox-room.v2',inboxRef:view.inboxRef,homeserverId:receiver.homeserverId,roomId:receiver.roomId,roomName:receiver.roomName,encrypted:true,endpoint:'https://matrix.example.test',instanceId:receiver.instanceId,provisionOperationId:'backup-room'});c.document(receiverKey(inboxId),'application',receiver);});
 const policy={schema:'zenith.hub-local-receiver-policy.v2',receiverId:id,binding:receiver.binding,activationId:receiver.activationId,admission,allowCreate:enabled,allowRead:true};await write(path.join(intake,admission.policyId),policy);
 if(!missingStore){
  await write(database,'');service=new DatabaseSync(database);service.exec('PRAGMA journal_mode=WAL; PRAGMA user_version=3; CREATE TABLE service_requests(id TEXT,summary TEXT); CREATE TABLE cases(id TEXT,request_id TEXT); CREATE TABLE command_results(id TEXT); CREATE TABLE audit_events(id TEXT); CREATE TABLE case_plan_revisions(id TEXT); CREATE TABLE service_outbox(event_id TEXT,state TEXT); CREATE TABLE handoff_attempts(id TEXT);');
 }
 const records=[],ops=[];
 async function claim(eventId){
  const source={homeserverId:receiver.homeserverId,roomId:receiver.roomId,eventId},identity=await sourceIdentity(source),candidate=matrixIntent(receiver,{event_id:eventId,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:1,content:{msgtype:'m.text',body:'Retained '+eventId}});candidate.id=inboxRequestId(identity,admission);candidate.command.request_id=candidate.id;candidate.command.resource.id=candidate.id;await repo.claim({inboxId,source,admission,candidate});return {identity,candidate};
 }
 for(let i=0;i<count;i++){
  const {identity,candidate}=await claim('$request-'+i),r={id:candidate.id,summary:candidate.command.payload.summary,details:candidate.command.payload.details,state:'intake',version:1,qualification:null,acceptance:null,case_id:null};
  const received=await repo.publish(identity.key,{schema:'service.result.v1',request_id:r.id,operation:'request.create',authority:{subject:admission.subject,mode:'verified_call'},service_request:structuredClone(r),case:null});records.push(received);
  const op=newCaseOperation({record:received,receiver,inboxId,status:{request_state:'intake',request_version:1,case_id:null},qualification:'Relevant',acceptance:'Accepted',obligation:'Preserve original Case '+i,now:Date.now()}),receipts=[];
  await repo.update((_r,c)=>c.document(caseOperationKey(op.id),'application',{...op,state:'applying'}));
  for(const command of op.commands){let caseValue=null;if(command.operation==='request.qualify'){r.state='qualified';r.qualification=op.qualification;}else if(command.operation==='request.accept'){r.state='accepted';r.acceptance=op.acceptance;}else{r.case_id=op.caseId;caseValue={id:op.caseId,service_request_id:r.id,obligation:op.obligation,state:'open',version:1,plan_scope:null,closure_resolution:null};}r.version++;receipts.push({schema:'service.result.v1',request_id:command.request_id,operation:command.operation,authority:{subject:'hub-case-'+id,mode:'verified_call'},service_request:structuredClone(r),case:caseValue});}
  await repo.update(async(read,c)=>{const claim=read.state.documents.find(d=>d.key===identity.key).value;c.document(caseOperationKey(op.id),'application',await publishCase(c,{...op,state:'applying',receipts},received,claim));});ops.push(op);
  service.prepare('INSERT INTO service_requests VALUES(?,?)').run(r.id,r.summary);service.prepare('INSERT INTO cases VALUES(?,?)').run(op.caseId,r.id);
 }
 if(!missingStore)await write(path.join(intake,'case-policies','11111111-1111-4111-8111-111111111111.json'),{schema:'synthetic-retained-case-policy',preserve:true});
 const backup=createNativeCaseReaderBackup({root,app,env});return {root,app,repo,intake,software,database,destination,inboxId,receiver,admission,policy,service,records,ops,backup,claim};
}

test('reviewed v2 capture preserves two Requests/Cases, old aliases, WAL state and native-verifiable closure without source writes',async t=>{
 const f=await fixture(t),prepared=newCaseOperation({record:f.records[0],receiver:f.receiver,inboxId:f.inboxId,status:{request_state:'intake',request_version:1,case_id:null},qualification:'Retained proposal',acceptance:'Not applied',obligation:'Retain pending identifier only',now:Date.now()});await f.repo.update((_r,c)=>c.document(caseOperationKey(prepared.id),'application',prepared));f.service.prepare('INSERT INTO service_outbox VALUES(?,?)').run('retained-started-event','started');
 const before=await f.app.repository.applicationState(),key=await fs.readFile(path.join(f.intake,'receiver.key')),receipt=await fs.readFile(path.join(f.software,'installed.json'));
 const review=await f.backup.prepare({destination:f.destination});await assert.rejects(fs.lstat(f.destination),{code:'ENOENT'});
 assert.equal(review.receivers[0].admission.storeId,f.admission.storeId);assert.notEqual(f.admission.storeId,'urn:zenith:hub:service-store:'+sha(f.database));
 // Monitoring-only documents can advance the Hub generation after review.
 await f.repo.update((_r,c)=>c.document('fixture:monitor','application',{state:'unrelated'}));
 const result=await f.backup.apply(review,{reviewId:review.reviewId}),manifest=await verifyCaseReaderBackupFiles(result.backupManifest),derived=await retainedNativeCaseReaderState(f.app,result.backupManifest);
 assert.equal(result.state,'complete');assert.equal(manifest.schema,'zenith.hub-case-reader-backup.v1');assert.deepEqual(Object.keys(manifest).sort(),['schema','repositoryId','generation','definitionSetId','sourceDocumentsSha256','createdAt','files'].sort());assert.ok(manifest.generation>before.state.generation);
 assert.equal(derived.retained.requests.length,2);assert.equal(derived.retained.cases.length,2);assert.deepEqual(derived.retained.admissions,[f.admission]);assert.equal(review.pendingIds[0].key,caseOperationKey(prepared.id));assert.equal(review.owner.inventory.counts.service_outbox,1);
 assert.deepEqual(await fs.readFile(path.join(f.intake,'receiver.key')),key);assert.deepEqual(await fs.readFile(path.join(f.software,'installed.json')),receipt);assert.deepEqual((await f.app.repository.applicationState()).state.documents.filter(d=>d.key.startsWith('requests:')),before.state.documents.filter(d=>d.key.startsWith('requests:')));
 const copied=new DatabaseSync(path.join(f.destination,'service.sqlite'),{readOnly:true});try{assert.equal(copied.prepare('SELECT count(*) n FROM cases').get().n,2);}finally{copied.close();}
 assert.equal(manifest.files.find(v=>v.path==='installed.json').source,path.join(f.software,'installed.json'));assert.ok(manifest.files.some(v=>v.path.startsWith('private/case-policies/')));
 for(const item of manifest.files)assert.equal((await fs.stat(path.join(f.destination,item.path))).mode&0o077,0);
 assert.deepEqual(await f.backup.apply(review,{reviewId:review.reviewId}),result);
});

test('pause metadata alone, pending delivery, active lease and changed source inventories fail closed',async t=>{
 const f=await fixture(t,{count:0});await write(path.join(f.intake,f.admission.policyId),{...f.policy,allowCreate:true});await assert.rejects(f.backup.prepare({destination:f.destination}),{code:'case_backup_policy_changed'});await write(path.join(f.intake,f.admission.policyId),f.policy);
 const review=await f.backup.prepare({destination:f.destination});
 await withIntakeLock({root:f.root,env},async()=>{await assert.rejects(f.backup.apply(review,{reviewId:review.reviewId}),{code:'intake_busy'});});
 await f.claim('$uncertain-delivery');await assert.rejects(f.backup.apply(review,{reviewId:review.reviewId}),{code:'intake_cutover_pending_reconciliation_required'});await assert.rejects(fs.lstat(f.destination),{code:'ENOENT'});
});

test('enabled receiver, changed installed receipt, unsafe source path and unknown input are rejected without backups',async t=>{
 const enabled=await fixture(t,{count:0,enabled:true});await assert.rejects(enabled.backup.prepare({destination:enabled.destination}),{code:'intake_cutover_pause_required'});
 const f=await fixture(t,{count:0});await assert.rejects(f.backup.prepare({destination:f.destination,extra:true}),{code:'case_backup_invalid'});await assert.rejects(f.backup.prepare({destination:path.join(f.intake,'unsafe-backup')}),{code:'case_backup_unsafe_destination'});
 const review=await f.backup.prepare({destination:f.destination});await fs.appendFile(path.join(f.software,'installed.json'),' ');await assert.rejects(f.backup.apply(review,{reviewId:review.reviewId}),{code:'case_backup_source_changed'});await assert.rejects(fs.lstat(f.destination),{code:'ENOENT'});
 await fs.rm(path.join(f.intake,f.admission.policyId));await fs.symlink(path.join(f.software,'installed.json'),path.join(f.intake,f.admission.policyId));await assert.rejects(f.backup.prepare({destination:f.destination}));
});

test('partial capture is retained, changed cross-database state cannot publish completion, and a lost acknowledgement retries exactly',async t=>{
 const f=await fixture(t,{count:0});let crash=true;const interrupted=createNativeCaseReaderBackup({root:f.root,app:f.app,env,fault:step=>{if(step==='after-hub-snapshot'&&crash){crash=false;throw Error('synthetic capture interruption');}}}),review=await interrupted.prepare({destination:f.destination});
 await assert.rejects(interrupted.apply(review,{reviewId:review.reviewId}),/synthetic capture interruption/);await assert.rejects(f.backup.apply(review,{reviewId:review.reviewId}),{code:'case_backup_incomplete'});assert.ok(await fs.stat(path.join(f.destination,'application/objects.sqlite')));await assert.rejects(fs.stat(path.join(f.destination,'manifest.json')),{code:'ENOENT'});
 const second=path.join(f.root,'changed-backup'),changing=createNativeCaseReaderBackup({root:f.root,app:f.app,env,fault:step=>{if(step==='after-service-snapshot')f.service.prepare('INSERT INTO audit_events VALUES(?)').run('competing-owner-write');}}),changedReview=await changing.prepare({destination:second});await assert.rejects(changing.apply(changedReview,{reviewId:changedReview.reviewId}),{code:'case_backup_source_changed'});await assert.rejects(fs.stat(path.join(second,'manifest.json')),{code:'ENOENT'});
 const third=path.join(f.root,'lost-ack-backup'),lost=createNativeCaseReaderBackup({root:f.root,app:f.app,env,fault:step=>{if(step==='after-complete')throw Error('synthetic lost acknowledgement');}}),lostReview=await lost.prepare({destination:third});await assert.rejects(lost.apply(lostReview,{reviewId:lostReview.reviewId}),/synthetic lost acknowledgement/);
 const recovered=await f.backup.apply(lostReview,{reviewId:lostReview.reviewId}),manifestBefore=await fs.readFile(recovered.backupManifest.path);await f.repo.update((_r,c)=>c.document('fixture:later','application',{later:true}));assert.deepEqual(await f.backup.apply(lostReview,{reviewId:lostReview.reviewId}),recovered);assert.deepEqual(await fs.readFile(recovered.backupManifest.path),manifestBefore);
});

test('sealed review is snapshotted before awaits; competing destination and damaged completed files are never overwritten',async t=>{
 const f=await fixture(t,{count:0}),review=await f.backup.prepare({destination:f.destination}),pristine=structuredClone(review),pending=f.backup.apply(review,{reviewId:review.reviewId});review.destination=path.join(f.root,'unreviewed-destination');review.files[0].source='/unreviewed';const result=await pending;assert.equal(result.backupManifest.path,path.join(f.destination,'manifest.json'));await assert.rejects(fs.lstat(review.destination),{code:'ENOENT'});
 await fs.writeFile(path.join(f.destination,'receiver.key'),'2'.repeat(64));await assert.rejects(f.backup.apply(pristine,{reviewId:pristine.reviewId}),{code:'case_reader_backup_manifest_changed'});assert.equal(await fs.readFile(path.join(f.destination,'receiver.key'),'utf8'),'2'.repeat(64));
 const next=await f.backup.prepare({destination:path.join(f.root,'competing-backup')});await fs.mkdir(next.destination,{mode:0o700});await write(path.join(next.destination,'retained.txt'),'do not overwrite');await assert.rejects(f.backup.apply(next,{reviewId:next.reviewId}),{code:'case_backup_incomplete'});assert.deepEqual(await fs.readdir(next.destination),['retained.txt']);
});

test('CLI prepares/reviews/applies only the explicit root and returns a usable private backup descriptor',async t=>{
 const f=await fixture(t,{count:0}),input=path.join(f.root,'backup-input.json'),review=path.join(f.root,'backup-review.json'),printed=[];await write(input,{destination:f.destination});
 const status=await f.app.status();await write(path.join(f.root,'application.json'),{schema:'zenith.hub-application-activation.v1',setupRoot:f.root,dataDir:f.app.repository.dataDir,repositoryId:status.repositoryId,definitionSetId:status.definitionSetId});
 await casesCLI(['backup-plan','--root',f.root,'--input',input,'--review',review],{print:v=>printed.push(v)});const plan=JSON.parse(await fs.readFile(review));assert.equal(printed[0].reviewId,plan.reviewId);assert.equal(JSON.stringify(printed).includes('1'.repeat(64)),false);await assert.rejects(fs.lstat(f.destination),{code:'ENOENT'});
 await casesCLI(['backup-apply','--root',f.root,'--review',review,'--review-id',plan.reviewId],{print:v=>printed.push(v)});const result=printed.at(-1);await verifyCaseReaderBackupFiles(result.backupManifest);assert.deepEqual((await retainedNativeCaseReaderState(f.app,result.backupManifest)).retained.requests,[]);
});

test('explicit bootstrap CLI captures Hub-only rollback evidence for an absent never-used store',async t=>{
 const f=await fixture(t,{count:0,missingStore:true}),printed=[];
 await f.repo.update((_r,c)=>c.document(healthKey(f.inboxId),'application',{state:'receiving',error:null,checkedAt:at}));
 const input=path.join(f.root,'bootstrap-input.json'),reviewFile=path.join(f.root,'bootstrap-review.json');
 const status=await f.app.status();
 await write(path.join(f.root,'application.json'),{schema:'zenith.hub-application-activation.v1',setupRoot:f.root,dataDir:f.app.repository.dataDir,repositoryId:status.repositoryId,definitionSetId:status.definitionSetId});
 await assert.rejects(f.backup.prepare({destination:f.destination}),{code:'case_backup_store_missing'});
 await write(input,{destination:f.destination,serviceStore:'absent'});
 await casesCLI(['backup-plan','--root',f.root,'--input',input,'--review',reviewFile],{print:value=>printed.push(value)});
 const plan=JSON.parse(await fs.readFile(reviewFile));
 assert.deepEqual(printed[0].serviceStore,{state:'absent',database:f.database});
 assert.deepEqual(plan.pendingIds,[]);
 await assert.rejects(fs.lstat(f.destination),{code:'ENOENT'});
 await casesCLI(['backup-apply','--root',f.root,'--review',reviewFile,'--review-id',plan.reviewId],{print:value=>printed.push(value)});
 const result=printed.at(-1),descriptor=result.backupManifest;
 assert.equal(result.state,'complete');
 await assert.rejects(verifyCaseReaderBackupFiles(descriptor),{code:'case_reader_backup_manifest_incomplete'});
 await assert.rejects(verifyCaseReaderBackupFiles(descriptor,{allowMissingService:true,serviceDatabase:f.database+'-other'}),{code:'case_reader_bootstrap_backup_target_changed'});
 const manifest=await verifyCaseReaderBackupFiles(descriptor,{allowMissingService:true,serviceDatabase:f.database});
 assert.equal(manifest.schema,CASE_READER_BOOTSTRAP_BACKUP);
 assert.deepEqual(manifest.serviceStore,{state:'absent',database:f.database});
 assert.ok(manifest.files.some(file=>file.path==='policies/'+f.receiver.id+'.json'));
 assert.equal(manifest.files.some(file=>file.path==='service.sqlite'),false);
 for(const file of [f.database,f.database+'-wal',f.database+'-shm',path.join(f.destination,'service.sqlite')])await assert.rejects(fs.lstat(file),{code:'ENOENT'});
 const derived=await retainedNativeCaseReaderState(f.app,descriptor,{serviceDatabase:f.database});
 assert.deepEqual(derived.retained.admissions,[f.admission]);
 assert.deepEqual(derived.retained.pendingOperations,[]);
 assert.deepEqual(derived.retained.requests,[]);
 assert.deepEqual(derived.retained.cases,[]);
 assert.equal(JSON.stringify(printed).includes('1'.repeat(64)),false);
 const partial={...manifest,files:manifest.files.filter(file=>file.path!=='pending.json')},partialFile=path.join(f.destination,'unsealed-partial-manifest.json');
 await write(partialFile,partial);
 await assert.rejects(verifyCaseReaderBackupFiles({path:partialFile,sha256:sha(await fs.readFile(partialFile))},{allowMissingService:true,serviceDatabase:f.database}),{code:'case_reader_backup_manifest_incomplete'});
 await write(f.database,'a later file does not change the archived result');
 assert.deepEqual(await f.backup.apply(plan,{reviewId:plan.reviewId}),result);
 await write(path.join(f.destination,'service.sqlite-wal'),'contradictory staged contents');
 await assert.rejects(f.backup.apply(plan,{reviewId:plan.reviewId}),{code:'case_reader_backup_manifest_changed'});
});

test('bootstrap rejects corrupt or orphaned Service files and preserves an interrupted capture',async t=>{
 const f=await fixture(t,{count:0,missingStore:true}),input={destination:f.destination,serviceStore:'absent'};
 await write(f.database,'corrupt Service bytes');
 await assert.rejects(f.backup.prepare(input),{code:'case_backup_service_store_not_absent'});
 await fs.unlink(f.database);
 await fs.symlink(path.join(f.intake,'missing-owner-receipt'),f.database+'.hub-initialize-receipt.json');
 await assert.rejects(f.backup.prepare(input),{code:'case_backup_service_store_not_absent'});
 await fs.unlink(f.database+'.hub-initialize-receipt.json');
 const interrupted=createNativeCaseReaderBackup({root:f.root,app:f.app,env,fault:async step=>{
  if(step==='after-hub-snapshot')await write(f.database+'-wal','orphaned from a competing writer');
 }});
 const review=await interrupted.prepare(input);
 await assert.rejects(interrupted.apply(review,{reviewId:review.reviewId}),{code:'case_backup_service_store_not_absent'});
 await assert.rejects(fs.lstat(f.database),{code:'ENOENT'});
 assert.ok(await fs.stat(path.join(f.destination,'application/objects.sqlite')));
 await assert.rejects(fs.lstat(path.join(f.destination,'manifest.json')),{code:'ENOENT'});
 await assert.rejects(f.backup.apply(review,{reviewId:review.reviewId}),{code:'case_backup_incomplete'});
});

test('a missing Service database with retained business activity cannot be reviewed as never used',async t=>{
 const f=await fixture(t,{count:1});f.service.close();f.service.close=()=>{};
 await fs.unlink(f.database);
 await assert.rejects(f.backup.prepare({destination:f.destination,serviceStore:'absent'}),{code:'case_backup_bootstrap_nonempty_source'});
 await assert.rejects(fs.lstat(f.destination),{code:'ENOENT'});
});

test('a prior backup driver can recover sealed archives while fresh capture still requires a current driver',async t=>{
 const f=await fixture(t,{count:0}),plan=await f.backup.prepare({destination:f.destination});
 const {reviewId,...body}=plan,priorBody={...body,driverSha256:'0'.repeat(64)},prior={...priorBody,reviewId:sha(stableJSON(priorBody))};
 assert.notEqual(prior.reviewId,reviewId);
 await assert.rejects(f.backup.apply(prior,{reviewId:prior.reviewId}),{code:'case_backup_driver_changed'});
 const result=await f.backup.apply(plan,{reviewId});
 const manifest=JSON.parse(await fs.readFile(result.backupManifest.path)),archivedReview=manifest.files.find(file=>file.path==='review.json');
 const archivedBytes=stableJSON(prior)+'\n';
 archivedReview.sha256=sha(archivedBytes);archivedReview.byteLength=Buffer.byteLength(archivedBytes);
 await write(path.join(f.destination,archivedReview.path),archivedBytes);
 await write(result.backupManifest.path,manifest);
 const recovered=await f.backup.apply(prior,{reviewId:prior.reviewId});
 assert.equal(recovered.state,'complete');
 assert.equal(recovered.reviewId,prior.reviewId);
 await assert.rejects(f.backup.apply(plan,{reviewId}),{code:'case_backup_provenance_changed'});
});

test('reviewed backup and receiver cutover verify SQLite snapshots above the receipt size limit',async t=>{
 const f=await fixture(t,{count:0}),database=path.join(f.app.repository.dataDir,'objects.sqlite');
 const db=new DatabaseSync(database);
 try{
  db.exec('CREATE TABLE backup_size_fixture (data BLOB NOT NULL); INSERT INTO backup_size_fixture VALUES (zeroblob(65 * 1024 * 1024)); PRAGMA wal_checkpoint(FULL);');
 }finally{db.close();}
 assert.ok((await fs.stat(database)).size>64*1024**2);
 const review=await f.backup.prepare({destination:f.destination});
 const result=await f.backup.apply(review,{reviewId:review.reviewId});
 const manifest=await verifyCaseReaderBackupFiles(result.backupManifest);
 const sqlite=manifest.files.find(entry=>entry.path==='application/objects.sqlite');
 assert.ok(sqlite.byteLength>64*1024**2);
 await retainedNativeCaseReaderState(f.app,result.backupManifest);
 const selectionRoot=path.join(f.root,'new-selection'),destination=path.join(f.root,'cutover-backup');
 await fs.mkdir(destination,{mode:0o700});
 await write(path.join(selectionRoot,'installed.json'),{schema:'synthetic-case-reader-installation'});
 await write(path.join(selectionRoot,'package.json'),{schema:'synthetic-case-reader-package'});
 const descriptor=await backupCutover({app:f.app,root:f.root,destination,read:await f.app.repository.applicationState(),receivers:[{value:f.receiver}],newSelection:{root:selectionRoot}});
 const cutover=await verifyCutoverBackup(descriptor);
 assert.ok(cutover.files.find(entry=>entry.path==='application/objects.sqlite').byteLength>64*1024**2);
});

test('immutable source receipt and independently revoked current policy survive backup; omission fails closed',async t=>{
 const f=await fixture(t,{count:0}),sources=new CaseSourceRepository(f.app),workspaceId=(await sources.read()).workspaceId,packageRoot=path.join(f.root,'synthetic-transition-owner'),ownerFile=path.join(packageRoot,'owner.py');await write(ownerFile,'# explicit test-only owner inspection port\n');
 await write(path.join(f.root,'case-readers/reader.key'),'f'.repeat(64));
 const python=path.join(f.root,'fixture-transition-python');await fs.writeFile(python,'#!/bin/sh\nexit 127\n',{mode:0o700});
 const bridge=path.resolve('profiles/cases/bridge.py'),verifySoftware=async()=>({software:{python},provenance:{kind:'synthetic-transition-owner-port'},files:await Promise.all([python,bridge,ownerFile].map(async p=>({path:p,sha256:sha(await fs.readFile(p))}))),packageRoots:[packageRoot],links:[]}),software=await captureCaseReaderSoftware({},verifySoftware);
 const uuid=n=>n.repeat(8)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(4)+'-'+n.repeat(12),before={schema:'owner.store-metadata.v1',service:'service-management',store_id:uuid('1'),dataset_epoch:uuid('2'),activation_id:uuid('3'),created_at:at,iri_namespace:'urn:test:backup-source:'},after={...before,activation_id:uuid('4')},oldDatabase=path.join(f.root,'original-store.sqlite'),planFile=path.join(f.root,'synthetic-transition-plan.json');
 const plan={schema:'owner.identity-transition-plan.v1',plan_id:uuid('6'),operation:'move',database:f.database,device:1,inode:2,source_sha256:'a'.repeat(64),backup:planFile+'.backup.sqlite',backup_sha256:'b'.repeat(64),before,metadata:after,prior_activation:{database:oldDatabase,activation_id:before.activation_id}};await write(planFile,plan);
 for(const suffix of ['.activation.json','.identity-journal.json'])await write(f.database+suffix,'synthetic transition evidence '+suffix);
 const inspection={schema:'owner.identity-transition-inspection.v1',plan_id:plan.plan_id,plan_sha256:sha(await fs.readFile(planFile)),operation:'move',state:'activated',before,after,journal_sha256:'c'.repeat(64),lineage_sha256:'d'.repeat(64),activation_sha256:'e'.repeat(64)};
 const source={schema:'zenith.hub-case-source.v1',sourceKey:'intake',workspaceId,kind:'local_intake',label:'Preserved Cases',store:{storeId:before.store_id,datasetEpoch:before.dataset_epoch},activationId:before.activation_id,adapter:'service-local-v2',bindingRef:'old-binding',readerRef:'old-reader',registeredAt:at,retired:false},binding={schema:'zenith.hub-case-adapter-binding.v1',id:'old-binding',sourceKey:'intake',workspaceId,store:{store_id:before.store_id,dataset_epoch:before.dataset_epoch},activationId:before.activation_id,database:oldDatabase,software:software.software,softwareWitness:software.witness};await write(path.join(f.root,'case-readers/bindings/old-binding.json'),binding);
 await write(path.join(f.root,'case-readers/readers/old-reader.json'),{schema:'zenith.hub-case-read-permission.v1',id:'old-reader',subject:'test-reviewer',sourceKey:'intake',workspaceId,store:binding.store,activationId:binding.activationId,authorityEpoch:'prior-authority',bindingSha256:sha(stableJSON(binding)+'\n'),allowRead:true,expiresAt:Date.now()+3600000,namespaceIds:[id],storeWide:false,operations:['store.describe','case.list','case.inspect']});await sources.register(source);
 const reconcile=createCaseSourceReconciliation({root:f.root,app:f.app,sources,verifySoftware,inspectTransition:async()=>structuredClone(inspection)}),transition=await reconcile.prepare({sourceKey:'intake',expectedRevision:1,ownerPlan:{path:planFile,planId:plan.plan_id,sha256:inspection.plan_sha256},software:{testOnly:true},readmission:'same-scope'});await reconcile.apply(transition,{reviewId:transition.reviewId});
 const currentPolicy=path.join(f.root,'case-readers/readers',transition.after.readerRef+'.json'),revoked={...transition.permission,allowRead:false,operations:['store.describe']};await write(currentPolicy,revoked);
 const read=await f.app.repository.applicationState(),[evidence]=await caseSourceEvidenceFiles(f.app.repository.dataDir,read.state.documents),review=await f.backup.prepare({destination:f.destination});assert.ok(review.files.some(v=>v.source===evidence.path));assert.ok(review.files.some(v=>v.source===path.join(f.root,'case-readers/bindings',transition.after.bindingRef+'.json')));
 const result=await f.backup.apply(review,{reviewId:review.reviewId});await retainedNativeCaseReaderState(f.app,result.backupManifest);assert.equal(await fs.readFile(path.join(f.destination,'application',evidence.relative),'utf8'),evidence.raw);assert.equal(await fs.readFile(path.join(f.destination,'private/case-readers/reader.key'),'utf8'),'f'.repeat(64));assert.deepEqual(JSON.parse(await fs.readFile(path.join(f.destination,'private/case-readers/readers',transition.after.readerRef+'.json'))),revoked);assert.equal(JSON.parse(evidence.raw).review.permission.allowRead,true);
 await fs.unlink(currentPolicy);const afterDeletion=await f.backup.prepare({destination:path.join(f.root,'after-revocation-removal')});assert.equal(afterDeletion.files.some(v=>v.source===currentPolicy),false);
 const manifest=JSON.parse(await fs.readFile(result.backupManifest.path));manifest.files=manifest.files.filter(v=>v.path!=='application/'+evidence.relative);await fs.writeFile(result.backupManifest.path,stableJSON(manifest));await assert.rejects(f.backup.apply(review,{reviewId:review.reviewId}),{code:'case_backup_provenance_changed'});
});

test('rehashed review cannot select intake/application descendants or relabel another repository backup as completed',async t=>{
 const f=await fixture(t,{count:0}),review=await f.backup.prepare({destination:f.destination});
 for(const destination of [path.join(f.intake,'unreviewed'),path.join(f.app.repository.dataDir,'unreviewed')]){const altered={...structuredClone(review),destination,parentWitness:await metadataWitness(path.dirname(destination),{directory:true})},{reviewId:ignored,...body}=altered;altered.reviewId=sha(stableJSON(body));await assert.rejects(f.backup.apply(altered,{reviewId:altered.reviewId}),{code:'case_backup_unsafe_destination'});await assert.rejects(fs.stat(destination),{code:'ENOENT'});}
 const saved=await f.backup.apply(review,{reviewId:review.reviewId}),g=await fixture(t,{count:0}),foreign={...structuredClone(review),root:g.root,lockWitness:await metadataWitness(path.join(g.intake,'receiver-operations.lock'))},{reviewId:ignored,...body}=foreign;foreign.reviewId=sha(stableJSON(body));
 // Simulate a copied/relabelled completed backup; its old repository identity
 // must be rejected independently of the caller's matching review seal.
 await write(path.join(f.destination,'review.json'),foreign);const manifest=JSON.parse(await fs.readFile(saved.backupManifest.path)),entry=manifest.files.find(v=>v.path==='review.json'),raw=await fs.readFile(path.join(f.destination,'review.json'));entry.sha256=sha(raw);entry.byteLength=raw.length;await write(saved.backupManifest.path,manifest);
 await assert.rejects(g.backup.apply(foreign,{reviewId:foreign.reviewId}),{code:'case_backup_source_changed'});
});

test('review extension fields, pending outbox, replaced destination parent and missing operation lock cannot widen backup scope',async t=>{
 const f=await fixture(t,{count:0}),review=await f.backup.prepare({destination:f.destination}),corrupt=structuredClone(review);corrupt.owner.inventory.extra='unversioned';const {reviewId:ignored,...body}=corrupt;corrupt.reviewId=sha(stableJSON(body));await assert.rejects(f.backup.apply(corrupt,{reviewId:corrupt.reviewId}),{code:'case_backup_review_changed'});
 f.service.prepare('INSERT INTO service_outbox VALUES(?,?)').run('pending-review-event','queued');await assert.rejects(f.backup.prepare({destination:f.destination}),{code:'intake_cutover_pending_reconciliation_required'});f.service.exec('DELETE FROM service_outbox');
 const parent=path.join(f.root,'private-backups');await fs.mkdir(parent,{mode:0o700});const replaced=await f.backup.prepare({destination:path.join(parent,'capture')});await fs.rename(parent,parent+'-retained');await fs.mkdir(parent,{mode:0o700});await assert.rejects(f.backup.apply(replaced,{reviewId:replaced.reviewId}),{code:'entry_files_changed'});assert.deepEqual(await fs.readdir(parent),[]);
 await fs.unlink(path.join(f.intake,'receiver-operations.lock'));await assert.rejects(f.backup.prepare({destination:f.destination}),{code:'ENOENT'});await assert.rejects(fs.stat(path.join(f.intake,'receiver-operations.lock')),{code:'ENOENT'});
});

test('paused receiver cutover preserves existing historical installed receipts at their original paths',async t=>{
 const f=await fixture(t,{count:0}),nextRoot=path.join(f.root,'new-installed-software'),oldFile=path.join(f.software,'installed.json'),oldBytes=await fs.readFile(oldFile);await write(path.join(nextRoot,'installed.json'),{schema:'explicit-synthetic-new-receipt',preserve:true});
 const next={...f.receiver,activationId:'reviewed-new-software-activation',software:{root:nextRoot,python:'/synthetic/not-executed/new-python'}};await f.repo.update((_r,c)=>c.document(receiverKey(f.inboxId),'application',next));await write(path.join(f.intake,f.admission.policyId),{...f.policy,activationId:next.activationId});
 const review=await f.backup.prepare({destination:f.destination}),oldEntry=review.files.find(v=>v.source===oldFile);assert.ok(oldEntry);assert.notEqual(oldEntry.path,'installed.json');assert.equal(review.files.find(v=>v.path==='installed.json').source,path.join(nextRoot,'installed.json'));
 const result=await f.backup.apply(review,{reviewId:review.reviewId});await verifyCaseReaderBackupFiles(result.backupManifest);assert.deepEqual(await fs.readFile(path.join(f.destination,oldEntry.path)),oldBytes);assert.deepEqual(await fs.readFile(oldFile),oldBytes);
});

test('closed WAL-mode Service is inspected/captured without source sidecars; copied databases stay standalone through native verification',async t=>{
 const f=await fixture(t,{count:0});f.service.close();f.service.close=()=>{};
 const before=(await fs.readdir(f.intake)).sort(),original=sha(await fs.readFile(f.database));assert.equal(before.includes('service.sqlite-wal'),false);assert.equal(before.includes('service.sqlite-shm'),false);
 const review=await f.backup.prepare({destination:f.destination});assert.deepEqual((await fs.readdir(f.intake)).sort(),before);assert.equal(sha(await fs.readFile(f.database)),original);
 const result=await f.backup.apply(review,{reviewId:review.reviewId});await retainedNativeCaseReaderState(f.app,result.backupManifest);await verifyCaseReaderBackupFiles(result.backupManifest);assert.deepEqual((await fs.readdir(f.intake)).sort(),before);assert.equal(sha(await fs.readFile(f.database)),original);
 for(const file of ['service.sqlite','application/objects.sqlite']){const saved=path.join(f.destination,file),db=new DatabaseSync(saved,{readOnly:true});try{assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode,'delete');}finally{db.close();}await assert.rejects(fs.lstat(saved+'-wal'),{code:'ENOENT'});await assert.rejects(fs.lstat(saved+'-shm'),{code:'ENOENT'});}
});

test('closed immutable inspection rejects a competing source write and Hub preflight cannot create missing WAL companions',async t=>{
 const f=await fixture(t,{count:0});f.service.close();f.service.close=()=>{};
 const before=(await fs.readdir(f.intake)).sort();await assert.rejects(requireCaseBackupHubConnection(f.database),{code:'case_backup_hub_connection_required'});assert.deepEqual((await fs.readdir(f.intake)).sort(),before);
 const review=await f.backup.prepare({destination:f.destination}),changing=createNativeCaseReaderBackup({root:f.root,app:f.app,env,fault:step=>{if(step==='after-service-snapshot'){const db=new DatabaseSync(f.database);try{db.exec("INSERT INTO audit_events VALUES('competing-closed-source-write')");}finally{db.close();}}}});await assert.rejects(changing.apply(review,{reviewId:review.reviewId}),{code:'case_backup_source_changed'});await assert.rejects(fs.lstat(path.join(f.destination,'manifest.json')),{code:'ENOENT'});
});

test('schema5 cannot publish an incomplete backup without a validated owner-bound semantic root',async t=>{
 const f=await fixture(t,{count:0});f.service.exec('PRAGMA user_version=5');await assert.rejects(f.backup.prepare({destination:f.destination}),{code:'case_backup_semantic_binding_required'});await assert.rejects(fs.lstat(f.destination),{code:'ENOENT'});
});
