import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {InboxRepository,inboxRequestId} from '../../src/lib/requests/inbox-repository.mjs';
import {roomKey,receiverKey,operationKey} from '../../src/lib/requests/operations.mjs';
import {matrixIntent} from '../../src/lib/requests/controller.mjs';
import {sourceIdentity} from '../../src/lib/requests/contracts.mjs';
import {newCaseOperation,publishCase,caseOperationKey} from '../../src/lib/requests/case-conversion.mjs';
import {createCaseReaderNativePorts} from '../../src/lib/cases/reader-native.mjs';
import {createReceiverCutover} from '../../src/lib/requests/receiver-cutover.mjs';
import {createServiceReceiver,run} from '../../src/lib/requests/service.mjs';
import {DatabaseSync} from 'node:sqlite';
import {withIntakeLock} from '../../src/lib/requests/operation-lock.mjs';
import {stableJSON} from '../../src/lib/objects/bundle.mjs';
import {testPythonExecutable} from '../cases/fixtures/test-python.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const wheelDir=process.env.ZENITH_CASE_READER_TEST_WHEELS,real={skip:!wheelDir},id='a'.repeat(20);
async function write(f,v){await fs.mkdir(path.dirname(f),{mode:0o700,recursive:true});await fs.writeFile(f,typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v),{mode:0o600});}
async function fixture(t,{semantic=false}={}){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-receiver-cutover-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await write(path.join(root,'.native-test-root.json'),{schema:'zenith.hub-native-test-root.v1',root});
 const env={...process.env,ZENITH_SETUP_PYTHON:testPythonExecutable()},ports=createCaseReaderNativePorts({env}),wheels=[];
 for(const name of (await fs.readdir(wheelDir)).filter(n=>n.endsWith('.whl')).sort()){const file=path.join(wheelDir,name);wheels.push({path:file,sha256:sha(await fs.readFile(file))});}
 const pkg=await ports.packagePlan({destination:path.join(root,'new-software'),python:env.ZENITH_SETUP_PYTHON,wheels,source:{kind:'unknown'}}),selection=await ports.packageApply(pkg,pkg.reviewId),verified=await ports.verifySoftware(selection),python=verified.software.python;
 const app=await HubApplication.open({setupRoot:root,dataDir:path.join(root,'objects')});await app.initialize({setup:emptySetup(),resources:emptyResources()});t.after(()=>app.close());
 const repo=new InboxRepository(app),directory=path.join(root,'request-intake'),database=path.join(directory,'service.sqlite'),oldRoot=path.join(root,'old-software'),oldReceipt='{"schema":"synthetic-old-installation-receipt","preserve":true}';
 await write(path.join(directory,'receiver.key'),'1'.repeat(64));await write(path.join(oldRoot,'installed.json'),oldReceipt);
 const admission={namespace:id,subject:'hub-matrix-'+id,storeId:'urn:zenith:hub:service-store:'+'d'.repeat(64),keyId:sha('1'.repeat(64)),policyId:'policies/'+id+'.json',requestIriBase:'urn:zenith:hub:receiver:'+id+':requests:'};
 const inboxId='urn:test:cutover-inbox',source={homeserverId:'urn:test:server',roomId:'!requests:example.test',eventId:'$one'};
 const receiver={schema:'zenith.hub-inbox-receiver.v2',policyVersion:2,id,inboxId,homeserverId:source.homeserverId,roomId:source.roomId,roomName:'Requests',instanceId:'matrix-one',binding:'original-binding',accountKey:'original-account',userId:'@operator:example.test',deviceId:'ORIGINAL',includeOwnMessages:false,software:{root:oldRoot,python},cursor:'original-cursor',enabled:false,activationId:'old-activation',admission,enabledAt:'2030-01-01T00:00:00Z'};
 const view=await repo.create({id:inboxId,label:'Requests'});await repo.update((_r,c)=>{c.document(operationKey('room-created'),'application',{schema:'zenith.hub-inbox-operation.v2',id:'room-created',kind:'room',state:'complete',inboxId,instanceId:receiver.instanceId,label:'Requests',reviewId:'room-review',createdAt:receiver.enabledAt,roomId:source.roomId});c.document(roomKey(inboxId),'application',{schema:'zenith.hub-inbox-room.v2',inboxRef:view.inboxRef,homeserverId:source.homeserverId,roomId:source.roomId,roomName:'Requests',encrypted:true,endpoint:'https://matrix.example.test',instanceId:receiver.instanceId,provisionOperationId:'room-created'});c.document(receiverKey(inboxId),'application',receiver);});
 const native=(operation,extra={})=>run(python,['-I','-B',path.resolve('tests/cases/fixtures/reader-native-owner.py')],{operation,database,subject:admission.subject,...extra},env);
 const pending=matrixIntent(receiver,{event_id:source.eventId,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:1,content:{msgtype:'m.text',body:'Original synthetic request'}}),identity=await sourceIdentity(source),rid=inboxRequestId(identity,admission);pending.id=rid;pending.command.request_id=rid;pending.command.resource.id=rid;
 await repo.claim({inboxId,source,admission,candidate:pending});const [receipt]=await native('commands',{commands:[pending.command]}),received=await repo.publish(identity.key,receipt);
 const op=newCaseOperation({record:received,receiver,inboxId,status:{request_state:'intake',request_version:1,case_id:null},qualification:'Fits',acceptance:'Accepted',obligation:'Keep original Case',now:Date.now()});await repo.update((_r,c)=>c.document(caseOperationKey(op.id),'application',{...op,state:'applying'}));const results=await native('commands',{subject:'hub-case-'+id,commands:op.commands});await repo.update(async(read,c)=>{const claim=read.state.documents.find(d=>d.key===identity.key).value;c.document(caseOperationKey(op.id),'application',await publishCase(c,{...op,state:'applying',receipts:results},received,claim));});
 const iriAssignments=[{kind:'ServiceRequest',id:rid,iri:admission.requestIriBase+rid},{kind:'Case',id:op.caseId,iri:admission.storeId+':cases:'+op.caseId}],aliases=[admission.storeId,admission.storeId+':cases:',admission.requestIriBase],planFile=path.join(root,'identity-plan.json');
 const identityPlan=await ports.ownerCall(selection,'identity-plan',{database,planFile,aliases,iriAssignments});
 const service=createServiceReceiver({root,env});await write(path.join(directory,admission.policyId),{schema:'zenith.hub-local-receiver-policy.v2',receiverId:id,binding:receiver.binding,activationId:receiver.activationId,admission,allowCreate:false,allowRead:true});
 // The previous installation owner is mocked explicitly; no production closure
 // is claimed for this synthetic old receipt. New software uses real wheels.
 const trustedService={...service,inspectSoftware:async selected=>{assert.deepEqual(selected,receiver.software);assert.equal(await fs.readFile(path.join(oldRoot,'installed.json'),'utf8'),oldReceipt);return selected;}};
 const cutover=createReceiverCutover({root,app,ports,service:trustedService,env});
 const input={selection,metadata:identityPlan.metadata,semanticRoot:null,identityPlan:{path:planFile,sha256:sha(await fs.readFile(planFile))}};
 async function promote(){await ports.ownerCall(selection,'identity-apply',{planFile,sha256:input.identityPlan.sha256});if(semantic){const semanticRoot=path.join(root,'semantic');await native('semantic-setup',{semanticRoot,planFile:path.join(root,'semantic-plan.json')});input.semanticRoot=semanticRoot;}}
 return {root,app,repo,database,directory,env,ports,python,selection,receiver,service,trustedService,cutover,input,promote,caseId:op.caseId,requestId:rid,oldRoot,oldReceipt};
}

