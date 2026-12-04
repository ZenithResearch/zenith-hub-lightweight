import test from 'node:test';
import assert from 'node:assert/strict';
import {createReplacementObservation} from '../../src/lib/cases/replacement-observation.mjs';

const scope={workspaceId:'hub',sourceKey:'intake',storeId:'owner',datasetEpoch:'epoch',viewerId:'reader',authorityEpoch:'current'};
const caseId='case-one';
const owner={store_id:scope.storeId,dataset_epoch:scope.datasetEpoch,activation_id:'current'};

function fixture(){
  const handling={lane:'guarded_v2',case:{current_plan_revision_id:'plan-one'},selected_release_id:'release-one',
    active_replacement_intent_id:'replacement-one',latest_replacement_intent_id:'replacement-one'};
  const replacement={intent:{intent_id:'replacement-one',old_release_id:'release-one',old_plan_id:'plan-one',old_run_id:'run-one',
    state:'blocked_effects',uncertain:true,disposition:'cancel_then_replace'},settlement:{complete:true,settled:false,effect_count:1}};
  const release={release:{release_id:'release-one',plan_id:'plan-one',event_id:'event-one'},delivery:{event_id:'event-one',run_id:'run-one'}};
  const reads={'case.handling.inspect':handling,'case.replacement.inspect':replacement,'case.release.inspect':release};
  const calls=[];
  const observe=createReplacementObservation({async read(action){calls.push(action);return {schema:'zenith.hub-cases-observation.v1',scope,
    operation:action.operation,result:{data:{case_id:caseId,owner_observation:owner,...reads[action.operation]}}};}});
  return {observe:()=>observe({scope,caseId}),calls,reads,handling,replacement,release};
}

test('exact replacement settlement remains pending until the owner proves all effects',async()=>{
  const {observe,calls}=fixture();
  const result=await observe();
  assert.deepEqual(calls.map(call=>[call.operation,call.payload]),[['case.handling.inspect',{}],['case.replacement.inspect',{intent_id:'replacement-one'}],
    ['case.release.inspect',{release_id:'release-one'}],['case.handling.inspect',{}]]);
  assert.equal(result.oldRunId,'run-one');
  assert.equal(result.intent.uncertain,true);
  assert.deepEqual(result.intent.settlement,{complete:true,settled:false,effects:1});
  assert.deepEqual(result.dispositions,[]);
});

test('unplanned Cases do not read a release and substitutions fail closed',async()=>{
  const absent=fixture();absent.handling.selected_release_id=null;
  assert.equal(await absent.observe(),null);
  assert.equal(absent.calls.length,1);
  const forged=fixture();forged.release.delivery.run_id='unrelated-run';
  await assert.rejects(forged.observe(),{code:'case_read_invalid_result'});
  const replaced=fixture();replaced.release.owner_observation={...owner,activation_id:'new-activation'};
  await assert.rejects(replaced.observe(),{code:'case_read_invalid_result'});
});
