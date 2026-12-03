/** One read-only composition per activated Hub root/server instance. */
import process from 'node:process';
import {isDeepStrictEqual as equal} from 'node:util';
import {applicationForEnv} from '../application/owner.mjs';
import {CaseSourceRepository} from './source-repository.mjs';
import {createCaseReader} from './reader.mjs';
import {createLocalCaseAccess} from './local-access.mjs';
import {createCasesController} from './controller.mjs';
import {serviceReadQuery,validateServiceReadResult} from './service-protocol.mjs';
import {createCaseExecutionOverlayReader} from './execution-overlay.mjs';
import {createRuntimeObservationReader} from './runtime-observation-reader.mjs';
import {createRuntimeObservationAccess} from './runtime-observation-access.mjs';
import {createInitialReleaseContext} from './initial-release-context.mjs';
import {createInitialReleaseController} from './initial-release-controller.mjs';
import {createGuardedServiceAccess} from './guarded-service-access.mjs';
import {createReplacementObservation} from './replacement-observation.mjs';
import {createReplacementContext,replacementOperation,replacementWorkflow} from './replacement-review.mjs';
import {caseGraphEvidenceRef} from './handling-graph.mjs';
import {caseViewScope} from './view-cache.mjs';
import {reject} from '../objects/registry.mjs';
const owners=process[Symbol.for('zenith.hub.cases.readers.v1')] ||= new Map();

/** The owner can supply a provisioned access resolver at server composition time. */
export function createCasesRuntime({reader,root,env,repo,guardedService=root&&repo?createGuardedServiceAccess({root,resolveSdk:scope=>reader.runtimeSdk(scope)}):undefined,resolveRuntimeAccess=root?createRuntimeObservationAccess({root,env,resolveSdk:scope=>reader.runtimeSdk(scope)}):undefined,clock=Date.now}){
 const runtime=resolveRuntimeAccess===undefined?null:createRuntimeObservationReader({resolveAccess:resolveRuntimeAccess,clock});
 const readRuntime=runtime?async(operation,payload,binding)=>{
  try{return await runtime.read(operation,payload,binding);}
  finally{
   // A Runtime response may arrive after the Hub's scoped Case read is revoked.
   let currentScope;
   try{currentScope=caseViewScope((await reader.scope(binding.scope.sourceKey)).scope);}
   catch{reject('case_read_scope_changed',409);}
   if(currentScope!==caseViewScope(binding.scope))reject('case_read_scope_changed',409);
  }
 }:undefined;
 const graphs=createCaseExecutionOverlayReader({read:action=>reader.read(action),readRuntime,clock});
 const loadProposal=createInitialReleaseContext({reader,async resolveSelection(binding){
  try{return await guardedService?.resolveSelection(binding)??null;}
  catch(error){if(error?.code==='release_authority_changed')return null;throw error;}
 }});
 const initialRelease=guardedService&&repo?createInitialReleaseController({repo,reviewContext:loadProposal,clock,...guardedService}):undefined;
 const replacementContext=createReplacementContext({reader,loadProposal,readRuntime,clock});
 const replacement=guardedService&&repo?createInitialReleaseController({repo,reviewContext:replacementContext,clock,
   ...guardedService,workflow:replacementWorkflow}):undefined;
 const readProposal=async selection=>{
  const {proposal,handling,reviewRefs,subject,operations,canRecover}=await loadProposal(selection);
  const view={scope:selection.scope,caseId:selection.caseId,proposal:{reference:caseGraphEvidenceRef(proposal.ref),content:proposal.content}};
  if(replacement&&(canRecover||operations.includes(replacementOperation))){
   const basis=await replacementContext(selection);
   const review=await replacement.inspect(selection);
   if(basis.replacement?.dispositions.length||review){
    const {replacement:previous}=basis;
    const carryOptions=previous?.carryForward.map(item=>({target:item.target_input,step:item.step_id,output:item.output_name,receipt:item.receipt_id}));
    view.replacement={releaseId:previous?.releaseId,planId:previous?.planId,runId:previous?.runId,
      dispositions:previous?.dispositions,carryOptions,review:review&&review.state==='prepared'&&review.expiresAt<=clock()?null:review};
   }
  }
  if(!initialRelease||!subject||!canRecover)return {...view,action:{state:'inspect-only'}};
  const review=await initialRelease.inspect(selection);
  if(review&&['applying','unknown'].includes(review.state))return {...view,action:{state:'outcome-unknown',original:review.original}};
  const current={caseVersion:handling.case.version,requestId:handling.source_request.id,requestVersion:handling.source_request.version,
    selectedPlanId:handling.case.current_plan_revision_id};
  if(!operations.includes('case.plan.approve-and-release')||handling.lane!=='guarded_v2'||!handling.policy_ref||handling.case.state!=='open'||current.selectedPlanId!==null
    ||handling.selected_release_id!==null||handling.active_replacement_intent_id!==null||proposal.ref.dataset_epoch!==selection.scope.datasetEpoch
    ||!equal(proposal.content.case_ref,handling.case_ref)||!equal(proposal.content.request_ref,handling.source_request_ref)){
   return {...view,action:{state:'inspect-only'},...(review?.state==='complete'?{review}: {})};
  }
  return {...view,current,review:review?.state==='prepared'&&review.expiresAt>clock()?review:null,
    action:{state:'reviewable',policyRef:caseGraphEvidenceRef(handling.policy_ref),reviewRefs:reviewRefs.map(caseGraphEvidenceRef)}};
 };
 return createCasesController({reader,graphs,readProposal,readReplacement:createReplacementObservation(reader),initialRelease,replacement,env});
}

export async function casesControllerForEnv(env=process.env){
 const app=await applicationForEnv(env),key=JSON.stringify([app.root,app.repository.settingsId,env.ZENITH_HUB_SERVER_INSTANCE,env.ZENITH_OPERATOR_ORIGIN]);
 if(!owners.has(key)){
  const access=createLocalCaseAccess({root:app.root,env}),sourceRepository=new CaseSourceRepository(app);
  const reader=createCaseReader({sourceRepository,...access,validateResult(value,{source,action}){
   validateServiceReadResult(value,serviceReadQuery(source,action,value.request_id));return true;
  }});
  const repo={read:()=>app.repository.applicationState({scope:'application'}),update:(...args)=>sourceRepository.update(...args)};
  owners.set(key,createCasesRuntime({reader,root:app.root,env,repo}));
 }
 return owners.get(key);
}
