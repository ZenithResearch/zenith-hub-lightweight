/** Associate the selected Case and its replacement with exact owner-retained evidence. */
import {isDeepStrictEqual as equal} from 'node:util';
import {reject} from '../objects/registry.mjs';

export function createReplacementBasisReader(reader){
  return async ({scope,caseId,intentId:selectedIntentId})=>{
    let owner;
    async function read(operation,payload){
      const response=await reader.read({sourceKey:scope.sourceKey,operation,resourceId:caseId,payload});
      const data=response?.result?.data;
      if(response?.schema!=='zenith.hub-cases-observation.v1'||!equal(response.scope,scope)||response.operation!==operation
        ||data?.case_id!==caseId||data.owner_observation?.store_id!==scope.storeId
        ||data.owner_observation?.dataset_epoch!==scope.datasetEpoch||owner&&!equal(owner,data.owner_observation))reject('case_read_invalid_result',502);
      owner=data.owner_observation;
      return data;
    }
    const handling=await read('case.handling.inspect',{});
    if(handling.lane!=='guarded_v2'||!handling.selected_release_id||!handling.case.current_plan_revision_id)return null;
    const currentIntentId=handling.active_replacement_intent_id??handling.latest_replacement_intent_id;
    const intentId=selectedIntentId??currentIntentId;
    const retained=intentId?await read('case.replacement.inspect',{intent_id:intentId}):null;
    const intent=retained?.intent;
    const releaseId=intent?.old_release_id??handling.selected_release_id;
    const {release,delivery}=await read('case.release.inspect',{release_id:releaseId});
    const planId=intent?.old_plan_id??handling.case.current_plan_revision_id;
    if(release.release_id!==releaseId||release.plan_id!==planId||release.event_id!==delivery.event_id
      ||intent&&(intent.intent_id!==intentId||intent.old_run_id&&intent.old_run_id!==delivery.run_id))reject('case_read_invalid_result',502);
    if(!equal(await read('case.handling.inspect',{}),handling))reject('case_read_scope_changed',409);
    return {handling,retained,release,delivery,releaseId,planId,currentIntentId};
  };
}

export function replacementObservation(selection,basis){
    if(!basis)return null;
    const {scope,caseId}=selection,{retained,releaseId,planId,delivery}=basis,intent=retained?.intent;
    return {scope,caseId,oldReleaseId:releaseId,oldPlanId:planId,oldRunId:delivery.run_id,dispositions:[],
      intent:intent?{id:intent.intent_id,state:intent.state,disposition:intent.disposition,uncertain:intent.uncertain,
        retirement:retained.retirement?.disposition??null,settlement:retained.settlement?{
          complete:retained.settlement.complete,settled:retained.settlement.settled,effects:retained.settlement.effect_count}:null}:null};
}

export function createReplacementObservation(reader){
  const read=createReplacementBasisReader(reader);
  return async selection=>replacementObservation(selection,await read(selection));
}
