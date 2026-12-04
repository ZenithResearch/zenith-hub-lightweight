import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import path from 'node:path';
import test from 'node:test';
import native from '@matrix-org/matrix-sdk-crypto-nodejs';
import {readAuthenticatedCaseEvent} from '../../src/lib/matrix/case-matrix-evidence.mjs';
import {createChatEngine} from '../../src/lib/matrix/engine.mjs';
import {allowedSdkRequest} from '../../src/lib/matrix/sdk-engine.mjs';
import {requestJSON} from '../../src/lib/setup/network.mjs';
import {fixture} from './fixture.mjs';

const responseType = 'org.zenith.frank.case_response.v1';
const algorithm = 'm.megolm.v1.aes-sha2';
const endpoint = 'https://matrix.fixture.invalid';
const session = {userId:'@hub:fixture.invalid', deviceId:'HUB'};
const sender = '@recipient:fixture.invalid';
const roomId = '!room:fixture.invalid';
const sourceFor = (base, room) => ({homeserver_id:'urn:zenith:hub:homeserver:'+createHash('sha256').update(base).digest('hex'),
  room_id:room, event_id:'$original'});
const source = sourceFor(endpoint, roomId);
const content = () => ({msgtype:responseType, body:'Discardable display text', 'm.relates_to':{'m.in_reply_to':{event_id:'$dispatch'}},
  [responseType]:{schema:'frank.case-dispatch-response.v1', result:{flag:true}}});
const original = (changes={}) => ({event_id:source.event_id, sender, room_id:roomId, origin_server_ts:123,
  type:'m.room.message', content:content(), ...changes});

function provider({event=original(), encrypted=false, machine, selected=source, account=session, activeUser=account.userId, activeDevice=account.deviceId,
  encryptionError, revokeOnFinalCheck=false}={}) {
  let whoami = 0;
  const requests = [];
  const client = {async doRequest(method, route) {
    requests.push(route);
    assert.equal(method, 'GET');
    assert(allowedSdkRequest(method, route));
    if (route.endsWith('/account/whoami')) return {user_id:++whoami === 2 && revokeOnFinalCheck ? sender : activeUser, device_id:activeDevice};
    if (route.includes('/state/m.room.member/')) return {membership:'join'};
    if (route.endsWith('/state/m.room.encryption')) {
      if (encryptionError) throw encryptionError;
      if (encrypted) return {algorithm};
      throw Object.assign(Error('fixture encrypted state is absent'), {errcode:'M_NOT_FOUND', statusCode:404});
    }
    assert(route.includes('/event/%24original'));
    return event;
  }};
  return {requests, read:() => readAuthenticatedCaseEvent({client,machine,native,endpoint,session:account,sourceEvent:selected})};
}

test('worker fetches one authenticated original and returns only the Case evidence projection', async t => {
  const f = await fixture(t), selected = sourceFor(f.base, f.roomId), calls = [];
  let revoked = false;
  const engine = await createChatEngine({directory:path.join(f.root,'credentials','case-evidence'), endpoint:f.base,
    session:f.session, authorize:async () => {
      if (revoked) throw Object.assign(Error('revoked fixture'), {code:'matrix_chat_account_changed'});
    }, request:async (base, route, options) => {
      if (route.endsWith('/event/%24original')) {
        calls.push([base,route,options.method]);
        assert.equal(options.token, f.session.token);
        return {status:200, value:original({room_id:f.roomId, unsigned:{age:100},
          content:{...content(),sender:'@body:fixture.invalid',unsigned:{age:0}}})};
      }
      return requestJSON(base,route,options);
    }});
  try {
    const {body, ...expected} = content();
    assert.deepEqual(await engine.readCaseEvent(selected), {homeserver_id:selected.homeserver_id, room_id:f.roomId,
      event:original({room_id:f.roomId, content:expected})});
    assert.equal(calls.length, 1);
    assert.equal(calls[0][2], 'GET');
    assert.equal(f.state.syncs,0);
    assert.deepEqual(f.state.sends,[]);
    revoked = true;
    await assert.rejects(engine.readCaseEvent(selected), {code:'matrix_chat_account_changed'});
    assert.equal(calls.length, 1);
  } finally {
    await engine.close();
  }
});

