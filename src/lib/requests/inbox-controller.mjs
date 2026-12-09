import {createCaseActions,casePublicRow} from './case-actions.mjs';
import {instanceLabel} from '../setup/display-label.mjs';
/** Reviewed room-backed inboxes. Semantic objects, receiver authority and Matrix effects have separate owners. */
import {readFile} from 'node:fs/promises';
import {randomUUID,randomBytes} from 'node:crypto';
import {applicationForEnv,setupRoot} from '../application/owner.mjs';
import {decodeSetup} from '../application/model.mjs';
import {operatorCsrf} from '../operator-session.mjs';
import {createConversationController} from '../matrix/conversations.mjs';
import {createMatrixController} from '../setup/matrix-controller.mjs';
import {serviceEndpoint} from '../setup/connections.mjs';
import {check} from '../setup/catalog.mjs';
import {closed,reject,sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {createServiceReceiver} from './service.mjs';
import {RequestsStore} from './store.mjs';
import {InboxRepository,inboxRequestId} from './inbox-repository.mjs';
import {inboxViewKey} from './documents.mjs';
import {INBOX_MANIFEST_SHA256} from './inbox-pin.mjs';
import {sourceIdentity} from './contracts.mjs';
import {rejectIntakeEvent} from './rejections.mjs';
import {deferEncryptedEvent,finishDeferred,encryptedEnvelopeText} from './encrypted-pending.mjs';
import {matrixIntent} from './controller.mjs';
import {roomKey,receiverKey,operationKey,healthKey} from './operations.mjs';
import {withIntakeLock} from './operation-lock.mjs';
import {backupLegacyIntake} from './migration-backup.mjs';
import {caseMatrixReceiverIdentity,createCaseMatrixResponseRouter} from './matrix-response-routing.mjs';
import {caseMatrixSourceClaim} from './matrix-response-ledger.mjs';
const at=clock=>new Date(clock()).toISOString();
const doc=(read,key)=>read.state.documents.find(d=>d.key===key);
const val=(read,key)=>doc(read,key)?.value;
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const all=(read,prefix)=>read.state.documents.filter(d=>d.key.startsWith(prefix)).map(d=>d.value);
const inventoryDigest=read=>sha256(stableJSON(all(read,'requests:record:').sort((a,b)=>a.id.localeCompare(b.id))));
const validName=v=>typeof v==='string'&&v.trim().length>0&&v.length<=120&&v.isWellFormed()&&!/[\u0000-\u001f]/.test(v);
const canonicalRoom=v=>typeof v==='string'&&/^![^\s:]+:.+$/.test(v);
const operatorFor=config=>Object.fromEntries(['instanceId','binding','accountKey','userId','deviceId'].map(key=>[key,config[key]]));
const sameOperator=(config,operator)=>!!operator&&same(operatorFor(config),operator);
export function createInboxController({env=process.env,app:providedApp,matrix,provisioner,service,caseMatrix,clock=Date.now,backup=backupLegacyIntake}={}){
 const root=setupRoot(env),origin=env.ZENITH_OPERATOR_ORIGIN||'http://127.0.0.1:4208',csrf=operatorCsrf('requests',env);
 matrix ||= createConversationController({env,root});provisioner ||= createMatrixController({env,root});service ||= createServiceReceiver({root,env});
 const caseResponses=caseMatrix&&createCaseMatrixResponseRouter(caseMatrix);
 let appPromise,queue=Promise.resolve(),timer,starting,mutationLease;
 const workers=new Map(),retryOffsets=new Map();
 // Bind reviews to the loaded controller and its on-disk serving/authority contracts.
 const driverDigest=async()=>sha256(stableJSON({controller:createInboxController.toString(),manifest:INBOX_MANIFEST_SHA256,
  files:await Promise.all(['src/lib/requests/inbox-controller.mjs','src/lib/setup/matrix-controller.mjs','src/lib/setup/matrix-client.mjs','src/lib/matrix/conversations.mjs','src/lib/setup/network.mjs','src/lib/requests/controller.mjs','src/lib/requests/migration-backup.mjs','src/lib/requests/contracts.mjs','src/lib/requests/service.mjs','src/lib/requests/inbox-repository.mjs','src/lib/requests/documents.mjs','src/lib/requests/operations.mjs','src/lib/requests/rejections.mjs','src/lib/requests/encrypted-pending.mjs','src/lib/requests/operation-lock.mjs','profiles/request-intake/bridge.py','profiles/request-intake/receiver-lock.py','profiles/request-intake/software.py','profiles/request-intake/owner_binding.py','src/lib/requests/owner-binding.mjs','profiles/request-intake/inboxes.manifest.json','src/lib/requests/case-actions.mjs','src/lib/requests/case-conversion.mjs',
   'src/lib/requests/matrix-response-routing.mjs','src/lib/requests/matrix-response-classification.mjs','src/lib/requests/matrix-response-ledger.mjs','src/lib/requests/matrix-response-native.mjs','src/lib/requests/matrix-response-owner-access.mjs','src/lib/requests/matrix-evidence-socket.mjs','profiles/request-intake/case_matrix_service.py','src/lib/requests/runtime.mjs','src/lib/matrix/case-matrix-evidence.mjs','src/lib/matrix/engine.mjs','src/lib/matrix/sdk-engine.mjs','src/lib/matrix/worker.mjs'].map(async file=>[file,sha256(await readFile(file))]))}));

 const mutating=new Set(['review-case','review-case-retry','apply-case-review','cancel-case-review','review-room','review-enable','apply-review','cancel-review','pause','pause-legacy','review-migration']);
 const leaseCheck=()=>{if(mutationLease?.aborted)reject('intake_lock_lost',409);};
 async function locked(operation,fn){
  if(!mutating.has(operation))return fn();
  return withIntakeLock({root,env},async signal=>{mutationLease=signal;try{leaseCheck();return await fn();}finally{mutationLease=null;}});
 }
 const retire=(read,c,id)=>{if(currentReview(read)?.id===id)c.document('requests:inbox-review','application',{retired:true});};
 const noEffectCodes=new Set(['matrix_permission_denied','matrix_session_expired','matrix_account_changed','matrix_review_changed','matrix_review_expired','matrix_review_implementation_changed','matrix_sign_in_required','matrix_connection_disabled']);

 const app=async()=>providedApp||await(appPromise||=applicationForEnv(env));
 const repository=async()=>new InboxRepository(await app());
 const serial=fn=>{const p=queue.then(fn);queue=p.catch(()=>{});return p;};
 function admit(r,write=false){
  const u=new URL(origin);
  check(r,env.ZENITH_LOCAL_OPERATOR==='1'&&env.ZENITH_GUIDED_SETUP==='1'&&u.protocol==='http:'&&u.hostname==='127.0.0.1'&&new URL(r.url).origin===origin&&r.headers.get('host')===u.host&&(!r.headers.get('origin')||r.headers.get('origin')===origin)&&(!r.headers.get('sec-fetch-site')||['same-origin','none'].includes(r.headers.get('sec-fetch-site'))),'intake_wrong_origin',403);
  if(write)check(r,r.headers.get('origin')===origin&&r.headers.get('content-type')==='application/json'&&r.headers.get('x-zenith-csrf')===csrf,'intake_wrong_origin',403);
 }
 const matrixRequest=()=>({url:origin+'/api/setup/matrix',headers:new Headers({host:new URL(origin).host,origin,'content-type':'application/json','x-zenith-csrf':operatorCsrf('matrix',env)})});
 const matrixPost=body=>provisioner.post(matrixRequest(),{schema:'zenith.hub-matrix-action.v1',...body});
 async function inspect(instanceId,roomId,{rooms=false}={}){const r=await matrix.inspectIntake(instanceId,roomId,{identityOnly:!roomId&&!rooms});check(r,typeof r.endpoint==='string'&&r.binding&&r.userId&&r.deviceId,'intake_account_unverified',409);return r;}
 const currentReview=read=>val(read,'requests:inbox-review');
 function publicReview(p){
  if(!p||p.retired||p.expiresAt<=clock())return null;
  const {id,kind,title,roomName,endpoint,userId,deviceId,mode,inboxId,expiresAt,permissions,excluded,authority,applyLabel,software}=p;
  return {id,kind,title,roomName,endpoint,userId,deviceId,...(mode?{mode}:{}),...(inboxId?{inboxId}:{}),expiresAt,permissions,excluded,authority,applyLabel,...(software?{software}:{})};
 }
 async function snapshot(result){
  const a=await app(),read=await a.repository.applicationState(),setup=decodeSetup(read),legacy=val(read,'requests:receiver'),migration=val(read,'requests:legacy-migration');
  const accounts=setup.instances.filter(i=>i.componentId==='matrix'&&i.enabled!==false&&i.matrix?.account?.userId&&serviceEndpoint(i)).map(i=>({instanceId:i.instanceId,userId:i.matrix.account.userId,deviceId:i.matrix.account.deviceId,label:instanceLabel(i,{label:'Matrix homeserver'}),endpoint:serviceEndpoint(i),canReceiveEncrypted:!i.matrix.account.externalSession}));
  const encryptedWaiting=all(read,'requests:encrypted:').filter(row=>row.state==='waiting');
  const inboxes=all(read,'requests:room:').map(room=>{
   const id=room.inboxRef.objectId,receiver=val(read,receiverKey(id)),health=val(read,healthKey(id)),view=val(read,inboxViewKey(id)),complete=receiver&&all(read,'requests:operation:').some(o=>o.kind==='enable'&&o.state==='complete'&&o.inboxId===id&&o.activationId===receiver.activationId);
   return {id,label:view?.label||room.roomName,roomId:room.roomId,roomName:room.roomName,serverLabel:new URL(room.endpoint).host,instanceId:receiver?.instanceId||room.instanceId,userId:receiver?.userId||'',deviceId:receiver?.deviceId||'',enabled:!!receiver?.enabled,encryptedPendingCount:encryptedWaiting.filter(row=>row.inboxRef.objectId===id).length,state:receiver?.enabled?(complete?(health?.state||'receiving'):'attention'):'paused',error:receiver?.enabled&&!complete?'intake_enable_incomplete':health?.error||null,hasPending:all(read,'requests:source:').some(c=>c.inboxRef.objectId===id&&c.state==='pending')};
  });
  const claims=new Map(all(read,'requests:source:').map(c=>[c.recordId,c])),records=all(read,'requests:record:').map(record=>{const c=claims.get(record.id),inbox=inboxes.find(i=>i.id===c?.inboxRef.objectId);return {...casePublicRow(read,record),inboxId:inbox?.id||'',inboxLabel:inbox?.label||'Previous intake'};}).sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt));
  return {schema:'zenith.hub-inboxes.v2',csrf,accounts,inboxes,records:records.slice(0,500),encryptedPending:encryptedWaiting.sort((a,b)=>b.observedAt.localeCompare(a.observedAt)).slice(0,100).map(row=>({inboxId:row.inboxRef.objectId,roomId:row.source.roomId,eventId:row.source.eventId,observedAt:row.observedAt,deviceId:row.operator.deviceId,waitingForOriginalOperator:!sameOperator(val(read,receiverKey(row.inboxRef.objectId))||{},row.operator)})),rejections:all(read,'requests:rejection:').sort((a,b)=>b.observedAt.localeCompare(a.observedAt)).slice(0,100).map(r=>({inboxId:r.inboxRef.objectId,roomId:r.source.roomId,eventId:r.source.eventId,reason:r.reason,observedAt:r.observedAt})),review:publicReview(currentReview(read)),caseReview:publicReview(val(read,'requests:case-review')),legacy:legacy?{required:!migration||!inboxes.some(i=>i.id===migration.inboxRef.objectId),enabled:legacy.enabled,roomName:legacy.roomName,recordCount:all(read,'requests:record:').filter(r=>r.id.split('-')[1]===legacy.id).length}:null,
   operations:all(read,'requests:operation:').slice(-40).map(({id,kind,state,error,roomId,inboxId,instanceId,label})=>({id,kind,state:all(read,'requests:operation:').some(o=>o.state==='complete'&&o.recoveryOperationId===id)?'recovered':state==='applying'?'unknown':state,...(error?{error}:{}),...(roomId?{roomId}:{}),...(all(read,'requests:operation:').find(o=>o.state==='complete'&&o.recoveryOperationId===id)?{recoveredBy:all(read,'requests:operation:').find(o=>o.state==='complete'&&o.recoveryOperationId===id).id}:{}),inboxId,instanceId,label})),hasMore:records.length>500,...(result?{result}:{})};
 }
 async function saveReview(plan){
  plan={...plan,implementationDigest:await driverDigest()};
  const isCase=plan.kind==='case',repo=await repository();await repo.update((read,c)=>{leaseCheck();c.document(isCase?'requests:case-review':'requests:inbox-review','application',plan);});return isCase?{caseReview:publicReview(plan)}:{review:publicReview(plan)};
 }
 const cases=createCaseActions({repository,service,clock,saveReview,leaseCheck});
 const reviewBase=(kind,room)=>({id:randomUUID(),kind,roomName:room.name,endpoint:room.endpoint,userId:room.userId,deviceId:room.deviceId,expiresAt:clock()+300000,authority:'Owner-approved Hub receiver. Matrix sender identity is source attribution, not Service authority.'});
 async function reserve(plan,extra={}){
  leaseCheck();
  const repo=await repository();
  return repo.update((read,c)=>{
   leaseCheck();
   const old=val(read,operationKey(plan.id));if(old)return {old};
   check(read,currentReview(read)?.id===plan.id&&plan.expiresAt>clock(),'intake_review_expired',409);
   if(plan.kind==='room'){
    check(read,!val(read,'requests:receiver')||val(read,'requests:legacy-migration'),'intake_migration_required',409);
    const operations=all(read,'requests:operation:'),resolved=new Set(operations.filter(o=>o.state==='complete'&&o.recoveryOperationId).map(o=>o.recoveryOperationId));
    const uncertain=operations.find(o=>o.kind==='room'&&o.instanceId===plan.instanceId&&['applying','unknown'].includes(o.state)&&o.id!==plan.recoveryOperationId&&!resolved.has(o.id));
    check(uncertain,!uncertain,'intake_room_creation_uncertain',409);
    if(plan.roomId)check(read,!all(read,'requests:room:').some(r=>r.roomId===plan.roomId),'request_room_already_bound',409);
   }else if(plan.kind==='enable'){
    check(read,doc(read,roomKey(plan.inboxId))?.revision===plan.roomRevision&&(doc(read,receiverKey(plan.inboxId))?.revision||0)===plan.receiverRevision,'intake_review_changed',409);
    check(read,!val(read,receiverKey(plan.inboxId))?.enabled,'intake_already_enabled',409);
   }
   const operation={schema:'zenith.hub-inbox-operation.v2',id:plan.id,kind:plan.kind,state:'applying',inboxId:plan.inboxId,instanceId:plan.instanceId,label:plan.roomName,reviewId:plan.id,createdAt:at(clock),...extra};
   c.document(operationKey(plan.id),'application',operation);return {operation};
  });
 }
 async function patchOperation(id,patch){const repo=await repository();return repo.update((read,c)=>{leaseCheck();const o=val(read,operationKey(id));check(o,!!o,'intake_operation_missing',409);c.document(operationKey(id),'application',{...o,...patch});});}
 async function finishRoom(plan,roomId){
  leaseCheck();
  const room=await inspect(plan.instanceId,roomId);check(room,room.binding===plan.binding&&(!plan.encrypted||room.encrypted),'intake_room_evidence_changed',409);
  const repo=await repository(),view=await repo.create({id:plan.inboxId,label:plan.roomName,guard:leaseCheck});
  await repo.update((read,c)=>{
   leaseCheck();
   const prior=val(read,roomKey(plan.inboxId));
   if(prior)check(prior,prior.roomId===roomId&&prior.homeserverId===plan.homeserverId,'intake_room_binding_changed',409);
   else c.document(roomKey(plan.inboxId),'application',{schema:'zenith.hub-inbox-room.v2',inboxRef:view.inboxRef,homeserverId:plan.homeserverId,roomId,roomName:room.name,encrypted:room.encrypted,endpoint:room.endpoint,instanceId:plan.instanceId,provisionOperationId:plan.id});
   const op=val(read,operationKey(plan.id));c.document(operationKey(plan.id),'application',{...op,state:'complete',roomId});
   retire(read,c,plan.id);
  });
  return snapshot({inboxId:plan.inboxId,kind:'room'});
 }
 async function applyRoom(plan){
  const {old}=await reserve(plan,plan.matrixPlan?{matrixPlanId:plan.matrixPlan.id,matrixBinding:plan.matrixPlan.binding,matrixArgs:plan.matrixPlan.args}:plan.recoveryOperationId?{recoveryOperationId:plan.recoveryOperationId}:{});
  if(old?.state==='complete')return snapshot({inboxId:old.inboxId,kind:'room'});
  if(plan.mode==='reuse')return finishRoom(plan,plan.roomId);
  let outcome;
  if(old){
   // A retry may reconcile an exact completed journal entry; it never repeats createRoom.
   const state=await provisioner.get(matrixRequest()),i=state.instances.find(i=>i.instanceId===plan.instanceId),o=i?.operations?.find(o=>o.id===plan.matrixPlan.id);
   check(o,o?.state==='complete'&&o.binding===plan.matrixPlan.binding&&same(o.args,plan.matrixPlan.args)&&canonicalRoom(o.result?.roomId),'intake_room_creation_uncertain',409);outcome=o;
  }else{
   try{leaseCheck();const response=await matrixPost({operation:'apply',planId:plan.matrixPlan.id});outcome=response.result;}
   catch(e){await patchOperation(plan.id,{state:noEffectCodes.has(e.code)?'failed':'unknown',error:e.code||'intake_room_creation_uncertain'});throw e;}
  }
  if(outcome?.state!=='complete'||!canonicalRoom(outcome.result?.roomId)){
   const noEffect=outcome?.state==='failed'&&noEffectCodes.has(outcome.error)&&!outcome.completed?.length&&!outcome.result?.roomId;
   await patchOperation(plan.id,{state:noEffect?'failed':'unknown',error:outcome?.error||'intake_room_creation_uncertain',...(canonicalRoom(outcome?.result?.roomId)?{roomId:outcome.result.roomId}:{})});
   reject(noEffect?outcome.error:'intake_room_creation_uncertain',409);
  }
  await patchOperation(plan.id,{roomId:outcome.result.roomId});
  return finishRoom(plan,outcome.result.roomId);
 }
 async function applyEnable(plan){
  const {old}=await reserve(plan,{activationId:plan.activationId});
  if(old?.state==='complete')return snapshot({inboxId:plan.inboxId,kind:'enable'});
  check(old,!old,'intake_enable_incomplete',409);
  let receiver,committedReceiver=false;
  try{
   const room=await inspect(plan.instanceId,plan.roomId);check(room,room.binding===plan.binding&&room.encrypted===plan.encrypted&&(!room.encrypted||room.canReceiveEncrypted!==false),'intake_account_changed',409);
   leaseCheck();const software=await service.install(plan.software),admission=await service.admission(plan.receiverId,{legacy:plan.legacyPolicy,software});
   if(plan.admission)check(admission,same(admission,plan.admission),'intake_admission_changed',409);
   const fresh=await inspect(plan.instanceId,plan.roomId);check(fresh,fresh.binding===plan.binding&&fresh.encrypted===plan.encrypted,'intake_account_changed',409);
   const baseline=plan.resumeCursor?{cursor:plan.resumeCursor}:await matrix.intakePage(plan,null);
   receiver={schema:'zenith.hub-inbox-receiver.v2',policyVersion:2,id:plan.receiverId,inboxId:plan.inboxId,homeserverId:plan.homeserverId,roomId:plan.roomId,roomName:plan.roomName,instanceId:plan.instanceId,binding:plan.binding,accountKey:plan.accountKey,userId:plan.userId,deviceId:plan.deviceId,includeOwnMessages:plan.includeOwnMessages,software,cursor:baseline.cursor,enabled:true,activationId:plan.activationId,admission,enabledAt:at(clock)};
   const repo=await repository();await repo.update((read,c)=>{
    leaseCheck();check(read,doc(read,roomKey(plan.inboxId))?.revision===plan.roomRevision&&(doc(read,receiverKey(plan.inboxId))?.revision||0)===plan.receiverRevision,'intake_review_changed',409);
    const roomBinding=val(read,roomKey(plan.inboxId));c.document(roomKey(plan.inboxId),'application',{...roomBinding,encrypted:plan.encrypted,roomName:plan.roomName});
    c.document(receiverKey(plan.inboxId),'application',receiver);
   });
   committedReceiver=true;
   // Only a completed activation can resume at startup. A crash here remains blocked.
   leaseCheck();await service.policy(receiver);leaseCheck();
   await repo.update((read,c)=>{leaseCheck();const current=val(read,receiverKey(plan.inboxId));check(current,same(current,receiver),'intake_configuration_changed',409);c.document(operationKey(plan.id),'application',{...val(read,operationKey(plan.id)),state:'complete'});retire(read,c,plan.id);});
  }catch(e){
   if(committedReceiver&&!mutationLease?.aborted){const repo=await repository();await repo.update(async(read,c)=>{const current=val(read,receiverKey(plan.inboxId));if(current?.activationId!==receiver.activationId)return;leaseCheck();await service.policy({...current,enabled:false});c.document(receiverKey(plan.inboxId),'application',{...current,enabled:false});}).catch(()=>{});}
   await patchOperation(plan.id,{state:'failed',error:e.code||'intake_enable_failed'});throw e;
  }
  await start();return snapshot({inboxId:plan.inboxId,kind:'enable',...(plan.software.ownerBindingPlan?{caseReadAccess:{state:'separate-permission-required',namespaceId:receiver.id}}:{})});
 }
 async function currentReceiver(id,activation){
  const repo=await repository(),read=await repo.read(),r=val(read,receiverKey(id));
  check(r,r?.enabled&&(!activation||r.activationId===activation)&&all(read,'requests:operation:').some(o=>o.kind==='enable'&&o.state==='complete'&&o.inboxId===id&&o.activationId===r.activationId),'intake_configuration_changed',409);
  return r;
 }
 async function readCaseEvidence(receiver,source){
  async function admitted(){
   const current=await currentReceiver(receiver.inboxId,receiver.activationId);
   check(current,same(caseMatrixReceiverIdentity(current),receiver),'case_matrix_evidence_forbidden',403);
   await service.verifyPolicy(current);
   return current;
  }
  const current=await admitted(),event=await matrix.readCaseEvent(current,source);
  await admitted();
  return event;
 }
 async function receive(repo,config,claim){
  if(claim.state==='received')return;
  const current=await currentReceiver(config.inboxId,config.activationId);
  check(current,same(current.admission,claim.admission),'intake_admission_changed',409);
  const live=await inspect(current.instanceId,current.roomId);
  check(live,live.binding===current.binding&&live.accountKey===current.accountKey&&live.userId===current.userId&&live.deviceId===current.deviceId,'intake_account_changed',409);
  const response=await service.call(current,JSON.parse(claim.commandJson));
  await repo.publish('requests:source:'+claim.sourceSha256,response.result);
 }
 function receiverGuard(config){return read=>{const current=val(read,receiverKey(config.inboxId));check(current,current?.enabled&&current.activationId===config.activationId&&sameOperator(current,operatorFor(config)),'intake_configuration_changed',409);};}
 async function processEvent(repo,config,event,{encryptedOrigin=false}={}){
  // Decrypted clear types have no homeserver redaction authority. Only text
  // message content is interpreted as intake or replacement metadata.
  if(encryptedOrigin&&event.type!=='m.room.message')return {outcome:'ignored'};
  const redaction=!encryptedOrigin&&event.type==='m.room.redaction';
  const target=redaction?(event.redacts||event.content?.redacts):event.type==='m.room.message'&&event.content?.['m.relates_to']?.rel_type==='m.replace'?event.content['m.relates_to'].event_id:null;
  if(target){
   await repo.update((read,c)=>{for(const claim of all(read,'requests:source:').filter(c=>c.inboxRef.objectId===config.inboxId&&c.source.eventId===target)){const row=val(read,'requests:record:'+claim.recordId);if(redaction||row.source.sender===event.sender)c.document('requests:record:'+row.id,'application',{...row,sourceChanged:true});}});
   if(redaction&&typeof target==='string'&&target.startsWith('$')){
    let identity;try{identity=await sourceIdentity({homeserverId:config.homeserverId,roomId:config.roomId,eventId:target});}catch{}
    if(identity){
     const latest=await repo.read(),waiting=val(latest,'requests:encrypted:'+identity.sha256);
     // Withdrawal before admission is final even while keys are unavailable.
     // Existing Service claims keep their original intent and sourceChanged flag.
     if(waiting?.state==='waiting'&&!val(latest,identity.key))await finishDeferred(repo,identity.key,{outcome:'ignored',guard:receiverGuard(config)});
    }
   }
   return {outcome:'ignored'};
  }
  // A newly bound device may decrypt the same historical event while the
  // retained queue still belongs to the original device. Observation must not
  // reinterpret that original envelope or an already-final ignored decision.
  let encryptedIdentity;
  try{encryptedIdentity=await sourceIdentity({homeserverId:config.homeserverId,roomId:config.roomId,eventId:event.event_id});}catch{}
  if(encryptedIdentity){
   const latest=await repo.read(),retained=val(latest,'requests:encrypted:'+encryptedIdentity.sha256);
   if(caseMatrixSourceClaim(latest,encryptedIdentity.sha256))return {outcome:'ignored'};
   if(retained&&(!sameOperator(config,retained.operator)||retained.state==='handled'&&retained.outcome!=='request'))return {outcome:'ignored'};
  }
  if(caseResponses&&await caseResponses.route(repo,config,event,{guard:receiverGuard(config),clock}))return {outcome:'ignored'};
  let candidate;
  try{candidate=matrixIntent(config,event);}
  catch(e){
   if(!['intake_message_too_large','intake_invalid_event_content'].includes(e.code))throw e;
   await rejectIntakeEvent(repo,{inboxId:config.inboxId,source:{homeserverId:config.homeserverId,roomId:config.roomId,eventId:event.event_id},reason:e.code,body:event.content.body,sender:event.sender,guard:receiverGuard(config)});
   return {outcome:'rejected'};
  }
  if(!candidate)return {outcome:'ignored'};
  const source={homeserverId:config.homeserverId,roomId:config.roomId,eventId:event.event_id},identity=await sourceIdentity(source),requestId=inboxRequestId(identity,config.admission);
  candidate.id=requestId;candidate.command.request_id=requestId;candidate.command.resource.id=requestId;
  await repo.claim({inboxId:config.inboxId,source,admission:config.admission,candidate,guard:receiverGuard(config)});
  const latest=await repo.read(),claim=val(latest,identity.key);await receive(repo,config,claim);
  return {outcome:'request',recordId:claim.recordId};
 }
 async function deferEvent(repo,config,event){
  if(event.state_key!==undefined||event.unsigned?.redacted_because||event.sender===config.userId&&!config.includeOwnMessages)return;
  const source={homeserverId:config.homeserverId,roomId:config.roomId,eventId:event.event_id};
  try{await deferEncryptedEvent(repo,{inboxId:config.inboxId,source,event,operator:operatorFor(config),guard:receiverGuard(config)});}
  catch(e){
   if(!['intake_encrypted_event_too_large','intake_invalid_encrypted_event'].includes(e.code))throw e;
   // A malformed/oversized ciphertext envelope is recorded as a bounded hash,
   // never silently discarded or submitted as a plaintext Request.
   await rejectIntakeEvent(repo,{inboxId:config.inboxId,source,reason:e.code,body:encryptedEnvelopeText(event),sender:event.sender,guard:receiverGuard(config)});
  }
 }
 async function retryEncrypted(repo,initial){
  if(typeof matrix.decryptIntake!=='function')return;
  const read=await repo.read(),eligible=all(read,'requests:encrypted:').filter(row=>row.state==='waiting'&&row.inboxRef.objectId===initial.inboxId&&sameOperator(initial,row.operator)).sort((a,b)=>a.observedAt.localeCompare(b.observedAt)||a.sourceSha256.localeCompare(b.sourceSha256));
  if(!eligible.length){retryOffsets.delete(initial.inboxId);return;}
  const start=(retryOffsets.get(initial.inboxId)||0)%eligible.length,count=Math.min(10,eligible.length);
  retryOffsets.set(initial.inboxId,(start+count)%eligible.length);
  for(let n=0;n<count;n++){
   const pending=eligible[(start+n)%eligible.length],sourceKey='requests:source:'+pending.sourceSha256;
   let current;
   try{
    current=await currentReceiver(initial.inboxId,initial.activationId);
    if(!sameOperator(current,pending.operator))continue;
    const guard=receiverGuard(current),latest=await repo.read(),claim=val(latest,sourceKey),rejection=val(latest,'requests:rejection:'+pending.sourceSha256);
    // A crash may leave plaintext durably owned by the SourceClaim but its
    // ciphertext row unfinished. Reconcile that exact decision before decrypting.
    if(claim){await receive(repo,current,claim);await finishDeferred(repo,sourceKey,{outcome:'request',recordId:claim.recordId,guard});continue;}
    if(rejection){await finishDeferred(repo,sourceKey,{outcome:'rejected',guard});continue;}
    const event=await matrix.decryptIntake(current,pending.event);
    const outcome=event?await processEvent(repo,current,event,{encryptedOrigin:true}):{outcome:'ignored'};
    await finishDeferred(repo,sourceKey,{...outcome,guard});
   }catch{
    // Missing keys, invalid ciphertext and transient failures retain this
    // immutable envelope; they cannot hold the room's pagination cursor.
    if(current){
     try{
      const latest=await repo.read(),claim=val(latest,sourceKey);
      if(claim)await finishDeferred(repo,sourceKey,{outcome:'request',recordId:claim.recordId,guard:receiverGuard(current)});
     }catch{}
    }
   }
  }
 }
 async function pollInbox(id){
  if(workers.has(id))return workers.get(id);
  const promise=(async()=>{
   const repo=await repository();let config;
   try{
    config=await currentReceiver(id);await service.verifyPolicy(config);
    const read=await repo.read();
    for(const claim of all(read,'requests:source:').filter(c=>c.inboxRef.objectId===id&&c.state==='pending'))await receive(repo,config,claim);
    for(let n=0;n<4;n++){
     config=await currentReceiver(id,config.activationId);
     const page=await matrix.intakePage(config,config.cursor,{deferEncrypted:true});
     // Every unreadable encrypted event is durable before advancing its page.
     // Existing plaintext-only adapters may omit the additive deferred array.
     for(const item of page.deferred||[])await deferEvent(repo,config,item.event);
     for(const event of page.events){
      if(event.type==='m.room.encrypted')await deferEvent(repo,config,event);
      else await processEvent(repo,config,event);
     }
     await repo.update((read,c)=>{const r=val(read,receiverKey(id));check(r,r?.enabled&&r.activationId===config.activationId&&r.binding===config.binding&&r.cursor===config.cursor,'intake_cursor_changed',409);c.document(receiverKey(id),'application',{...r,cursor:page.cursor});});
     if(!page.events.length&&!page.deferred?.length||!page.more)break;
    }
    // New traffic gets its turn before this bounded retry budget. Rotation
    // prevents the oldest ten missing sessions starving later queued envelopes.
    await retryEncrypted(repo,config);
    if(caseResponses)await caseResponses.retry(repo,config,{guard:receiverGuard(config),clock,ensureCurrent:async()=>{
     const current=await currentReceiver(id,config.activationId);await service.verifyPolicy(current);
    }});
    await health(id,{state:'receiving',error:null});
   }catch(e){if(config)await health(id,{state:'attention',error:e.code||'intake_unavailable'});}
  })().finally(()=>workers.delete(id));workers.set(id,promise);return promise;
 }
 async function health(id,value){const repo=await repository();await repo.update((read,c)=>{const old=val(read,healthKey(id));if(old?.state!==value.state||old?.error!==value.error||clock()-Date.parse(old.checkedAt)>60000)c.document(healthKey(id),'application',{...value,checkedAt:at(clock)});});}
 async function poll(id=''){const repo=await repository(),read=await repo.read();await Promise.all(all(read,'requests:receiver-v2:').filter(r=>r.enabled&&(!id||r.inboxId===id)).map(r=>pollInbox(r.inboxId)));}
 async function start(){if(timer||starting)return starting;starting=(async()=>{const read=await(await repository()).read();if(!all(read,'requests:receiver-v2:').some(r=>r.enabled))return;timer=setInterval(()=>void poll().catch(()=>{}),15000);timer.unref();void poll().catch(()=>{});})().finally(()=>{starting=null;});return starting;}
 return {admit,start,poll,readCaseEvidence,async close(){if(timer)clearInterval(timer);timer=null;await Promise.all([...workers.values()]);},async get(r){admit(r);return snapshot();},
  async post(r,body){admit(r,true);check(body,body?.schema==='zenith.hub-inbox-action.v2','intake_invalid_action',400);return serial(()=>locked(body.operation,async()=>{
   const repo=await repository();
   if(body.operation==='rooms'){closed(body,['schema','operation','instanceId']);check(body,typeof body.instanceId==='string','intake_invalid_action',400);const room=await inspect(body.instanceId,undefined,{rooms:true});return {rooms:room.rooms,complete:room.complete};}
   if(body.operation==='review-case'||body.operation==='review-case-retry')return cases.review(body,body.operation==='review-case-retry');
   if(body.operation==='apply-case-review'||body.operation==='cancel-case-review'){
    closed(body,['schema','operation','reviewId']);const read=await repo.read(),plan=val(read,'requests:case-review');
    check(plan,plan?.kind==='case'&&!plan.retired&&plan.id===body.reviewId&&plan.expiresAt>clock(),'intake_case_review_expired',409);
    if(body.operation==='cancel-case-review'){await repo.update((read,c)=>{leaseCheck();if(val(read,'requests:case-review')?.id===plan.id)c.document('requests:case-review','application',{retired:true});});return snapshot();}
    check(plan,plan.implementationDigest===await driverDigest(),'intake_review_implementation_changed',409);
    await cases.apply(plan);return snapshot({inboxId:plan.inboxId,kind:'case'});
   }
   if(body.operation==='review-room'){
    closed(body,['schema','operation','instanceId','mode','name','roomId','encrypted'],['recoveryOperationId']);check(body,['create','reuse'].includes(body.mode)&&validName(body.name)&&typeof body.instanceId==='string'&&typeof body.encrypted==='boolean'&&(body.mode==='create'?body.roomId==='':canonicalRoom(body.roomId)),'intake_invalid_action',400);
    const read=await repo.read(),legacy=val(read,'requests:receiver'),migration=val(read,'requests:legacy-migration');check(read,!legacy||migration,'intake_migration_required',409);
    const room=await inspect(body.instanceId,body.mode==='reuse'?body.roomId:undefined);
    check(room,body.mode!=='create'||!body.encrypted||room.canReceiveEncrypted!==false,'intake_encrypted_session_unsupported',409);
    let prior;if(body.recoveryOperationId){prior=val(read,operationKey(body.recoveryOperationId));check(prior,body.mode==='reuse'&&prior?.kind==='room'&&['applying','unknown'].includes(prior.state)&&prior.instanceId===body.instanceId&&!all(read,'requests:operation:').some(o=>o.state==='complete'&&o.recoveryOperationId===prior.id)&&(!prior.roomId||prior.roomId===body.roomId),'intake_recovery_changed',409);}
    check(read,!body.roomId||!all(read,'requests:room:').some(v=>v.roomId===body.roomId),'request_room_already_bound',409);
    const homeserverId=prior?('urn:zenith:hub:homeserver:'+sha256(room.endpoint)):all(read,'requests:room:').find(v=>v.endpoint===room.endpoint)?.homeserverId||'urn:zenith:hub:homeserver:'+sha256(room.endpoint);
    const plan={...reviewBase('room',room),title:body.mode==='create'?'Create a Requests room':'Use an existing request room',roomName:body.name.trim(),mode:body.mode,inboxId:prior?.inboxId||'urn:zenith:hub:inbox:'+randomUUID(),instanceId:body.instanceId,roomId:body.roomId,encrypted:body.mode==='reuse'?room.encrypted:body.encrypted,binding:room.binding,homeserverId,...(prior?{recoveryOperationId:prior.id}:{}),
     permissions:body.mode==='create'?['Create one private, invite-only '+(body.encrypted?'encrypted ':'')+'Matrix room','Register it as a paused Request inbox']:['Register '+body.roomId+' as a paused Request inbox'],
     excluded:['Receiving messages','Software installation','Acceptance, Case creation, execution and replies'],applyLabel:body.mode==='create'?'Create room':'Use room'};
    if(body.mode==='create'){const response=await matrixPost({operation:'review',instanceId:body.instanceId,action:'create-room',args:{name:plan.roomName,visibility:'private',joinRule:'invite',encryption:plan.encrypted,...(plan.encrypted?{acknowledgeEncryption:true}:{})}});plan.matrixPlan=response.plan;plan.expiresAt=Math.min(plan.expiresAt,response.plan.expiresAt);}
    return saveReview(plan);
   }
   if(body.operation==='review-enable'){
    closed(body,['schema','operation','inboxId','instanceId','includeOwnMessages']);check(body,typeof body.inboxId==='string'&&typeof body.instanceId==='string'&&typeof body.includeOwnMessages==='boolean','intake_invalid_action',400);
    const read=await repo.read(),roomDoc=doc(read,roomKey(body.inboxId)),bound=roomDoc?.value,receiverDoc=doc(read,receiverKey(body.inboxId)),before=receiverDoc?.value;check(bound,!!bound,'inbox_not_found',404);check(before,!before?.enabled,'intake_already_enabled',409);
    const room=await inspect(body.instanceId,bound.roomId);check(room,room.endpoint===bound.endpoint,'intake_homeserver_changed',409);check(room,!room.encrypted||room.canReceiveEncrypted!==false,'intake_encrypted_session_unsupported',409);
    const pending=all(read,'requests:source:').some(c=>c.inboxRef.objectId===body.inboxId&&c.state==='pending');
    const migration=val(read,'requests:legacy-migration'),legacy=val(read,'requests:receiver'),fromLegacy=migration?.inboxRef.objectId===body.inboxId&&!before;
    if(fromLegacy)check(room,!pending||legacy.binding===room.binding,'intake_pending_requires_original_operator',409);
    const receiverId=before?.id||(fromLegacy?legacy.id:randomBytes(10).toString('hex'));
    const software=await service.review(before?.software,{receiverId,admission:before?.admission||(fromLegacy?migration.admission:null)});if(!software.reuse){const setup=await(await app()).readSetup();check(setup,!setup.instances.some(i=>i.componentId==='service-management'&&i.mode==='install'&&(i.installed||i.software)),'intake_existing_software_unresolved',409);}
    const prior=before||(fromLegacy?legacy:null),resume=prior?.binding===room.binding;
    const excludedEncrypted=all(read,'requests:encrypted:').filter(row=>row.state==='waiting'&&row.inboxRef.objectId===body.inboxId&&!sameOperator({...room,instanceId:body.instanceId},row.operator)).length;
    check(prior,!pending||prior?.binding===room.binding,'intake_pending_requires_original_operator',409);
    return saveReview({...reviewBase('enable',room),title:'Enable receiving for '+bound.roomName,roomName:bound.roomName,inboxId:body.inboxId,instanceId:body.instanceId,roomId:bound.roomId,homeserverId:bound.homeserverId,encrypted:room.encrypted,roomRevision:roomDoc.revision,receiverRevision:receiverDoc?.revision||0,binding:room.binding,accountKey:room.accountKey,includeOwnMessages:body.includeOwnMessages,receiverId,activationId:randomUUID(),admission:before?.admission||(fromLegacy?migration.admission:null),legacyPolicy:fromLegacy||before?.admission.policyId==='receiver-policy.json',resumeCursor:resume?prior.cursor:null,software,
     permissions:['Room: '+bound.roomId,body.includeOwnMessages?'Include messages sent by this operating account':'Exclude messages sent by this operating account','Receive '+(resume?'from the saved cursor':'new messages after enabling')+' in this room','Create Requests and read their delivery state'],excluded:[...(resume?[]:['Room history and the gap before enabling']),...(excludedEncrypted?[String(excludedEncrypted)+' retained encrypted messages belong to the original operating device and remain pending there'] : []),'Automatic acceptance, Case creation, Runtime or Frank execution','Replies, forwarding and tagging'],applyLabel:'Enable receiving'});
   }
   if(body.operation==='apply-review'){
    closed(body,['schema','operation','reviewId']);const read=await repo.read(),plan=currentReview(read);
    check(plan,plan&&!plan.retired&&plan.id===body.reviewId,'intake_review_expired',409);
    const old=val(read,operationKey(plan.id));check(plan,plan.expiresAt>clock()||old,'intake_review_expired',409);
    check(plan,plan.implementationDigest===await driverDigest(),'intake_review_implementation_changed',409);
    if(plan.kind==='room')return applyRoom(plan);if(plan.kind==='enable')return applyEnable(plan);
    if(plan.kind==='migration'){
     const legacy=val(read,'requests:receiver');check(legacy,legacy&&!legacy.enabled&&sha256(stableJSON(legacy))===plan.sourceConfigSha256&&inventoryDigest(read)===plan.inventoryDigest,'intake_migration_source_changed',409);
     const admission=await service.admission(legacy.id,{legacy:true});check(admission,same(admission,plan.admission),'intake_admission_changed',409);
     await service.verifyPolicy(legacy);
     await reserve(plan);
     await backup({app:await app(),root,legacy,read,reviewId:plan.id});
     const marker=await repo.migrateLegacy({inboxId:plan.inboxId,label:plan.roomName,homeserverId:plan.homeserverId,admission,expectedInventorySha256:plan.inventoryDigest,expectedSourceConfigSha256:plan.sourceConfigSha256,guard:leaseCheck});
     await repo.update((read,c)=>{leaseCheck();if(!val(read,roomKey(plan.inboxId)))c.document(roomKey(plan.inboxId),'application',{schema:'zenith.hub-inbox-room.v2',inboxRef:marker.inboxRef,homeserverId:plan.homeserverId,roomId:legacy.roomId,roomName:legacy.roomName,encrypted:plan.encrypted,endpoint:plan.endpoint,instanceId:legacy.instanceId,provisionOperationId:plan.id});c.document(operationKey(plan.id),'application',{...val(read,operationKey(plan.id)),state:'complete',roomId:legacy.roomId});retire(read,c,plan.id);});
     return snapshot({inboxId:plan.inboxId,kind:'migration'});
    }reject('intake_invalid_action',400);
   }
   if(body.operation==='cancel-review'){
    closed(body,['schema','operation','reviewId']);const read=await repo.read(),plan=currentReview(read);check(plan,plan?.id===body.reviewId,'intake_review_expired',409);
    if(plan.matrixPlan)await matrixPost({operation:'cancel',planId:plan.matrixPlan.id}).catch(()=>{});
    await repo.update((read,c)=>{leaseCheck();retire(read,c,plan.id);});return snapshot();
   }
   if(body.operation==='pause'){
    closed(body,['schema','operation','inboxId']);const read=await repo.read(),receiver=val(read,receiverKey(body.inboxId));check(receiver,!!receiver,'inbox_not_found',404);
    leaseCheck();await service.policy({...receiver,enabled:false});leaseCheck();await repo.update((read,c)=>{leaseCheck();const current=val(read,receiverKey(body.inboxId));check(current,current?.activationId===receiver.activationId,'intake_configuration_changed',409);c.document(receiverKey(body.inboxId),'application',{...current,enabled:false});});return snapshot();
   }
   if(body.operation==='check'){closed(body,['schema','operation','inboxId']);check(body,typeof body.inboxId==='string','intake_invalid_action',400);await poll(body.inboxId);return snapshot();}
   if(body.operation==='request-state'){
    closed(body,['schema','operation','id']);const read=await repo.read(),claim=all(read,'requests:source:').find(c=>c.recordId===body.id),receiver=claim&&val(read,receiverKey(claim.inboxRef.objectId));check(claim,claim?.state==='received'&&receiver,'intake_request_not_found',404);
    const response=await service.call(receiver,{schema:'service.query.v1',operation:'request.execution',request_id:'query-'+randomUUID(),resource:{kind:'ServiceRequest',id:body.id},payload:{}});
    check(response,response.result?.schema==='service.query-result.v1'&&response.result.data?.request_id===body.id,'intake_invalid_service_query',503);const status={...response.result.data,checkedAt:at(clock)};
    await repo.update((read,c)=>c.document('requests:record:'+body.id,'application',{...val(read,'requests:record:'+body.id),status}));return {status};
   }
   if(body.operation==='pause-legacy'){
    closed(body,['schema','operation']);const read=await repo.read(),legacy=val(read,'requests:receiver');check(legacy,legacy&&!val(read,'requests:legacy-migration'),'intake_legacy_receiver_missing',409);
    leaseCheck();await service.policy({...legacy,enabled:false});leaseCheck();await new RequestsStore(await app()).saveConfig({...legacy,enabled:false},leaseCheck);return snapshot();
   }
   if(body.operation==='review-migration'){
    closed(body,['schema','operation']);const read=await repo.read(),legacy=val(read,'requests:receiver');check(legacy,legacy&&!legacy.enabled,'intake_pause_before_migration',409);
    const room=await inspect(legacy.instanceId,legacy.roomId);check(room,room.binding===legacy.binding,'intake_account_changed',409);await service.verifyPolicy(legacy);const admission=await service.admission(legacy.id,{legacy:true}),prior=val(read,'requests:legacy-migration');
    return saveReview({...reviewBase('migration',room),title:'Migrate previous intake',roomName:legacy.roomName,inboxId:prior?.inboxRef.objectId||'urn:zenith:hub:inbox:'+randomUUID(),instanceId:legacy.instanceId,homeserverId:prior?.homeserverId||'urn:zenith:hub:homeserver:'+sha256(room.endpoint),admission,encrypted:room.encrypted,sourceConfigSha256:sha256(stableJSON(legacy)),inventoryDigest:inventoryDigest(read),permissions:['Room: '+legacy.roomId,'Preserve '+all(read,'requests:record:').length+' existing request records and the original cursor','Back up the application ledger, private receiver bindings and Service store','Associate existing requests and pending commands with this Inbox'],excluded:['Rewriting requests, cursor, sessions or keys','Enabling receiving or creating a room'],applyLabel:'Migrate intake'});
   }
   reject('intake_invalid_action',400);
  }));}
 };
}
