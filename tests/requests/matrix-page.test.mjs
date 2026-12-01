import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from '../matrix/fixture.mjs';
import {createConversationController} from '../../src/lib/matrix/conversations.mjs';
import {requestJSON} from '../../src/lib/setup/network.mjs';
test('intake reads forward from a head token and reuses the existing device; decryption failure holds the page',async t=>{
 let decryptions=0,syncs=0,fail=false;
 const engineFactory=async()=>({sync:async()=>{syncs++;},decrypt:async e=>{decryptions++;if(fail)throw Error('missing key');return {...e,type:'m.room.message',content:{msgtype:'m.text',body:'A request'}};},close:async()=>{},closed:false});
 const f=await fixture(t,{encrypted:true,engineFactory}),routes=[];
 const controller=createConversationController({root:f.root,store:f.store,env:{ZENITH_OPERATOR_ORIGIN:'http://127.0.0.1:4951'},engineFactory,request:async(base,route,options)=>{
  if(route.includes('/messages?')){routes.push(route);return {status:200,value:route.includes('dir=b')?{chunk:[],start:'head'}:{chunk:[{type:'m.room.encrypted',event_id:'$encrypted',sender:'@requester:fixture.invalid',origin_server_ts:123,content:{ciphertext:'fixture'}}],start:'head',end:'next'}};}
  return requestJSON(base,route,options);
 }});
 const inspected=await controller.inspectIntake('matrix-test',f.roomId),source={...inspected,instanceId:'matrix-test',roomId:f.roomId};
 const head=await controller.intakePage(source,null);assert.equal(head.cursor,'head');assert.equal(decryptions,0);
 const page=await controller.intakePage(source,'head');assert.equal(page.events[0].type,'m.room.message');assert.equal(page.cursor,'next');assert.equal(decryptions,1);assert.equal(syncs,1);
 assert.ok(routes[1].includes('dir=f&limit=50&from=head'));assert.equal(f.state.sends.length,0);
 fail=true;await assert.rejects(controller.intakePage(source,'head'),{code:'intake_waiting_for_room_key'});
 await f.store.write(s=>{s.instances[0].matrix.account.deviceId='CHANGED';});
 await assert.rejects(controller.intakePage(source,'head'),{code:'matrix_chat_session_unavailable'});
});

test('importing another device token is distinct from a missing room key and cannot receive encrypted intake',async t=>{
 let decryptions=0;
 const f=await fixture(t,{encrypted:true,engineFactory:async()=>({sync:async()=>{},decrypt:async()=>{decryptions++;return {};},closed:false})});
 await f.store.write(s=>{s.instances[0].matrix.account.externalSession=true;});
 const controller=createConversationController({root:f.root,store:f.store,env:{ZENITH_OPERATOR_ORIGIN:'http://127.0.0.1:4951'},request:async(base,route,options)=>{
  if(route.includes('/messages?'))return {status:200,value:{chunk:[{type:'m.room.encrypted',event_id:'$external',sender:'@requester:fixture.invalid',origin_server_ts:123,content:{ciphertext:'fixture'}}],start:'head',end:'next'}};
  return requestJSON(base,route,options);
 }});
 const inspected=await controller.inspectIntake('matrix-test',f.roomId);
 assert.equal(inspected.canReceiveEncrypted,false);assert.equal(inspected.encrypted,true);
 await assert.rejects(controller.intakePage({...inspected,instanceId:'matrix-test',roomId:f.roomId},'head'),{code:'intake_encrypted_session_unsupported'});
 assert.equal(decryptions,0);assert.equal(f.state.sends.length,0);
});
