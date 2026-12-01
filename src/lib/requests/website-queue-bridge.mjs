/** Private Preview bridge; Vercel OIDC remains on Vercel and Matrix keys remain local. */
import {requestJSON} from '../setup/network.mjs';
import {websiteQueueConfiguration} from './website-queue.mjs';
const ensure=(ok,code)=>{if(!ok)throw Object.assign(Error(code),{code});};
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const opaque=v=>typeof v==='string'&&v.length>0&&v.length<=8192&&!/[\s\x00-\x1f\x7f]/u.test(v);
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const route='/api/requests/queue-preview/v1';
const queueMessageId=v=>typeof v==='string'&&v.length>0&&v.length<=256&&!/[\s\p{Cc}]/u.test(v)&&v!=='.'&&v!=='..';
export function websiteQueueBridgeCredentials(value,now=Date.now()){
 ensure(closed(value,['schema','token','expiresAt','protectionBypass'])&&value.schema==='zenith.website-queue-bridge-credential.v1'&&typeof value.token==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value.token)&&typeof value.expiresAt==='string'&&Date.parse(value.expiresAt)>now+5000&&Date.parse(value.expiresAt)<=now+7200000&&opaque(value.protectionBypass)&&value.protectionBypass.length>=20,'website_queue_bridge_invalid_credentials');
 return structuredClone(value);
}
export function createWebsiteQueueBridgeClient({profile,websiteOrigin,credentials,submissionId,request=requestJSON,clock=Date.now}){
 profile=websiteQueueConfiguration(profile);credentials=websiteQueueBridgeCredentials(credentials,clock());
 ensure(/^https:\/\/[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.vercel\.app$/.test(websiteOrigin)&&uuid(submissionId),'website_queue_bridge_invalid_binding');
 const call=body=>{websiteQueueBridgeCredentials(credentials,clock());return request(websiteOrigin,route,{method:'POST',body,token:credentials.token,vercelProtectionBypass:credentials.protectionBypass,timeout:12000,deadline:20000,emptyStatuses:[204]});};
 return {receive:async(topic,group,handler,options)=>{
  ensure(topic===profile.topic&&group===profile.consumerGroup&&closed(options,['messageId','visibilityTimeoutSeconds'])&&queueMessageId(options.messageId)&&options.visibilityTimeoutSeconds===300&&typeof handler==='function','website_queue_bridge_target_mismatch');
  let body={schema:'zenith.website-queue-action.v1',action:'claim',submissionId,messageId:options.messageId};
  let response=await call(body);
  if(response.status===409&&response.value?.error==='duplicate_message'){
   const duplicate=response.value;
   ensure(closed(duplicate,['error','originalMessageId'])&&queueMessageId(duplicate.originalMessageId)&&duplicate.originalMessageId!==body.messageId,'website_queue_bridge_invalid_duplicate');
   body={...body,messageId:duplicate.originalMessageId};
   response=await call(body);
   ensure(response.status!==409||response.value?.error!=='duplicate_message','website_queue_bridge_duplicate_chain');
  }
  if(response.status===404&&response.value?.error==='message_not_found')return {ok:false,reason:'not_found'};
  if(response.status===409&&response.value?.error==='message_unavailable')return {ok:false,reason:'not_available'};
  ensure(response.value?.error!=='delivery_mismatch'||response.status!==409,'website_queue_bridge_delivery_mismatch');
  if(response.status===410)return {ok:false,reason:'already_processed'};
  ensure(response.status===200,'website_queue_bridge_unavailable');const v=response.value;
  ensure(closed(v,['schema','status','submissionId','messageId','receiptHandle','metadata','job'])&&v.schema==='zenith.website-queue-claim.v1'&&v.status==='leased'&&v.submissionId===submissionId&&v.messageId===body.messageId&&opaque(v.receiptHandle),'website_queue_bridge_invalid_lease');
  const m=v.metadata;ensure(closed(m,['deploymentId','topic','region','consumerGroup','deliveryCount','timestamp','expiresAt','leaseExpiresAt'])&&m.deploymentId===profile.deploymentId&&m.topic===profile.topic&&m.consumerGroup===group&&m.region===profile.region&&typeof m.timestamp==='string'&&typeof m.expiresAt==='string'&&typeof m.leaseExpiresAt==='string'&&Number.isFinite(Date.parse(m.leaseExpiresAt))&&Date.parse(m.leaseExpiresAt)>clock()+5000&&Date.parse(m.leaseExpiresAt)<=Math.min(Date.parse(m.expiresAt),Date.parse(credentials.expiresAt),clock()+300000),'website_queue_bridge_metadata_mismatch');
  // The existing relay handler validates the job and fsyncs Matrix's receipt before returning.
  await handler(v.job,{messageId:v.messageId,deliveryCount:m.deliveryCount,topicName:m.topic,consumerGroup:m.consumerGroup,region:m.region,createdAt:new Date(m.timestamp),expiresAt:new Date(m.leaseExpiresAt)});
  const ack=await call({...body,action:'ack',receiptHandle:v.receiptHandle});ensure(ack.status===204,'website_queue_bridge_ack_unavailable');return {ok:true};
 }};
}
