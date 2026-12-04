import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {checkedCaseCiphertext,createCaseMatrixEncryptionProvider} from '../../src/lib/matrix/case-dispatch-encryption.mjs';
import {createChatEngine} from '../../src/lib/matrix/engine.mjs';
import {fixture} from './fixture.mjs';

const type='org.zenith.frank.case_dispatch.v1';
const sha=value=>createHash('sha256').update(value).digest('hex');
const homeserverId=endpoint=>'urn:zenith:hub:homeserver:'+sha(endpoint);
const intent=(account,room,recipient=account.account_id)=>{
  const now=Date.now(),transaction='case-delivery-'+'a'.repeat(64),responseSchema={id:'urn:fixture:result',sha256:'b'.repeat(64)};
  return {account,route:{route_id:'fixture-review',directory_ref:{sha256:'c'.repeat(64)},sender_binding_ref:{sha256:'d'.repeat(64)},
    matrix_user_id:recipient,room_id:room,homeserver_id:account.homeserver_id,response_schema:responseSchema,
    starts_at_ms:now-1000,ends_at_ms:now+180_000},transaction_id:transaction,intent_sha256:'e'.repeat(64),
    content:{msgtype:type,body:'Review confidential disposable evidence ✓',[type]:{
      delivery_id:transaction,correlation_id:'case-response-'+sha(JSON.stringify(transaction)),case_id:'case-fixture',
      release_id:'release-fixture',plan_sha256:'f'.repeat(64),node_id:'review',route_id:'fixture-review',response_schema:responseSchema,
    }},
  };
};

test('managed Frank encryption returns actual Megolm bytes only and round-trips the exact Case dispatch',async t=>{
  let engine;
  const f=await fixture(t,{encrypted:true,engineFactory:async options=>(engine=await createChatEngine(options))});
  const selected=await f.controller.inspectIntake('matrix-test',f.roomId);
  const account={integration_id:'frank-fixture',homeserver:f.base,homeserver_id:homeserverId(f.base),
    account_id:f.session.userId,device_id:f.session.deviceId};
  const original=intent(account,f.roomId), source={...selected,roomId:f.roomId,homeserverId:account.homeserver_id};
  let retained=original,approvals=0;
  const provider=createCaseMatrixEncryptionProvider({matrix:f.controller,async resolveReviewedIntent(selector){
    approvals++;
    assert.deepEqual(selector,{transaction_id:retained.transaction_id,intent_sha256:retained.intent_sha256});
    return {selection:retained,connection:source};
  }});
  try{
    const value=await provider.encrypt(original);
    assert.deepEqual(Object.keys(value).sort(),['account','ciphertext','intent_sha256','room_id','transaction_id']);
    assert.deepEqual(value.account,account);assert.equal(value.room_id,f.roomId);
    assert.equal(value.transaction_id,original.transaction_id);assert.equal(value.intent_sha256,original.intent_sha256);
    assert.equal(value.ciphertext.device_id,account.device_id);
    assert.doesNotMatch(JSON.stringify(value.ciphertext),/confidential disposable evidence/);
    const event={type:'m.room.encrypted',origin_server_ts:Date.now(),room_id:f.roomId,event_id:'$encrypted-case-fixture',
      sender:account.account_id,content:value.ciphertext};
    const clear=await engine.decrypt(event,f.roomId);
    assert.deepEqual(clear.content,original.content);
    assert(approvals>=4);

    retained=intent(account,f.roomId,'@absent:fixture.invalid');
    await assert.rejects(provider.encrypt(retained),{code:'matrix_chat_case_encryption_unreviewed'});
    retained=original;
    f.state.encrypted=false;
    await assert.rejects(provider.encrypt(original),{code:'matrix_chat_case_encryption_unreviewed'});
    assert.deepEqual(f.state.sends,[]);
  }finally{await engine?.close();}
});

test('unreviewed scope, content or account never reaches the Matrix worker and late revocation discards ciphertext',async()=>{
  const endpoint='https://matrix.fixture.invalid';
  const account={integration_id:'frank-fixture',homeserver:endpoint,homeserver_id:homeserverId(endpoint),
    account_id:'@frank:fixture.invalid',device_id:'FRANK'};
  const original=intent(account,'!room:fixture.invalid');
  const connection={roomId:original.route.room_id,homeserverId:account.homeserver_id,userId:account.account_id,deviceId:account.device_id};
  const ciphertext={algorithm:'m.megolm.v1.aes-sha2',ciphertext:'sealed',device_id:'FRANK',sender_key:'fixture',session_id:'fixture'};
  let called=0,revoked=false;
  const provider=createCaseMatrixEncryptionProvider({resolveReviewedIntent:async()=>revoked?null:{selection:original,connection},matrix:{
    async encryptCase(bound,request,authorize){
      called++;
      assert.deepEqual(bound,connection);assert.deepEqual(request,original);
      await authorize();revoked=true;
      return ciphertext;
    },
  }});
  for(const changed of [{...original,content:{...original.content,body:'changed'}},
    {...original,route:{...original.route,room_id:'!different:fixture.invalid'}},
    {...original,account:{...account,device_id:'DIFFERENT'}},
    {...original,intent_sha256:'1'.repeat(64)}]){
    await assert.rejects(provider.encrypt(changed),{code:'matrix_chat_case_encryption_unreviewed'});
  }
  await assert.rejects(provider.encrypt({...original,content:{...original.content,msgtype:'m.text'}}),{code:'matrix_chat_case_encryption_invalid'});
  assert.equal(called,0);
  await assert.rejects(provider.encrypt(original),{code:'matrix_chat_case_encryption_unreviewed'});
  assert.equal(called,1);
  assert.throws(()=>checkedCaseCiphertext({...ciphertext,body:'secret'},'FRANK'),{code:'matrix_chat_case_encryption_failed'});
});
