import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {ApplicationCompiler} from '../../src/lib/application/compiler.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {InboxRepository,inboxRequestId} from '../../src/lib/requests/inbox-repository.mjs';
import {inboxViewKey} from '../../src/lib/requests/documents.mjs';
import {sourceIdentity,ZN,INBOX_PROFILE} from '../../src/lib/requests/contracts.mjs';
import {matrixIntent} from '../../src/lib/requests/controller.mjs';
import {RequestsStore} from '../../src/lib/requests/store.mjs';
const id='urn:example:inbox:general';
const source={homeserverId:'urn:example:homeserver:1',roomId:'!general:example.test',eventId:'$first'};
const namespace='a'.repeat(20),admission={namespace,subject:'hub-matrix-'+namespace,storeId:'urn:example:service-store',keyId:'b'.repeat(64),policyId:'legacy-receiver-policy',requestIriBase:'urn:zenith:hub:receiver:'+namespace+':requests:'};
async function candidate(s=source,operator='one',body='Please quote window cleaning'){
 const identity=await sourceIdentity(s),requestId=inboxRequestId(identity,admission);
 const value=matrixIntent({id:namespace,instanceId:'matrix-'+operator,accountKey:'account-'+operator,roomId:s.roomId,userId:'@operator-'+operator+':example.test'}, {event_id:s.eventId,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:12345,content:{msgtype:'m.text',body}});
 value.id=requestId;value.command.request_id=requestId;value.command.resource.id=requestId;
 return value;
}
function result(value){return {schema:'service.result.v1',request_id:value.id,operation:'request.create',authority:{subject:admission.subject,mode:'verified_call'},service_request:{id:value.id,summary:value.command.payload.summary,details:value.command.payload.details,state:'intake',version:1},case:null};}
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-inboxes-'))),options={dataDir:path.join(root,'objects'),setupRoot:root};
 let app=await HubApplication.open(options),others=[];await app.initialize({setup:emptySetup(),resources:emptyResources()});
 t.after(async()=>{for(const a of others)await a.close();await app.close();await fs.rm(root,{recursive:true,force:true});});
 return {root,get app(){return app;},repo:()=>new InboxRepository(app),async peer(){const peer=await HubApplication.open(options);others.push(peer);return new InboxRepository(peer);},async reopen(){await app.close();app=await HubApplication.open(options);return new InboxRepository(app);}};
}
async function raw(app,fn){const read=await app.repository.applicationState(),compiler=new ApplicationCompiler(app.repository,read);await fn(compiler,read);return app.repository.commitBatch(await compiler.finish());}
test('empty Inbox commits pinned semantics and exact app view, renames atomically and reopens without changing setup or base pins',async t=>{
 const f=await fixture(t),before=await f.app.status(),setup=await f.app.readSetup(),r=f.repo();
 const first=await r.create({id,label:'General'});assert.equal(first.inboxRef.profileId,INBOX_PROFILE);assert.equal(first.inboxRef.objectRevision,1);
 assert.deepEqual(await r.create({id,label:'General'}),first);
 const stored=await f.app.repository.getVersion(id,1);assert.ok(stored.definitions.some(d=>d.id===INBOX_PROFILE));assert.ok(stored.jsonldFile.storageKey.endsWith('.jsonld'));
 const renamed=await r.rename(id,'Customer requests');assert.equal(renamed.inboxRef.objectRevision,2);
 const read=await r.read();assert.equal(read.validation.entries.get(id+'|1').views.get('RequestInbox').value.label,'General');
 await assert.rejects(raw(f.app,c=>c.document(inboxViewKey(id),'application',{...renamed,label:'DB-only change'})),{code:'inbox_label_projection_mismatch'});
 await f.reopen();assert.equal((await f.app.status()).definitionSetId,before.definitionSetId);assert.deepEqual(await f.app.readSetup(),setup);
});
test('two repository owners claim one source before Service and replay the winning exact intent',async t=>{
 const f=await fixture(t),r=f.repo();await r.create({id,label:'General'});const peer=await f.peer(),identity=await sourceIdentity(source);
 const candidates=await Promise.all([candidate(source,'one'),candidate(source,'two')]);
 const winners=await Promise.all([r.claim({inboxId:id,source,admission,candidate:candidates[0]}),peer.claim({inboxId:id,source,admission,candidate:candidates[1]})]);
 assert.deepEqual(winners[0],winners[1]);const read=await r.read();
 assert.equal(read.state.documents.filter(d=>d.key===identity.key).length,1);
 assert.equal(read.state.documents.filter(d=>d.key.startsWith('requests:record:')).length,1);
 assert.ok(![...read.validation.entries.values()].some(e=>e.object.types.includes(ZN+'Request')));
 const original=winners[0];
 await assert.rejects(raw(f.app,c=>c.document('requests:record:'+original.id,'application',{...original,command:{...original.command,payload:{...original.command.payload,summary:'Changed after lost ACK'}}})),{code:'request_intent_changed'});
 await assert.rejects(raw(f.app,c=>c.document('requests:record:'+original.id,'application',{...original,command:{...original.command,request_id:'another-idempotency-key'}})),{code:'request_pending_identity_mismatch'});
 await assert.rejects(r.claim({inboxId:id,source,admission,candidate:await candidate(source,'two','Different request body')}),{code:'request_source_content_conflict'});
});
test('pending source survives reopen; acknowledgement atomically publishes Request, Inbox membership and exact historical association',async t=>{
 const f=await fixture(t);let r=f.repo();await r.create({id,label:'General'});
 const value=await candidate(),identity=await sourceIdentity(source);await r.claim({inboxId:id,source,admission,candidate:value});
 r=await f.reopen();const retry=await r.claim({inboxId:id,source,admission,candidate:await candidate(source,'new-operator')});assert.deepEqual(retry,value);
 const received=await r.publish(identity.key,result(value));assert.equal(received.objectVersion.objectRevision,1);
 assert.equal((await new RequestsStore(f.app).read()).records.length,1);
 const before=await r.read(),claim=before.state.documents.find(d=>d.key===identity.key).value;
 assert.equal(claim.membershipRef.objectRevision,2);
 const ref=before.state.referenceBindings.find(b=>b.ownerRef===id&&b.ownerRevision===2);assert.equal(ref.mode,'object-version');assert.equal(ref.objectRevision,1);
 assert.deepEqual(await r.publish(identity.key,result(value)),received);
 const secondInbox='urn:example:inbox:other';await r.create({id:secondInbox,label:'Other'});
 await assert.rejects(raw(f.app,async c=>{
  await c.typed('RequestInbox',{id:secondInbox,label:'Other',memberRefs:[received.objectVersion.objectId]},{persistRow:false,references:[{field:'/memberRefs',targetRef:received.objectVersion.objectId,mode:'object-version',objectRevision:1}]});
  c.document(inboxViewKey(secondInbox),'application',{schema:'zenith.hub-request-inbox-view.v2',label:'Other',inboxRef:{objectId:secondInbox,objectRevision:2,profileId:INBOX_PROFILE}});
 }),{code:'request_inbox_source_mismatch'});
 await r.rename(id,'Renamed');
 const nextSource={...source,eventId:'$second'},second=await candidate(nextSource),nextIdentity=await sourceIdentity(nextSource);
 await r.claim({inboxId:id,source:nextSource,admission,candidate:second});await r.publish(nextIdentity.key,result(second));
 const final=await r.read(),sameClaim=final.state.documents.find(d=>d.key===identity.key).value;
 assert.deepEqual(sameClaim.membershipRef,claim.membershipRef);
 assert.equal(final.validation.entries.get(id+'|4').views.get('RequestInbox').value.memberRefs.length,2);
 assert.equal(final.state.referenceBindings.find(b=>b.ownerRef===id&&b.ownerRevision===4&&b.targetRef===received.objectVersion.objectId).objectRevision,1);
 await assert.rejects(raw(f.app,c=>c.document(identity.key,'application',{...sameClaim,admission:{...sameClaim.admission,storeId:'urn:example:replacement-store'}})),{code:'request_source_identity_changed'});
});
test('actual repository rejects wrong member types and non-exact selectors before commit',async t=>{
 const f=await fixture(t),r=f.repo();await r.create({id,label:'General'});
 const read=await r.read(),software=read.snapshot.softwareDescriptors[0],revision=read.validation.entries.get(read.validation.selected.get(software.id)).object.objectRevision;
 async function bad(mode,target=software.id,objectRevision=revision){
  return raw(f.app,async c=>{
   await c.typed('RequestInbox',{id,label:'General',memberRefs:[target]},{persistRow:false,references:[{field:'/memberRefs',targetRef:target,mode,...(mode==='object-version'?{objectRevision}:{})}]});
   c.document(inboxViewKey(id),'application',{schema:'zenith.hub-request-inbox-view.v2',label:'General',inboxRef:{objectId:id,objectRevision:2,profileId:INBOX_PROFILE}});
  });
 }
 await assert.rejects(bad('object-version'),{code:'typed_reference_type_mismatch'});
 await assert.rejects(bad('current'),{code:'inbox_member_requires_exact_revision'});
 await assert.rejects(bad('object-version',software.id,999),{code:'reference_version_missing'});
 assert.equal((await r.read()).validation.entries.get(id+'|1').views.get('RequestInbox').value.memberRefs,undefined);
});

