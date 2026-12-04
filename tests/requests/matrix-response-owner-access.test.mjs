import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {metadataWitness} from '../../src/lib/objects/file-witness.mjs';
import {createReviewedCaseMatrixAccess} from '../../src/lib/requests/matrix-response-owner-access.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const store={store_id:'11111111-1111-4111-8111-111111111111',dataset_epoch:'22222222-2222-4222-8222-222222222222'};
const activationId='33333333-3333-4333-8333-333333333333',caseId='selected-case',subject='d1-fixture-owner';
const scope={workspaceId:'fixture',sourceKey:'fixture',storeId:store.store_id,datasetEpoch:store.dataset_epoch,viewerId:'viewer',authorityEpoch:'reviewed'};
const receiver={id:'receiver',inboxId:'urn:fixture:inbox',activationId:'44444444-4444-4444-8444-444444444444',
 homeserverId:'urn:fixture:home',roomId:'!approved:fixture.test',instanceId:'instance',binding:'a'.repeat(64),accountKey:'b'.repeat(64),
 userId:'@receiver:fixture.test',deviceId:'DEVICE',admission:{namespace:'original'}};
const resource={kind:'Case',id:caseId};
const source={homeserver_id:receiver.homeserverId,room_id:receiver.roomId,event_id:'$exact'};
const lookup={schema:'service.query.v2',request_id:'lookup-fixture',operation:'case.matrix.delivery.lookup',expected_store:store,
 resource,payload:{ack_source:source,correlation_id:null}};
const command={schema:'service.command.v2',request_id:'original-fixture',operation:'case.matrix.response.record',expected_store:store,
 resource,expected_version:1,payload:{source_event:source,request_version:1,policy_ref:{},delivery_ref:{}}};
const recover={schema:'service.query.v2',request_id:'recover-fixture',operation:'command.result.get',expected_store:store,
 resource,payload:{command}};

async function fixture(t,{extraGrant=false}={}){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-d1-owner-'))),directory=path.join(root,'case-readers');
 await fs.mkdir(directory,{mode:0o700});t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const executable=path.join(directory,'issuer'),configuration=path.join(directory,'issuer.json');
 const bridge=path.join(directory,'bridge.py'),python=path.join(directory,'python'),file=path.join(directory,'case-matrix-response-binding.json');
 await fs.writeFile(executable,'disposable issuer bytes',{mode:0o700});
 await fs.writeFile(python,'disposable Python witness',{mode:0o700});
 await fs.writeFile(bridge,'disposable bridge bytes',{mode:0o600});
 const grants=['case.matrix.delivery.lookup','case.matrix.response.record','command.result.get']
  .map(operation=>({operation:`service.${operation}.v2`,resource:'cases/'+caseId}));
 if(extraGrant)grants.push({operation:'service.case.plan.approve-and-release.v2',resource:'cases/'+caseId});
 await fs.writeFile(configuration,JSON.stringify({schema:'castalia.wallet-service-command.service-v2.v1',application:'service',
  store_binding:{application:'service',subject_id:subject},service_v2:{expected_store:{...store,activation_id:activationId},grants,
   matrix_recovery:[grants[1]]}}),{mode:0o600});
 const review={schema:'zenith.hub-case-matrix-response-binding.v1',reviewId:'exact-review',receiver,caseId,routeId:'route',subject,
  expiresAt:2000,activationId,expectedStore:store,senderBindingRef:{schema:'service.object-ref.v1',store_id:store.store_id,sha256:'c'.repeat(64)},
  scope,endpoint:'http://127.0.0.1:8091',issuer:{executable,configuration,executableSha256:sha(await fs.readFile(executable)),
   configurationSha256:sha(await fs.readFile(configuration))},bridgeSha256:sha(await fs.readFile(bridge)),pendingIntent:null};
 const bytes=JSON.stringify(review);await fs.writeFile(file,bytes,{mode:0o600});
 let now=1000,reply,replaceDuringProof=false;
 const calls=[],requests=[],resolve=createReviewedCaseMatrixAccess({root,reviewSha256:sha(bytes),clock:()=>now,bridge,
  async resolveSdk(request){assert.deepEqual(request,scope);return {python,softwareWitness:{files:[await metadataWitness(python)]}};},
  async ownedProcess(file,args,options){
   assert.equal(file,executable);assert.deepEqual(args.slice(1),['--config',configuration,'--config-sha256',review.issuer.configurationSha256]);
   assert.deepEqual(options.env,{});calls.push({mode:args[0],request:JSON.parse(options.input)});
   if(replaceDuringProof)await fs.writeFile(configuration,'replacement',{mode:0o600});
   return {stdout:JSON.stringify({schema:'service.secs-envelope.v1',packet_hex:'ab',signed_context_hex:'cd'})};
  },async sdkRun(interpreter,_args,input){assert.equal(interpreter,python);requests.push(input);return reply??{result:{request:input.request}};}});
 return {resolve,calls,requests,file,setNow:value=>now=value,setReply:value=>reply=value,replace:()=>replaceDuringProof=true};
}

test('a private review exposes only the finite native lookup, response and exact original recovery',async t=>{
 const f=await fixture(t);
 assert.equal(await f.resolve({...receiver,deviceId:'changed'}),null);
 const selected=await f.resolve(receiver);
 await assert.rejects(selected.sdk.execute({...command,operation:'case.plan.approve-and-release'}),{code:'case_matrix_review_unavailable'});
 await assert.rejects(selected.sdk.query({...recover,payload:{command:{...command,resource:{kind:'Case',id:'other'}}}}),{code:'case_matrix_review_unavailable'});
 await assert.rejects(selected.sdk.query({...lookup,payload:{ack_source:{...source,room_id:'!other:fixture.test'}}}),{code:'case_matrix_review_unavailable'});
 assert.deepEqual(f.calls,[]);
 assert.deepEqual(await selected.sdk.query(lookup),{request:lookup});
 assert.deepEqual(await selected.sdk.execute(command),{request:command});
 assert.deepEqual(await selected.sdk.query(recover),{request:recover});
 assert.deepEqual(f.calls.map(call=>call.mode),['query','issue','query']);
 f.setReply({notFound:true});
 await assert.rejects(selected.sdk.query(recover),{code:'not_found'});
 await assert.rejects(selected.sdk.execute(command),{code:'case_matrix_owner_unavailable'});
 f.setNow(2000);assert.equal(await f.resolve(receiver),null);
});

test('changing a pinned input during proof acquisition fences the Service pipe',async t=>{
 const f=await fixture(t),selected=await f.resolve(receiver);
 f.replace();await assert.rejects(selected.sdk.query(lookup),{code:'entry_files_changed'});
 assert.equal(f.calls.length,1);assert.deepEqual(f.requests,[]);
});

test('broader Wallet grants never reach the issuer',async t=>{
 const f=await fixture(t,{extraGrant:true}),selected=await f.resolve(receiver);
 await assert.rejects(selected.sdk.query(lookup),{code:'case_matrix_review_unavailable'});
 assert.deepEqual(f.calls,[]);
});
