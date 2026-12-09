/** Private persistent E2EE worker implementation. Never imported by browser code. */
import path from 'node:path';
import {open,lstat,unlink} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {privateDirectory,readPrivate,atomic} from '../setup/state.mjs';
import {check} from '../setup/catalog.mjs';
import {loadNativeBinding} from './candidate-native.mjs';
import {toDeviceJournal} from './to-device-journal.mjs';
import {createDeviceSharing} from './sharing.mjs';
import {readAuthenticatedCaseEvent} from './case-matrix-evidence.mjs';
import {checkedCaseEncryptionSelection,checkManagedCaseAccount,checkedCaseCiphertext} from './case-dispatch-encryption.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const enc=v=>encodeURIComponent(v).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
export function sdkRoute(route,query){
 check(route,typeof route==='string'&&/^\/_matrix\/client\/(?:v3|r0|v1)\//.test(route)&&!/[?#]/.test(route),'matrix_chat_invalid_route');
 const pathname=route.split('/').map(p=>enc(decodeURIComponent(p))).join('/'),qs=new URLSearchParams();
 for(const [k,v] of Object.entries(query||{})){if(v===undefined||v===null)continue;check(v,['string','number','boolean'].includes(typeof v),'matrix_chat_invalid_query');qs.set(k,String(v));}
 return pathname+(qs.size?'?'+qs:'');
}
export function allowedSdkRequest(method,route){
 const plain=route.split('?')[0];
 const read=/^\/_matrix\/client\/(?:v3|r0|v1)\/(?:account\/whoami|sync|rooms\/[^/]+\/(?:state(?:\/.*)?|members|joined_members|messages|event\/[^/]+))$/.test(plain);
 const keys=/^\/_matrix\/client\/(?:v3|r0)\/(?:keys\/(?:query|upload|claim|signatures\/upload)|sendToDevice\/[^/]+\/[^/]+)$/.test(plain);
 return method==='GET'&&read||['POST','PUT'].includes(method)&&keys;
}
export async function createSdkEngine({directory,endpoint,session,request}){
 const native=await loadNativeBinding();
 const imported=await import('@vector-im/matrix-bot-sdk'),sdk=imported.default||imported;
 sdk.LogService.setLogger({trace(){},debug(){},info(){},warn(){},error(){}});
 let encryptionMembers=null;
 class BoundClient extends sdk.MatrixClient{
  async getRoomMembersByMembership(roomId,membership,atToken){
   if(encryptionMembers?.roomId===roomId)return encryptionMembers.members.filter(m=>m.effectiveMembership===membership);
   return super.getRoomMembersByMembership(roomId,membership,atToken);
  }
  async doRequest(method,route,query=null,body=null,_timeout,raw,contentType='application/json',noEncoding){
   check(route,!raw&&!noEncoding&&contentType==='application/json'&&allowedSdkRequest(method,route),'matrix_chat_sdk_action_denied');
   const response=await request(endpoint,sdkRoute(route,query),{method,body:body===null?undefined:body});
   if(response.status<200||response.status>=300)throw new sdk.MatrixError({errcode:response.value?.errcode||'M_UNKNOWN',error:'Matrix request failed'},response.status,{});
   return response.value;
  }
 }
 await privateDirectory(directory);await privateDirectory(path.join(directory,'crypto'));await privateDirectory(path.join(directory,'crypto',sha(session.deviceId)));
 const binding={endpoint,userId:session.userId,deviceId:session.deviceId},metadataFile=path.join(directory,'identity.json');let metadata;
 try{metadata=JSON.parse(await readPrivate(metadataFile));check(metadata,JSON.stringify(metadata.binding)===JSON.stringify(binding),'matrix_chat_crypto_binding_changed');}catch(e){if(e.code!=='ENOENT')throw e;}
 const probe=new BoundClient(endpoint,session.token),keys=await probe.doRequest('POST','/_matrix/client/v3/keys/query',null,{device_keys:{[session.userId]:[session.deviceId]}}),remote=keys.device_keys?.[session.userId]?.[session.deviceId]?.keys||{};
 let storeExists=false;try{const s=await lstat(path.join(directory,'crypto',sha(session.deviceId),'matrix-sdk-crypto.sqlite3'));check(s,s.isFile()&&!s.isSymbolicLink(),'matrix_chat_crypto_store_unsafe');storeExists=true;}catch(e){if(e.code!=='ENOENT')throw e;}
 check(remote,(!storeExists||metadata)&&(storeExists||(!metadata?.ready&&!Object.keys(remote).length)),'matrix_chat_crypto_store_missing');
 if(metadata?.ed25519&&remote['ed25519:'+session.deviceId])check(remote,metadata.ed25519===remote['ed25519:'+session.deviceId],'matrix_chat_crypto_identity_changed');
 const ownerFile=path.join(directory,'owner.json');let owner;
 try{owner=await open(ownerFile,'wx',0o600);}catch(e){
  if(e.code!=='EEXIST')throw e;const previous=JSON.parse(await readPrivate(ownerFile));let alive=true;
  try{process.kill(previous.pid,0);}catch(err){if(err.code==='ESRCH')alive=false;}
  check(previous,!alive,'matrix_chat_crypto_in_use');await unlink(ownerFile);owner=await open(ownerFile,'wx',0o600);
 }
 await owner.writeFile(JSON.stringify({pid:process.pid}));await owner.close();
 // On any initialization failure this worker exits. Its stale owner is reclaimed only after it is dead.
 await atomic(metadataFile,{binding,ready:metadata?.ready||false,...(metadata?.ed25519?{ed25519:metadata.ed25519}:{})});
 const syncFile=path.join(directory,'sync.json');try{await readPrivate(syncFile);}catch(e){if(e.code!=='ENOENT')throw e;await atomic(syncFile,{});}
 const cryptoStore=new sdk.RustSdkCryptoStorageProvider(path.join(directory,'crypto'),native.StoreType.Sqlite),storage=new sdk.SimpleFsStorageProvider(syncFile),client=new BoundClient(endpoint,session.token,storage,cryptoStore);
 await client.crypto.prepare();
 if(remote['ed25519:'+session.deviceId])check(remote,client.crypto.clientDeviceEd25519===remote['ed25519:'+session.deviceId],'matrix_chat_crypto_identity_changed');
 if(remote['curve25519:'+session.deviceId])check(remote,client.crypto.engine.machine.identityKeys.curve25519.toBase64()===remote['curve25519:'+session.deviceId],'matrix_chat_crypto_identity_changed');
 if(metadata?.curve25519)check(metadata,metadata.curve25519===client.crypto.engine.machine.identityKeys.curve25519.toBase64(),'matrix_chat_crypto_identity_changed');
 await atomic(metadataFile,{binding,ready:true,ed25519:client.crypto.clientDeviceEd25519,curve25519:client.crypto.engine.machine.identityKeys.curve25519.toBase64()});
 const rust=client.crypto.engine;
 const deliver=toDeviceJournal(path.join(directory,'to-device-journal'),r=>client.doRequest('PUT','/_matrix/client/v3/sendToDevice/'+enc(r.eventType)+'/'+enc(r.id),null,r.body));
 // Preserve the native transaction ID on the wire, including after a lost reply.
 rust.processToDeviceRequest=async r=>{const response=await deliver({id:r.txnId,eventType:r.eventType,body:JSON.parse(r.body)});await rust.machine.markRequestAsSent(r.txnId,3,JSON.stringify(response));};
 const sharing=await createDeviceSharing({machine:rust.machine,directory,session,endpoint,native,deliver:async r=>{const response=await deliver(r);await rust.machine.markRequestAsSent(r.id,3,JSON.stringify(response));return response;},authorize:authorizeRoom,signature:async r=>{
  if(r.type===1)await rust.processKeysQueryRequest(r);else if(r.type===2)await rust.processKeysClaimRequest(r);else if(r.type===4)await rust.processSignatureUploadRequest(r);else throw Error('matrix_chat_sdk_action_denied');
 }});
 const decryptedRequests=[];client.on('to_device.decrypted',value=>{try{const e=typeof value==='string'?JSON.parse(value):value;if(e?.type==='m.room_key_request')decryptedRequests.push(e);}catch{}});
 async function authorizeRoom(roomId){const members=await client.getAllRoomMembers(roomId);check(members,members.some(m=>m.membershipFor===session.userId&&m.effectiveMembership==='join'),'matrix_chat_key_room_denied');const config=await client.getRoomStateEventContent(roomId,'m.room.encryption','');check(config,config.algorithm==='m.megolm.v1.aes-sha2','matrix_chat_key_room_denied');}
 async function encryptRoomMessage(roomId,content,recipient){
  const config=await client.getRoomStateEventContent(roomId,'m.room.encryption','');check(config,config.algorithm==='m.megolm.v1.aes-sha2','matrix_chat_encryption_unsupported');
  let historyVisibility='joined';try{historyVisibility=(await client.getRoomStateEventContent(roomId,'m.room.history_visibility','')).history_visibility||'joined';}catch(e){if(e.errcode!=='M_NOT_FOUND')throw e;}
  const members=await client.getAllRoomMembers(roomId);
  check(members,members.some(m=>m.membershipFor===session.userId&&m.effectiveMembership==='join'),'matrix_chat_not_joined');
  if(recipient!==undefined)check(members,members.some(m=>m.membershipFor===recipient&&m.effectiveMembership==='join'),'matrix_chat_case_encryption_unreviewed');
  await cryptoStore.storeRoom(roomId,{...config,historyVisibility});
  encryptionMembers={roomId,members};
  try{return await client.crypto.encryptRoomEvent(roomId,'m.room.message',content);}finally{encryptionMembers=null;}
 }
 return {
  async devices(){return sharing.view();},
  // Internal counterpart for a compatible requester. The browser controller does
  // not accept arbitrary room/session identifiers through its device-action DTO.
  async requestRoomKey({device,roomId,sessionId,senderKey}){
   check(device,sharing.supported,'matrix_chat_verification_runtime_required');await sharing.prepare();await authorizeRoom(roomId);
   const r=JSON.parse(await rust.machine.hubRequestRoomKey(device.deviceId,device.ed25519,device.curve25519,roomId,sessionId,senderKey));
   const response=await deliver(r);await rust.machine.markRequestAsSent(r.id,3,JSON.stringify(response));return {requestId:r.id};
  },
  async deviceAction(action){return action.operation==='retry'?sharing.retry(action.actionId,action.device):sharing.act(action);},
  async sync(){
   const filter=JSON.stringify({presence:{types:[]},account_data:{types:[]},room:{timeline:{limit:0},state:{types:['m.room.name','m.room.create','m.room.encryption','m.room.member','m.room.history_visibility'],lazy_load_members:true},ephemeral:{types:[]},account_data:{types:[]}}});
   const data=await client.doRequest('GET','/_matrix/client/v3/sync',{timeout:0,filter,...(storage.getSyncToken()?{since:storage.getSyncToken()}:{})});
   check(data,typeof data.next_batch==='string','matrix_chat_sync_incomplete');
   await sharing.prepare();decryptedRequests.length=0;
   const allowed=(data.to_device?.events||[]).filter(e=>!e.type?.startsWith('m.key.verification.')||e.sender===session.userId);
   await client.crypto.updateSyncData(allowed,data.device_one_time_keys_count||{},data.device_unused_fallback_key_types||[],data.device_lists?.changed||[],data.device_lists?.left||[]);
   await sharing.observe({to_device:{events:[...allowed,...decryptedRequests.splice(0)]}},false);
   for(const [roomId,room] of Object.entries(data.rooms?.join||{}))for(const event of room.state?.events||[])await client.crypto.onRoomEvent(roomId,event);
   // Persist public pending-flow evidence as well as keys before acknowledgement.
   // After restart it becomes an explicit interruption, never resumable SAS consent.
   if(sharing.supported)await sharing.view();
   // Room keys are committed before their delivery cursor is acknowledged.
   storage.setSyncToken(data.next_batch);
   return {rooms:{invite:data.rooms?.invite||{}},observedAt:new Date().toISOString()};
  },
  async decrypt(event,roomId){return (await client.crypto.decryptRoomEvent(new sdk.EncryptedRoomEvent(event),roomId)).raw;},
  async readCaseEvent(sourceEvent){return readAuthenticatedCaseEvent({client,machine:rust.machine,native,endpoint,session,sourceEvent});},
  async encrypt(roomId,body){return encryptRoomMessage(roomId,{msgtype:'m.text',body});},
  async encryptCase(value){
   const {account,route,content}=checkedCaseEncryptionSelection(value);
   checkManagedCaseAccount(account,endpoint,session);
   const who=await client.doRequest('GET','/_matrix/client/v3/account/whoami');
   check(who,who?.user_id===session.userId&&who.device_id===session.deviceId,'matrix_chat_account_changed');
   const ciphertext=await encryptRoomMessage(route.room_id,content,route.matrix_user_id);
   const recipient=await client.getRoomStateEventContent(route.room_id,'m.room.member',route.matrix_user_id);
   check(recipient,recipient?.membership==='join','matrix_chat_case_encryption_unreviewed');
   return checkedCaseCiphertext(ciphertext,session.deviceId);
  }
 };
}
