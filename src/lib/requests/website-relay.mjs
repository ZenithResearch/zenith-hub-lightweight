/** Persistent encrypted sender for the website outbox; never imported by browser code. */
import path from 'node:path';
import {createHash} from 'node:crypto';
import {unlink,open,readdir} from 'node:fs/promises';
import {privateDirectory,readPrivate,atomic} from '../setup/state.mjs';
import {endpoint,requestJSON} from '../setup/network.mjs';
import {withIntakeLock} from './operation-lock.mjs';
import {createChatEngine} from '../matrix/engine.mjs';

const enc=v=>encodeURIComponent(v).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
const schema='zenith.website-intake.v1', route='/api/requests/relay/v1';
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const sha=v=>createHash('sha256').update(v).digest('hex');
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const ensure=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
const date=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,19)===v.slice(0,19);
const id=(v,prefix)=>typeof v==='string'&&v.length>2&&v.length<=255&&v.startsWith(prefix)&&!/[\s\x00-\x1f\x7f]/u.test(v);
export const websiteTransactionId=id=>'zenith-website-intake-v1-'+id;

export function relayConfiguration(value,{allowLoopbackWebsite=false}={}){
 ensure(closed(value,['schema','websiteOrigin','matrixOrigin','roomId','senderUserId','deviceId','allowPrivateMatrixHost']),'website_relay_invalid_configuration');
 ensure(value.schema==='zenith.hub-website-requests-relay.v1','website_relay_invalid_configuration');
 for(const key of ['websiteOrigin','matrixOrigin']){
  const u=endpoint(value[key]);ensure(u.origin===value[key],'website_relay_invalid_origin');
  if(key==='websiteOrigin')ensure(u.protocol==='https:'||allowLoopbackWebsite&&u.hostname==='127.0.0.1','website_relay_https_required');
  else ensure(u.protocol==='https:','website_relay_https_required');
 }
 ensure(id(value.roomId,'!')&&value.roomId.includes(':')&&id(value.senderUserId,'@')&&value.senderUserId.includes(':')&&typeof value.deviceId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value.deviceId)&&typeof value.allowPrivateMatrixHost==='boolean','website_relay_invalid_configuration');
 return structuredClone(value);
}
export function relayCredentials(value){
 ensure(closed(value,['relayToken','matrixAccessToken'])&&typeof value.relayToken==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value.relayToken)&&typeof value.matrixAccessToken==='string'&&value.matrixAccessToken.length>=16&&value.matrixAccessToken.length<=4096&&!/[\s\x00-\x1f\x7f]/.test(value.matrixAccessToken),'website_relay_invalid_credentials');
 return value;
}
function binding(config,credentials){return {websiteOrigin:config.websiteOrigin,matrixOrigin:config.matrixOrigin,roomId:config.roomId,senderUserId:config.senderUserId,deviceId:config.deviceId,matrixTokenSha256:sha(credentials.matrixAccessToken)};}
function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
export function parseWebsiteLease(v,config,now=Date.now()){
 ensure(closed(v,['status','leaseId','leaseExpiresAt','attempt','matrix','submission','message'])&&v.status==='leased'&&uuid(v.leaseId)&&date(v.leaseExpiresAt)&&Date.parse(v.leaseExpiresAt)>now&&Number.isSafeInteger(v.attempt)&&v.attempt>0,'website_relay_invalid_lease');
 ensure(closed(v.matrix,['homeserverOrigin','roomId','senderUserId','transactionId'])&&v.matrix.homeserverOrigin===config.matrixOrigin&&v.matrix.roomId===config.roomId&&v.matrix.senderUserId===config.senderUserId,'website_relay_destination_mismatch');
 const s=v.submission,m=v.message;
 ensure(closed(s,['schemaVersion','submissionId','submittedAt','source'])&&s.schemaVersion===schema&&uuid(s.submissionId)&&date(s.submittedAt)&&closed(s.source,['site','form'])&&s.source.site==='https://zenith-research.ca'&&s.source.form==='deployment-map','website_relay_invalid_submission');
 ensure(v.matrix.transactionId===websiteTransactionId(s.submissionId),'website_relay_transaction_mismatch');
 ensure(closed(m,['msgtype','body','bodySha256'])&&m.msgtype==='m.text'&&typeof m.body==='string'&&m.body.trim().length>0&&m.body.isWellFormed()&&!m.body.includes('\0')&&Buffer.byteLength(m.body,'utf8')<=8192&&m.bodySha256===sha(m.body),'website_relay_message_invalid');
 return structuredClone(v);
}
function receipt(v,submissionId,eventId){
 ensure(closed(v,['status','submissionId','eventId'])&&v.status==='matrix_accepted'&&v.submissionId===submissionId&&uuid(v.submissionId)&&id(v.eventId,'$')&&(!eventId||v.eventId===eventId),'website_relay_invalid_receipt');
 return v;
}
async function maybe(file){try{return JSON.parse(await readPrivate(file));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
async function durable(file,value){await atomic(file,value);const parent=await open(path.dirname(file),'r');try{await parent.sync();}finally{await parent.close();}}
function validateJournal(v,bound){
 ensure(closed(v,['schema','binding','submissionId','transactionId','bodySha256','content','eventId'])&&v.schema==='zenith.website-requests-journal.v1'&&same(v.binding,bound)&&uuid(v.submissionId)&&v.transactionId===websiteTransactionId(v.submissionId)&&/^[a-f0-9]{64}$/.test(v.bodySha256),'website_relay_journal_changed');
 ensure(v.content===null||v.content?.algorithm==='m.megolm.v1.aes-sha2'&&typeof v.content.ciphertext==='string'&&v.content.ciphertext.length>0&&!Object.hasOwn(v.content,'body'),'website_relay_journal_changed');
 ensure(v.eventId===null||v.content!==null&&id(v.eventId,'$'),'website_relay_journal_changed');
 return v;
}

export function websiteQueuePendingFile(directory,submissionId){
 ensure(uuid(submissionId),'website_relay_invalid_submission');
 return path.join(directory,'queue-pending',submissionId+'.json');
}

/** Called under the intake lock after the Queue adapter verifies the retained job. */
export async function scopeLegacyWebsiteQueuePending(directory,config,credentials,pending){
 validateJournal(pending,binding(config,credentials));
 const target=websiteQueuePendingFile(directory,pending.submissionId);
 await privateDirectory(path.dirname(target));
 const existing=await maybe(target);
 ensure(!existing||same(existing,pending),'website_relay_journal_changed');
 if(!existing)await durable(target,pending);
 await unlink(path.join(directory,'pending.json'));
 const parent=await open(directory,'r');
 try{await parent.sync();}finally{await parent.close();}
}

/** One claim/send/ack cycle. Reclaim the same pending submission after ambiguous outcomes. */
export async function runWebsiteRelayOnce({directory,config,credentials,submissionId,request=requestJSON,engineFactory=createChatEngine,clock=Date.now,env=process.env,allowLoopbackWebsite=false,queuePending=false}){
 ensure(path.isAbsolute(directory),'website_relay_invalid_directory');
 if(submissionId!==undefined)ensure(uuid(submissionId),'website_relay_invalid_submission');
 config=relayConfiguration(config,{allowLoopbackWebsite});relayCredentials(credentials);
 return withIntakeLock({root:directory,env},async signal=>{
  const active=()=>ensure(!signal.aborted,'website_relay_lock_lost');
  const transition=await maybe(path.join(directory,'origin-transition.json'));ensure(!transition||transition.state==='complete','website_relay_transition_incomplete');
  const bound=binding(config,credentials),bindingFile=path.join(directory,'binding.json'),receiptsDir=path.join(directory,'receipts');
  const legacyPendingFile=path.join(directory,'pending.json');
  const pendingFile=queuePending?websiteQueuePendingFile(directory,submissionId):legacyPendingFile;
  if(queuePending){
   ensure(!await maybe(legacyPendingFile),'website_relay_pending_other_submission');
   await privateDirectory(path.dirname(pendingFile));
  }
  await privateDirectory(receiptsDir);
  const previous=await maybe(bindingFile);ensure(!previous||same(previous,bound),'website_relay_identity_changed');
  if(!previous)await durable(bindingFile,bound);
  let pending=await maybe(pendingFile);if(pending)validateJournal(pending,bound);
  ensure(!pending||!submissionId||pending.submissionId===submissionId,'website_relay_pending_other_submission');
  const target=pending?.submissionId||submissionId;
  const website=async body=>{active();return request(config.websiteOrigin,route,{method:'POST',body,token:credentials.relayToken,timeout:8000,deadline:15000,emptyStatuses:[204]});};
  const response=await website({action:'claim',...(target?{submissionId:target}:{})});
  active();
  if(response.status===204)return {state:pending?'waiting_for_lease':'empty',...(pending?{submissionId:pending.submissionId}:{})};
  ensure(response.status===200,'website_relay_claim_unavailable');
  if(response.value?.status==='matrix_accepted'){
   ensure(target,'website_relay_unexpected_receipt');const acknowledged=receipt(response.value,target,pending?.eventId||undefined);
   if(pending){ensure(pending.eventId===acknowledged.eventId,'website_relay_outcome_needs_reconciliation');await durable(path.join(receiptsDir,target+'.json'),pending);await unlink(pendingFile);}
   return {state:'matrix_accepted',submissionId:target,eventId:acknowledged.eventId,hubAdmission:'not-checked'};
  }
  const lease=parseWebsiteLease(response.value,config,clock()),sid=lease.submission.submissionId;
  ensure(!target||sid===target,'website_relay_submission_mismatch');
  if(!queuePending)ensure(!await maybe(websiteQueuePendingFile(directory,sid)),'website_relay_pending_queue_submission');
  const saved=await maybe(path.join(receiptsDir,sid+'.json'));
  if(saved){validateJournal(saved,bound);ensure(saved.eventId&&saved.bodySha256===lease.message.bodySha256,'website_relay_submission_changed');pending=saved;}
  if(pending)ensure(pending.submissionId===sid&&pending.bodySha256===lease.message.bodySha256,'website_relay_submission_changed');
  else pending={schema:'zenith.website-requests-journal.v1',binding:bound,submissionId:sid,transactionId:lease.matrix.transactionId,bodySha256:lease.message.bodySha256,content:null,eventId:null};
  await durable(pendingFile,pending);active();
  if(!pending.eventId){
   const matrixOptions={token:credentials.matrixAccessToken,allowPrivateHosts:config.allowPrivateMatrixHost?[new URL(config.matrixOrigin).hostname]:[],timeout:8000,deadline:15000};
   const who=await request(config.matrixOrigin,'/_matrix/client/v3/account/whoami',matrixOptions);
   ensure(who.status===200&&who.value?.user_id===config.senderUserId&&who.value.device_id===config.deviceId&&who.value.is_guest!==true,'website_relay_matrix_identity_mismatch');active();
   if(!pending.content){
    ensure(Date.parse(lease.leaseExpiresAt)>clock(),'website_relay_lease_expired');
    const engine=await engineFactory({directory:path.join(directory,'matrix'),endpoint:config.matrixOrigin,session:{endpoint:config.matrixOrigin,userId:config.senderUserId,deviceId:config.deviceId,token:credentials.matrixAccessToken},request,allowPrivateHosts:matrixOptions.allowPrivateHosts,authorize:active});
    try{await engine.sync();active();pending.content=await engine.encrypt(config.roomId,lease.message.body);validateJournal(pending,bound);await durable(pendingFile,pending);}finally{await engine.close();}
   }
   active();ensure(Date.parse(lease.leaseExpiresAt)>clock(),'website_relay_lease_expired');
   // Persisted ciphertext, transaction, endpoint and device survive a lost HTTP reply.
   const sent=await request(config.matrixOrigin,'/_matrix/client/v3/rooms/'+enc(config.roomId)+'/send/m.room.encrypted/'+pending.transactionId,{...matrixOptions,method:'PUT',body:pending.content});
   active();ensure(sent.status===200&&id(sent.value?.event_id,'$'),'website_relay_matrix_outcome_unknown');
   pending.eventId=sent.value.event_id;await durable(pendingFile,pending);
  }
  active();ensure(Date.parse(lease.leaseExpiresAt)>clock(),'website_relay_lease_expired');
  const ack=await website({action:'ack',submissionId:sid,leaseId:lease.leaseId,homeserverOrigin:config.matrixOrigin,roomId:config.roomId,senderUserId:config.senderUserId,eventId:pending.eventId});
  ensure(ack.status===200,'website_relay_ack_unavailable');receipt(ack.value,sid,pending.eventId);active();
  await durable(path.join(receiptsDir,sid+'.json'),pending);await unlink(pendingFile);
  return {state:'matrix_accepted',submissionId:sid,eventId:pending.eventId,hubAdmission:'not-checked'};
 });
}

/** Explicit source-origin transition; keeps one bot/device, crypto store and every completed receipt. */
export async function transitionWebsiteRelayOrigin({directory,fromOrigin,toOrigin,relayToken,env=process.env,checkpoint=async()=>{}}){
 ensure(path.isAbsolute(directory)&&typeof fromOrigin==='string'&&typeof toOrigin==='string'&&fromOrigin!==toOrigin,'website_relay_invalid_transition');
 relayCredentials({relayToken,matrixAccessToken:'transition-validation-placeholder'});
 const target=endpoint(toOrigin);ensure(target.protocol==='https:'&&target.origin===toOrigin,'website_relay_https_required');
 return withIntakeLock({root:directory,env},async signal=>{
  const active=()=>ensure(!signal.aborted,'website_relay_lock_lost');
  const configFile=path.join(directory,'config.json'),credentialsFile=path.join(directory,'credentials.json'),bindingFile=path.join(directory,'binding.json'),transitionFile=path.join(directory,'origin-transition.json');
  let config=relayConfiguration(await maybe(configFile),{allowLoopbackWebsite:true}),credentials=relayCredentials(await maybe(credentialsFile)),previous=await maybe(bindingFile),transition=await maybe(transitionFile);
  ensure(previous,'website_relay_transition_binding_missing');
  ensure(!await maybe(path.join(directory,'pending.json')),'website_relay_pending_transition_denied');
  const queuePending=await readdir(path.join(directory,'queue-pending')).catch(error=>{
   if(error.code==='ENOENT')return [];
   throw error;
  });
  ensure(queuePending.length===0,'website_relay_pending_transition_denied');
  const tokenHash=sha(relayToken);
  if(transition){
   const baseKeys=['schema','id','state','fromOrigin','toOrigin','fromConfig','toConfig','fromBinding','toBinding','fromRelayTokenSha256','toRelayTokenSha256','createdAt'];
   ensure(closed(transition,[...baseKeys,...(transition.state==='complete'?['completedAt']:[])])&&transition.schema==='zenith.website-relay-origin-transition.v1'&&['prepared','complete'].includes(transition.state)&&/^[a-f0-9]{64}$/.test(transition.id),'website_relay_transition_changed');
   relayConfiguration(transition.fromConfig,{allowLoopbackWebsite:true});relayConfiguration(transition.toConfig);
   ensure(transition.fromConfig.websiteOrigin===transition.fromOrigin&&transition.toConfig.websiteOrigin===transition.toOrigin&&same(transition.toConfig,{...transition.fromConfig,websiteOrigin:transition.toOrigin})&&same(transition.fromBinding,binding(transition.fromConfig,credentials))&&same(transition.toBinding,binding(transition.toConfig,credentials))&&transition.id===sha(JSON.stringify([transition.fromOrigin,transition.toOrigin,transition.fromBinding,transition.toRelayTokenSha256])),'website_relay_transition_changed');
  }
  if(transition?.state==='complete'&&transition.fromOrigin===fromOrigin&&transition.toOrigin===toOrigin&&transition.toRelayTokenSha256===tokenHash){
   ensure(same(previous,transition.toBinding)&&same(config,transition.toConfig)&&credentials.relayToken===relayToken&&same(binding(config,credentials),transition.toBinding),'website_relay_transition_changed');
   return {state:'complete',transitionId:transition.id,fromOrigin,toOrigin,replayed:true};
  }
  if(transition?.state==='prepared'){
   ensure(transition.schema==='zenith.website-relay-origin-transition.v1'&&transition.fromOrigin===fromOrigin&&transition.toOrigin===toOrigin&&transition.toRelayTokenSha256===tokenHash,'website_relay_transition_changed');
   ensure([transition.fromConfig,transition.toConfig].some(v=>same(v,config))&&[transition.fromBinding,transition.toBinding].some(v=>same(v,previous)),'website_relay_transition_changed');
   ensure([transition.fromRelayTokenSha256,transition.toRelayTokenSha256].includes(sha(credentials.relayToken))&&binding(transition.toConfig,credentials).matrixTokenSha256===transition.toBinding.matrixTokenSha256,'website_relay_transition_changed');
  }else{
   ensure(!transition||transition.state==='complete','website_relay_transition_changed');
   ensure(config.websiteOrigin===fromOrigin&&same(previous,binding(config,credentials)),'website_relay_transition_changed');
   if(transition){
    const history=path.join(directory,'origin-transitions');await privateDirectory(history);
    const file=path.join(history,transition.id+'.json'),old=await maybe(file);ensure(!old||same(old,transition),'website_relay_transition_changed');if(!old)await durable(file,transition);
   }
   const toConfig={...config,websiteOrigin:toOrigin},toBinding={...previous,websiteOrigin:toOrigin};
   transition={schema:'zenith.website-relay-origin-transition.v1',id:sha(JSON.stringify([fromOrigin,toOrigin,previous,tokenHash])),state:'prepared',fromOrigin,toOrigin,fromConfig:config,toConfig,fromBinding:previous,toBinding,fromRelayTokenSha256:sha(credentials.relayToken),toRelayTokenSha256:tokenHash,createdAt:new Date().toISOString()};
   active();await durable(transitionFile,transition);await checkpoint('prepared');
  }
  active();await durable(configFile,transition.toConfig);await checkpoint('config');
  active();await durable(bindingFile,transition.toBinding);await checkpoint('binding');
  active();await durable(credentialsFile,{...credentials,relayToken});await checkpoint('credentials');
  active();await durable(transitionFile,{...transition,state:'complete',completedAt:new Date().toISOString()});await checkpoint('complete');
  return {state:'complete',transitionId:transition.id,fromOrigin,toOrigin,replayed:false};
 });
}
