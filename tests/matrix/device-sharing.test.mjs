import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createDeviceSharing} from '../../src/lib/matrix/sharing.mjs';
import {fixture} from './fixture.mjs';
const owner='@owner:fixture.invalid',peer={userId:owner,deviceId:'PEER',name:'Fixture client',ed25519:'fixture-ed',curve25519:'fixture-curve',verified:false,crossSigned:false,deleted:false};
async function setup(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-key-policy-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const state={devices:[{...peer}],flows:[],nativeForwards:0,verificationRequests:0,sent:[],authorized:true,drop:false,now:1000};
 const machine={hubDevices:async()=>JSON.stringify(state.devices),hubVerifications:async()=>JSON.stringify({flows:state.flows,outgoing:[]}),queryKeysForUsers:()=>({type:1}),getMissingSessions:async()=>null,hubForwardRoomKey:async()=>{state.nativeForwards++;return JSON.stringify({id:'exact-native-forward',eventType:'m.room.encrypted',body:{messages:{[owner]:{PEER:{ciphertext:'fixture-encrypted-key'}}}}});},hubVerificationAction:async(_deviceId,_ed25519,_curve25519,_flowId,operation)=>{if(operation==='request'){state.verificationRequests++;state.flows=[{flowId:'flow',device:null,state:'done',weStarted:true}];}return JSON.stringify({flowId:'flow',outgoing:[],signature:null});}};
 const make=()=>createDeviceSharing({machine,directory:root,session:{userId:owner,deviceId:'HUB'},native:{UserId:class{constructor(id){this.id=id;}}},signature:async()=>{},authorize:async()=>{if(!state.authorized)throw Object.assign(Error(),{code:'matrix_chat_key_room_denied'});},deliver:async r=>{state.sent.push(r);if(state.drop){state.drop=false;throw Error('fixture lost response');}return {};},clock:()=>state.now});
 const request={sender:owner,type:'m.room_key_request',content:{action:'request',requesting_device_id:'PEER',request_id:'request-1',body:{algorithm:'m.megolm.v1.aes-sha2',room_id:'!current:fixture.invalid',session_id:'current-session',sender_key:'sender-curve'}}};
 const action=(operation,requestId)=>({operation,requestId,device:{deviceId:peer.deviceId,ed25519:peer.ed25519,curve25519:peer.curve25519},flowId:'',actionId:'device_'+randomUUID()});
 return {root,state,machine,make,request,action};
}
test('room keys require same-account request, exact verified peer and fresh room authorization',async t=>{
 const f=await setup(t),s=await f.make();await s.observe({to_device:{events:[{...f.request,sender:'@different:fixture.invalid'}]}});assert.equal((await s.view()).requests.length,0);
 await s.observe({to_device:{events:[f.request]}});const r=(await s.view()).requests[0];assert.equal(r.canShare,false);
 await assert.rejects(s.act(f.action('share',r.id)),{code:'matrix_chat_device_unverified'});assert.equal(f.state.nativeForwards,0);
 f.state.devices[0].verified=true;f.state.authorized=false;await assert.rejects(s.act(f.action('share',r.id)),{code:'matrix_chat_key_room_denied'});assert.equal(f.state.nativeForwards,0);
 f.state.authorized=true;f.state.devices[0].curve25519='replacement';await assert.rejects(s.act(f.action('share',r.id)),{code:'matrix_chat_device_changed'});assert.equal(f.state.nativeForwards,0);
});
test('outgoing verification stays visible while the SDK has no peer device and duplicate requests are suppressed',async t=>{
 const f=await setup(t),s=await f.make(),first=await s.act(f.action('request'));
 assert.equal(first.flows.length,1);assert.equal(first.flows[0].flowId,'flow');assert.equal(first.flows[0].device.deviceId,'PEER');assert.equal(first.flows[0].state,'requested');assert.equal(first.flows[0].weStarted,true);
 const duplicate=await s.act(f.action('request'));assert.equal(f.state.verificationRequests,1);assert.equal(duplicate.flows[0].state,'requested');
 const reopened=await f.make(),afterRestart=await reopened.view();assert.equal(afterRestart.flows[0].state,'interrupted');assert.ok(afterRestart.flows[0].retryAt>f.state.now);assert.equal(afterRestart.flows[0].emoji,null);assert.equal(afterRestart.flows[0].decimals,null);
 const restartDuplicate=await reopened.act(f.action('request'));assert.equal(f.state.verificationRequests,1);assert.equal(restartDuplicate.flows[0].state,'interrupted');
 const reopenedAgain=await f.make(),secondRestart=await reopenedAgain.act(f.action('request'));assert.equal(f.state.verificationRequests,1);assert.equal(secondRestart.flows[0].retryAt,afterRestart.flows[0].retryAt);
 f.state.now+=600001;const expired=await reopenedAgain.view();assert.equal(expired.flows[0].state,'expired');
});
test('a pending outgoing target cannot be replaced while the SDK has no peer device',async t=>{
 const f=await setup(t),s=await f.make();await s.act(f.action('request'));
 f.state.devices[0].curve25519='replacement-key';const after=(await s.view()).flows[0];assert.equal(after.state,'device-changed');assert.equal(after.device.curve25519,peer.curve25519);
});
test('terminal native outcomes discard comparison values rather than reusing an earlier SAS',async t=>{
 const f=await setup(t),s=await f.make();f.state.flows=[{flowId:'flow',device:{...peer},state:'comparing',weStarted:false,emoji:[{symbol:'fixture',description:'fixture comparison'}],decimals:[1,2,3]}];
 assert.equal((await s.view()).flows[0].state,'comparing');
 f.state.flows=[{flowId:'flow',device:{...peer},state:'cancelled',weStarted:false}];const after=(await s.view()).flows[0];assert.equal(after.state,'cancelled');assert.equal(after.emoji,null);assert.equal(after.decimals,null);
});
test('cancelled, changed and expired requests never forward',async t=>{
 for(const kind of ['cancelled','changed','expired']){
  const f=await setup(t),s=await f.make();f.state.devices[0].verified=true;await s.observe({to_device:{events:[f.request]}});const r=(await s.view()).requests[0];
  if(kind==='cancelled')await s.observe({to_device:{events:[{...f.request,content:{...f.request.content,action:'request_cancellation'}}]}});
  if(kind==='changed')await s.observe({to_device:{events:[{...f.request,content:{...f.request.content,body:{...f.request.content.body,session_id:'substituted'}}}]}});
  if(kind==='expired')f.state.now+=300001;
  await assert.rejects(s.act(f.action('share',r.id)),{code:'matrix_chat_key_request_changed'});assert.equal(f.state.nativeForwards,0);
 }
});
test('repeated request IDs cannot renew expiry; a fresh request for the same session needs its own approval',async t=>{
 const f=await setup(t),s=await f.make();f.state.devices[0].verified=true;
 await s.observe({to_device:{events:[f.request]}});const original=(await s.view()).requests[0];
 f.state.now=original.expires+1;await s.observe({to_device:{events:[f.request]}});
 const expired=(await s.view()).requests[0];assert.equal(expired.state,'expired');assert.equal(expired.expires,original.expires);assert.equal(expired.canShare,false);
 await assert.rejects(s.act(f.action('share',original.id)),{code:'matrix_chat_key_request_changed'});assert.equal(f.state.nativeForwards,0);
 await s.observe({to_device:{events:[{...f.request,content:{...f.request.content,request_id:'request-2'}}]}});
 const fresh=(await s.view()).requests.find(r=>r.id!==original.id);assert.equal(fresh.state,'requested');assert.equal(fresh.canShare,true);
 assert.equal(f.state.nativeForwards,0);await s.act(f.action('share',fresh.id));assert.equal(f.state.nativeForwards,1);
 const after=(await s.view()).requests;assert.equal(after.find(r=>r.id===original.id).state,'expired');assert.equal(after.find(r=>r.id===fresh.id).state,'shared');
});
test('ambiguous forward persists ciphertext and rechecks trust and membership before explicit retry',async t=>{
 const f=await setup(t),s=await f.make();f.state.devices[0].verified=true;await s.observe({to_device:{events:[f.request]}});const r=(await s.view()).requests[0],a=f.action('share',r.id);f.state.drop=true;
 await assert.rejects(s.act(a));assert.equal(f.state.nativeForwards,1);const reopened=await f.make();
 f.state.devices[0].verified=false;await assert.rejects(reopened.retry(a.actionId,a.device),{code:'matrix_chat_key_request_changed'});assert.equal(f.state.sent.length,1);
 f.state.devices[0].verified=true;f.state.authorized=false;await assert.rejects(reopened.retry(a.actionId,a.device),{code:'matrix_chat_key_room_denied'});
 f.state.authorized=true;await reopened.retry(a.actionId,a.device);assert.equal(f.state.nativeForwards,1);assert.equal(f.state.sent.length,2);assert.deepEqual(f.state.sent[0],f.state.sent[1]);
 assert.equal((await reopened.view()).requests[0].state,'shared');const disk=await fs.readFile(path.join(f.root,'device-sharing.json'),'utf8');assert.doesNotMatch(disk,/session_key|emoji|decimals/);
});
test('public device actions reject supplied trust claims, old credential bindings and foreign origins',async t=>{
 let calls=0;const f=await fixture(t,{engineFactory:async()=>({closed:false,sync:async()=>{},devices:async()=>({supported:false,devices:[],flows:[],requests:[]}),deviceAction:async()=>{calls++;return {};},close:async()=>{}})});
 const view=await f.controller.devicePost(f.req(),{schema:'zenith.hub-matrix-device-action.v1',operation:'state',instanceId:'matrix-test'});
 assert.equal(view.supported,false);assert.doesNotMatch(JSON.stringify(view),/fixture-chat-token|credentialRef/);
 const action={schema:'zenith.hub-matrix-device-action.v1',operation:'match',instanceId:'matrix-test',binding:view.binding,device:{deviceId:'PEER',ed25519:'ed',curve25519:'curve'},flowId:'flow',requestId:'',actionId:'device_'+randomUUID()};
 await assert.rejects(f.controller.devicePost(f.req(),{...action,verified:true}),{code:'matrix_chat_invalid_device_action'});
 await assert.rejects(f.controller.devicePost(f.req(),{...action,binding:'stale'}),{code:'matrix_chat_account_changed'});
 await assert.rejects(f.controller.devicePost(f.req({origin:'https://foreign.invalid'}),action),{code:'matrix_chat_wrong_origin'});assert.equal(calls,0);
});
test('a vanished native flow is an explicit interruption and cannot retain comparison values',async t=>{
 const f=await setup(t),s=await f.make();f.state.flows=[{flowId:'flow',device:{...peer},state:'comparing',weStarted:false,emoji:[{symbol:'fixture',description:'fixture comparison'}],decimals:[1,2,3]}];
 assert.equal((await s.view()).flows[0].state,'comparing');f.state.flows=[];
 const reopened=await f.make();const after=(await reopened.view()).flows[0];assert.equal(after.state,'interrupted');assert.equal(after.emoji,null);assert.equal(after.decimals,null);assert.equal(f.state.nativeForwards,0);
});

