/** Explicit isolated qualification using an already verified installation. No Matrix traffic. */
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm,readFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createServiceReceiver} from '../../src/lib/requests/service.mjs';
const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'hub-intake-qualification-')));
try {
 const service=createServiceReceiver({root}),review=await service.review();
 assert.equal(review.reuse,true,'This qualification reuses verified software; run fresh-install qualification separately.');
 assert.equal(review.downloadBytes,0,'Qualification never downloads software.');
 const software=await service.install(review),config={id:'qualification',software,binding:'isolated-qualification',enabled:true};
 await service.policy(config);
 const command={schema:'service.command.v1',operation:'request.create',request_id:'qualification-request',resource:{kind:'ServiceRequest',id:'matrix-qualification-fixture'},expected_version:null,payload:{summary:'Isolated intake qualification',details:'No Matrix message sent; isolated Service database.'}};
 const first=await service.call(config,command),again=await service.call(config,command);
 assert.deepEqual(first,again);assert.equal(first.result.service_request.state,'intake');assert.equal(first.result.case,null);
 const query=await service.call(config,{schema:'service.query.v1',operation:'request.execution',request_id:'qualification-query',resource:command.resource,payload:{}});
 assert.equal(query.result.data.request_state,'intake');assert.equal(query.result.data.case_id,null);
 await service.policy({...config,enabled:false});
 await assert.rejects(service.call(config,command),{code:'intake_policy_reconciliation_required'});
 await assert.rejects(service.call({...config,enabled:false},command),{code:'intake_paused'});
 const pausedRead=await service.call({...config,enabled:false},{schema:'service.query.v1',operation:'request.execution',request_id:'qualification-paused-query',resource:command.resource,payload:{}});assert.equal(pausedRead.result.data.request_state,'intake');
 // V2 uses the same inspected source installation, but only this temporary private store/key.
 const namespace='a'.repeat(20),otherNamespace='b'.repeat(20);
 const v2={policyVersion:2,id:namespace,software,binding:'isolated-v2-qualification',activationId:'isolated-v2-activation-a',enabled:true,admission:await service.admission(namespace)};
 const other={...v2,id:otherNamespace,activationId:'isolated-v2-activation-b',admission:await service.admission(otherNamespace)};
 const makeCommand=id=>({schema:'service.command.v1',operation:'request.create',request_id:'qualification-v2-'+id,resource:{kind:'ServiceRequest',id:'matrix-'+id+'-fixture'},expected_version:null,payload:{summary:'Isolated v2 intake qualification',details:'No Matrix, production store or running service is used.'}});
 const v2Command=makeCommand(namespace),otherCommand=makeCommand(otherNamespace);
 await service.policy(v2);await service.policy(other);
 const v2First=await service.call(v2,v2Command),v2Again=await service.call(v2,v2Command);
 assert.deepEqual(v2First,v2Again);assert.equal(v2First.result.service_request.state,'intake');assert.equal(v2First.result.case,null);
 assert.equal(v2First.result.authority.subject,'hub-matrix-'+namespace);assert.equal(v2First.result.authority.mode,'verified_call');
 const queryV2=(selected,command,suffix)=>service.call(selected,{schema:'service.query.v1',operation:'request.execution',request_id:'qualification-v2-query-'+suffix,resource:command.resource,payload:{}});
 const v2Query=await queryV2(v2,v2Command,'enabled');assert.equal(v2Query.result.data.request_state,'intake');assert.equal(v2Query.result.data.case_id,null);
 const paused={...v2,enabled:false};await service.policy(paused);
 await assert.rejects(service.call(v2,v2Command),{code:'intake_policy_reconciliation_required'});
 await assert.rejects(service.call(paused,v2Command),{code:'intake_paused'});
 const pausedV2Read=await queryV2(paused,v2Command,'paused');assert.equal(pausedV2Read.result.data.request_state,'intake');assert.equal(pausedV2Read.result.data.case_id,null);
 // Revoking namespace A must not change namespace B's current private admission.
 await service.verifyPolicy(other);const otherFirst=await service.call(other,otherCommand),otherAgain=await service.call(other,otherCommand);
 assert.deepEqual(otherFirst,otherAgain);assert.equal(otherFirst.result.authority.subject,'hub-matrix-'+otherNamespace);assert.equal(otherFirst.result.case,null);
 const otherQuery=await queryV2(other,otherCommand,'other');assert.equal(otherQuery.result.data.request_state,'intake');assert.equal(otherQuery.result.data.case_id,null);
 await service.verifyPolicy({...config,enabled:false});await service.policy({...other,enabled:false});
 const release=JSON.parse(await readFile(new URL('../../profiles/process-macos/release.v1.json',import.meta.url),'utf8')),releasePin=release.components['service-management'].wheel_sha256,inspectedWheel=software.components?.['service-management']?.sha256||null;
 console.log(JSON.stringify({qualified:true,isolated:true,softwareReused:true,network:false,matrixTraffic:false,v1:true,v2:true,exactRetry:true,requestExecution:true,noCase:true,pauseCreateDenied:true,pausedReadAllowed:true,namespaceIsolation:true,authority:'Hub-local verified_call adapter; organization/native credentials not qualified',serviceWheel:{inspectedSha256:inspectedWheel,releaseSha256:releasePin,matchesReleasePin:inspectedWheel===null?null:inspectedWheel===releasePin}}));
 console.log('Verified real Service v1/v2 IPC create, exact retry, authorized state queries, pause and per-namespace isolation in a temporary database; no Case or Runtime/Frank execution.');
} finally {await rm(root,{recursive:true,force:true});}
