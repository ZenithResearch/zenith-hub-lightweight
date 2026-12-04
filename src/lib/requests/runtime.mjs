import process from 'node:process';
import {createRequestsController} from './controller.mjs';
// The native process object is shared by Next's route and instrumentation realms.
const owners=process[Symbol.for('zenith.hub.requests.controllers.v1')] ||= new Map();
const scope=JSON.stringify([process.env.ZENITH_HUB_SETUP_DIR,process.env.ZENITH_HUB_SERVER_INSTANCE,process.env.ZENITH_OPERATOR_ORIGIN]);
if(!owners.has(scope))owners.set(scope,createRequestsController());
export const requestsController=owners.get(scope);

import {createInboxController} from './inbox-controller.mjs';
import {createConversationController} from '../matrix/conversations.mjs';
import {createNativeCaseMatrixPort} from './matrix-response-native.mjs';
import {createReviewedCaseMatrixAccess} from './matrix-response-owner-access.mjs';
import {createCaseMatrixEvidenceServer} from './matrix-evidence-socket.mjs';
import {createCaseMatrixDispatchOwner} from './matrix-dispatch-owner.mjs';
import {applicationForEnv,setupRoot} from '../application/owner.mjs';
import {CaseSourceRepository} from '../cases/source-repository.mjs';
import {createLocalCaseAccess} from '../cases/local-access.mjs';
import {createCaseReader} from '../cases/reader.mjs';

function environmentCaseMatrix(env,clock,app){
 const reviewSha256=env.ZENITH_HUB_D1_CASE_MATRIX_REVIEW_SHA256;
 if(reviewSha256===undefined)return undefined;
 const root=setupRoot(env);let reader;
 return createReviewedCaseMatrixAccess({root,reviewSha256,clock,env,async resolveSdk(scope){
  reader ||=createCaseReader({sourceRepository:new CaseSourceRepository(app??await applicationForEnv(env)),
   ...createLocalCaseAccess({root,env}),validateResult:()=>false,clock});
  return reader.runtimeSdk(scope);
 }});
}

/** The process owner can attach a reviewed resolver. Ordinary receiving needs none. */
export function createInboxRuntime({env=process.env,matrix,resolveCaseMatrixBinding,...options}={}){
 resolveCaseMatrixBinding ??= environmentCaseMatrix(env,options.clock,options.app);
 const evidencePin=env.ZENITH_HUB_D1_MATRIX_EVIDENCE_SHA256, dispatchPin=env.ZENITH_HUB_D1_MATRIX_DISPATCH_SHA256, root=setupRoot(env);
 if(resolveCaseMatrixBinding!==undefined||dispatchPin!==undefined)matrix ||= createConversationController({env,root});
 const caseMatrix=resolveCaseMatrixBinding===undefined?undefined:createNativeCaseMatrixPort({matrix,resolveBinding:resolveCaseMatrixBinding,clock:options.clock});
 const inbox=createInboxController({...options,env,matrix,caseMatrix});
 const sockets=[];
 if(evidencePin!==undefined)sockets.push(createCaseMatrixEvidenceServer({root,reviewSha256:evidencePin,readAuthenticatedEvent:inbox.readCaseEvidence,clock:options.clock}));
 if(dispatchPin!==undefined)sockets.push(createCaseMatrixDispatchOwner({root,reviewSha256:dispatchPin,matrix,clock:options.clock}));
 if(!sockets.length)return inbox;
 const closeSockets=()=>Promise.all(sockets.map(socket=>socket.close()));
 return {...inbox,async start(){
  try{await Promise.all(sockets.map(socket=>socket.start()));return await inbox.start();}
  catch(error){await closeSockets();throw error;}
 },async close(){try{await inbox.close();}finally{await closeSockets();}}};
}
const inboxOwners=process[Symbol.for('zenith.hub.requests.controllers.v2')] ||= new Map();
if(!inboxOwners.has(scope))inboxOwners.set(scope,createInboxRuntime());
export const inboxController=inboxOwners.get(scope);
