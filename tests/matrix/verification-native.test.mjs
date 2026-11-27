/** Opt-in native qualification: disposable machines, never live credentials/stores. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const candidate=process.env.ZENITH_MATRIX_VERIFICATION_CANDIDATE;
test('native own-device SAS: pre-accept cancellation, exact peer trust, no-master flow and persistent identity',{skip:!candidate},async t=>{
 const manifest=JSON.parse(await fs.readFile(candidate,'utf8')),n=createRequire(import.meta.url)(manifest.file),root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-sas-'));
 const user='@owner:fixture.invalid',peers=[];const wire=[];let signing=null;
 const queryReply=()=>({device_keys:{[user]:Object.fromEntries(peers.filter(p=>p.keys).map(p=>[p.id,p.keys]))},master_keys:signing?{[user]:signing.master_key}:{},self_signing_keys:signing?{[user]:signing.self_signing_key}:{},user_signing_keys:signing?{[user]:signing.user_signing_key}:{},failures:{}});
 for(const id of ['HUB','PEER','UNVERIFIED']){const m=await n.OlmMachine.initialize(new n.UserId(user),new n.DeviceId(id),path.join(root,id));peers.push({id,m,keys:null,otk:{},queue:[],approved:[]});}
 const [a,b,c]=peers;
 async function queue(from,r){wire.push({from:from.id,type:r.eventType,actions:Object.values(r.body.messages).flatMap(ds=>Object.values(ds).map(c=>c.action))});for(const [u,devices] of Object.entries(r.body.messages))for(const [id,content] of Object.entries(devices))for(const p of peers)if(u===user&&(id==='*'||id===p.id))p.queue.push({sender:user,type:r.eventType,content});}
 async function drain(p){
  for(const r of await p.m.outgoingRequests()){
   const body=JSON.parse(r.body);let response={};
   if(r.type===0){if(body.device_keys)p.keys=body.device_keys;Object.assign(p.otk,body.one_time_keys||{});response={one_time_key_counts:{signed_curve25519:Object.keys(p.otk).length}};}
   else if(r.type===1)response=queryReply();
   else if(r.type===2){const keys={};for(const [u,devices] of Object.entries(body.one_time_keys||{})){keys[u]={};for(const id of Object.keys(devices)){const other=peers.find(p=>p.id===id),key=Object.keys(other?.otk||{})[0];if(key){keys[u][id]={[key]:other.otk[key]};delete other.otk[key];}}}response={one_time_keys:keys};}
   else if(r.type===3)await queue(p,{id:r.txnId,eventType:r.eventType,body});
   else if(r.type===4)response={failures:{}}; // Public signatures, never account secrets.
   else assert.fail('Unexpected native request type '+r.type);
   await p.m.markRequestAsSent(r.txnId||r.id,r.type,JSON.stringify(response));
  }
 }
 async function pump(rounds=4){for(let i=0;i<rounds;i++)for(const p of peers){if(p.queue.length)await p.m.receiveSyncChanges(JSON.stringify(p.queue.splice(0)),new n.DeviceLists([],[]),{signed_curve25519:Object.keys(p.otk).length},[]);for(const r of JSON.parse(await p.m.hubVerifications(p.approved)).outgoing)await queue(p,r);await drain(p);}}
 const device=async(from,to)=>JSON.parse(await from.m.hubDevices()).find(d=>d.deviceId===to.id);
 const invoke=async(from,to,flow,action)=>{const d=await device(from,to),r=JSON.parse(await from.m.hubVerificationAction(d.deviceId,d.ed25519,d.curve25519,flow,action));if(['accept','request'].includes(action))from.approved.push(r.flowId);for(const o of r.outgoing)await queue(from,o);return r.flowId;};
 try{
  for(const p of peers)await drain(p);
  for(const p of peers){const q=p.m.queryKeysForUsers([new n.UserId(user)]);await p.m.markRequestAsSent(q.id,1,JSON.stringify(queryReply()));}
  const declined=await invoke(a,b,'','request');await pump();assert.equal(JSON.parse(await b.m.hubVerifications([])).flows.find(f=>f.flowId===declined).state,'requested');
  await invoke(b,a,declined,'cancel');await pump();assert.equal(JSON.parse(await a.m.hubVerifications(a.approved)).flows.find(f=>f.flowId===declined).state,'cancelled');
  const flow=await invoke(b,a,'','request');await pump();await invoke(a,b,flow,'accept');await pump();await pump(8);
  const fa=JSON.parse(await a.m.hubVerifications(a.approved)).flows.find(f=>f.flowId===flow),fb=JSON.parse(await b.m.hubVerifications(b.approved)).flows.find(f=>f.flowId===flow);
  assert.equal(fa.state,'comparing',JSON.stringify(wire.filter(r=>r.type==='m.key.verification.cancel')));assert.deepEqual(fa.emoji,fb.emoji);assert.deepEqual(fa.decimals,fb.decimals);
  assert.equal((await device(a,b)).verified,false);await invoke(a,b,flow,'match');await invoke(b,a,flow,'match');await pump(6);
  assert.equal((await device(a,b)).verified,true);assert.equal((await device(b,a)).verified,true);assert.equal((await device(a,c)).verified,false);
  assert.equal(wire.some(r=>r.type.startsWith('m.secret.')),false);
  async function claim(p){const r=await p.m.getMissingSessions([new n.UserId(user)]);if(!r)return;const body=JSON.parse(r.body),keys={};for(const [u,ds] of Object.entries(body.one_time_keys)){keys[u]={};for(const id of Object.keys(ds)){const other=peers.find(p=>p.id===id),k=Object.keys(other?.otk||{})[0];if(k){keys[u][id]={[k]:other.otk[k]};delete other.otk[k];}}}await p.m.markRequestAsSent(r.id,2,JSON.stringify({one_time_keys:keys}));}
  for(const [source,target] of [[a,b],[b,a]]){
   const room='!forward-'+source.id+':fixture.invalid',roomId=new n.RoomId(room);await claim(source);
   // Deliberately withhold normal distribution: decryption must require forwarding.
   for(const r of await source.m.shareRoomKey(roomId,[new n.UserId(user)],new n.EncryptionSettings()))await source.m.markRequestAsSent(r.txnId,3,'{}');
   const body='Current session forwarded from '+source.id,content=JSON.parse(await source.m.encryptRoomEvent(roomId,'m.room.message',JSON.stringify({msgtype:'m.text',body})));
   const event=JSON.stringify({type:'m.room.encrypted',event_id:'$forward-'+source.id,room_id:room,sender:user,origin_server_ts:Date.now(),content});
   await assert.rejects(target.m.decryptRoomEvent(event,roomId));
   const from=await device(target,source),to=await device(source,target);
   const request=JSON.parse(await target.m.hubRequestRoomKey(from.deviceId,from.ed25519,from.curve25519,room,content.session_id,content.sender_key));
   assert.deepEqual(Object.keys(request.body.messages[user]),[source.id]);await queue(target,request);await pump();
   const unverified=await device(source,c);await assert.rejects(source.m.hubForwardRoomKey(unverified.deviceId,unverified.ed25519,unverified.curve25519,room,content.session_id,content.sender_key));
   const forwarded=JSON.parse(await source.m.hubForwardRoomKey(to.deviceId,to.ed25519,to.curve25519,room,content.session_id,content.sender_key));
   assert.equal(forwarded.eventType,'m.room.encrypted');assert.deepEqual(Object.keys(forwarded.body.messages[user]),[target.id]);assert.doesNotMatch(JSON.stringify(forwarded),/session_key|Current session/);
   await queue(source,forwarded);await pump();assert.equal(JSON.parse((await target.m.decryptRoomEvent(event,roomId)).event).content.body,body);
  }
  assert.ok(wire.some(r=>r.type==='m.room_key_request'&&r.actions.includes('request_cancellation')));
  // Own-identity SAS used to queue backup/cross-signing secret requests. Supply
  // a real public identity while the Hub lacks its private secrets and backup key.
  signing=JSON.parse((await b.m.bootstrapCrossSigning(false)).uploadSigningKeysReq);
  for(const p of peers){const q=p.m.queryKeysForUsers([new n.UserId(user)]);await p.m.markRequestAsSent(q.id,1,JSON.stringify(queryReply()));}
  const identityFlow=await invoke(b,a,'','request');await pump();await invoke(a,b,identityFlow,'accept');await pump(8);
  assert.equal(JSON.parse(await a.m.hubVerifications(a.approved)).flows.find(f=>f.flowId===identityFlow).state,'comparing');
  await invoke(a,b,identityFlow,'match');await invoke(b,a,identityFlow,'match');await pump(6);
  assert.equal(JSON.parse(await a.m.hubVerifications(a.approved)).flows.find(f=>f.flowId===identityFlow).state,'done');
  assert.equal((await b.m.crossSigningStatus()).hasMaster,true);assert.equal((await device(b,a)).verified,true);
  assert.equal((await a.m.crossSigningStatus()).hasMaster,false);assert.equal((await a.m.getBackupKeys()).decryptionKeyBase64==null,true);
  assert.equal(wire.some(r=>r.type.startsWith('m.secret.')),false);
  await pump(4);const beforeSecretRequest=wire.length;
  b.queue.push({sender:user,type:'m.secret.request',content:{action:'request',name:'m.cross_signing.master',requesting_device_id:a.id,request_id:'fixture-secret-request'}});await pump(4);
  assert.equal(wire.slice(beforeSecretRequest).some(r=>r.type==='m.room.encrypted'||r.type.startsWith('m.secret.')),false,'verified own-device secret request must not produce an encrypted secret response');
  const d=await device(a,b);await assert.rejects(a.m.hubVerificationAction(d.deviceId,'wrong',d.curve25519,flow,'match'));
  const identity=a.m.identityKeys.ed25519.toBase64();a.m.close();a.m=await n.OlmMachine.initialize(new n.UserId(user),new n.DeviceId(a.id),path.join(root,a.id));assert.equal(a.m.identityKeys.ed25519.toBase64(),identity);assert.equal((await device(a,b)).verified,true);
 }finally{for(const p of peers)p.m.close();await fs.rm(root,{recursive:true,force:true});}
});

test('official 0.7.0 Hub-format store reopens in candidate with both identity keys and Megolm sessions intact',{skip:!candidate},async t=>{
 const require=createRequire(import.meta.url),official=require('@matrix-org/matrix-sdk-crypto-nodejs'),manifest=JSON.parse(await fs.readFile(candidate,'utf8')),next=require(manifest.file),root=await fs.mkdtemp(path.join(os.tmpdir(),'hub-native-continuity-'));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));const user='@owner:fixture.invalid',device='EXISTING-HUB',room='!continuity:fixture.invalid';let m;
 try{
  m=await official.OlmMachine.initialize(new official.UserId(user),new official.DeviceId(device),root,'',official.StoreType.Sqlite);
  await m.shareRoomKey(new official.RoomId(room),[],new official.EncryptionSettings());
  const content=JSON.parse(await m.encryptRoomEvent(new official.RoomId(room),'m.room.message',JSON.stringify({msgtype:'m.text',body:'existing room session fixture'})));
  const event=JSON.stringify({type:'m.room.encrypted',event_id:'$continuity',room_id:room,sender:user,origin_server_ts:Date.now(),content});
  const identity={ed:m.identityKeys.ed25519.toBase64(),curve:m.identityKeys.curve25519.toBase64()};m.close();
  m=await next.OlmMachine.initialize(new next.UserId(user),new next.DeviceId(device),root,'',next.StoreType.Sqlite);
  assert.deepEqual({ed:m.identityKeys.ed25519.toBase64(),curve:m.identityKeys.curve25519.toBase64()},identity);
  assert.equal(JSON.parse((await m.decryptRoomEvent(event,new next.RoomId(room))).event).content.body,'existing room session fixture');
 }finally{m?.close();}
});