test('private conversation projection uses only the exact current managed receiver binding', async t => {
  const calls = [];
  const f = await fixture(t,{engineFactory:async options=>({closed:false,async readCaseEvent(event){
    calls.push([options.session.deviceId,event]);
    return {event};
  }})});
  const inspected = await f.controller.inspectIntake('matrix-test',f.roomId), selected = sourceFor(f.base,f.roomId);
  const receiver = {...inspected,homeserverId:selected.homeserver_id,roomId:f.roomId};
  assert.deepEqual(await f.controller.readCaseEvent(receiver,selected),{event:selected});
  assert.deepEqual(calls,[[receiver.deviceId,selected]]);
  await assert.rejects(f.controller.readCaseEvent({...receiver,binding:'replaced'},selected),{code:'matrix_chat_account_changed'});
  await assert.rejects(f.controller.readCaseEvent(receiver,{...selected,room_id:'!other:fixture.invalid'}),{code:'matrix_chat_case_event_invalid'});
  assert.equal(calls.length,1);
});

test('verified encrypted content cannot set or substitute the outer sender, room, event id or time', async () => {
  const envelope = original({type:'m.room.encrypted', content:{algorithm,ciphertext:'fixture',
    'm.relates_to':{'m.in_reply_to':{event_id:'$incorrect-unencrypted-relation'}}}});
  const decoded = {event:JSON.stringify(original({sender:'@body:fixture.invalid', room_id:'!body:fixture.invalid',
    event_id:'$body',origin_server_ts:999})), sender:new native.UserId(sender), senderDevice:new native.DeviceId('RECIPIENT'),
    forwardingCurve25519KeyChain:[], shieldState:strict => {
      assert.equal(strict,true);
      return {color:native.ShieldColor.None,code:native.ShieldStateCode.None};
    }};
  const machine = {async decryptRoomEvent(wire, selectedRoom) {
    assert.equal(selectedRoom.toString(), roomId);
    assert.deepEqual(JSON.parse(wire), envelope);
    return decoded;
  }, async getDevice(user, device) {
    assert.equal(user.toString(),sender);
    assert.equal(device.toString(),'RECIPIENT');
    return {isVerified:() => true};
  }};
  const output = await provider({event:envelope, encrypted:true, machine}).read();
  const {body, ...expected} = content();
  assert.deepEqual(output.event,original({content:expected}));

  decoded.sender = new native.UserId('@different:fixture.invalid');
  await assert.rejects(provider({event:envelope, encrypted:true, machine}).read(), {code:'matrix_chat_case_event_unverified'});
  decoded.sender = new native.UserId(sender);
  decoded.forwardingCurve25519KeyChain = ['forwarded'];
  await assert.rejects(provider({event:envelope, encrypted:true, machine}).read(), {code:'matrix_chat_case_event_unverified'});
  decoded.forwardingCurve25519KeyChain = [];
  machine.getDevice = async () => ({isVerified:() => false});
  await assert.rejects(provider({event:envelope, encrypted:true, machine}).read(), {code:'matrix_chat_case_event_unverified'});
  machine.decryptRoomEvent = async () => {throw Error('fixture key unavailable');};
  await assert.rejects(provider({event:envelope, encrypted:true, machine}).read(), {code:'matrix_chat_case_event_unavailable'});
});

test('an actual unverified Rust Megolm event stays denied even though the clear Case content decodes', async () => {
  const user = new native.UserId(sender), device = new native.DeviceId('UNVERIFIED'), room = new native.RoomId(roomId);
  const machine = await native.OlmMachine.initialize(user,device);
  try {
    await machine.shareRoomKey(room,[user],new native.EncryptionSettings());
    const enc = JSON.parse(await machine.encryptRoomEvent(room,'m.room.message',JSON.stringify(content())));
    const event = original({type:'m.room.encrypted', content:enc});
    const clear = JSON.parse((await machine.decryptRoomEvent(JSON.stringify(event),room)).event);
    assert.equal(clear.content.msgtype,responseType);
    const account = {userId:sender,deviceId:device.toString()};
    await assert.rejects(provider({event, encrypted:true, machine, account}).read(), {code:'matrix_chat_case_event_unverified'});
  } finally {
    machine.close();
  }
});

