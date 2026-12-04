/** Review the current retained replacement intent without reviving a local proposal review. */
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {stableJSON} from '../objects/bundle.mjs';
import {reject} from '../objects/registry.mjs';
import {caseViewScope} from './view-cache.mjs';

const states={
  reauthorize:['expired','cancellation_conflict'],
  abandon:['prepared','expired','cancellation_conflict','waiting_terminal','blocked_effects','blocked_carry'],
};
const operation=action=>'case.plan.replacement.'+action;
const key='cases:replacement-disposition-review:';
const journal='zenith.hub-case-replacement-disposition-review.v1';
const id=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const version=value=>Number.isSafeInteger(value)&&value>0;
const hash=value=>createHash('sha256').update(stableJSON(value)).digest('hex');
const unavailable=()=>reject('release_review_unavailable',409);

function prefix({scope,caseId}){
  if(!id(caseId))unavailable();
  caseViewScope(scope);
  return key+hash([scope.storeId,scope.datasetEpoch,caseId])+':';
}
function selectionKey(selection){
  if(!id(selection.intentId)||!version(selection.intentVersion)||!Object.hasOwn(states,selection.action))unavailable();
  return prefix(selection)+hash([selection.intentId,selection.intentVersion]);
}

export function eligibleReplacementActions(basis,access){
  const {handling,retained,release,delivery,currentIntentId}=basis??{};
  const intent=retained?.intent;
  if(!intent||!access?.canRecover||!version(intent.version)||intent.case_id!==handling.case.id||intent.intent_id!==currentIntentId
    ||intent.intent_id!==handling.latest_replacement_intent_id
    ||!handling.policy_ref||handling.case.state!=='planned'||handling.selected_release_id!==intent.old_release_id
    ||handling.case.current_plan_revision_id!==intent.old_plan_id||release.plan_id!==intent.old_plan_id
    ||retained.pending_advance!==null||intent.uncertain!==false||retained.cancellation?.state==='acknowledged'
    ||retained.retirement?.state==='acknowledged'||intent.last_error==='replacement_abandoned')return [];
  const canReauthorize=intent.old_run_id!==null
    ?delivery.state==='started'&&delivery.run_id===intent.old_run_id
    :intent.disposition==='retire_unadmitted'&&delivery.state!=='started'&&delivery.run_id===null;
  return Object.keys(states).filter(action=>states[action].includes(intent.state)
    &&access.operations.includes(operation(action))&&(action!=='reauthorize'||canReauthorize));
}

export function createReplacementDispositionContext({readBasis,loadProposal,resolveSelection,readRuntime,clock=Date.now}){
  return async selection=>{
    const basis=await readBasis(selection);
    if(!basis?.retained)unavailable();
    const {handling,retained,release,delivery}=basis,{intent}=retained;
    const access=await resolveSelection({selection,handling});
    const result={...basis,selection,subject:access?.subject,reviewRefs:[],actions:eligibleReplacementActions(basis,access)};
    if(selection.action!=='reauthorize'||!result.actions.includes('reauthorize')
      ||selection.intentVersion!==intent.version)return result;
    try{
      const {proposal,reviewRefs,handling:latest,subject}=await loadProposal({...selection,proposalRef:intent.proposal_ref});
      if(!equal(latest,handling)||subject!==result.subject||!equal(proposal.ref,intent.proposal_ref)
        ||!equal(proposal.content.case_ref,handling.case_ref)||!equal(proposal.content.request_ref,handling.source_request_ref)){
        return {...result,actions:[]};
      }
      let runVersion=null;
      if(intent.old_run_id!==null){
        const {data}=await readRuntime('run.observation',{run_id:intent.old_run_id,expected_run_version:null,pin:release.pin},
          {scope:selection.scope,caseId:selection.caseId,planRef:release.plan_ref,runtimeStore:release.runtime_store,pin:release.pin});
        const age=clock()-data.observed_at_ms;
        if(!equal(data.store,release.runtime_store)||!equal(data.run.pin,release.pin)||data.run.run_id!==delivery.run_id
          ||!version(data.run.version)||!Number.isSafeInteger(age)||age<0||age>60000)return {...result,actions:[]};
        runVersion=data.run.version;
      }
      return {...result,reviewRefs,runVersion};
    }catch{return {...result,actions:[]};}
  };
}

