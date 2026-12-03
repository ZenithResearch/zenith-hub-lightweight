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
import {setupRoot} from '../application/owner.mjs';

/** The process owner can attach a reviewed resolver. Ordinary receiving needs none. */
export function createInboxRuntime({env=process.env,matrix,resolveCaseMatrixBinding,...options}={}){
 if(resolveCaseMatrixBinding===undefined)return createInboxController({...options,env,matrix});
 matrix ||= createConversationController({env,root:setupRoot(env)});
 const caseMatrix=createNativeCaseMatrixPort({matrix,resolveBinding:resolveCaseMatrixBinding,clock:options.clock});
 return createInboxController({...options,env,matrix,caseMatrix});
}
const inboxOwners=process[Symbol.for('zenith.hub.requests.controllers.v2')] ||= new Map();
if(!inboxOwners.has(scope))inboxOwners.set(scope,createInboxRuntime());
export const inboxController=inboxOwners.get(scope);
