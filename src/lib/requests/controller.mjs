import {instanceLabel} from '../setup/display-label.mjs';
/** Matrix receiving is independent of acceptance, Case creation and execution. */
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {createConversationController} from '../matrix/conversations.mjs';
import {applicationForEnv,setupRoot} from '../application/owner.mjs';
import {operatorCsrf} from '../operator-session.mjs';
import {RequestsStore,ZN} from './store.mjs';
import {withIntakeLock} from './operation-lock.mjs';
import {createServiceReceiver} from './service.mjs';
import {check,digest} from '../setup/catalog.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const timestamp=()=>new Date().toISOString();
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function matrixIntent(config,event){
 const body=event.content?.body;
 if(event.type!=='m.room.message'||event.state_key!==undefined||event.content?.msgtype!=='m.text'||event.content?.['m.relates_to']?.rel_type==='m.replace'||event.unsigned?.redacted_because||typeof body!=='string'||!body.trim())return null;
 if(typeof event.sender!=='string'||typeof event.event_id!=='string'||!Number.isFinite(event.origin_server_ts))throw Object.assign(Error('intake_invalid_event'),{code:'intake_invalid_event'});
 if(event.sender===config.userId&&!config.includeOwnMessages)return null;
 if(!body.isWellFormed()||body.includes('\0'))throw Object.assign(Error('intake_invalid_event_content'),{code:'intake_invalid_event_content'});
 if(body.length>16384)throw Object.assign(Error('intake_message_too_large'),{code:'intake_message_too_large'});
 const id='matrix-'+config.id+'-'+hash(config.accountKey+'\0'+config.roomId+'\0'+event.event_id).slice(0,40);
 return {id,state:'pending',source:{instanceId:config.instanceId,accountKey:config.accountKey,roomId:config.roomId,eventId:event.event_id,sender:event.sender,at:event.origin_server_ts,uri:'https://matrix.to/#/'+encodeURIComponent(config.roomId)+'/'+encodeURIComponent(event.event_id)},receivedAt:timestamp(),
  command:{schema:'service.command.v1',operation:'request.create',request_id:id,resource:{kind:'ServiceRequest',id},expected_version:null,payload:{summary:Array.from(body.trim().split(/\r?\n/)[0]).slice(0,200).join(''),details:body}}};
}
export function createRequestsController({env=process.env,app:providedApp,matrix,service,clock=Date.now}={}){
 const root=setupRoot(env),origin=env.ZENITH_OPERATOR_ORIGIN||'http://127.0.0.1:4208',csrf=operatorCsrf('requests',env);
 matrix ||= createConversationController({env,root});service ||= createServiceReceiver({root,env});
 let appPromise,working=null,timer=null,starting=null,mutations=Promise.resolve(),mutationLease;
 const leaseCheck=()=>check(null,!mutationLease?.aborted,'intake_lock_lost',409);
 const locked=(operation,fn)=>['review','apply','disable','discard-review'].includes(operation)?withIntakeLock({root,env},async signal=>{mutationLease=signal;try{leaseCheck();return await fn();}finally{mutationLease=null;}}):fn();
 async function serial(fn){const result=mutations.then(fn);mutations=result.catch(()=>{});return result;}
 const store=async()=>new RequestsStore(providedApp||await(appPromise||=applicationForEnv(env)));
 function admit(r,write=false){
  check(r,env.ZENITH_LOCAL_OPERATOR==='1'&&env.ZENITH_GUIDED_SETUP==='1'&&new URL(r.url).origin===origin&&r.headers.get('host')===new URL(origin).host,'intake_wrong_origin',403);
  if(write)check(r,r.headers.get('origin')===origin&&r.headers.get('content-type')==='application/json'&&r.headers.get('x-zenith-csrf')===csrf&&(!r.headers.get('sec-fetch-site')||['same-origin','none'].includes(r.headers.get('sec-fetch-site'))),'intake_wrong_origin',403);
 }
 async function poll(){
  if(working)return working;
  working=(async()=>{
   const db=await store();let config;
   try{
    const state=await db.read();({config}=state);if(state.migration||!config?.enabled)return;await service.verifyPolicy(config);
    // Resume durable pending admissions before moving the Matrix pagination cursor.
    let records=(await db.read()).records;
    for(const pending of records.filter(r=>r.state==='pending'))await receive(db,config,pending);
    for(let pageNumber=0;pageNumber<4;pageNumber++){
     const page=await matrix.intakePage(config,config.cursor);
     for(const event of page.events){
      const target=event.type==='m.room.redaction'?(event.redacts||event.content?.redacts):event.content?.['m.relates_to']?.rel_type==='m.replace'?event.content['m.relates_to'].event_id:null;
      if(target){records=(await db.read()).records;await db.update(({get,put})=>{for(const row of records.filter(v=>v.source.eventId===target)){const current=get('requests:record:'+row.id);put('requests:record:'+row.id,'application',{...current,sourceChanged:true});}});continue;}
      const candidate=matrixIntent(config,event);if(candidate)await receive(db,config,await db.pending(candidate));
     }
     await db.checkpoint(config.id,page.cursor);config={...config,cursor:page.cursor};
     records=(await db.read()).records;
     if(!page.events.length||!page.more)break;
    }
    await db.health({state:'receiving',checkedAt:timestamp(),error:null});
   }catch(error){await db.health({state:'attention',checkedAt:timestamp(),error:error.code||'intake_unavailable'});}
  })().finally(()=>{working=null;});
  return working;
 }
 async function receive(db,config,value){
  if(value.state==='received')return;
  const current=(await db.read()).config;
  check(current,current?.enabled&&current.id===config.id&&current.binding===config.binding,'intake_configuration_changed',409);
  const response=await service.call(config,value.command),receipt=response.result,r=receipt?.service_request;
  const requestCore={id:'urn:zenith:hub:receiver:'+config.id+':requests:'+value.id,type:ZN+'Request',label:r?.summary,requestedOutcome:r?.summary};
  await db.publish({...value,receipt,requestCore});
 }
 async function start(){if(timer||starting)return starting;starting=(async()=>{const db=await store();const state=await db.read();if(state.migration||!state.config?.enabled)return;timer=setInterval(()=>void poll().catch(()=>{}),15000);timer.unref();void poll().catch(()=>{});})().finally(()=>{starting=null;});return starting;}
 async function snapshot(){
  const db=await store(),value=await db.read();
  const {software,...config}=value.config||{};
  const review=value.review;
  return {schema:'zenith.hub-requests.v1',csrf,review:review?.expiresAt>clock()?review:null,hasMore:value.records.length>500,config:value.config?{...config,software:software?{root:software.root,reused:true}:null}:null,health:value.health,
   records:value.records.sort((a,b)=>b.receivedAt.localeCompare(a.receivedAt)).slice(0,500),
   scope:'Requests received by this Hub. Runtime and Frank are optional.'};
 }
 return {admit,start,poll,async close(){if(timer)clearInterval(timer);timer=null;await working;},
  async get(r){admit(r);return snapshot();},
  async post(r,body){admit(r,true);return serial(()=>locked(body?.operation,async()=>{
   admit(r,true);check(body,body?.schema==='zenith.hub-request-action.v1','intake_invalid_action',400);
   const db=await store();
   if(['review','apply','disable'].includes(body.operation)){const state=await db.app.repository.applicationState();check(state,!state.state.documents.some(d=>d.key.startsWith('requests:room:')||d.key.startsWith('requests:receiver-v2:')),'intake_legacy_controller_replaced',409);}
   if(['review','apply','disable'].includes(body.operation))check(body,!(await db.read()).migration,'intake_legacy_receiver_migrated',409);
   if(body.operation==='options'){
    check(body,closed(body,['schema','operation']),'intake_invalid_action',400);
    const app=providedApp||await appPromise,setup=await app.readSetup();
    const accounts=setup.instances.filter(i=>i.componentId==='matrix'&&i.enabled!==false&&i.matrix?.account?.userId).map(i=>({instanceId:i.instanceId,userId:i.matrix.account.userId,label:instanceLabel(i,{label:'Matrix homeserver'})}));
    return {accounts};
   }
   if(body.operation==='rooms'){
    check(body,closed(body,['schema','operation','instanceId'])&&typeof body.instanceId==='string','intake_invalid_action',400);
    return matrix.inspectIntake(body.instanceId);
   }
   if(body.operation==='review'){
    check(body,closed(body,['schema','operation','instanceId','roomId','includeOwnMessages'])&&typeof body.instanceId==='string'&&typeof body.roomId==='string'&&typeof body.includeOwnMessages==='boolean','intake_invalid_action',400);
    const current=await db.read();check(current,!current.config||!current.config.enabled,'intake_disable_before_reconfigure',409);
    if(current.config)check(current,current.config.instanceId===body.instanceId&&current.config.roomId===body.roomId,'intake_single_channel_retained',409);
    const room=await matrix.inspectIntake(body.instanceId,body.roomId);if(current.config)check(current,current.config.accountKey===room.accountKey,'intake_receiver_identity_changed',409);const software=await service.review();if(!software.reuse){const setup=await db.app.readSetup();check(setup,!setup.instances.some(i=>i.componentId==='service-management'&&i.mode==='install'&&(i.installed||i.software)),'intake_existing_software_unresolved',409);}const id=current.config?.id||hash(room.accountKey+'\0'+body.roomId).slice(0,20);
    const plan={id:randomUUID(),receiverId:id,instanceId:body.instanceId,roomId:body.roomId,roomName:room.name,binding:room.binding,accountKey:room.accountKey,userId:room.userId,deviceId:room.deviceId,
     includeOwnMessages:body.includeOwnMessages,software,expiresAt:clock()+300000,
     permissions:['Receive new text messages in this room','Create Service requests; read their delivery state'],
     excluded:['Room history','Replies or other Matrix writes','Acceptance and Case creation','Runtime and Frank execution'],
     authority:'Owner-approved local Hub receiver; Matrix senders are unverified source attribution.'};
    await db.update(({put})=>{leaseCheck();put('requests:review','application',plan);});return {review:plan};
   }
   if(body.operation==='apply'){
    check(body,closed(body,['schema','operation','reviewId']),'intake_invalid_action',400);
    const read=await db.app.repository.applicationState(),plan=read.state.documents.find(d=>d.key==='requests:review')?.value;
    check(plan,plan&&plan.id===body.reviewId&&plan.expiresAt>clock(),'intake_review_expired',409);
    const before=await db.read();check(before,!before.config?.enabled,'intake_already_enabled',409);
    const room=await matrix.inspectIntake(plan.instanceId,plan.roomId);check(room,room.binding===plan.binding,'intake_account_changed',409);
    // Long installation is performed only after explicit review/apply, never by discovery or GET.
    leaseCheck();const software=await service.install(plan.software);leaseCheck();
    const fresh=await matrix.inspectIntake(plan.instanceId,plan.roomId);check(fresh,fresh.binding===plan.binding,'intake_account_changed',409);
    const baseline=before.config?.cursor?{cursor:before.config.cursor}:await matrix.intakePage(plan,null);
    const config={id:plan.receiverId,instanceId:plan.instanceId,roomId:plan.roomId,roomName:plan.roomName,binding:plan.binding,accountKey:plan.accountKey,userId:plan.userId,deviceId:plan.deviceId,includeOwnMessages:plan.includeOwnMessages,software,cursor:baseline.cursor,enabled:true,enabledAt:timestamp()};
    leaseCheck();await db.saveConfig(config,leaseCheck);leaseCheck();await service.policy(config);leaseCheck();await db.update(({put})=>{leaseCheck();put('requests:review','application',{retired:true});});await start();return snapshot();
   }
   if(body.operation==='discard-review'){
    check(body,closed(body,['schema','operation']),'intake_invalid_action',400);
    await db.update(({put})=>{leaseCheck();put('requests:review','application',{retired:true});});return snapshot();
   }
   if(body.operation==='disable'){
    check(body,closed(body,['schema','operation']),'intake_invalid_action',400);const current=await db.read();if(current.config){leaseCheck();await service.policy({...current.config,enabled:false});leaseCheck();await db.saveConfig({...current.config,enabled:false},leaseCheck);}if(timer)clearInterval(timer);timer=null;return snapshot();
   }
   if(body.operation==='request-state'){
    check(body,closed(body,['schema','operation','id'])&&typeof body.id==='string','intake_invalid_action',400);
    const {config,records}=await db.read(),record=records.find(v=>v.id===body.id);
    check(record,config&&record?.state==='received','intake_request_not_found',404);
    const response=await service.call(config,{schema:'service.query.v1',operation:'request.execution',request_id:'query-'+randomUUID(),resource:{kind:'ServiceRequest',id:record.id},payload:{}});
    check(response,response.result?.schema==='service.query-result.v1'&&response.result.data?.request_id===record.id,'intake_invalid_service_query',503);
    const status={...response.result.data,checkedAt:timestamp()};
    await db.update(({get,put})=>{const row=get('requests:record:'+record.id);put('requests:record:'+record.id,'application',{...row,status});});
    return {status};
   }
   if(body.operation==='check'){
    check(body,closed(body,['schema','operation']),'intake_invalid_action',400);await poll();return snapshot();
   }
   check(body,false,'intake_invalid_action',400);
  }));}
 };
}
