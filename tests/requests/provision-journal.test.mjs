import test from 'node:test';
import assert from 'node:assert/strict';
import {matrixClient} from '../../src/lib/setup/matrix-client.mjs';
test('the first persisted creation checkpoint already includes the canonical room identity',async()=>{
 const checkpoints=[],requests=[];
 const client=matrixClient('http://127.0.0.1:8008',{token:'fixture-only',request:async(_base,route,options)=>{requests.push({route,options});return {status:200,value:{room_id:'!requests:fixture.invalid'}};}});
 const result=await client.execute('create-room',{name:'Requests',visibility:'private',joinRule:'invite',encryption:true},{userId:'@operator:fixture.invalid',operationId:'fixture',checkpoint:async value=>checkpoints.push(structuredClone(value))});
 assert.equal(requests.length,1);assert.equal(requests[0].route,'/_matrix/client/v3/createRoom');
 assert.equal(checkpoints.length,1);assert.deepEqual(checkpoints[0],{completed:['created'],result:{roomId:'!requests:fixture.invalid'}});
 assert.equal(result.state,'complete');
});
test('an invalid creation identity is never published as a completed room checkpoint',async()=>{
 const checkpoints=[];
 const client=matrixClient('http://127.0.0.1:8008',{token:'fixture-only',request:async()=>({status:200,value:{room_id:'not-a-room'}})});
 const result=await client.execute('create-room',{name:'Requests',visibility:'private',joinRule:'invite',encryption:false},{userId:'@operator:fixture.invalid',checkpoint:async value=>checkpoints.push(value)});
 assert.equal(result.error,'matrix_room_creation_unverified');assert.notEqual(result.state,'complete');
 assert.deepEqual(checkpoints,[]);
});

test('a direct-message room identity is retained before writing the direct-room mapping',async()=>{
 const checkpoints=[];
 const client=matrixClient('http://127.0.0.1:8008',{token:'fixture-only',request:async(_base,route,options)=>{
  if(route.endsWith('/joined_rooms'))return {status:200,value:{joined_rooms:[]}};
  if(route.endsWith('/createRoom'))return {status:200,value:{room_id:'!dm:fixture.invalid'}};
  if(route.includes('/account_data/'))return options.method==='PUT'?{status:200,value:{}}:{status:404,value:{errcode:'M_NOT_FOUND'}};
  throw Error('Unexpected fixture route '+route);
 }});
 const result=await client.execute('start-dm',{userId:'@peer:fixture.invalid',acknowledgeEncryption:true},{userId:'@operator:fixture.invalid',operationId:'fixture-dm',checkpoint:async value=>checkpoints.push(structuredClone(value))});
 assert.equal(result.state,'complete');assert.deepEqual(checkpoints[0],{completed:['created'],result:{roomId:'!dm:fixture.invalid',reused:false}});
});
