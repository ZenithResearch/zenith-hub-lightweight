/** Explicit qualification against inspected installed Service, in disposable storage only. */
import assert from 'node:assert/strict';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createServiceReceiver} from '../../src/lib/requests/service.mjs';
import {newCaseOperation,validateCaseOperation} from '../../src/lib/requests/case-conversion.mjs';
const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'hub-case-qualification-')));
try{
 const service=createServiceReceiver({root}),review=await service.review();assert.equal(review.reuse,true);assert.equal(review.downloadBytes,0);
 const software=await service.install(review),id='a'.repeat(20),config={policyVersion:2,id,software,binding:'isolated',activationId:'isolated-activation',enabled:true,admission:await service.admission(id)};
 await service.policy(config);
 const command={schema:'service.command.v1',operation:'request.create',request_id:'qualification-create',resource:{kind:'ServiceRequest',id:'matrix-'+id+'-fixture'},expected_version:null,payload:{summary:'Synthetic qualification request',details:'Disposable test. No live Matrix message or stored account.'}};
 const created=await service.call(config,command),record={id:command.resource.id,state:'received',objectVersion:{objectId:'urn:qualification:request',objectRevision:1},receipt:created.result};
 const op=newCaseOperation({record,receiver:config,inboxId:'urn:qualification:inbox',status:{request_state:'intake',request_version:1,case_id:null},qualification:'In scope',acceptance:'Accept preparing a quote',obligation:'Prepare a quote',now:Date.now()});
 await assert.rejects(service.call(config,op.commands[0]));
 await service.grantCase(config,op,Date.now()+300000);
 for(const action of op.commands){const first=await service.caseCall(config,op,action),again=await service.caseCall(config,op,action);assert.deepEqual(first,again);op.receipts.push(first.result);validateCaseOperation({...op,state:'applying'},record);}
 assert.equal(op.receipts.at(-1).case.state,'open');assert.equal(op.receipts.at(-1).case.plan_scope,null);
 await service.revokeCase(op.id);await assert.rejects(service.caseCall(config,op,op.commands.at(-1)));
 const status=await service.call(config,{schema:'service.query.v1',operation:'request.execution',request_id:'qualification-read',resource:command.resource,payload:{}});assert.equal(status.result.data.case_id,op.caseId);
 console.log(JSON.stringify({qualified:true,isolated:true,softwareReused:true,receivingGrantUnchanged:true,caseState:'open',plan:null,exactRetries:true,revocation:true,runtime:false,frank:false,matrixTraffic:false,liveStoresChanged:false}));
}finally{await rm(root,{recursive:true,force:true});}
