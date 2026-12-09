import assert from 'node:assert/strict';
import test from 'node:test';
import {createCasesController} from '../../src/lib/cases/controller.mjs';
import {createInitialReleaseController} from '../../src/lib/cases/initial-release-controller.mjs';
import {createReplacementDispositionContext,eligibleReplacementActions,replacementDispositionWorkflow} from '../../src/lib/cases/replacement-disposition.mjs';
import {createCasesRuntime} from '../../src/lib/cases/runtime.mjs';
import {createGuardedServiceAccess} from '../../src/lib/cases/guarded-service-access.mjs';
import {stableJSON} from '../../src/lib/objects/bundle.mjs';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,realpath,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const scope={workspaceId:'workspace',sourceKey:'intake',storeId:'service',datasetEpoch:'epoch',viewerId:'reviewer',authorityEpoch:'activation'};
const selection={scope,caseId:'case-one',intentId:'replacement-one',intentVersion:3,action:'reauthorize'};
const now=1750000000000, owner={store_id:'service',dataset_epoch:'epoch',activation_id:'activation'};
const plan={canonical_id:'previous-plan'}, proposalRef={canonical_id:'exact-proposal',sha256:'a'.repeat(64)};
const actions=['case.plan.replacement.reauthorize','case.plan.replacement.abandon'];

function fixture(){
  const intent={case_id:'case-one',intent_id:selection.intentId,version:selection.intentVersion,state:'cancellation_conflict',
    disposition:'cancel_then_replace',uncertain:false,old_run_id:'run-one',old_plan_id:plan.canonical_id,old_release_id:'release-one',
    release_id:'proposed-release',plan_id:'proposed-plan',proposal_ref:proposalRef};
  const handling={lane:'guarded_v2',case:{id:'case-one',service_request_id:'request-one',state:'planned',
    current_plan_revision_id:plan.canonical_id,version:5},source_request:{id:'request-one',version:7},
    owner_observation:owner,policy:{max_decision_seconds:300},policy_ref:{canonical_id:'policy-one'},
    selected_release_id:intent.old_release_id,selected_plan_ref:plan,case_ref:{canonical_id:'case-one'},
    source_request_ref:{canonical_id:'request-one'},active_replacement_intent_id:intent.intent_id,latest_replacement_intent_id:intent.intent_id};
  const release={release_id:intent.old_release_id,plan_id:plan.canonical_id,plan_ref:plan,pin:{process_version:'one'},runtime_store:owner};
  const delivery={run_id:intent.old_run_id,state:'started'},run={run_id:intent.old_run_id,pin:release.pin,version:17};
  const basis={handling,retained:{intent,pending_advance:null,cancellation:{state:'pending'},retirement:null,settlement:null},
    release,delivery,currentIntentId:intent.intent_id};
  const access={canRecover:true,subject:'scope-holder',operations:actions};
  const issues=[],recoveries=[],runtimeReads=[],proposalReads=[],approvals=[];
  let exactResult, uncertainty=true, resultOverride=undefined;
  const reviewContext=createReplacementDispositionContext({async readBasis(){return structuredClone(basis);},
    async resolveSelection(){return access;},async loadProposal(selector){
      proposalReads.push(selector);
      return {handling,subject:access.subject,reviewRefs:[{canonical_id:'review-artifact'}],
        proposal:{ref:proposalRef,content:{case_ref:handling.case_ref,request_ref:handling.source_request_ref}}};
    },async readRuntime(...args){
      runtimeReads.push(args);
      return {data:{store:owner,run,observed_at_ms:now}};
    },clock:()=>now});
  const docs=new Map(),read=()=>({state:{documents:[...docs].map(([key,value])=>({key,value}))}});
  const repo={read:async()=>read(),async update(fn){return fn(read(),{document(key,_,value){docs.set(key,value);}});}};
  let sequence=0;
  const controller=createInitialReleaseController({repo,reviewContext,workflow:replacementDispositionWorkflow,clock:()=>now,
    nextId:()=>`test-id-${++sequence}`,async authorize(value){approvals.push(value);return value;},
    async execute(command,approval){
      issues.push(command);
      assert.equal(approval.purpose,'apply');
      const abandonment=command.operation.endsWith('.abandon'),decision_ref=abandonment?null:{canonical_id:'fresh-decision'};
      const updated={...intent,version:intent.version+1,state:abandonment?'invalidated':'prepared',decision_ref,
        last_error:abandonment?'replacement_abandoned':null};
      exactResult={command_digest:approval.commandDigest,result:{schema:'service.result.v2',operation:command.operation,
        request_id:command.request_id,authority:{subject:access.subject,mode:'verified_call'},case:handling.case,
        store:owner,release:null,plan_ref:null,decision_ref,replacement_intent:{...updated,...resultOverride}}};
      Object.assign(intent,updated);
      if(uncertainty)throw Error('owner response lost');
      return exactResult.result;
    },async recover(command,approval){assert.equal(approval.purpose,'recover');recoveries.push(command);return exactResult;}});
  return {controller,access,basis,intent,handling,delivery,run,issues,recoveries,runtimeReads,proposalReads,approvals,
    acknowledge:()=>{uncertainty=false;},resultOverride:value=>{resultOverride=value;}};
}

