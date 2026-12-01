import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {requestJSON} from '../../src/lib/setup/network.mjs';
import {matrixClient} from '../../src/lib/setup/matrix-client.mjs';
import {createConversationController} from '../../src/lib/matrix/conversations.mjs';
import {fixture} from '../matrix/fixture.mjs';
test('absolute deadline terminates a progressing slow-drip response, independently of inactivity timeout',async t=>{
 let chunks=0;
 const server=http.createServer((_request,response)=>{
  response.writeHead(200,{'content-type':'application/json'});response.write('{"body":"');
  const interval=setInterval(()=>{chunks++;response.write('x');if(chunks===100){clearInterval(interval);response.end('"}');}},10);
  response.on('close',()=>clearInterval(interval));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 await assert.rejects(requestJSON('http://127.0.0.1:'+server.address().port,'/fixture',{timeout:500,deadline:100}),{message:'probe_timeout'});
 assert.ok(chunks>0);
});
test('absolute deadline includes never-resolving DNS',async()=>{
 let calls=0;
 await assert.rejects(requestJSON('https://never.fixture.invalid','/fixture',{deadline:30,resolve:()=>{calls++;return new Promise(()=>{});}}),{message:'probe_timeout'});
 assert.equal(calls,1);
});
test('DNS completing after deadline cannot open a late socket',async t=>{
 const original=https.request;let sockets=0;https.request=()=>{sockets++;throw Error('unexpected late socket');};t.after(()=>{https.request=original;});
 const resolving=delay(80).then(()=>[{address:'8.8.8.8',family:4}]);
 await assert.rejects(requestJSON('https://delayed.fixture.invalid','/fixture',{deadline:25,resolve:()=>resolving}),{message:'probe_timeout'});
 await resolving;await delay(5);assert.equal(sockets,0);
});
test('omitting deadline preserves delayed-DNS API behavior and pinned transport',async t=>{
 const original=https.request;let pinned;
 https.request=(_url,options,callback)=>{
  options.lookup('fixture',{},(_error,address,family)=>{pinned={address,family};});
  const request=new EventEmitter();request.setTimeout=()=>request;request.write=()=>{};request.destroy=error=>request.emit('error',error);
  request.end=()=>queueMicrotask(()=>{const response=new EventEmitter();response.statusCode=200;response.headers={};callback(response);response.emit('data',Buffer.from('{"ok":true}'));response.emit('end');request.emit('close');});return request;
 };t.after(()=>{https.request=original;});
 const result=await requestJSON('https://delayed.fixture.invalid','/fixture',{resolve:async()=>{await delay(35);return [{address:'8.8.8.8',family:4}];}});
 assert.deepEqual(result,{status:200,value:{ok:true}});assert.deepEqual(pinned,{address:'8.8.8.8',family:4});
});
test('invalid deadline is rejected before DNS or HTTP',async()=>{
 for(const deadline of [0,-1,30001,NaN,Infinity,'100']){
  let calls=0;await assert.rejects(requestJSON('https://fixture.invalid','/fixture',{deadline,resolve:()=>{calls++;return [];} }),{code:'invalid_deadline'});assert.equal(calls,0);
 }
});
test('Matrix generic calls have an absolute budget including createRoom writes',async()=>{
 const calls=[],client=matrixClient('https://matrix.fixture.invalid',{request:async(_base,route,options)=>{calls.push({route,options});return {status:200,value:route.endsWith('/whoami')?{user_id:'@fixture:example.test',device_id:'FIXTURE'}:{room_id:'!fixture:example.test'}};}});
 await client.whoami();await client.execute('create-room',{name:'Fixture',visibility:'private',joinRule:'invite',encryption:true},{userId:'@fixture:example.test'});
 assert.equal(calls.length,2);assert.ok(calls.every(call=>call.options.deadline>0&&call.options.deadline<=30000));assert.equal(calls[0].options.deadline,15000);assert.equal(calls[1].options.deadline,15000);
});
test('conversation reads and SDK transport receive bounded absolute budgets',async t=>{
 const calls=[],engineFactory=async options=>{
  await options.request(options.endpoint,'/_matrix/client/v3/keys/query',{method:'POST',body:{},deadline:60000});
  return {sync:async()=>{},decrypt:async event=>({...event,type:'m.room.message',content:{msgtype:'m.text',body:'Fixture request'}}),close:async()=>{},closed:false};
 };
 const f=await fixture(t,{encrypted:true,engineFactory}),controller=createConversationController({root:f.root,store:f.store,env:{ZENITH_OPERATOR_ORIGIN:'http://127.0.0.1:4951'},engineFactory,request:async(base,route,options)=>{
  calls.push({route,options});
  if(route.includes('/messages?'))return {status:200,value:{chunk:[{type:'m.room.encrypted',event_id:'$fixture',sender:'@requester:fixture.invalid',origin_server_ts:123,content:{ciphertext:'fixture'}}],start:'head',end:'next'}};
  return requestJSON(base,route,options);
 }});
 const inspected=await controller.inspectIntake('matrix-test',f.roomId);await controller.intakePage({...inspected,instanceId:'matrix-test',roomId:f.roomId},'head');
 assert.equal(calls.find(call=>call.route.includes('/messages?')).options.deadline,8000);
 assert.equal(calls.find(call=>call.route.endsWith('/keys/query')).options.deadline,30000);
 assert.ok(calls.every(call=>call.options.deadline>0&&call.options.deadline<=30000));
 assert.equal(f.state.sends.length,0);
});

test('pinned lookup supports Node family auto-selection without returning unchecked DNS addresses',async t=>{
 const original=https.request;const results=[];
 https.request=(_url,options,callback)=>{
  options.lookup('fixture',{all:true},(error,addresses)=>{assert.equal(error,null);results.push(addresses);});
  options.lookup('fixture',{all:false},(error,address,family)=>{assert.equal(error,null);results.push({address,family});});
  const request=new EventEmitter();request.setTimeout=()=>request;request.write=()=>{};request.destroy=error=>request.emit('error',error);
  request.end=()=>queueMicrotask(()=>{const response=new EventEmitter();response.statusCode=200;response.headers={};callback(response);response.emit('data',Buffer.from('{"ok":true}'));response.emit('end');});return request;
 };t.after(()=>{https.request=original;});
 const addresses=[{address:'8.8.8.8',family:4},{address:'2001:4860:4860::8888',family:6}];
 assert.equal((await requestJSON('https://pinned.fixture.invalid','/fixture',{resolve:async()=>addresses})).status,200);
 assert.deepEqual(results,[[addresses[0]],addresses[0]]);
});
test('real Node HTTPS accepts the approved pinned lookup and reaches only its local fixture socket',async t=>{
 const sockets=[];
 const server=http.createServer();server.on('connection',socket=>{sockets.push(socket);socket.destroy();});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{for(const s of sockets)s.destroy();await new Promise(resolve=>server.close(resolve));});
 await assert.rejects(requestJSON('https://approved.fixture.invalid:'+server.address().port,'/fixture',{deadline:2000,allowPrivateHosts:['approved.fixture.invalid'],resolve:async()=>[{address:'127.0.0.1',family:4}]}),error=>['ECONNRESET','EPROTO'].includes(error.code));
 assert.equal(sockets.length,1);
});
