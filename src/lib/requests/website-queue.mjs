/** Opt-in preview Queue adapter. Matrix identity, encryption and retries stay with the existing relay. */
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {open,readdir} from 'node:fs/promises';
import {privateDirectory,readPrivate,atomic} from '../setup/state.mjs';
import {withIntakeLock} from './operation-lock.mjs';
import {requestJSON} from '../setup/network.mjs';
import {parseWebsiteLease,relayConfiguration,relayCredentials,runWebsiteRelayOnce,scopeLegacyWebsiteQueuePending,transitionWebsiteRelayOrigin,websiteQueuePendingFile} from './website-relay.mjs';

const ensure=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const sha=v=>createHash('sha256').update(v).digest('hex');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const opaque=v=>typeof v==='string'&&v.length>0&&v.length<=1024&&!/[\s\x00-\x1f\x7f]/u.test(v);
const canonical=v=>JSON.stringify(v&&typeof v==='object'?Array.isArray(v)?v.map(x=>JSON.parse(canonical(x))):Object.fromEntries(Object.keys(v).sort().map(k=>[k,JSON.parse(canonical(v[k]))])):v);
async function maybe(file){try{return JSON.parse(await readPrivate(file));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function durable(file,value){await atomic(file,value);const d=await open(path.dirname(file),'r');try{await d.sync();}finally{await d.close();}}

export function websiteQueueConfiguration(v){
 ensure(closed(v,['schema','teamId','projectId','environment','region','topic','consumerGroup','deploymentId'])&&v.schema==='zenith.hub-website-requests-queue.v1','website_queue_invalid_configuration');
 ensure(/^team_[A-Za-z0-9]+$/.test(v.teamId)&&/^prj_[A-Za-z0-9]+$/.test(v.projectId)&&v.environment==='preview'&&/^[a-z]{3}[1-9]$/.test(v.region),'website_queue_invalid_configuration');
 // Never point this qualification worker at an existing application topic or a shared deployment cursor.
 ensure(/^zenith-website-preview-[a-z0-9][a-z0-9-]{0,39}$/.test(v.topic)&&/^hub-preview-[A-Za-z0-9_-]{1,96}$/.test(v.consumerGroup)&&/^dpl_[A-Za-z0-9]+$/.test(v.deploymentId),'website_queue_isolation_required');
 return structuredClone(v);
}

/** This is a local binding check, not JWT signature verification. Vercel authenticates the token. */
export function checkWebsiteQueueToken(token,profile,now=Date.now()){
 profile=websiteQueueConfiguration(profile);
 ensure(typeof token==='string'&&token.length<=16384&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token),'website_queue_invalid_token');
 let claims;try{claims=JSON.parse(Buffer.from(token.split('.')[1],'base64url'));}catch{ensure(false,'website_queue_invalid_token');}
 ensure(claims.owner_id===profile.teamId&&claims.project_id===profile.projectId&&claims.environment===profile.environment&&Number.isSafeInteger(claims.exp)&&claims.exp*1000>now+30000,'website_queue_token_binding_mismatch');
 return token;
}
export async function createWebsiteQueueClient(profile,token,now=Date.now()){
 profile=websiteQueueConfiguration(profile);checkWebsiteQueueToken(token,profile,now);
 const {PollingQueueClient}=await import('@vercel/queue');
 return new PollingQueueClient({region:profile.region,token,deploymentId:profile.deploymentId,resolveBaseUrl:()=>new URL('https://'+profile.region+'.vercel-queue.com'),telemetry:{isEnabled:false}});
}

export function parseWebsiteQueueJob(value,config,now=Date.now()){
 config=relayConfiguration(config);
 ensure(/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/.test(config.websiteOrigin),'website_queue_preview_origin_required');
 ensure(closed(value,['schemaVersion','websiteOrigin','submission','matrix','message'])&&value.schemaVersion==='zenith.website-requests-queue.v1'&&value.websiteOrigin===config.websiteOrigin,'website_queue_invalid_job');
 const s=value.submission;
 ensure(closed(s,['schemaVersion','submissionId','submittedAt','source','payloadSha256'])&&typeof s.payloadSha256==='string'&&/^[a-f0-9]{64}$/.test(s.payloadSha256),'website_queue_invalid_job');
 // Keep the old SQL lease wire unchanged; the Queue's SDK lease is adapted only inside this process.
 parseWebsiteLease({status:'leased',leaseId:s.submissionId,leaseExpiresAt:new Date(now+60000).toISOString(),attempt:1,matrix:value.matrix,submission:{schemaVersion:s.schemaVersion,submissionId:s.submissionId,submittedAt:s.submittedAt,source:s.source},message:value.message},config,now);
 ensure(Buffer.byteLength(JSON.stringify(value),'utf8')<=16384,'website_queue_job_too_large');
 return structuredClone(value);
}
function queueMetadata(v,profile,now){
 ensure(v&&opaque(v.messageId)&&Number.isSafeInteger(v.deliveryCount)&&v.deliveryCount>0&&v.topicName===profile.topic&&v.consumerGroup===profile.consumerGroup&&v.region===profile.region,'website_queue_metadata_mismatch');
 const created=v.createdAt instanceof Date?v.createdAt.getTime():NaN,expires=v.expiresAt instanceof Date?v.expiresAt.getTime():NaN;
 ensure(Number.isFinite(created)&&created<=now+30000&&Number.isFinite(expires)&&expires>now+5000&&expires>created,'website_queue_message_expired');
 return {messageId:v.messageId,deliveryCount:v.deliveryCount,expires};
}

async function recordQueueFailure(directory,{submissionId,messageId,deploymentId,stage,code,clock}){
 const failureDirectory=path.join(directory,'queue-failures');
 try{
  await privateDirectory(failureDirectory);
  await durable(path.join(failureDirectory,randomUUID()+'.json'),{
   schema:'zenith.website-requests-queue-failure.v1',submissionId,messageIdSha256:sha(messageId),
   deploymentId,stage,code,recordedAt:new Date(clock()).toISOString(),
  });
 }catch(error){
  throw Object.assign(Error('website_queue_failure_record_unavailable',{cause:error}),{
   code:'website_queue_failure_record_unavailable',failureCode:code,
  });
 }
}

function queueFailureCode(error){
 return typeof error?.code==='string'&&/^(website_(queue|relay)_[a-z_]{1,80}|intake_busy|intake_lock_[a-z_]{1,40})$/.test(error.code)
  ? error.code
  : 'website_queue_unavailable';
}

/** One exact Queue message only. Acknowledgement follows the durable Matrix receipt. */
export async function runWebsiteQueueOnce({directory,config,credentials,queue,client,submissionId,messageId,request=requestJSON,engineFactory,clock=Date.now,env=process.env}){
 config=relayConfiguration(config);credentials=relayCredentials(credentials);queue=websiteQueueConfiguration(queue);
 ensure(path.isAbsolute(directory)&&uuid(submissionId)&&opaque(messageId)&&client&&typeof client.receive==='function','website_queue_target_required');
 const source={schema:'zenith.website-requests-queue-binding.v1',websiteOrigin:config.websiteOrigin,queue},sourceHash=sha(canonical(source));
 const sourceFile=path.join(directory,'queue-binding.json'),jobs=path.join(directory,'queue-jobs');
 let stage='preflight';
 const recordFailure=code=>recordQueueFailure(directory,{submissionId,messageId,deploymentId:queue.deploymentId,stage,code,clock});
 let delivered,result,state;
 try{
  // Fence source changes before polling. Existing bot receipts and native crypto files are retained.
  await withIntakeLock({root:directory,env},async signal=>{
   ensure(!signal.aborted,'website_queue_lock_lost');
   const transition=await maybe(path.join(directory,'origin-transition.json'));ensure(!transition||transition.state==='complete','website_queue_transition_incomplete');
   const queueTransition=await maybe(path.join(directory,'queue-source-transition.json'));ensure(!queueTransition||queueTransition.state==='complete','website_queue_transition_incomplete');
   const prior=await maybe(sourceFile);ensure(!prior||canonical(prior)===canonical(source),'website_queue_source_changed');
   const pending=await maybe(path.join(directory,'pending.json'));
   if(pending){
    ensure(prior&&uuid(pending.submissionId),'website_queue_pending_other_submission');
    const saved=await maybe(path.join(jobs,pending.submissionId+'.json'));
    ensure(saved?.schema==='zenith.website-requests-queue-job.v1'&&saved.sourceHash===sourceHash,'website_queue_pending_other_submission');
    const job=parseWebsiteQueueJob(saved.job,config,clock());
    ensure(job.submission.submissionId===pending.submissionId&&job.message.bodySha256===pending.bodySha256,'website_queue_pending_other_submission');
    await scopeLegacyWebsiteQueuePending(directory,config,credentials,pending);
   }
   const bot=await maybe(path.join(directory,'binding.json'));
   ensure(!bot||bot.websiteOrigin===config.websiteOrigin&&bot.matrixOrigin===config.matrixOrigin&&bot.roomId===config.roomId&&bot.senderUserId===config.senderUserId&&bot.deviceId===config.deviceId&&bot.matrixTokenSha256===sha(credentials.matrixAccessToken),'website_queue_bot_binding_changed');
   if(!prior)await durable(sourceFile,source);
  });
  stage='claim';
  result=await client.receive(queue.topic,queue.consumerGroup,async(value,metadata)=>{
   const job=parseWebsiteQueueJob(value,config,clock()),meta=queueMetadata(metadata,queue,clock());
   ensure(job.submission.submissionId===submissionId,'website_queue_submission_mismatch');
   const expires=Math.min(meta.expires,clock()+299000),leaseId=submissionId;
   const adapter=async(base,route,options)=>{
    if(base!==config.websiteOrigin)return request(base,route,options);
    ensure(route==='/api/requests/relay/v1'&&options?.method==='POST','website_queue_adapter_mismatch');
    if(options.body?.action==='claim'){
     ensure(!options.body.submissionId||options.body.submissionId===submissionId,'website_queue_submission_mismatch');
     await privateDirectory(jobs);
     const file=path.join(jobs,submissionId+'.json'),saved=await maybe(file);
     ensure(!saved||saved.schema==='zenith.website-requests-queue-job.v1'&&saved.sourceHash===sourceHash&&canonical(saved.job)===canonical(job),'website_queue_submission_changed');
     if(!saved)await durable(file,{schema:'zenith.website-requests-queue-job.v1',sourceHash,firstMessageId:meta.messageId,job});
     const {payloadSha256,...submission}=job.submission;
     return {status:200,value:{status:'leased',leaseId,leaseExpiresAt:new Date(expires).toISOString(),attempt:meta.deliveryCount,matrix:job.matrix,submission,message:job.message}};
    }
    const a=options.body;
    ensure(a?.action==='ack'&&a.submissionId===submissionId&&a.leaseId===leaseId&&a.homeserverOrigin===config.matrixOrigin&&a.roomId===config.roomId&&a.senderUserId===config.senderUserId&&typeof a.eventId==='string'&&a.eventId.startsWith('$'),'website_queue_ack_mismatch');
    return {status:200,value:{status:'matrix_accepted',submissionId,eventId:a.eventId}};
   };
   stage='matrix';
   delivered=await runWebsiteRelayOnce({directory,config,credentials,submissionId,request:adapter,engineFactory,clock,env,queuePending:true});
   ensure(delivered.state==='matrix_accepted','website_queue_matrix_not_accepted');
   stage='ack';
   // Returning permits the client to acknowledge this Queue message.
  },{messageId,visibilityTimeoutSeconds:300});
  if(result.ok){ensure(delivered,'website_queue_result_mismatch');return {...delivered,queueAcknowledged:true};}
  ensure(['empty','not_found','not_available','already_processed'].includes(result.reason),'website_queue_result_mismatch');
  state='queue_'+result.reason;
  if(result.reason==='not_found'&&await maybe(websiteQueuePendingFile(directory,submissionId))){
   state='queue_reconciliation_required';
  }
 }catch(error){
  await recordFailure(queueFailureCode(error));
  throw error;
 }
 if(state!=='queue_already_processed')await recordFailure(state);
 return {state,submissionId,hubAdmission:'not-checked'};
}

/** Reconcile a failed preflight's unused source, retaining both scopes and all Matrix state. */
export async function transitionUnusedWebsiteQueueSource({directory,fromOrigin,toOrigin,fromQueue,toQueue,relayToken,env=process.env,checkpoint=async()=>{}}){
 ensure(path.isAbsolute(directory)&&fromOrigin!==toOrigin,'website_queue_invalid_transition');
 fromQueue=websiteQueueConfiguration(fromQueue);toQueue=websiteQueueConfiguration(toQueue);
 const source=websiteOrigin=>({schema:'zenith.website-requests-queue-binding.v1',websiteOrigin,queue:websiteOrigin===fromOrigin?fromQueue:toQueue});
 const before=source(fromOrigin),after=source(toOrigin),journalFile=path.join(directory,'queue-source-transition.json'),bindingFile=path.join(directory,'queue-binding.json');
 const id=sha(canonical({before,after}));
 async function unused(){
  ensure(!await maybe(path.join(directory,'pending.json')),'website_queue_transition_has_pending');
  let jobs=[];try{jobs=await readdir(path.join(directory,'queue-jobs'));}catch(e){if(e.code!=='ENOENT')throw e;}
  ensure(jobs.length===0,'website_queue_transition_has_jobs');
 }
 await withIntakeLock({root:directory,env},async signal=>{
  ensure(!signal.aborted,'website_queue_lock_lost');await unused();
  const prior=await maybe(bindingFile),journal=await maybe(journalFile);
  if(journal){ensure(closed(journal,['schema','id','state','before','after','createdAt',...(journal.state==='complete'?['completedAt']:[])])&&journal.schema==='zenith.website-queue-source-transition.v1'&&journal.id===id&&canonical(journal.before)===canonical(before)&&canonical(journal.after)===canonical(after)&&['prepared','complete'].includes(journal.state),'website_queue_transition_changed');ensure([canonical(before),canonical(after)].includes(canonical(prior)),'website_queue_transition_changed');}
  else{ensure(canonical(prior)===canonical(before),'website_queue_source_changed');await durable(journalFile,{schema:'zenith.website-queue-source-transition.v1',id,state:'prepared',before,after,createdAt:new Date().toISOString()});}
 });
 await checkpoint('prepared');
 await transitionWebsiteRelayOrigin({directory,fromOrigin,toOrigin,relayToken,env});await checkpoint('origin');
 await withIntakeLock({root:directory,env},async signal=>{
  ensure(!signal.aborted,'website_queue_lock_lost');await unused();
  const journal=await maybe(journalFile),config=await maybe(path.join(directory,'config.json')),prior=await maybe(bindingFile);
  ensure(journal?.id===id&&config?.websiteOrigin===toOrigin&&[canonical(before),canonical(after)].includes(canonical(prior)),'website_queue_transition_changed');
  await durable(bindingFile,after);await checkpoint('binding');
  if(journal.state!=='complete')await durable(journalFile,{...journal,state:'complete',completedAt:new Date().toISOString()});
 });
 return {state:'complete',transitionId:id,fromOrigin,toOrigin};
}