test('reauthorization seals the observed intent version and fresh Runtime version and recovers the original command',async()=>{
  const f=fixture(),{controller}=f;
  const prepared=await controller.prepare(selection,'Review the latest Runtime version');
  assert.equal(prepared.state,'prepared');
  assert.equal(f.issues.length,0);
  assert.equal(f.runtimeReads[0][0],'run.observation');
  assert.equal(f.runtimeReads[0][1].run_id,'run-one');
  assert.deepEqual(f.proposalReads[0].proposalRef,proposalRef);
  f.run.version++;
  await assert.rejects(controller.apply(selection,prepared.reviewId),{code:'release_selection_changed'});
  --f.run.version;
  const unknown=await controller.apply(selection,prepared.reviewId);
  assert.equal(unknown.state,'unknown');
  assert.equal(f.issues[0].operation,actions[0]);
  assert.deepEqual(Object.keys(f.issues[0].payload).sort(),[
    'decision_id','intent_id','intent_version','old_run_version','policy_ref','reason','request_version','review_refs','valid_until',
  ]);
  assert.equal(f.issues[0].payload.old_run_version,17);
  assert.equal(f.issues[0].payload.intent_version,3);
  await assert.rejects(controller.recover(selection,{...unknown.original,commandDigest:'f'.repeat(64)}),{code:'release_original_required'});
  const complete=await controller.recover(selection,unknown.original);
  assert.equal(complete.state,'complete');
  assert.deepEqual(complete.intent,{id:selection.intentId,version:4,state:'prepared'});
  assert.deepEqual(f.recoveries,f.issues);
});

test('abandonment sends its own sealed Service command only after apply and leaves the existing plan selected',async()=>{
  const f=fixture(),target={...selection,action:'abandon'};
  f.intent.state='waiting_terminal';
  f.basis.retained.settlement={complete:false,settled:false};
  const draft=await f.controller.prepare(target,'Discard this local draft');
  assert.equal((await f.controller.declineReview(target,draft.reviewId)).state,'declined');
  assert.equal(f.issues.length,0);
  const prepared=await f.controller.prepare(target,'Keep the previous plan');
  f.acknowledge();
  const complete=await f.controller.apply(target,prepared.reviewId);
  assert.equal(complete.intent.state,'invalidated');
  assert.equal(f.issues[0].operation,actions[1]);
  assert.deepEqual(f.issues[0].payload,{intent_id:target.intentId,intent_version:3,reason:'Keep the previous plan'});
  assert.equal(f.issues[0].expected_version,5);
  assert.equal(f.handling.case.current_plan_revision_id,plan.canonical_id);
  assert.deepEqual(f.runtimeReads,[]);
  assert.deepEqual(f.proposalReads,[]);
});

test('eligibility denies unsafe or stale disposition and denies reactivation of terminal intents',async()=>{
  const unsafe=[
    f=>{f.basis.retained.pending_advance={command:{}};},
    f=>{f.intent.uncertain=true;},
    f=>{f.basis.retained.cancellation.state='acknowledged';},
    f=>{f.basis.retained.retirement={state:'acknowledged',disposition:'admitted'};},
    f=>{f.intent.state='needs_disposition';},
    f=>{f.intent.state='invalidated';},
    f=>{f.handling.latest_replacement_intent_id='competing-intent';},
    f=>{f.handling.selected_release_id='foreign-release';},
    f=>{f.access.operations=[];},
  ];
  for(const mutate of unsafe){
    const f=fixture();
    mutate(f);
    assert.deepEqual(eligibleReplacementActions(f.basis,f.access),[]);
    for(const action of ['reauthorize','abandon']){
      await assert.rejects(f.controller.prepare({...selection,action},'Denied'),{code:'release_review_unavailable'});
    }
    assert.deepEqual(f.issues,[]);
  }
});

