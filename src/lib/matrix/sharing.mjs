/** Private, responder-first device verification and approved room-key forwarding. */
import path from 'node:path';
import {createHash} from 'node:crypto';
import {atomic,readPrivate} from '../setup/state.mjs';
import {check} from '../setup/catalog.mjs';
const hash=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const bounded=v=>typeof v==='string'&&v.length>0&&v.length<=512;
export async function createDeviceSharing({machine,directory,session,endpoint=session.endpoint||null,native,deliver,signature,authorize,clock=Date.now}){
 const supported=typeof machine.hubVerifications==='function'&&typeof machine.hubForwardRoomKey==='function';
 const binding={endpoint,userId:session.userId,deviceId:session.deviceId},file=path.join(directory,'device-sharing.json');let approved=[],saved={schema:'zenith.hub-matrix-device-sharing.v1',binding,requests:[],actions:{},activeFlows:[]};
 try{saved=JSON.parse(await readPrivate(file));check(saved,saved.schema==='zenith.hub-matrix-device-sharing.v1'&&JSON.stringify(saved.binding)===JSON.stringify(binding)&&Array.isArray(saved.requests)&&saved.actions&&typeof saved.actions==='object','matrix_chat_sharing_state_invalid');}catch(e){if(e.code!=='ENOENT')throw e;}
 // SAS state is ephemeral. A persisted consent cannot approve a new flow after restart.
 for(const a of Object.values(saved.actions))if(a.kind==='verification'&&a.state!=='complete')a.state='expired';let flows=(saved.activeFlows||[]).map(f=>({...f,state:'interrupted',emoji:null,decimals:null}));
 const persist=()=>atomic(file,saved);
 async function devices(){return supported?JSON.parse(await machine.hubDevices()):[];}
 async function peer(target){const d=(await devices()).find(d=>d.deviceId===target.deviceId);check(d,d&&d.userId===session.userId&&d.deviceId!==session.deviceId&&!d.deleted&&d.ed25519===target.ed25519&&d.curve25519===target.curve25519,'matrix_chat_device_changed');return d;}
 async function refreshKeys(){if(!supported)return;const q=machine.queryKeysForUsers([new native.UserId(session.userId)]);await signature(q);}
 async function observe(data,refresh=true){
  if(!supported)return;
  if(refresh)await refreshKeys();const own=await devices();
  for(const event of (data.to_device?.events||[]).slice(0,100)){
   if(event.type!=='m.room_key_request'||event.sender!==session.userId)continue;
   const c=event.content||{},d=own.find(d=>d.deviceId===c.requesting_device_id),id=hash([event.sender,c.requesting_device_id,c.request_id]);
   if(c.action==='request_cancellation'){const r=saved.requests.find(r=>r.id===id);if(r&&r.state==='requested')r.state='cancelled';continue;}
   if(c.action!=='request'||!bounded(c.request_id)||!d||d.deleted||d.deviceId===session.deviceId||!d.ed25519||!d.curve25519||c.body?.algorithm!=='m.megolm.v1.aes-sha2'||![c.body?.room_id,c.body?.session_id,c.body?.sender_key].every(bounded))continue;
   const contentHash=hash(c.body),existing=saved.requests.find(r=>r.id===id);
   if(existing){if(existing.contentHash!==contentHash)existing.state='changed';continue;}
   saved.requests.push({id,contentHash,requestId:c.request_id,device:d,roomId:c.body.room_id,sessionId:c.body.session_id,senderKey:c.body.sender_key,at:clock(),expires:clock()+300000,state:'requested'});
  }
  saved.requests=saved.requests.filter(r=>clock()-r.at<86400000).slice(-100);
  for(const r of saved.requests)if(r.state==='requested'&&r.expires<clock())r.state='expired';
  await persist();
 }
 async function view(){
  if(!supported)return {supported:false,devices:[],flows:[],requests:[],reason:'matrix_chat_verification_runtime_required'};
  const current=JSON.parse(await machine.hubVerifications(approved));
  for(const request of current.outgoing)await deliver(request);
  // Each flow carries an exact SDK-derived peer key binding. SDK Done and peer trust
  // are separate outcomes; cross-signing status is never substituted for either.
  const previous=flows,own=await devices();
  flows=current.flows.map(f=>{const old=previous.find(old=>old.flowId===f.flowId),device=f.device||old?.device;return {...f,device,at:old?.at||clock(),state:f.state==='done'?(f.device?.verified?'verified':'trust-unconfirmed'):f.state};}).filter(f=>f.device);
  for(const old of previous)if(!flows.some(f=>f.flowId===old.flowId)){
   const d=own.find(d=>d.deviceId===old.device.deviceId),same=d&&!d.deleted&&d.ed25519===old.device.ed25519&&d.curve25519===old.device.curve25519;
   const state=!same?'device-changed':['requested','accepted','comparing','awaiting-peer'].includes(old.state)?'interrupted':old.state==='verified'&&!d.verified?'trust-unconfirmed':old.state;
   flows.push({...old,state,emoji:null,decimals:null});
  }
  flows=flows.sort((a,b)=>a.at-b.at).slice(-32);
  saved.activeFlows=flows.filter(f=>['requested','accepted','comparing','awaiting-peer'].includes(f.state)).map(({emoji,decimals,...f})=>f);
  await persist();
  return {supported:true,devices:own,flows,pending:Object.entries(saved.actions).filter(([,a])=>a.state==='sending').map(([actionId,a])=>({actionId,device:a.device,roomId:a.roomId||null})),requests:saved.requests.map(r=>{
   const d=own.find(d=>d.deviceId===r.device.deviceId),unchanged=d&&d.ed25519===r.device.ed25519&&d.curve25519===r.device.curve25519&&!d.deleted;
   const state=r.state==='requested'&&r.expires<clock()?'expired':r.state;
   return {id:r.id,device:r.device,roomId:r.roomId,state,expires:r.expires,canShare:state==='requested'&&!!unchanged&&d.verified};
  })};
 }
 async function act(action){
  check(action,supported,'matrix_chat_verification_runtime_required');
  check(action,/^[a-z]+_[a-f0-9-]{36}$/.test(action.actionId||''),'matrix_chat_invalid_device_action');
  await refreshKeys();const d=await peer(action.device),digest=hash(action),previous=saved.actions[action.actionId];
  if(previous){check(previous,previous.digest===digest,'matrix_chat_device_transaction_changed');check(previous,previous.state==='complete','matrix_chat_device_action_unknown');return view();}
  // Persist the user's intent before touching crypto. Interrupted SAS is never
  // reconstructed from this metadata. Private comparison values are not retained.
  saved.actions[action.actionId]={digest,state:'preparing',device:d,kind:['share','deny'].includes(action.operation)?'sharing':'verification',at:clock()};
  saved.actions=Object.fromEntries(Object.entries(saved.actions).slice(-100));await persist();
  if(action.operation==='share'||action.operation==='deny'){
   const r=saved.requests.find(r=>r.id===action.requestId);
   check(r,r&&r.state==='requested'&&r.expires>=clock()&&r.device.deviceId===d.deviceId&&r.device.ed25519===d.ed25519&&r.device.curve25519===d.curve25519,'matrix_chat_key_request_changed');
   if(action.operation==='share'){
    check(d,d.verified,'matrix_chat_device_unverified');
    // Caller must supply freshly checked room eligibility, not a UI assertion.
    check(authorize,typeof authorize==='function','matrix_chat_key_room_denied');
    const claim=await machine.getMissingSessions([new native.UserId(session.userId)]);if(claim)await signature(claim);
    await authorize(r.roomId,d);await peer(d);
    const outgoing=JSON.parse(await machine.hubForwardRoomKey(d.deviceId,d.ed25519,d.curve25519,r.roomId,r.sessionId,r.senderKey));
    // Native returns only ciphertext. Retain it before any transmission.
    saved.actions[action.actionId]={digest,state:'sending',kind:'sharing',device:d,roomId:r.roomId,requestId:r.id,expires:r.expires,outgoing,at:clock()};await persist();
    await deliver(outgoing);r.state='shared';
   }else r.state='denied';
  }else{
   check(action,['request','accept','match','mismatch','cancel','start'].includes(action.operation),'matrix_chat_invalid_device_action');
   const f=flows.find(f=>f.flowId===action.flowId);
   if(action.operation!=='request')check(f,f&&f.device.deviceId===d.deviceId&&f.device.ed25519===d.ed25519&&f.device.curve25519===d.curve25519,'matrix_chat_device_changed');
   if(action.operation==='match')check(f,f.state==='comparing','matrix_chat_invalid_verification_state');
   const result=JSON.parse(await machine.hubVerificationAction(d.deviceId,d.ed25519,d.curve25519,action.flowId||'',action.operation));
   if(['accept','request'].includes(action.operation))approved=[...new Set([...approved,result.flowId])].slice(-32);
   saved.actions[action.actionId]={digest,state:'sending',kind:'verification',device:d,outgoing:result.outgoing,signature:result.signature,at:clock()};await persist();
   for(const outgoing of result.outgoing)await deliver(outgoing);
   if(result.signature)await signature({type:4,body:JSON.stringify(result.signature),id:action.actionId});
  }
  saved.actions[action.actionId]={digest,state:'complete',at:clock()};await persist();return view();
 }
 // Retry only recorded exact envelopes; never replay a Match or native encryption.
 async function retry(actionId,target){
  await refreshKeys();
  const a=saved.actions[actionId];check(a,a?.state==='sending','matrix_chat_device_action_unknown');
  const d=await peer(target);check(d,a.device.deviceId===d.deviceId&&a.device.ed25519===d.ed25519&&a.device.curve25519===d.curve25519,'matrix_chat_device_changed');
  if(a.kind==='sharing'){check(d,d.verified&&a.expires>=clock()&&saved.requests.some(r=>r.id===a.requestId&&r.state==='requested'),'matrix_chat_key_request_changed');await authorize(a.roomId,d);}
  for(const request of Array.isArray(a.outgoing)?a.outgoing:[a.outgoing])await deliver(request);
  if(a.signature)await signature({type:4,body:JSON.stringify(a.signature),id:actionId});
  if(a.kind==='sharing')saved.requests.find(r=>r.id===a.requestId).state='shared';
  a.state='complete';delete a.outgoing;await persist();return view();
 }
 return {supported,prepare:refreshKeys,observe,view,act,retry};
}
