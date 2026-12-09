/** A conditional replacement is a separate reviewed command and journal namespace. */
import {isDeepStrictEqual as equal} from 'node:util';
import {reject} from '../objects/registry.mjs';

export const replacementOperation='case.plan.replacement.prepare';
const unavailable=()=>reject('release_review_unavailable',409);
const terminal=new Set(['cancelled','succeeded','failed']);
const previous=(basis,disposition)=>{
  const old=basis.replacement;
  if(!old?.dispositions.includes(disposition))unavailable();
  return {old_release_id:old.releaseId,old_plan_id:old.planId,old_run_id:old.runId,old_run_version:old.runVersion,disposition};
};
const dispositions=['after_terminal','cancel_then_replace','retire_unadmitted'];

export const replacementWorkflow={
  operation:replacementOperation,journal:'zenith.hub-case-replacement-review.v1',key:'cases:replacement-review:',
  current(basis,payload){
    if(basis.handling.case.state!=='planned'||basis.handling.active_replacement_intent_id!==null
       ||!basis.operations.includes(replacementOperation)||!basis.replacement?.dispositions.length)return false;
    if(!payload)return true;
    if(!basis.replacement.dispositions.includes(payload.disposition))return false;
    return Object.entries(previous(basis,payload.disposition)).every(([name,value])=>payload[name]===value);
  },
  prepare(basis,options,nextId){
    const {disposition,carryTargets}=options??{};
    if(!dispositions.includes(disposition))unavailable();
    const old=previous(basis,disposition),allowed=basis.replacement.carryForward??[];
    if(!Array.isArray(carryTargets)||carryTargets.length>128||new Set(carryTargets).size!==carryTargets.length
      ||disposition==='retire_unadmitted'&&carryTargets.length||carryTargets.some(target=>!allowed.some(row=>row.target_input===target)))unavailable();
    return {intent_id:nextId(),...old,carry_forward:allowed.filter(row=>carryTargets.includes(row.target_input))};
  },
  samePending(original,next){
    return ['old_release_id','old_plan_id','old_run_id','old_run_version','disposition'].every(name=>original[name]===next[name])
      &&equal(original.carry_forward,next.carry_forward);
  },
  verify(result,payload){
    const intent=result.replacement_intent;
    return result.release===null&&result.plan_ref===null&&result.case.current_plan_revision_id===payload.old_plan_id
      &&intent?.state==='prepared'&&intent.case_id===result.case.id&&intent.intent_id===payload.intent_id
      &&intent.release_id===payload.release_id&&intent.plan_id===payload.plan_id&&equal(intent.proposal_ref,payload.proposal_ref)
      &&['old_release_id','old_plan_id','old_run_id','disposition'].every(name=>intent[name]===payload[name]);
  },
  review:row=>({disposition:row.command.payload.disposition,carryTargets:row.command.payload.carry_forward.map(item=>item.target_input)}),
  completed:row=>({replacement:{intentId:row.command.payload.intent_id,planId:row.command.payload.plan_id}}),
};

export function createReplacementContext({reader,loadProposal,readRuntime,clock=Date.now}){
  return async selection=>{
    const basis=await loadProposal(selection),{handling,proposal,operations}=basis;
    const {case:selected,owner_observation:owner}=handling;
    if(!operations.includes(replacementOperation)||!readRuntime||selected.state!=='planned'||!selected.current_plan_revision_id
      ||!handling.selected_release_id||!handling.selected_plan_ref||handling.active_replacement_intent_id!==null
      ||!equal(proposal.content.case_ref,handling.case_ref)||!equal(proposal.content.request_ref,handling.source_request_ref))return basis;
    const read=await reader.read({sourceKey:selection.scope.sourceKey,operation:'case.release.inspect',resourceId:selection.caseId,
      payload:{release_id:handling.selected_release_id}});
    const {release,delivery,owner_observation}=read.result.data;
    if(!equal(read.scope,selection.scope)||!equal(owner_observation,owner)||release.release_id!==handling.selected_release_id
      ||release.case_id!==selection.caseId||release.plan_id!==selected.current_plan_revision_id||!equal(release.plan_ref,handling.selected_plan_ref)
      ||delivery.event_id!==release.event_id||equal(release.proposal_ref,proposal.ref))return basis;
    const previous={releaseId:release.release_id,planId:release.plan_id,runId:delivery.run_id,
      runVersion:null,dispositions:[],carryForward:[]};
    if(delivery.state!=='started'&&delivery.run_id===null){
      previous.dispositions=['retire_unadmitted'];
    }else if(delivery.state==='started'&&delivery.run_id&&release.pin&&release.runtime_store){
      try{
        const observation=await readRuntime('run.observation',{run_id:delivery.run_id,expected_run_version:null,pin:release.pin},
          {scope:selection.scope,caseId:selection.caseId,planRef:release.plan_ref,runtimeStore:release.runtime_store,pin:release.pin});
        const {store,run,observed_at_ms}=observation.data,age=clock()-observed_at_ms;
        if(!equal(store,release.runtime_store)||run.run_id!==delivery.run_id||!equal(run.pin,release.pin)
           ||!Number.isSafeInteger(run.version)||run.version<1||!Number.isSafeInteger(age)||age<0||age>60000)return basis;
        previous.runVersion=run.version;
        previous.dispositions=terminal.has(run.state)?['after_terminal']:['after_terminal','cancel_then_replace'];
        previous.carryForward=basis.carryForward?.filter(row=>row.run_id===run.run_id)??[];
      }catch{return basis;}
    }
    return {...basis,replacement:previous};
  };
}