test('no-run reauthorization retains null and result projection refuses a different prior release',async()=>{
  const f=fixture();
  f.intent.state='expired';f.intent.disposition='retire_unadmitted';
  f.intent.old_run_id=null;f.delivery.run_id=null;f.delivery.state='failed';f.basis.retained.cancellation=null;
  const prepared=await f.controller.prepare(selection,'Check the retained handoff');
  f.acknowledge();f.resultOverride({old_release_id:'substituted-release'});
  assert.equal((await f.controller.apply(selection,prepared.reviewId)).state,'unknown');
  assert.equal(f.issues[0].payload.old_run_version,null);
  assert.deepEqual(f.runtimeReads,[]);
  await assert.rejects(f.controller.recover(selection,prepared.original),{code:'release_result_unavailable'});
});

test('the replacement endpoint accepts closed Case and intent selectors for review, apply, discard and original recovery',async()=>{
  const calls=[],env={ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:'http://127.0.0.1:4208'};
  const port=Object.fromEntries(['prepare','apply','declineReview','recover'].map(name=>[name,(...args)=>{calls.push([name,...args]);return null;}]));
  const controller=createCasesController({env,reader:{async scope(){return {scope};}},replacementDisposition:port});
  const request={url:env.ZENITH_OPERATOR_ORIGIN+'/api/cases/replacement',headers:new Headers({host:'127.0.0.1:4208',origin:env.ZENITH_OPERATOR_ORIGIN})};
  const base={source:'intake',caseId:'case-one',intentId:selection.intentId,intentVersion:3,decision:'reauthorize'};
  const prepare={...base,operation:'prepare-disposition',reason:'Trusted choice'};
  await assert.rejects(controller.replacement(request,{...prepare,proposal:'foreign'}),{code:'invalid_case_read'});
  await assert.rejects(controller.replacement(request,{...prepare,intentVersion:0}),{code:'invalid_case_read'});
  await controller.replacement(request,prepare);
  await controller.replacement(request,{...base,operation:'apply-disposition',reviewId:'review-one'});
  await controller.replacement(request,{...base,operation:'decline-disposition',reviewId:'review-one'});
  const original={requestId:'original-one',commandDigest:'a'.repeat(64)};
  await controller.replacement(request,{...base,operation:'recover-disposition',original});
  assert.deepEqual(calls,[['prepare',selection,prepare.reason],['apply',selection,'review-one'],
    ['declineReview',selection,'review-one'],['recover',selection,original]]);
});

test('the mounted Cases runtime presents the retained intent and applies only the reviewed replacement decision',async()=>{
  const f=fixture(),{basis,handling,intent}=f;
  f.intent.state='blocked_effects';
  basis.release.event_id=basis.delivery.event_id='previous-handoff';
  const reader={async scope(){return {scope};},async read(action){
    const data=action.operation==='case.handling.inspect'?handling:
      action.operation==='case.replacement.inspect'?basis.retained:{release:basis.release,delivery:basis.delivery};
    return {schema:'zenith.hub-cases-observation.v1',operation:action.operation,scope,
      result:{schema:'service.query-result.v2',operation:action.operation,
        data:{case_id:selection.caseId,owner_observation:owner,...structuredClone(data)}}};
  }};
  const docs=new Map(),calls=[];
  const read=()=>({state:{documents:[...docs].map(([key,value])=>({key,value}))}});
  const repo={read:async()=>read(),async update(fn){return fn(read(),{document(key,_,value){docs.set(key,value);}});}};
  const guarded={async resolveSelection(){return f.access;},async authorize(value){
    calls.push(value.purpose);
    return value;
  },async execute(command){
    calls.push(command.operation);
    Object.assign(intent,{state:'invalidated',version:4,last_error:'replacement_abandoned'});
    return {schema:'service.result.v2',operation:command.operation,request_id:command.request_id,store:owner,
      authority:{subject:f.access.subject,mode:'verified_call'},case:handling.case,release:null,plan_ref:null,
      replacement_intent:structuredClone(intent)};
  },async recover(){assert.fail('Known result must be retained without a second owner call');}};
  const env={ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:'http://127.0.0.1:4208'};
  const controller=createCasesRuntime({reader,env,repo,guardedService:guarded,clock:()=>now});
  const request={url:env.ZENITH_OPERATOR_ORIGIN+'/api/cases?operation=replacement&source=intake&id=case-one',
    headers:new Headers({host:'127.0.0.1:4208',origin:env.ZENITH_OPERATOR_ORIGIN})};
  const selected={source:'intake',caseId:'case-one',intentId:intent.intent_id,intentVersion:3,decision:'abandon'};
  assert.deepEqual((await controller.get(request)).decision.actions,['abandon']);
  const prepared=await controller.replacement(request,{...selected,operation:'prepare-disposition',reason:'Keep the old plan'});
  assert.equal((await controller.get(request)).decision.review.original.commandDigest,prepared.original.commandDigest);
  assert.deepEqual(calls,['review']);
  await controller.replacement(request,{...selected,operation:'apply-disposition',reviewId:prepared.reviewId});
  const next=await controller.get(request);
  assert.equal(next.intent.state,'invalidated');
  assert.deepEqual(next.decision.actions,[]);
  assert.equal(next.decision.review.state,'complete');
  assert.deepEqual(calls,['review','apply',actions[1]]);
});