test('discovery hands off to the crypto owner without a competing sync cursor',async()=>{
 const {matrixSyncView,registerSyncOwner}=await import('../../src/lib/matrix/sync-owner.mjs');let finish,ownerCalls=0;const base='https://fixture.invalid',token='fixture-handoff';
 const first=matrixSyncView(base,token,()=>new Promise(r=>finish=r));await Promise.resolve();
 const owner=registerSyncOwner(base,token,async()=>{ownerCalls++;return {rooms:{invite:{}}};});
 let done=false;const next=matrixSyncView(base,token,()=>assert.fail('second raw sync')).then(v=>{done=true;return v;});await Promise.resolve();assert.equal(done,false);
 finish({rooms:{invite:{first:{}}}});await first;await next;assert.equal(ownerCalls,1);owner.release();
});

test('the transport authority rechecks the connection generation before a worker network effect',async t=>{
 let authorize;const f=await fixture(t,{engineFactory:async options=>{authorize=options.authorize;return {closed:false,sync:async()=>{},devices:async()=>({supported:false,devices:[],flows:[],requests:[]}),close:async()=>{}};}});
 await f.controller.devicePost(f.req(),{schema:'zenith.hub-matrix-device-action.v1',operation:'state',instanceId:'matrix-test'});await authorize();
 await f.store.write(s=>{s.instances[0].enabled=false;});await assert.rejects(authorize(),{code:'matrix_chat_account_changed'});
});