export const replacementDispositionWorkflow={
  journal,selectionKey,operationFor:selection=>operation(selection.action),
  matchesOriginal(row){
    const {selection,command,basis}=row;
    return Object.hasOwn(states,selection.action)
      &&selection.intentId===command.payload?.intent_id&&selection.intentVersion===command.payload?.intent_version
      &&equal(command.expected_store,{store_id:selection.scope.storeId,dataset_epoch:selection.scope.datasetEpoch})
      &&equal(command.resource,{kind:'Case',id:selection.caseId})&&basis?.identity?.case_id===selection.caseId
      &&typeof basis.digest==='string'&&/^[a-f0-9]{64}$/.test(basis.digest);
  },
  checkConcurrent(read,selectedKey,selection){
    if(replacementDispositionReviews(read,selection).some(({key,row})=>key!==selectedKey
      &&['applying','unknown'].includes(row.state))){
      reject('release_original_required',409);
    }
  },
  current({selection,retained,actions,runVersion}){
    return retained.intent.version===selection.intentVersion&&actions.includes(selection.action)
      &&(selection.action==='abandon'||runVersion!==undefined);
  },
  reviewBasis({handling,retained,release,delivery,reviewRefs,runVersion}){
    return {digest:hash([handling,retained,release,delivery,reviewRefs,runVersion??null]),identity:intentIdentity(retained.intent)};
  },
  review:row=>row.selection.action==='reauthorize'?{oldRunVersion:row.command.payload.old_run_version}:{},
  preparePayload({selection,handling,reviewRefs,runVersion},{reason,expiresAt,nextId}){
    const original={intent_id:selection.intentId,intent_version:selection.intentVersion,reason};
    if(selection.action==='abandon')return original;
    return {...original,decision_id:nextId(),request_version:handling.source_request.version,policy_ref:handling.policy_ref,
      review_refs:reviewRefs,valid_until:new Date(expiresAt).toISOString(),old_run_version:runVersion};
  },
  verify(result,payload,saved){
    const intent=result.replacement_intent,{action,caseId}=saved.selection;
    return result.release===null&&result.plan_ref===null&&result.case.version===saved.command.expected_version
      &&intent?.case_id===caseId&&intent.intent_id===payload.intent_id&&intent.version===payload.intent_version+1
      &&equal(intentIdentity(intent),saved.basis.identity)
      &&result.case.current_plan_revision_id===intent.old_plan_id
      &&(action==='reauthorize'?intent.state==='prepared'&&Boolean(result.decision_ref)&&equal(intent.decision_ref,result.decision_ref)
        :intent.state==='invalidated'&&intent.last_error==='replacement_abandoned');
  },
  completed:row=>({intent:{id:row.result.replacement_intent.intent_id,version:row.result.replacement_intent.version,
    state:row.result.replacement_intent.state}}),
};

function intentIdentity(intent){
  const {case_id,old_release_id,old_plan_id,old_run_id,disposition,release_id,plan_id,proposal_ref}=intent;
  return {case_id,old_release_id,old_plan_id,old_run_id,disposition,release_id,plan_id,proposal_ref};
}

export function replacementDispositionReviews(read,selection){
  const base=prefix(selection);
  return read.state.documents.filter(entry=>entry.key.startsWith(base)&&entry.value?.schema===journal
    &&equal(entry.value.selection?.scope,selection.scope)&&entry.value.selection?.caseId===selection.caseId)
    .map(entry=>({key:entry.key,row:entry.value}));
}