test('the pinned Guarded Wallet selection admits only the granted disposition and exact original result scope',async t=>{
  const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'hub-disposition-')));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const directory=path.join(root,'case-readers');
  await mkdir(directory,{mode:0o700});
  const config=path.join(directory,'wallet.json'),bindingFile=path.join(directory,'guarded-service-bindings.json');
  const activationId='494c54d4-982e-40bc-91f6-5f4ac8c30bca';
  const selectedScope={...scope,storeId:'1f714705-0426-43b5-b86d-e58c4f8f837e',datasetEpoch:'8a3281a4-e95c-4310-a47f-5c7f33c87564'};
  const store={store_id:selectedScope.storeId,dataset_epoch:selectedScope.datasetEpoch};
  const bindings={schema:'castalia.wallet-service-command.service-v2.v1',application:'service',store_binding:{application:'service',subject_id:'scope-holder'},
    service_v2:{expected_store:{...store,activation_id:activationId},grants:[actions[1],'command.result.get'].map(operation=>
      ({operation:`service.${operation}.v2`,resource:'cases/case-one'}))}};
  const sha=text=>createHash('sha256').update(text).digest('hex');
  const raw=JSON.stringify(bindings);
  await writeFile(config,raw,{mode:0o600});
  await writeFile(bindingFile,JSON.stringify({schema:'zenith.hub-guarded-service-bindings.v1',bindings:[{
    scope:selectedScope,caseId:'case-one',activationId,subject:'scope-holder',expiresAt:now+1000,endpoint:'http://127.0.0.1:3210',
    issuer:{executable:path.join(directory,'disposable-wallet'),executableSha256:'a'.repeat(64),configuration:config,
      configurationSha256:sha(raw)},reviewRefs:[],bridgeSha256:'b'.repeat(64),
  }]}),{mode:0o600});
  const access=createGuardedServiceAccess({root,clock:()=>now,resolveSdk(){assert.fail('Review and recovery permission checks do not run Wallet');}});
  const selected={...selection,scope:selectedScope,action:'abandon'};
  const command={schema:'service.command.v2',request_id:'abandon-test',operation:actions[1],expected_store:store,
    resource:{kind:'Case',id:'case-one'},expected_version:5,payload:{intent_id:selected.intentId,intent_version:3,reason:'Fixture'}};
  const review={selection:selected,command,subject:'scope-holder',activationId,commandDigest:sha('service.command.v2\0'+stableJSON(command)),
    purpose:'review'};
  assert.deepEqual((await access.resolveSelection({selection:selected,handling:{owner_observation:{activation_id:activationId}}})).operations,[actions[1]]);
  assert.equal((await access.authorize(review)).commandDigest,review.commandDigest);
  assert.equal((await access.authorize({...review,purpose:'recover'})).commandDigest,review.commandDigest);
  await assert.rejects(access.authorize({...review,selection:{...selected,intentVersion:4}}),{code:'release_authority_changed'});
  const ungranted={...command,operation:actions[0],payload:{...command.payload,review_refs:[]}};
  await assert.rejects(access.authorize({...review,selection:{...selected,action:'reauthorize'},command:ungranted,
    commandDigest:sha('service.command.v2\0'+stableJSON(ungranted))}),{code:'release_authority_changed'});
});
