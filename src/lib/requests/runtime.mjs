import process from 'node:process';
import {createRequestsController} from './controller.mjs';
// The native process object is shared by Next's route and instrumentation realms.
const owners=process[Symbol.for('zenith.hub.requests.controllers.v1')] ||= new Map();
const scope=JSON.stringify([process.env.ZENITH_HUB_SETUP_DIR,process.env.ZENITH_HUB_SERVER_INSTANCE,process.env.ZENITH_OPERATOR_ORIGIN]);
if(!owners.has(scope))owners.set(scope,createRequestsController());
export const requestsController=owners.get(scope);

import {createInboxController} from './inbox-controller.mjs';
const inboxOwners=process[Symbol.for('zenith.hub.requests.controllers.v2')] ||= new Map();
if(!inboxOwners.has(scope))inboxOwners.set(scope,createInboxController());
export const inboxController=inboxOwners.get(scope);