async function seedLegacy(f,{enabled=false}={}){
 const db=new RequestsStore(f.app),config={id:namespace,instanceId:'matrix-legacy',roomId:source.roomId,roomName:'General',binding:'legacy-binding',accountKey:'legacy-account',userId:'@operator:example.test',deviceId:'PRESERVED',software:{root:'/synthetic/original-service',python:'/synthetic/python'},cursor:'retained-forward-cursor',enabled,enabledAt:'2026-11-29T00:00:00Z',includeOwnMessages:false};
 await db.saveConfig(config);
 const make=eventId=>matrixIntent(config,{event_id:eventId,sender:'@requester:example.test',type:'m.room.message',origin_server_ts:12345,content:{msgtype:'m.text',body:'Original legacy request'}});
 const first=make('$legacy-received');await db.pending(first);
 const received=await db.publish({...first,receipt:result(first),requestCore:{id:admission.requestIriBase+first.id,type:ZN+'Request',label:first.command.payload.summary,requestedOutcome:first.command.payload.summary}});
 const pending=make('$legacy-pending');await db.pending(pending);
 return {db,config,received,pending};
}
test('explicit migration preserves received rev1 and pending bytes/cursor, seeds both claims, and blocks the v1 writer',async t=>{
 const f=await fixture(t),old=await seedLegacy(f),r=f.repo(),before=await old.db.read(),beforeBytes=JSON.stringify(before.records);
 const fields={inboxId:id,label:'General',homeserverId:source.homeserverId,admission};
 const marker=await r.migrateLegacy(fields);assert.deepEqual(await r.migrateLegacy(fields),marker);
 const view=await old.db.read();assert.equal(JSON.stringify(view.records),beforeBytes);assert.deepEqual(view.config,old.config);
 const read=await r.read();assert.equal(read.state.documents.filter(d=>d.key.startsWith('requests:source:')).length,2);
 const inbox=read.validation.entries.get(id+'|1').views.get('RequestInbox').value;
 assert.deepEqual(inbox.memberRefs,[old.received.objectVersion.objectId]);
 const pendingSource=await sourceIdentity({...source,eventId:old.pending.source.eventId});
 assert.notEqual(old.pending.id,inboxRequestId(pendingSource,admission));
 const claim=read.state.documents.find(d=>d.key===pendingSource.key).value;
 assert.equal(claim.legacy,true);assert.equal(claim.commandJson,JSON.stringify(old.pending.command));assert.equal(claim.admission.storeId,admission.storeId);
 await assert.rejects(raw(f.app,c=>c.document('requests:receiver','application',{...old.config,enabled:true})),{code:'intake_migration_source_changed'});
 const {createRequestsController}=await import('../../src/lib/requests/controller.mjs');
 const env={ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:'http://127.0.0.1:4318',ZENITH_HUB_SETUP_DIR:f.root};
 const controller=createRequestsController({env,app:f.app,matrix:{inspectIntake(){throw Error('Must not reconfigure migrated v1');}},service:{}});
 const url=env.ZENITH_OPERATOR_ORIGIN+'/api/requests',snapshot=await controller.get(new Request(url,{headers:{host:'127.0.0.1:4318'}}));
 await assert.rejects(controller.post(new Request(url,{headers:{host:'127.0.0.1:4318',origin:env.ZENITH_OPERATOR_ORIGIN,'content-type':'application/json','x-zenith-csrf':snapshot.csrf}}),{schema:'zenith.hub-request-action.v1',operation:'review',instanceId:old.config.instanceId,roomId:old.config.roomId,includeOwnMessages:false}),{code:'intake_legacy_receiver_migrated'});
 await controller.close();
 const late=matrixIntent(old.config,{event_id:'$late',sender:'@requester:example.test',type:'m.room.message',origin_server_ts:12345,content:{msgtype:'m.text',body:'Late request'}});
 await assert.rejects(old.db.pending(late),{code:'intake_legacy_receiver_migrated'});
 await assert.rejects(old.db.publish(old.received),{code:'intake_legacy_receiver_migrated'});
 await assert.rejects(raw(f.app,c=>c.document('requests:record:'+late.id,'application',late)),{code:'intake_unclaimed_record_after_migration'});
 const received=await r.publish(pendingSource.key,result(old.pending));assert.equal(received.id,old.pending.id);assert.equal(received.requestCore.id,admission.requestIriBase+old.pending.id);
 assert.deepEqual((await old.db.read()).records.find(x=>x.id===old.received.id),old.received);
 assert.equal((await old.db.read()).config.cursor,'retained-forward-cursor');
});
test('migration refuses enabled or conflicting legacy data without creating an Inbox',async t=>{
 const f=await fixture(t),old=await seedLegacy(f,{enabled:true}),r=f.repo(),fields={inboxId:id,label:'General',homeserverId:source.homeserverId,admission};
 await assert.rejects(r.migrateLegacy(fields),{code:'intake_pause_before_migration'});
 await old.db.saveConfig({...old.config,enabled:false});
 const duplicate=structuredClone(old.pending);duplicate.id='matrix-'+namespace+'-'+'c'.repeat(40);duplicate.command.request_id=duplicate.id;duplicate.command.resource.id=duplicate.id;await old.db.pending(duplicate);
 await assert.rejects(r.migrateLegacy(fields),{code:'intake_migration_source_conflict'});
 const read=await r.read();assert.ok(!read.validation.selected.has(id));assert.equal(read.state.documents.some(d=>d.key==='requests:legacy-migration'),false);assert.equal((await old.db.read()).records.length,3);
});
for(const phase of ['before-database','acknowledgement'])test('migration recovers once at '+phase+' with original legacy records',async t=>{
 const f=await fixture(t),old=await seedLegacy(f),r=f.repo(),fields={inboxId:id,label:'General',homeserverId:source.homeserverId,admission};
 let interrupted=false;f.app.repository.fault=at=>{if(at===phase&&!interrupted){interrupted=true;throw Error('simulated interruption');}};
 await assert.rejects(r.migrateLegacy(fields),/simulated interruption/);
 f.app.repository.fault=()=>{};const next=await f.reopen(),marker=await next.migrateLegacy(fields),read=await next.read();
 assert.equal(marker.recordIds.length,2);assert.equal(read.state.documents.filter(d=>d.key==='requests:legacy-migration').length,1);
 assert.deepEqual((await new RequestsStore(f.app).read()).records.find(x=>x.id===old.received.id),old.received);
 assert.equal(read.state.selectedObjects.filter(o=>o.objectId===id).length,1);
});

