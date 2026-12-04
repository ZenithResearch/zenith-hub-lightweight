import test from 'node:test';
import assert from 'node:assert/strict';
import {createInitialReleaseController} from '../../src/lib/cases/initial-release-controller.mjs';
import {createReplacementContext,replacementOperation,replacementWorkflow} from '../../src/lib/cases/replacement-review.mjs';

const scope={sourceKey:'intake',storeId:'service',datasetEpoch:'epoch'},selection={scope,caseId:'case-one',proposalRef:{sha256:'a'.repeat(64),dataset_epoch:'epoch'}};
const store={store_id:'runtime',dataset_epoch:'epoch',activation_id:'activation'};
const now=30000;

function fixture(){
  const pin={process_id:'procedure',process_version:'procedure-v1',compilation_hash:'c'.repeat(64)};
  const paper={sha256:'b'.repeat(64)}, request={sha256:'d'.repeat(64)};
  const owner={store_id:'service',dataset_epoch:'epoch',activation_id:'verified-owner'};
  const context={selection,subject:'operator',reviewRefs:[],operations:[replacementOperation],
    proposal:{ref:selection.proposalRef,content:{case_ref:paper,request_ref:request,runtime:{runtime_store:store}}},
    handling:{lane:'guarded_v2',case:{id:'case-one',state:'planned',service_request_id:'request-one',version:2,current_plan_revision_id:'old-plan'},
      source_request:{id:'request-one',version:4},policy_ref:{id:'current-policy'},policy:{max_decision_seconds:300},owner_observation:owner,
      active_replacement_intent_id:null,selected_release_id:'old-release',selected_plan_ref:{canonical_id:'old-plan'},
      case_ref:paper,source_request_ref:request}};
  const release={case_id:'case-one',release_id:'old-release',event_id:'prior-event',plan_id:'old-plan',plan_ref:context.handling.selected_plan_ref,
    runtime_store:store,pin,proposal_ref:{sha256:'1'.repeat(64)}};
  const delivery={event_id:'prior-event',state:'started',run_id:'prior-run'};
  const run={run_id:'prior-run',version:7,pin,state:'running'};
  const read=async()=>({scope,result:{data:{release,delivery,owner_observation:owner}}});
  const observe=async()=>({data:{store,run,observed_at_ms:now}});
  const reviewContext=createReplacementContext({reader:{read},loadProposal:async()=>context,readRuntime:observe,clock:()=>now});
  const docs=new Map(),readDocs=()=>({state:{documents:[...docs].map(([key,value])=>({key,value}))}});
  const repo={read:async()=>readDocs(),async update(fn){return fn(readDocs(),{document(key,_,value){docs.set(key,value);}});}};
  let number=0,issued=null,exactResult=null;const recovered=[];
  const controller=createInitialReleaseController({repo,reviewContext,workflow:replacementWorkflow,clock:()=>now,
    nextId:()=>`sequential-${++number}`,authorize:async approval=>approval,async execute(command,approval){
      issued=command;
      const p=command.payload;
      const result={schema:'service.result.v2',request_id:command.request_id,operation:replacementOperation,store:owner,
        authority:{subject:'operator',mode:'verified_call'},case:context.handling.case,release:null,plan_ref:null,
        replacement_intent:{case_id:'case-one',state:'prepared',intent_id:p.intent_id,plan_id:p.plan_id,release_id:p.release_id,
          proposal_ref:p.proposal_ref,old_release_id:p.old_release_id,old_plan_id:p.old_plan_id,old_run_id:p.old_run_id,disposition:p.disposition}};
      exactResult={command_digest:approval.commandDigest,result};
      throw Error('owner response lost');
    },async recover(command){recovered.push(command);return exactResult;}});
  return {controller,reviewContext,context,run,delivery,issued:()=>issued,recovered};
}

test('replacement preparation seals exact prior run and recovers the original conditional decision',async()=>{
  const f=fixture();
  const carry={run_id:'prior-run',step_id:'prior-step',attempt_id:'prior-attempt',fence:1,output_id:'prior-output',receipt_id:'prior-receipt',
    output_name:'proof',target_input:'retained_proof',expected_output_digest:'f'.repeat(64),output_type:{kind:'string'}};
  f.context.carryForward=[carry];
  await assert.rejects(f.controller.prepare(selection,'Fixture',{disposition:'retire_unadmitted',carryTargets:[]}),{code:'release_review_unavailable'});
  await assert.rejects(f.controller.prepare(selection,'Fixture',{disposition:'cancel_then_replace',carryTargets:['forged']}),{code:'release_review_unavailable'});
  const prepared=await f.controller.prepare(selection,'Fixture',{disposition:'cancel_then_replace',carryTargets:['retained_proof']});
  assert.equal(f.issued(),null);
  assert.equal(prepared.disposition,'cancel_then_replace');
  await assert.rejects(f.controller.prepare(selection,'Fixture',{disposition:'after_terminal',carryTargets:[]}),{code:'release_review_pending'});
  f.run.version++;
  await assert.rejects(f.controller.apply(selection,prepared.reviewId),{code:'release_selection_changed'});
  f.run.version--;
  const uncertain=await f.controller.apply(selection,prepared.reviewId);
  assert.equal(uncertain.state,'unknown');
  assert.equal(f.issued().payload.old_run_version,7);
  assert.equal(f.issued().payload.old_release_id,'old-release');
  assert.deepEqual(f.issued().payload.carry_forward,[carry]);
  f.context.handling.active_replacement_intent_id=f.issued().payload.intent_id;
  const confirmed=await f.controller.recover(selection,uncertain.original);
  assert.equal(confirmed.state,'complete');
  assert.equal(confirmed.replacement.intentId,f.issued().payload.intent_id);
  assert.deepEqual(f.recovered,[f.issued()]);
});

test('the retirement option requires no admitted run and a terminal run offers only settlement',async()=>{
  const f=fixture();
  f.run.state='succeeded';
  assert.deepEqual((await f.reviewContext(selection)).replacement.dispositions,['after_terminal']);
  f.delivery.state='failed';
  f.delivery.run_id=null;
  assert.deepEqual((await f.reviewContext(selection)).replacement.dispositions,['retire_unadmitted']);
});
