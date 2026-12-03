/** One read-only composition per activated Hub root/server instance. */
import process from 'node:process';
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
import {caseGraphEvidenceRef} from './handling-graph.mjs';
import {caseViewScope} from './view-cache.mjs';
import {reject} from '../objects/registry.mjs';
const owners=process[Symbol.for('zenith.hub.cases.readers.v1')] ||= new Map();

/** The owner can supply a provisioned access resolver at server composition time. */
export function createCasesRuntime({reader,root,env,resolveRuntimeAccess=root?createRuntimeObservationAccess({root,env,resolveSdk:scope=>reader.runtimeSdk(scope)}):undefined,clock=Date.now}){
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
 const loadProposal=createInitialReleaseContext({reader,resolveSelection:({selection})=>({selection,subject:null,reviewRefs:[]})});
 const readProposal=async selection=>{
  const {proposal}=await loadProposal(selection);
  return {scope:selection.scope,caseId:selection.caseId,proposal:{reference:caseGraphEvidenceRef(proposal.ref),content:proposal.content},
   action:{state:'inspect-only'}};
 };
 return createCasesController({reader,graphs,readProposal,env});
}

export async function casesControllerForEnv(env=process.env){
 const app=await applicationForEnv(env),key=JSON.stringify([app.root,app.repository.settingsId,env.ZENITH_HUB_SERVER_INSTANCE,env.ZENITH_OPERATOR_ORIGIN]);
 if(!owners.has(key)){
  const access=createLocalCaseAccess({root:app.root,env}),sourceRepository=new CaseSourceRepository(app);
  const reader=createCaseReader({sourceRepository,...access,validateResult(value,{source,action}){
   validateServiceReadResult(value,serviceReadQuery(source,action,value.request_id));return true;
  }});
  owners.set(key,createCasesRuntime({reader,root:app.root,env}));
 }
 return owners.get(key);
}