test('generic migration markers cannot omit inventory, invent receiver bindings or rewrite provenance at cutover',async t=>{
 const f=await fixture(t),old=await seedLegacy(f);
 const {sha256}=await import('../../src/lib/objects/registry.mjs'),{stableJSON}=await import('../../src/lib/objects/bundle.mjs');
 async function forged({ids=[],binding=admission,rewrite=false}={}){
  return raw(f.app,async(c,read)=>{
   const doc=read.state.documents.find(d=>d.key==='requests:receiver'),config=rewrite?{...doc.value,cursor:'invented-at-cutover'}:doc.value,configHash=sha256(stableJSON(config));
   await c.typed('RequestInbox',{id,label:'General'},{persistRow:false});
   const inboxRef={objectId:id,objectRevision:1,profileId:INBOX_PROFILE};
   c.document(inboxViewKey(id),'application',{schema:'zenith.hub-request-inbox-view.v2',label:'General',inboxRef});
   if(rewrite)c.document('requests:receiver','application',config);
   c.document('requests:legacy-migration','application',{schema:'zenith.hub-request-intake-migration.v2',sourceReceiverId:namespace,sourceDocumentRevision:doc.revision+(rewrite?1:0),sourceConfigSha256:configHash,homeserverId:source.homeserverId,inboxRef,admission:binding,intentSha256:sha256(stableJSON({inboxId:id,label:'General',homeserverId:source.homeserverId,admission:binding,sourceConfigSha256:configHash})),recordIds:ids,completedAt:'2026-11-30T00:00:00Z'});
  });
 }
 const ids=[old.received.id,old.pending.id].sort();
 await assert.rejects(forged(),{code:'intake_migration_inventory_mismatch'});
 const wrong='c'.repeat(20);
 await assert.rejects(forged({ids,binding:{...admission,namespace:wrong,subject:'hub-matrix-'+wrong,requestIriBase:'urn:zenith:hub:receiver:'+wrong+':requests:'}}),{code:'intake_migration_binding_changed'});
 await assert.rejects(forged({ids,rewrite:true}),{code:'intake_migration_provenance_missing'});
 assert.equal((await f.repo().read()).state.documents.some(d=>d.key==='requests:legacy-migration'),false);
});
test('empty migrated inbox retains its original room reservation before its first new message',async t=>{
 const f=await fixture(t),db=new RequestsStore(f.app),config={id:namespace,instanceId:'matrix-legacy',roomId:source.roomId,roomName:'General',binding:'legacy-binding',accountKey:'legacy-account',userId:'@operator:example.test',deviceId:'PRESERVED',software:{root:'/synthetic/service',python:'/synthetic/python'},cursor:'retained',enabled:false,enabledAt:'2026-11-29T00:00:00Z',includeOwnMessages:false};
 await db.saveConfig(config);const r=f.repo();await r.migrateLegacy({inboxId:id,label:'General',homeserverId:source.homeserverId,admission});
 const wrong={...source,roomId:'!different:example.test'};
 await assert.rejects(r.claim({inboxId:id,source:wrong,admission,candidate:await candidate(wrong)}),{code:'request_inbox_binding_changed'});
 const other='urn:example:inbox:other';await r.create({id:other,label:'Other'});
 await assert.rejects(r.claim({inboxId:other,source,admission,candidate:await candidate()}),{code:'request_room_already_bound'});
 assert.equal((await db.read()).records.length,0);assert.equal((await db.read()).config.cursor,'retained');
});
