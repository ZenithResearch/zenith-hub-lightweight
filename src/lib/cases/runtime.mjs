/** One read-only composition per activated Hub root/server instance. */
import process from 'node:process';
import {applicationForEnv} from '../application/owner.mjs';
import {CaseSourceRepository} from './source-repository.mjs';
import {createCaseReader} from './reader.mjs';
import {createLocalCaseAccess} from './local-access.mjs';
import {createCasesController} from './controller.mjs';
import {serviceReadQuery,validateServiceReadResult} from './service-protocol.mjs';
import {createCaseExecutionOverlayReader} from './execution-overlay.mjs';
const owners=process[Symbol.for('zenith.hub.cases.readers.v1')] ||= new Map();
export async function casesControllerForEnv(env=process.env){
 const app=await applicationForEnv(env),key=JSON.stringify([app.root,app.repository.settingsId,env.ZENITH_HUB_SERVER_INSTANCE,env.ZENITH_OPERATOR_ORIGIN]);
 if(!owners.has(key)){
  const access=createLocalCaseAccess({root:app.root,env}),sourceRepository=new CaseSourceRepository(app);
  const reader=createCaseReader({sourceRepository,...access,validateResult(value,{source,action}){
   validateServiceReadResult(value,serviceReadQuery(source,action,value.request_id));return true;
  }});
  owners.set(key,createCasesController({reader,graphs:createCaseExecutionOverlayReader({read:action=>reader.read(action)}),env}));
 }
 return owners.get(key);
}
