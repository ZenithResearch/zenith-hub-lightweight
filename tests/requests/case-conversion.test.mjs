import test from 'node:test';
import {isRequestsModel as legacyModel} from './fixtures/receipt-only-model-guard.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {HubApplication} from '../../src/lib/application/database.mjs';
import {emptySetup,emptyResources} from '../../src/lib/application/model.mjs';
import {createInboxController} from '../../src/lib/requests/inbox-controller.mjs';
import {InboxRepository} from '../../src/lib/requests/inbox-repository.mjs';
import {caseOperationKey} from '../../src/lib/requests/case-conversion.mjs';
const origin='http://127.0.0.1:4318',at='2026-12-01T00:00:00Z';
const fail=code=>{throw Object.assign(Error(code),{code});};
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-case-test-'))),options={setupRoot:root,dataDir:path.join(root,'objects')};
 let app=await HubApplication.open(options);await app.initialize({setup:emptySetup(),resources:emptyResources()});
 let now=Date.now(),lost=null,conflict=false,controller;
 const events=[],requests=new Map(),results=new Map(),cases=new Map(),policies=new Map(),grants=new Map(),effects={commands:[],grant:0};
 const matrix={async inspectIntake(){return {endpoint:'https://matrix.example.test',name:'Requests',encrypted:true,binding:'binding',accountKey:'account',userId:'@operator:example.test',deviceId:'PRESERVED',canReceiveEncrypted:true};},async intakePage(_config,cursor){return {cursor:String(events.length),events:cursor===null?[]:events.slice(Number(cursor)),more:false};}};
 const service={
  async review(){return {reuse:true,source:'Fixture Service',destination:root,downloadBytes:0,requiredFreeBytes:0};},
  async install(){return {root:'/fixture/service',python:'/fixture/python'};},
  async admission(id){return {namespace:id,subject:'hub-matrix-'+id,storeId:'urn:example:service-store',keyId:'b'.repeat(64),policyId:'policies/'+id+'.json',requestIriBase:'urn:zenith:hub:receiver:'+id+':requests:'};},
  async policy(config){policies.set(config.id,structuredClone(config));},async verifyPolicy(){},
  async call(config,command){
   if(command.operation==='request.execution'){const r=requests.get(command.resource.id);return {result:{schema:'service.query-result.v1',data:{request_id:r.id,request_state:r.state,request_version:r.version,case_id:r.case_id}}};}
   assert.equal(command.operation,'request.create');
   const r={id:command.resource.id,summary:command.payload.summary,details:command.payload.details,state:'intake',version:1,created_at:at,updated_at:at,qualification:null,acceptance:null,rejection_reason:null,case_id:null};requests.set(r.id,r);
   return {result:{schema:'service.result.v1',request_id:command.request_id,operation:command.operation,authority:{subject:'hub-matrix-'+config.id,mode:'verified_call'},service_request:structuredClone(r),case:null,audit_event_ids:['create']}};
  },
  async grantCase(_receiver,op,expiresAt){assert.ok(expiresAt>now);grants.set(op.id,op.commands.map(c=>JSON.stringify(c)));effects.grant++;},
  async revokeCase(id){grants.delete(id);},
  async caseCall(receiver,op,command){
   assert.ok(grants.get(op.id)?.includes(JSON.stringify(command)));effects.commands.push(JSON.stringify(command));
   if(results.has(command.request_id))return {result:structuredClone(results.get(command.request_id))};
   const r=requests.get(command.resource.id);if(conflict){r.version++;conflict=false;}
   if(r.version!==command.expected_version)fail('version_conflict');
   let c=null;
   if(command.operation==='request.qualify'){assert.equal(r.state,'intake');r.state='qualified';r.qualification=command.payload.qualification;}
   else if(command.operation==='request.accept'){assert.equal(r.state,'qualified');r.state='accepted';r.acceptance=command.payload.acceptance;}
   else{assert.equal(command.operation,'request.convert');assert.equal(r.state,'accepted');assert.equal(r.case_id,null);r.case_id=command.payload.case_id;c={id:r.case_id,service_request_id:r.id,obligation:command.payload.obligation,state:'open',version:1,created_at:at,updated_at:at,plan_scope:null,closure_resolution:null,current_plan_revision_id:null};cases.set(c.id,c);}
   r.version++;const result={schema:'service.result.v1',request_id:command.request_id,operation:command.operation,authority:{subject:'hub-case-'+receiver.id,mode:'verified_call'},service_request:structuredClone(r),case:c,audit_event_ids:['event-'+r.version]};results.set(command.request_id,result);
   if(lost===command.operation){lost=null;fail('service_intake_timeout');}return {result:structuredClone(result)};
  }
 };
 const env={ZENITH_HUB_SETUP_DIR:root,ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin};
 const make=()=>createInboxController({env,app,matrix,service,clock:()=>now});controller=make();
 const request=(csrf,write=true)=>new Request(origin+'/api/requests/inboxes',{headers:{host:'127.0.0.1:4318',...(write?{origin,'content-type':'application/json','x-zenith-csrf':csrf}:{})}});
 const snap=()=>controller.get(request('',false)),csrf=(await snap()).csrf;
 const post=(operation,fields={})=>controller.post(request(csrf),{schema:'zenith.hub-inbox-action.v2',operation,...fields});
 let p=await post('review-room',{instanceId:'matrix-one',mode:'reuse',name:'Requests',roomId:'!requests:example.test',encrypted:true});let room=await post('apply-review',{reviewId:p.review.id});
 p=await post('review-enable',{inboxId:room.result.inboxId,instanceId:'matrix-one',includeOwnMessages:false});await post('apply-review',{reviewId:p.review.id});await controller.poll();
 events.push({event_id:'$fixture',sender:'@requester:example.test',type:'m.room.message',origin_server_ts:1,content:{msgtype:'m.text',body:'Please prepare a quote'}});await controller.poll();
 const row=(await snap()).records[0];
 const review=()=>post('review-case',{id:row.id,qualification:'Relevant request with sufficient context',acceptance:'We accept preparing a quote',obligation:'Prepare and review a quote'});
 const reopen=async()=>{await controller.close();await app.close();app=await HubApplication.open(options);controller=make();};
 t.after(async()=>{await controller.close();await app.close();await fs.rm(root,{recursive:true,force:true});});
 return {get app(){return app;},get controller(){return controller;},post,snap,row,review,reopen,cases,requests,results,policies,effects,grants,advance:ms=>now+=ms,lose:op=>lost=op,conflict:()=>conflict=true};
}
test('receipt and review do not create a Case; explicit conversion creates one ontology-backed open Case without execution',async t=>{
 const f=await fixture(t),setup=await f.app.readSetup(),policies=structuredClone([...f.policies]);assert.equal(f.cases.size,0);
 const {caseReview:review}=await f.review();assert.equal(review.kind,'case');assert.equal((await f.snap()).review,null);assert.equal((await f.snap()).caseReview.id,review.id);assert.equal(f.effects.grant,0);assert.equal(f.cases.size,0);assert.ok(review.excluded.includes('SOPs, plans, Runtime or Frank execution'));
 const result=await f.post('apply-case-review',{reviewId:review.id});assert.equal(f.cases.size,1);assert.equal(f.effects.commands.length,3);assert.equal(f.grants.size,0);assert.deepEqual([...f.policies],policies);
 const row=result.records[0];assert.equal(row.status.request_state,'accepted');assert.equal(row.status.case_id,row.caseAction.caseId);assert.equal(row.caseAction.state,'complete');assert.equal(row.caseAction.completedSteps,3);assert.deepEqual(row.objectVersion,f.row.objectVersion);assert.deepEqual(row.receipt,f.row.receipt);
 const state=await f.app.repository.applicationState(),ref=row.caseAction.objectVersion,entry=state.validation.entries.get(ref.objectId+'|1');assert.deepEqual(entry.object.types,['https://zenith-research.ca/ontology/terms/Case']);assert.equal(entry.node['http://purl.org/dc/terms/source'][0]['@id'],f.row.objectVersion.objectId);
 assert.equal([...f.cases.values()][0].plan_scope,null);assert.deepEqual(await f.app.readSetup(),setup);
 await f.reopen();assert.equal((await f.snap()).records[0].caseAction.state,'complete');assert.equal(f.cases.size,1);
});
test('lost final acknowledgement reuses original commands and Case identity across restart; new conversion is blocked',async t=>{
 const f=await fixture(t);f.lose('request.convert');const {caseReview:review}=await f.review();await assert.rejects(f.post('apply-case-review',{reviewId:review.id}),{code:'service_intake_timeout'});assert.equal(f.cases.size,1);assert.equal((await f.snap()).records[0].caseAction.state,'unknown');
 const first=[...f.effects.commands];await f.reopen();await assert.rejects(f.review(),{code:'intake_case_recovery_required'});
 const retry=await f.post('review-case-retry',{id:f.row.id});const result=await f.post('apply-case-review',{reviewId:retry.caseReview.id});assert.equal(result.records[0].caseAction.state,'complete');assert.equal(f.cases.size,1);assert.deepEqual(f.effects.commands.slice(3),first);assert.equal(f.results.size,3);
});
test('lost acceptance acknowledgement resumes the same partial sequence without accepting twice',async t=>{
 const f=await fixture(t);f.lose('request.accept');const {caseReview:review}=await f.review();await assert.rejects(f.post('apply-case-review',{reviewId:review.id}));assert.equal(f.cases.size,0);
 const retry=await f.post('review-case-retry',{id:f.row.id});await f.post('apply-case-review',{reviewId:retry.caseReview.id});assert.equal(f.cases.size,1);assert.equal(f.results.size,3);
});
test('expired, fabricated and competing reviews cannot grant unreviewed Case authority',async t=>{
 const f=await fixture(t),{caseReview:review}=await f.review();await assert.rejects(f.post('apply-case-review',{reviewId:'fabricated'}));f.advance(300001);await assert.rejects(f.post('apply-case-review',{reviewId:review.id}));assert.equal(f.effects.grant,0);
 const fresh=await f.review();const attempts=await Promise.allSettled([f.post('apply-case-review',{reviewId:fresh.caseReview.id}),f.post('apply-case-review',{reviewId:fresh.caseReview.id})]);assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.cases.size,1);assert.equal(f.results.size,3);
});
test('a competing canonical version fails closed and cannot be silently rewritten into a new intent',async t=>{
 const f=await fixture(t),{caseReview:review}=await f.review();f.conflict();await assert.rejects(f.post('apply-case-review',{reviewId:review.id}),{code:'version_conflict'});assert.equal(f.cases.size,0);assert.equal((await f.snap()).records[0].caseAction.state,'unknown');await assert.rejects(f.review(),{code:'intake_case_recovery_required'});
});
test('retained conversion fields and Case projection cannot be edited outside the owner contract',async t=>{
 const f=await fixture(t),{caseReview:review}=await f.review();await f.post('apply-case-review',{reviewId:review.id});const read=await f.app.repository.applicationState(),op=read.state.documents.find(d=>d.key.startsWith('requests:case-operation:')).value;
 await assert.rejects(new InboxRepository(f.app).update((_read,c)=>c.document(caseOperationKey(op.id),'application',{...op,obligation:'Silently replaced obligation'})),{code:'intake_case_contract'});
 assert.equal((await f.snap()).records[0].caseAction.obligation,'Prepare and review a quote');
});

