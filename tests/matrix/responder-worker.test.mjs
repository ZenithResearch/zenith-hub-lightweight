/** Full native worker/HTTP responder qualification, isolated from the real Hub. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createChatEngine} from '../../src/lib/matrix/engine.mjs';
test('other-client verification and key request reach the Hub worker and require explicit approval',{skip:!process.env.ZENITH_MATRIX_VERIFICATION_CANDIDATE},async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-responder-'))),userId='@owner:fixture.invalid',roomId='!current:fixture.invalid';
 const peers=['HUB','CLIENT'].map(id=>({id,token:'fixture-'+id,keys:null,oneTime:{},queue:[]}));let count=0,suppressNormal=false;const transactions=new Set();
 const event=(type,content,state_key='')=>({type,content,state_key,sender:userId,event_id:'$'+type+state_key,origin_server_ts:1});
 const members=[event('m.room.member',{membership:'join'},userId)],state=[event('m.room.create',{room_version:'11',creator:userId}),event('m.room.encryption',{algorithm:'m.megolm.v1.aes-sha2'}),event('m.room.history_visibility',{history_visibility:'joined'}),...members];
 const server=createServer(async(req,res)=>{
  const me=peers.find(p=>'Bearer '+p.token===req.headers.authorization),u=new URL(req.url,'http://fixture.invalid'),parts=u.pathname.split('/').map(decodeURIComponent),route=parts.join('/');let raw='';for await(const c of req)raw+=c;const body=raw?JSON.parse(raw):{};
  const reply=(status,value)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(value));};if(!me)return reply(401,{errcode:'M_UNKNOWN_TOKEN'});
  if(route==='/_matrix/client/v3/account/whoami')return reply(200,{user_id:userId,device_id:me.id});
  if(route==='/_matrix/client/v3/keys/upload'){if(body.device_keys)me.keys=body.device_keys;Object.assign(me.oneTime,body.one_time_keys||{});return reply(200,{one_time_key_counts:{signed_curve25519:Object.keys(me.oneTime).length}});}
  if(route==='/_matrix/client/v3/keys/query')return reply(200,{device_keys:{[userId]:Object.fromEntries(peers.filter(p=>p.keys).map(p=>[p.id,p.keys]))},master_keys:{},self_signing_keys:{},user_signing_keys:{},failures:{}});
  if(route==='/_matrix/client/v3/keys/claim'){const keys={};for(const [id,devices] of Object.entries(body.one_time_keys||{})){keys[id]={};for(const device of Object.keys(devices)){const p=peers.find(p=>p.id===device),k=Object.keys(p?.oneTime||{})[0];if(k){keys[id][device]={[k]:p.oneTime[k]};delete p.oneTime[k];}}}return reply(200,{one_time_keys:keys,failures:{}});}
  if(parts[4]==='sendToDevice'){const tx=me.id+'/'+parts[6];if(!transactions.has(tx)){transactions.add(tx);for(const [id,devices] of Object.entries(body.messages||{}))for(const [device,content] of Object.entries(devices))for(const p of peers)if(id===userId&&(device==='*'||device===p.id)&&!(suppressNormal&&parts[5]==='m.room.encrypted'))p.queue.push({type:parts[5],sender:userId,content});}return reply(200,{});}
  if(route==='/_matrix/client/v3/sync')return reply(200,{next_batch:'batch-'+(++count),to_device:{events:me.queue.splice(0)},device_one_time_keys_count:{signed_curve25519:Object.keys(me.oneTime).length},device_unused_fallback_key_types:[],device_lists:{changed:[],left:[]},rooms:{join:{[roomId]:{state:{events:state}}}}});
  if(parts[4]==='rooms'&&parts[5]===roomId){if(parts[6]==='members')return reply(200,{chunk:members});if(parts[6]==='state'){const e=state.find(e=>e.type===parts[7]&&e.state_key===(parts[8]||''));return e?reply(200,e.content):reply(404,{errcode:'M_NOT_FOUND'});}}
  return reply(404,{errcode:'M_NOT_FOUND'});
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const endpoint='http://127.0.0.1:'+server.address().port;let hub,client;
 const act=(engine,operation,device,flowId='',requestId='')=>engine.deviceAction({operation,device,flowId,requestId,actionId:'device_'+randomUUID()});
 try{
  hub=await createChatEngine({directory:path.join(root,'hub'),endpoint,session:{endpoint,userId,deviceId:'HUB',token:peers[0].token}});client=await createChatEngine({directory:path.join(root,'client'),endpoint,session:{endpoint,userId,deviceId:'CLIENT',token:peers[1].token}});
  const pump=async(n=4)=>{for(let i=0;i<n;i++)for(const e of [hub,client]){await e.sync();await e.devices();}};await pump();
  const hubDevice=(await client.devices()).devices.find(d=>d.deviceId==='HUB');await act(client,'request',hubDevice);await pump();
  const pending=(await hub.devices()).flows.find(f=>f.state==='requested');assert.equal(pending.device.deviceId,'CLIENT');await act(hub,'accept',pending.device,pending.flowId);await pump(6);
  const h=(await hub.devices()).flows.find(f=>f.state==='comparing'),c=(await client.devices()).flows.find(f=>f.state==='comparing');assert.deepEqual(h.emoji,c.emoji);
  await act(hub,'match',h.device,h.flowId);await act(client,'match',c.device,c.flowId);await pump();assert.equal((await hub.devices()).devices.find(d=>d.deviceId==='CLIENT').verified,true);
  suppressNormal=true;const content=await hub.encrypt(roomId,'Hub responder fixture message');suppressNormal=false;
  const envelope={type:'m.room.encrypted',sender:userId,event_id:'$hub-message',room_id:roomId,origin_server_ts:Date.now(),content};await assert.rejects(client.decrypt(envelope,roomId));
  await client.requestRoomKey({device:hubDevice,roomId,sessionId:content.session_id,senderKey:content.sender_key});await pump();await assert.rejects(client.decrypt(envelope,roomId));
  const request=(await hub.devices()).requests.find(r=>r.state==='requested');assert.equal(request.canShare,true);
  await act(hub,'share',request.device,'',request.id);await pump();assert.equal((await client.decrypt(envelope,roomId)).content.body,'Hub responder fixture message');assert.equal((await hub.devices()).requests.find(r=>r.id===request.id).state,'shared');
 }finally{await hub?.close();await client?.close();server.closeAllConnections();await new Promise(r=>server.close(r));await fs.rm(root,{recursive:true,force:true});}
});