async function freshCategory(f,suffix){
 const namespace='b'.repeat(20),grant=path.join(f.root,'case-readers/readers/existing-reader.json'),grantBytes=JSON.stringify({schema:'synthetic-prior-read-grant',namespaceIds:[id]});await write(grant,grantBytes);
 const plan=await f.service.review(undefined,{receiverId:namespace});assert.ok(plan.ownerBindingPlan);assert.notEqual(plan.ownerBindingPlan.receiverId,id);assert.notEqual(plan.ownerBindingPlan.id,(await f.repo.read()).state.documents.find(d=>d.key===receiverKey(f.receiver.inboxId)).value.software.ownerBinding.id);
 await assert.rejects(fs.stat(path.join(f.directory,'owner-bindings',plan.ownerBindingPlan.id+'.json')),{code:'ENOENT'});
 const database=new DatabaseSync(f.database,{readOnly:true});try{assert.equal(database.prepare('SELECT count(*) AS n FROM service_requests WHERE substr(id,1,?)=?').get(28,'matrix-'+namespace+'-').n,0);}finally{database.close();}
 const software=await f.service.install(plan);assert.equal(software.root,f.selection.root);const admission=await f.service.admission(namespace,{software}),inboxId='urn:test:category:'+suffix;
 const view=await f.repo.create({id:inboxId,label:'Category '+suffix}),config={...f.receiver,id:namespace,inboxId,roomId:'!category-'+suffix+':example.test',roomName:'Category '+suffix,software,admission,enabled:true,activationId:'reviewed-new-category-'+suffix,cursor:'empty-category-baseline'};
 await f.repo.update((_r,c)=>{c.document(operationKey('category-room-'+suffix),'application',{schema:'zenith.hub-inbox-operation.v2',id:'category-room-'+suffix,kind:'room',state:'complete',inboxId,instanceId:config.instanceId,label:'Category',reviewId:'category-review',createdAt:config.enabledAt,roomId:config.roomId});c.document(roomKey(inboxId),'application',{schema:'zenith.hub-inbox-room.v2',inboxRef:view.inboxRef,homeserverId:config.homeserverId,roomId:config.roomId,roomName:config.roomName,encrypted:true,endpoint:'https://matrix.example.test',instanceId:config.instanceId,provisionOperationId:'category-room-'+suffix});c.document(receiverKey(inboxId),'application',config);c.document(operationKey('category-enable-'+suffix),'application',{schema:'zenith.hub-inbox-operation.v2',id:'category-enable-'+suffix,kind:'enable',state:'complete',inboxId,instanceId:config.instanceId,label:'Category',reviewId:'category-enable-review',createdAt:config.enabledAt,roomId:config.roomId,activationId:config.activationId});});await f.service.policy(config);
 const source={homeserverId:config.homeserverId,roomId:config.roomId,eventId:'$category-'+suffix},identity=await sourceIdentity(source),candidate=matrixIntent(config,{event_id:source.eventId,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:3,content:{msgtype:'m.text',body:'Category synthetic '+suffix}});candidate.id=inboxRequestId(identity,admission);candidate.command.request_id=candidate.id;candidate.command.resource.id=candidate.id;
 await f.repo.claim({inboxId,source,admission,candidate});const receipt=(await f.service.call(config,candidate.command)).result;await f.repo.publish(identity.key,receipt);assert.deepEqual((await f.service.call(config,candidate.command)).result,receipt);
 const db=new DatabaseSync(f.database,{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) AS n FROM service_requests WHERE id=?').get(candidate.id).n,1);assert.equal(db.prepare("SELECT iri FROM owner_iri_assignments WHERE kind='ServiceRequest' AND id=?").get(candidate.id).iri,admission.requestIriBase+candidate.id);}finally{db.close();}
 const read=await f.repo.read();assert.equal(read.state.documents.filter(d=>d.key==='requests:record:'+candidate.id).length,1);assert.equal(read.state.documents.find(d=>d.key==='requests:record:'+candidate.id).value.state,'received');assert.equal(await fs.readFile(grant,'utf8'),grantBytes);
}

test('explicit cutover preserves historical Case/Request identity, cursor and key, then admits new same-namespace intake',real,async t=>{
 const f=await fixture(t),before=await f.app.repository.applicationState(),input=structuredClone(f.input),verify=f.ports.verifySoftware;let preparing=true;f.ports.verifySoftware=async selection=>{const result=await verify(selection);if(preparing){input.metadata.activation_id='99999999-9999-4999-8999-999999999999';preparing=false;}return result;};const review=await f.cutover.prepare(input);f.ports.verifySoftware=verify;assert.deepEqual(review.metadata,f.input.metadata);await assert.rejects(f.cutover.apply(review,{reviewId:review.reviewId}),{code:'intake_cutover_owner_changed'});await f.promote();
 await f.repo.update((_r,c)=>c.document('cases:approved-prior-phase','application',{test:'unrelated source registration'}));
 const pristine=structuredClone(review);let substituting=true;f.ports.verifySoftware=async selection=>{const result=await verify(selection);if(substituting){review.targets[0].after.cursor='unreviewed-cursor-substitution';const after=(await f.repo.read()).state.documents.filter(d=>d.key.startsWith('requests:')).map(d=>({key:d.key,revision:d.revision,value:d.key===review.targets[0].key?review.targets[0].after:d.value})).sort((a,b)=>a.key.localeCompare(b.key));review.afterRequestsSha256=sha(stableJSON(after));substituting=false;}return result;};
 const result=await f.cutover.apply(review,{reviewId:review.reviewId});f.ports.verifySoftware=verify;assert.equal(result.state,'complete');assert.equal(result.enabled,false);
 const current=(await f.repo.read()).state.documents.find(d=>d.key===receiverKey(f.receiver.inboxId)).value;
 for(const key of ['id','admission','cursor','deviceId','accountKey','binding','enabledAt'])assert.deepEqual(current[key],f.receiver[key]);assert.notEqual(current.activationId,f.receiver.activationId);
 assert.equal(await fs.readFile(path.join(f.directory,'receiver.key'),'utf8'),'1'.repeat(64));assert.equal(await fs.readFile(path.join(f.oldRoot,'installed.json'),'utf8'),f.oldReceipt);
 const originalDocs=before.state.documents.filter(d=>d.key.startsWith('requests:record:')||d.key.startsWith('requests:source:')||d.key.startsWith('requests:case-operation:'));
 assert.deepEqual((await f.repo.read()).state.documents.filter(d=>originalDocs.some(o=>o.key===d.key)),originalDocs);
 assert.deepEqual(await f.cutover.apply(pristine,{reviewId:pristine.reviewId}),result);
 const reviewed=await f.service.review(current.software);assert.deepEqual(reviewed.software,current.software);assert.deepEqual(await f.service.install(reviewed),current.software);
 const resumed={...current,activationId:'explicit-resume',enabled:true};await f.service.policy(resumed);
 const action={schema:'service.command.v1',request_id:'synthetic-after-cutover',operation:'request.create',resource:{kind:'ServiceRequest',id:'matrix-'+id+'-'+'b'.repeat(40)},expected_version:null,payload:{summary:'After cutover'}};
 const received=await f.service.call(resumed,action);assert.equal(received.result.service_request.id,action.resource.id);assert.deepEqual(await f.service.call(resumed,action),received);
 const nativeDb=new DatabaseSync(f.database,{readOnly:true});try{assert.equal(nativeDb.prepare("SELECT iri FROM owner_iri_assignments WHERE kind='ServiceRequest' AND id=?").get(action.resource.id).iri,f.receiver.admission.requestIriBase+action.resource.id);}finally{nativeDb.close();}
 const status=await f.service.call(resumed,{schema:'service.query.v1',request_id:'old-case-status',operation:'request.execution',resource:{kind:'ServiceRequest',id:f.requestId},payload:{}});assert.equal(status.result.data.case_id,f.caseId);await freshCategory(f,'schema4');
});

test('changed receiver, pending claims and changed owner activation never get relabelled complete',real,async t=>{
 const f=await fixture(t);await f.promote();const plan=await f.cutover.prepare(f.input);
 await f.repo.update((_r,c)=>c.document(receiverKey(f.receiver.inboxId),'application',{...f.receiver,cursor:'competing-cursor'}));
 await assert.rejects(f.cutover.apply(plan,{reviewId:plan.reviewId}),{code:'intake_cutover_source_changed'});
 assert.equal((await f.repo.read()).state.documents.find(d=>d.key===receiverKey(f.receiver.inboxId)).value.cursor,'competing-cursor');
 const source={homeserverId:f.receiver.homeserverId,roomId:f.receiver.roomId,eventId:'$unknown-pending'},candidate=matrixIntent(f.receiver,{event_id:source.eventId,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:2,content:{msgtype:'m.text',body:'Unknown delivery must be reconciled'}}),identity=await sourceIdentity(source);candidate.id=inboxRequestId(identity,f.receiver.admission);candidate.command.request_id=candidate.id;candidate.command.resource.id=candidate.id;await f.repo.claim({inboxId:f.receiver.inboxId,source,admission:f.receiver.admission,candidate});
 await assert.rejects(f.cutover.prepare(f.input),{code:'intake_cutover_pending_reconciliation_required'});
});

test('partial policy publication stays fenced until exact reviewed recovery',real,async t=>{
 const f=await fixture(t);await f.promote();let thrown=false;
 const interrupted=createReceiverCutover({root:f.root,app:f.app,ports:f.ports,service:f.trustedService,env:f.env,fault:step=>{if(step==='after-policies'&&!thrown){thrown=true;throw Error('disposable crash');}}});
 const plan=await interrupted.prepare(f.input);await assert.rejects(interrupted.apply(plan,{reviewId:plan.reviewId}),/disposable crash/);
 await assert.rejects(withIntakeLock({root:f.root,env:f.env},async()=>assert.fail('unsafe operation entered')),{code:'intake_cutover_recovery_required'});
 const original=(await f.repo.read()).state.documents.find(d=>d.key===receiverKey(f.receiver.inboxId)).value;assert.deepEqual(original,f.receiver);
 const completed=await f.cutover.apply(plan,{reviewId:plan.reviewId});assert.equal(completed.state,'complete');await assert.rejects(fs.stat(path.join(f.directory,'receiver-cutover-pending.json')),{code:'ENOENT'});
});

test('schema5 receiver uses the preserved semantic root for new native projections',real,async t=>{
 const f=await fixture(t,{semantic:true});await f.promote();const plan=await f.cutover.prepare(f.input);await f.cutover.apply(plan,{reviewId:plan.reviewId});
 const current=(await f.repo.read()).state.documents.find(d=>d.key===receiverKey(f.receiver.inboxId)).value,resumed={...current,activationId:'reviewed-semantic-resume',enabled:true};await f.service.policy(resumed);
 const rid='matrix-'+id+'-'+'c'.repeat(40),action={schema:'service.command.v1',request_id:'semantic-receiver-test',operation:'request.create',resource:{kind:'ServiceRequest',id:rid},expected_version:null,payload:{summary:'Synthetic semantic request'}};
 assert.equal((await f.service.call(resumed,action)).result.service_request.id,rid);
 const db=new DatabaseSync(f.database,{readOnly:true});try{assert.ok(db.prepare("SELECT 1 FROM semantic_current WHERE object_type='https://zenith-research.ca/ontology/terms/Request' AND canonical_id=?").get(rid));}finally{db.close();}
 await freshCategory(f,'schema5');
});

test('a legitimate competing owner activation rejects reviewed cutover and stale bridge writer',real,async t=>{
 const f=await fixture(t);await f.promote();const review=await f.cutover.prepare(f.input);await f.cutover.apply(review,{reviewId:review.reviewId});
 const current=(await f.repo.read()).state.documents.find(d=>d.key===receiverKey(f.receiver.inboxId)).value,resumed={...current,activationId:'before-owner-move',enabled:true};await f.service.policy(resumed);
 const transition=path.join(f.root,'move.json');await run(f.python,['-I','-B','-m','service_management.identity_cli','--database',f.database,'move-plan','--plan',transition],undefined,f.env);await run(f.python,['-I','-B','-m','service_management.identity_cli','--database',f.database,'apply','--plan',transition],undefined,f.env);
 const action={schema:'service.command.v1',request_id:'must-not-write',operation:'request.create',resource:{kind:'ServiceRequest',id:'matrix-'+id+'-'+'e'.repeat(40)},expected_version:null,payload:{summary:'Stale activation'}};
 await assert.rejects(f.service.call(resumed,action),{code:'store_identity_mismatch'});
 const db=new DatabaseSync(f.database,{readOnly:true});try{assert.equal(db.prepare('SELECT count(*) AS n FROM service_requests WHERE id=?').get(action.resource.id).n,0);}finally{db.close();}
 await assert.rejects(f.cutover.apply(review,{reviewId:review.reviewId}),{code:'intake_cutover_owner_changed'});
 await assert.rejects(f.service.review(current.software));
});
