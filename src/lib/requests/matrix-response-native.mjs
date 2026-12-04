/** Fixed Matrix response operations for a server-owner supplied review and Service SDK. */
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {stableJSON} from '../objects/bundle.mjs';
import {sha256} from '../objects/registry.mjs';
import {ownerStoreTuple} from '../cases/owner-protocol.mjs';

const lookupOperation = 'case.matrix.delivery.lookup';
const responseOperation = 'case.matrix.response.record';
const recoveryOperation = 'command.result.get';
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const id = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const correlation = value => typeof value === 'string' && /^case-response-[a-f0-9]{64}$/.test(value);
const fail = code => {throw Object.assign(Error(code),{code,status:409});};

function query(selection,operation,payload) {
  return {schema:'service.query.v2',request_id:'matrix-owner-'+randomUUID(),operation,
    resource:{kind:'Case',id:selection.caseId},expected_store:structuredClone(selection.expectedStore),payload};
}

function matchesRoom(receiver,source) {
  return source && source.homeserverId===receiver.homeserverId && source.roomId===receiver.roomId;
}

function compare(selection,scope) {
  return selection.caseId===scope.caseId && selection.routeId===scope.routeId
    && equal(selection.senderBindingRef,scope.senderBindingRef);
}

export function createNativeCaseMatrixPort({resolveBinding,matrix,clock=Date.now}) {
  if(typeof resolveBinding!=='function'||typeof matrix?.readCaseEvent!=='function') throw new TypeError('Reviewed Matrix and Service owner ports required');

  async function resolve(receiver,{optional=false}={}) {
    const selection=await resolveBinding(structuredClone(receiver));
    if(selection==null&&optional)return null;
    if(!selection||!equal(selection.receiver,receiver)||!id(selection.reviewId)||!id(selection.caseId)||!id(selection.routeId)
      ||!id(selection.subject)||!Number.isSafeInteger(selection.expiresAt)||selection.expiresAt<=clock()
      ||!uuid(selection.activationId)||!digest(selection.senderBindingRef?.sha256)
      ||typeof selection.sdk?.query!=='function'||typeof selection.sdk?.execute!=='function'
      ||typeof selection.validateResult!=='function')fail('case_matrix_review_unavailable');
    ownerStoreTuple(selection.expectedStore);
    return selection;
  }

  async function assertCurrent(receiver,selection) {
    const latest=await resolve(receiver);
    const keys=['reviewId','caseId','routeId','subject','expiresAt','activationId','expectedStore','senderBindingRef','pendingIntent'];
    if(!keys.every(key=>equal(latest[key],selection[key])))fail('case_matrix_review_changed');
  }

  async function lookup(receiver,selection,{sourceEvent,deliveryEventId,correlationId}) {
    if(!matchesRoom(receiver,sourceEvent)||typeof deliveryEventId!=='string'||!deliveryEventId.startsWith('$')) return null;
    if(correlationId!==null&&!correlation(correlationId))fail('case_matrix_source_changed');
    const ackSource={homeserver_id:sourceEvent.homeserverId,room_id:sourceEvent.roomId,event_id:deliveryEventId};
    const request=query(selection,lookupOperation,{ack_source:ackSource,correlation_id:correlationId});
    let result;
    try {result=await selection.sdk.query(request);}
    catch(error) {
      await assertCurrent(receiver,selection);
      if(error.code==='not_found')return null;
      fail('case_matrix_owner_lookup_unavailable');
    }
    await assertCurrent(receiver,selection);
    const data=result?.data,store=data?.owner_observation,route=data?.route;
    if(result?.schema!=='service.query-result.v2'||result.request_id!==request.request_id||result.operation!==lookupOperation
      ||!equal(result.store,selection.expectedStore)||!equal(store,{...selection.expectedStore,activation_id:selection.activationId})
      ||data.case_id!==selection.caseId||!equal(data.ack_source,ackSource)||!correlation(data.correlation_id)
      ||correlationId!==null&&data.correlation_id!==correlationId
      ||route?.route_id!==selection.routeId||route.homeserver_id!==receiver.homeserverId||route.room_id!==receiver.roomId
      ||!equal(route.sender_binding_ref,selection.senderBindingRef)) fail('case_matrix_owner_lookup_mismatch');
    return data;
  }

  function intent(data) {
    const route=data.route;
    return {homeserverId:route.homeserver_id,roomId:route.room_id,deliveryEventId:data.ack_source.event_id,
      correlationId:data.correlation_id,caseId:data.case_id,releaseId:data.release_id,planRef:data.plan_ref,nodeId:data.node_id,
      routeId:route.route_id,senderBindingRef:route.sender_binding_ref,directoryRef:route.directory_ref,
      responseSchema:route.response_schema,entity:data.recipient};
  }

  function checkCommand(selection,receiver,command) {
    const source=command?.payload?.source_event;
    if(command?.schema!=='service.command.v2'||command.operation!==responseOperation||!/^hub-case-response-[a-f0-9]{64}$/.test(command.request_id)
      ||!equal(command.resource,{kind:'Case',id:selection.caseId})||!equal(command.expected_store,selection.expectedStore)
      ||source?.homeserver_id!==receiver.homeserverId||source?.room_id!==receiver.roomId)fail('case_matrix_original_changed');
  }

  function checkResult(selection,command,result) {
    if(result?.schema!=='service.result.v2'||result.operation!==responseOperation||result.request_id!==command.request_id
      ||!equal(result.store,{...selection.expectedStore,activation_id:selection.activationId})
      ||result.authority?.subject!==selection.subject||result.authority.mode!=='verified_call')fail('case_matrix_owner_result_mismatch');
    return result;
  }

  return {
    async findDispatch({receiver,...selectors}) {
      const selection=await resolve(receiver,{optional:true});
      if(!selection||!matchesRoom(receiver,selectors.sourceEvent))return {routeSelected:false,intent:null};
      const data=await lookup(receiver,selection,selectors);
      if(data)return {routeSelected:true,intent:intent(data)};
      const pending=selection.pendingIntent;
      if(pending&&pending.deliveryEventId===null&&compare(selection,pending)&&matchesRoom(receiver,pending)
        &&correlation(selectors.correlationId)&&selectors.correlationId===pending.correlationId) {
        return {routeSelected:true,intent:structuredClone(pending)};
      }
      return {routeSelected:true,intent:null};
    },
    async findBinding({receiver,ref,...selectors}) {
      const selection=await resolve(receiver);
      if(!equal(ref,selection.senderBindingRef))return null;
      const data=await lookup(receiver,selection,selectors);
      if(!data)return null;
      const route=data.route;
      return {ref,entity:data.recipient,routeId:route.route_id,directoryRef:route.directory_ref,responseSchema:route.response_schema,
        homeserverId:route.homeserver_id,roomId:route.room_id,matrixUserId:route.matrix_user_id,
        startsAt:route.starts_at_ms,endsAt:route.ends_at_ms};
    },
    async validateResult({receiver,pin,result}) {
      const selection=await resolve(receiver), valid=await selection.validateResult(structuredClone(pin),structuredClone(result));
      await assertCurrent(receiver,selection);
      return valid===true;
    },
    async readAuthenticatedEvent({receiver,sourceEvent}) {
      const selection=await resolve(receiver), value=await matrix.readCaseEvent(receiver,sourceEvent);
      await assertCurrent(receiver,selection);
      return value;
    },
    async prepare({receiver,classification}) {
      const selection=await resolve(receiver), data=await lookup(receiver,selection,classification);
      if(!data||!compare(selection,classification)||classification.releaseId!==data.release_id||classification.nodeId!==data.node_id
        ||!equal(classification.planRef,data.plan_ref))fail('case_matrix_owner_lookup_mismatch');
      return {caseRef:data.case_ref,requestVersion:data.request_version,policyRef:data.policy_ref,deliveryRef:data.delivery_ref,
        expectedStore:selection.expectedStore};
    },
    async submitOriginal({receiver,command}) {
      const selection=await resolve(receiver);
      checkCommand(selection,receiver,command);
      const result=await selection.sdk.execute(structuredClone(command));
      await assertCurrent(receiver,selection);
      return checkResult(selection,command,result);
    },
    async recoverOriginal({receiver,command}) {
      const selection=await resolve(receiver);
      checkCommand(selection,receiver,command);
      const request=query(selection,recoveryOperation,{command:structuredClone(command)});
      let result;
      try {result=await selection.sdk.query(request);}
      catch(error) {
        await assertCurrent(receiver,selection);
        if(error.code==='not_found')return null;
        fail('case_matrix_owner_recovery_unavailable');
      }
      await assertCurrent(receiver,selection);
      if(result?.schema!=='service.query-result.v2'||result.operation!==recoveryOperation||result.request_id!==request.request_id
        ||!equal(result.store,selection.expectedStore)||result.data?.command_digest!==sha256(command.schema+'\0'+stableJSON(command))) {
        fail('case_matrix_owner_recovery_mismatch');
      }
      return checkResult(selection,command,result.data.result);
    },
  };
}