test('actual Rust verifies and projects a cross-signed disposable Megolm reply', async () => {
  const account = {userId:sender,deviceId:'VERIFIED-FIXTURE'};
  const user = new native.UserId(account.userId), device = new native.DeviceId(account.deviceId), room = new native.RoomId(roomId);
  const machine = await native.OlmMachine.initialize(user,device);
  try {
    await machine.updateTrackedUsers([user]);
    // Complete the ephemeral account's public cross-signing round trip entirely
    // in memory. No fixture key request reaches an actual homeserver.
    const bootstrap = await machine.bootstrapCrossSigning(true);
    const signing = JSON.parse(bootstrap.uploadSigningKeysReq);
    const signatures = JSON.parse(bootstrap.uploadSignaturesReq.body).signed_keys[sender][account.deviceId].signatures;
    const outgoing = await machine.outgoingRequests();
    const upload = outgoing.find(request => request.type === native.RequestType.KeysUpload);
    const query = outgoing.find(request => request.type === native.RequestType.KeysQuery);
    const originalDevice = JSON.parse(upload.body).device_keys;
    const signedDevice = {...originalDevice,signatures:{[sender]:{...originalDevice.signatures[sender],...signatures[sender]}}};
    await machine.markRequestAsSent(upload.id,upload.type,JSON.stringify({one_time_key_counts:{signed_curve25519:32}}));
    await machine.markRequestAsSent(query.id,query.type,JSON.stringify({
      device_keys:{[sender]:{[account.deviceId]:signedDevice}},master_keys:{[sender]:signing.master_key},
      self_signing_keys:{[sender]:signing.self_signing_key},user_signing_keys:{[sender]:signing.user_signing_key},failures:{},
    }));
    assert.equal((await machine.getDevice(user,device,0)).isCrossSigningTrusted(),true);
    await machine.shareRoomKey(room,[user],new native.EncryptionSettings());
    const enc = JSON.parse(await machine.encryptRoomEvent(room,'m.room.message',JSON.stringify(content())));
    const event = original({type:'m.room.encrypted',content:enc});
    const output = await provider({event,encrypted:true,machine,account}).read();
    const {body,...expected} = content();
    assert.deepEqual(output.event,original({content:expected}));
  } finally {
    machine.close();
  }
});

test('wrong scope, redaction, edit, account changes and encrypted-room plaintext fail closed', async () => {
  const wrongHome = provider({selected:{...source, homeserver_id:'urn:fixture:other-homeserver'}});
  await assert.rejects(wrongHome.read(), {code:'matrix_chat_case_event_invalid'});
  assert.deepEqual(wrongHome.requests,[]);
  for (const event of [original({room_id:'!other:fixture.invalid'}), original({event_id:'$different'}),
    original({unsigned:{redacted_because:{}}}), original({state_key:''}),
    original({content:{...content(),'m.relates_to':{rel_type:'m.replace','m.in_reply_to':{event_id:'$dispatch'}}}}),
    original({content:{msgtype:'m.text',body:JSON.stringify(content())}})]) {
    await assert.rejects(provider({event}).read(), {code:'matrix_chat_case_event_invalid'});
  }
  await assert.rejects(provider({encrypted:true}).read(), {code:'matrix_chat_case_event_invalid'});
  await assert.rejects(provider({activeDevice:'other'}).read(), {code:'matrix_chat_account_changed'});
  await assert.rejects(provider({revokeOnFinalCheck:true}).read(), {code:'matrix_chat_account_changed'});
  await assert.rejects(provider({encryptionError:Object.assign(Error('ambiguous status'), {errcode:'M_NOT_FOUND',statusCode:503})}).read(), /ambiguous status/);
  assert(!allowedSdkRequest('PUT','/_matrix/client/v3/rooms/one/event/two'));
  assert(!allowedSdkRequest('GET','/_matrix/client/v3/rooms/one/event/two/extra'));
});
