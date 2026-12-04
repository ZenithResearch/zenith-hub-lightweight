import assert from 'node:assert/strict';
import test from 'node:test';
import {createNativeCaseMatrixPort} from '../../src/lib/requests/matrix-response-native.mjs';
import {sha256} from '../../src/lib/objects/registry.mjs';
import {stableJSON} from '../../src/lib/objects/bundle.mjs';

const receiver={homeserverId:'urn:fixture:home',roomId:'!case:fixture.invalid',id:'receiver',binding:'account'};
const sourceEvent={homeserverId:receiver.homeserverId,roomId:receiver.roomId,eventId:'$reply'};
const original={homeserver_id:receiver.homeserverId,room_id:receiver.roomId,event_id:sourceEvent.eventId};
const correlationId='case-response-'+'f'.repeat(64),deliveryEventId='$dispatch';
const store={store_id:'11111111-1111-4111-8111-111111111111',dataset_epoch:'22222222-2222-4222-8222-222222222222'};
const activationId='33333333-3333-4333-8333-333333333333',caseId='case-fixture',routeId='route-fixture',subject='matrix-owner';
const bindingRef={sha256:'a'.repeat(64)},planRef={sha256:'b'.repeat(64)},deliveryRef={sha256:'c'.repeat(64)};
const policyRef={sha256:'d'.repeat(64)},directoryRef={sha256:'e'.repeat(64)},caseRef={canonical_id:caseId};
const recipient={iri:'urn:fixture:recipient',type:'zn:Person'},responseSchema={id:'urn:fixture:result',sha256:'1'.repeat(64)};
const command={schema:'service.command.v2',operation:'case.matrix.response.record',request_id:'hub-case-response-'+'0'.repeat(64),
  expected_store:store,resource:{kind:'Case',id:caseId},expected_version:3,
  payload:{request_version:4,policy_ref:policyRef,delivery_ref:deliveryRef,source_event:original}};

function ports() {
  const queries=[],effects=[],observed=[];
  const result={schema:'service.result.v2',request_id:command.request_id,operation:command.operation,
    store:{...store,activation_id:activationId},authority:{mode:'verified_call',subject}};
  let error,change;
  const sdk={async query(value){
    queries.push(value);
    if(error)throw Object.assign(Error('fixture result'),{code:error});
    if(change)change();
    const {request_id,operation}=value;
    const envelope={schema:'service.query-result.v2',request_id,operation,store};
    if(operation==='command.result.get')return {...envelope,data:{result,command_digest:sha256(command.schema+'\0'+stableJSON(command))}};
    assert.equal(operation,'case.matrix.delivery.lookup');
    const {ack_source}=value.payload;
    return {...envelope,data:{case_id:caseId,owner_observation:{...store,activation_id:activationId},ack_source,case_ref:caseRef,
      delivery_ref:deliveryRef,policy_ref:policyRef,request_version:4,release_id:'release-original',node_id:'review',plan_ref:planRef,
      correlation_id:correlationId,recipient,route:{route_id:routeId,homeserver_id:receiver.homeserverId,room_id:receiver.roomId,
        sender_binding_ref:bindingRef,directory_ref:directoryRef,matrix_user_id:'@recipient:fixture.invalid',response_schema:responseSchema,
        starts_at_ms:1,ends_at_ms:999999}}};
  },async execute(value){effects.push(value);return result;}};
  const matrix={async readCaseEvent(...selector){observed.push(selector);return {source:original};}};
  let selection={receiver,reviewId:'review-fixture',expiresAt:5000,caseId,routeId,subject,activationId,expectedStore:store,
    senderBindingRef:bindingRef,sdk,validateResult:async(pin,result)=>result.answer===true&&pin.id===responseSchema.id};
  return {port:createNativeCaseMatrixPort({resolveBinding:()=>selection,matrix,clock:()=>1000}),queries,effects,observed,
    error:value=>error=value,change:fn=>change=fn,select:value=>selection=value,selection:()=>selection,result};
}

test('the owner adapter reads one exact ACK and prepares only current Service selectors',async()=>{
  const t=ports(),selectors={receiver,sourceEvent,deliveryEventId,correlationId};
  const found=await t.port.findDispatch(selectors);
  assert.equal(found.routeSelected,true);
  assert.equal(found.intent.caseId,caseId);assert.deepEqual(found.intent.senderBindingRef,bindingRef);
  assert.deepEqual(t.queries[0].payload,{ack_source:{...original,event_id:deliveryEventId},correlation_id:correlationId});
  assert.deepEqual(t.queries[0].resource,{kind:'Case',id:caseId});
  const binding=await t.port.findBinding({...selectors,ref:bindingRef});
  assert.equal(binding.matrixUserId,'@recipient:fixture.invalid');assert.deepEqual(binding.responseSchema,responseSchema);
  assert.deepEqual(await t.port.prepare({receiver,classification:{...found.intent,sourceEvent}}),
    {caseRef,requestVersion:4,policyRef,deliveryRef,expectedStore:store});
  assert.deepEqual(await t.port.readAuthenticatedEvent({receiver,sourceEvent:original}),{source:original});
  assert.deepEqual(t.observed,[[receiver,original]]);
  assert.equal(await t.port.validateResult({receiver,pin:responseSchema,result:{answer:true}}),true);
  assert.deepEqual(t.effects,[]);
});

test('only the fixed Case operation submits, and unknown recovery cannot become absence',async()=>{
  const t=ports();
  await assert.rejects(t.port.submitOriginal({receiver,command:{...command,operation:'case.plan.approve-and-release'}}),
    {code:'case_matrix_original_changed'});
  assert.deepEqual(t.effects,[]);
  assert.deepEqual(await t.port.submitOriginal({receiver,command}),t.result);
  assert.deepEqual(await t.port.recoverOriginal({receiver,command}),t.result);
  assert.deepEqual(t.queries[0].payload,{command});
  t.error('storage_unavailable');
  await assert.rejects(t.port.recoverOriginal({receiver,command}),{code:'case_matrix_owner_recovery_unavailable'});
  t.error('not_found');
  assert.equal(await t.port.recoverOriginal({receiver,command}),null);
  assert.deepEqual(t.effects,[command]);
});

test('unreviewed receiving stays ordinary, and a binding change fences a late owner response',async()=>{
  const t=ports(),selectors={receiver,sourceEvent,deliveryEventId,correlationId};
  const before=t.selection();t.select(null);
  assert.deepEqual(await t.port.findDispatch(selectors),{routeSelected:false,intent:null});
  assert.deepEqual(t.queries,[]);
  await assert.rejects(t.port.readAuthenticatedEvent({receiver,sourceEvent:original}),{code:'case_matrix_review_unavailable'});
  t.select(before);
  t.change(()=>t.select({...before,reviewId:'review-successor'}));
  await assert.rejects(t.port.findDispatch(selectors),{code:'case_matrix_review_changed'});
  assert.deepEqual(t.effects,[]);
});