test('paused receiving stays paused while an existing Request is explicitly converted',async t=>{
 const f=await fixture(t);await f.post('pause',{inboxId:f.row.inboxId});const before=structuredClone([...f.policies]);const {caseReview:review}=await f.review();await f.post('apply-case-review',{reviewId:review.id});assert.deepEqual([...f.policies],before);assert.equal((await f.snap()).inboxes[0].enabled,false);assert.equal(f.cases.size,1);
});

test('the original receipt-only decoder accepts Case review and completion while intake review remains unchanged',async t=>{
 const f=await fixture(t);const casePlan=await f.review();assert.equal(legacyModel(await f.snap()),true);
 const intake=await f.post('review-room',{instanceId:'matrix-one',mode:'reuse',name:'Other inbox',roomId:'!other:example.test',encrypted:true});
 let snapshot=await f.snap();assert.equal(snapshot.review.id,intake.review.id);assert.equal(snapshot.caseReview.id,casePlan.caseReview.id);assert.equal(legacyModel(snapshot),true);
 await f.post('apply-case-review',{reviewId:casePlan.caseReview.id});snapshot=await f.snap();assert.equal(snapshot.review.id,intake.review.id);assert.equal(snapshot.caseReview,null);assert.equal(legacyModel(snapshot),true);
});
test('cancelling an unsigned Case review preserves an independent intake review and grants no permission',async t=>{
 const f=await fixture(t),casePlan=await f.review();const intake=await f.post('review-room',{instanceId:'matrix-one',mode:'reuse',name:'Other inbox',roomId:'!other:example.test',encrypted:true});
 const snapshot=await f.post('cancel-case-review',{reviewId:casePlan.caseReview.id});assert.equal(snapshot.review.id,intake.review.id);assert.equal(snapshot.caseReview,null);assert.equal(f.effects.grant,0);assert.equal(f.cases.size,0);assert.equal(legacyModel(snapshot),true);
});
