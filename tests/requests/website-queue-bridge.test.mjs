import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import{createHash}from'node:crypto';
import{createWebsiteQueueBridgeClient,websiteQueueBridgeCredentials}from'../../src/lib/requests/website-queue-bridge.mjs';
import{runWebsiteQueueOnce,transitionUnusedWebsiteQueueSource}from'../../src/lib/requests/website-queue.mjs';
import{requestJSON}from'../../src/lib/setup/network.mjs';
const fixture=JSON.parse(await fs.readFile(new URL('./fixtures/website-queue.v1.json',import.meta.url),'utf8'));
const now=()=>Date.parse('2030-02-01T17:00:30Z'),submissionId=fixture.submission.submissionId,messageId='opaque-message';
const profile={schema:'zenith.hub-website-requests-queue.v1',teamId:'team_fixture',projectId:'prj_fixture',environment:'preview',region:'iad1',topic:'zenith-website-preview-fixture',consumerGroup:'hub-preview-fixture',deploymentId:'dpl_fixture'};
const bridge={schema:'zenith.website-queue-bridge-credential.v1',token:'a'.repeat(43),expiresAt:'2030-02-01T18:00:30.000Z',protectionBypass:'fixture-existing-automation-secret'};
const config={schema:'zenith.hub-website-requests-relay.v1',websiteOrigin:fixture.websiteOrigin,matrixOrigin:fixture.matrix.homeserverOrigin,roomId:fixture.matrix.roomId,senderUserId:fixture.matrix.senderUserId,deviceId:'PREVIEWDEVICE',allowPrivateMatrixHost:false};
const credentials={relayToken:'b'.repeat(43),matrixAccessToken:'fixture-matrix-token-never-live'};
const metadata=()=>({deploymentId:profile.deploymentId,topic:profile.topic,region:profile.region,consumerGroup:profile.consumerGroup,deliveryCount:1,timestamp:'2030-02-01T17:00:00.000Z',expiresAt:'2030-02-01T17:15:00.000Z',leaseExpiresAt:'2030-02-01T17:03:30.000Z'});
const leased=()=>({schema:'zenith.website-queue-claim.v1',status:'leased',submissionId,messageId,receiptHandle:'opaque-signed-receipt',metadata:metadata(),job:structuredClone(fixture)});
const client=request=>createWebsiteQueueBridgeClient({profile,websiteOrigin:fixture.websiteOrigin,credentials:bridge,submissionId,request,clock:now});
const receive=(c,h)=>c.receive(profile.topic,profile.consumerGroup,h,{messageId,visibilityTimeoutSeconds:300});
async function directory(t){const d=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'website-bridge-')));t.after(()=>fs.rm(d,{recursive:true,force:true}));return d;}
async function write(d,name,value){const p=path.join(d,name);await fs.mkdir(path.dirname(p),{recursive:true});await fs.writeFile(p,JSON.stringify(value)+'\n',{mode:0o600});}
test('bridge acknowledges only after the existing relay has persisted encrypted Matrix acceptance',async t=>{
 const d=await directory(t);let sends=0,acks=0;
 const c=client(async(base,route,o)=>{assert.equal(base,config.websiteOrigin);assert.equal(route,'/api/requests/queue-preview/v1');assert.equal(o.token,bridge.token);assert.equal(o.vercelProtectionBypass,bridge.protectionBypass);if(o.body.action==='claim')return{status:200,value:leased()};
 assert.equal(JSON.parse(await fs.readFile(path.join(d,'receipts',submissionId+'.json'),'utf8')).eventId,'$BridgeEvent');assert.equal(o.body.receiptHandle,'opaque-signed-receipt');acks++;return{status:204,value:null};});
 const request=async(base,route,o)=>{assert.equal(base,config.matrixOrigin);if(route.endsWith('/whoami'))return{status:200,value:{user_id:config.senderUserId,device_id:config.deviceId}};sends++;return{status:200,value:{event_id:'$BridgeEvent'}};};
 const engineFactory=async()=>({sync:async()=>{},encrypt:async()=>({algorithm:'m.megolm.v1.aes-sha2',ciphertext:'ciphertext'}),close:async()=>{}});
 const options={directory:d,config,credentials,queue:profile,client:c,submissionId,messageId,request,engineFactory,clock:now,env:{...process.env,ZENITH_SETUP_PYTHON:process.env.ZENITH_SETUP_PYTHON||'python3.12'}};
 assert.equal((await runWebsiteQueueOnce(options)).queueAcknowledged,true);await runWebsiteQueueOnce(options);assert.equal(sends,1);assert.equal(acks,2);
});
test('failed Matrix handler leaves the bridge lease unacknowledged',async()=>{
 const actions=[];const c=client(async(b,r,o)=>{actions.push(o.body.action);return{status:200,value:leased()};});await assert.rejects(receive(c,()=>{throw Error('Matrix not durably accepted');}));assert.deepEqual(actions,['claim']);
});
test('bridge rejects changed message, source metadata and malformed leases before handling or acknowledging',async()=>{
 for(const edit of [v=>v.messageId='other',v=>v.submissionId='other',v=>v.metadata.consumerGroup='other',v=>v.metadata.region='sfo1',v=>v.metadata.deploymentId='dpl_other',v=>v.metadata.leaseExpiresAt='2030-02-01T17:00:00.000Z',v=>v.extra=true]){let handled=false,calls=0;const v=leased();edit(v);const c=client(async()=>{calls++;return{status:200,value:v};});await assert.rejects(receive(c,()=>{handled=true;}));assert.equal(handled,false);assert.equal(calls,1);}
});
test('expired or overlong bridge authority and different receive targets fail before network access',async()=>{
 for(const change of [{expiresAt:'2030-02-01T17:00:00Z'},{expiresAt:'2030-02-02T17:00:00Z'},{token:'short'},{extra:true}])assert.throws(()=>websiteQueueBridgeCredentials({...bridge,...change},now()));
 const c=client(()=>{throw Error('must not network');});await assert.rejects(c.receive('other',profile.consumerGroup,()=>{},{messageId,visibilityTimeoutSeconds:300}),{code:'website_queue_bridge_target_mismatch'});
 let lookedUp=false;await assert.rejects(requestJSON('https://other.example.com','/api/requests/queue-preview/v1',{vercelProtectionBypass:bridge.protectionBypass,resolve:async()=>{lookedUp=true;return[];}}));assert.equal(lookedUp,false);
});
test('bridge acknowledgement failure is distinct from successful Matrix handling',async()=>{
 let handled=false;const c=client(async(b,r,o)=>o.body.action==='claim'?{status:200,value:leased()}:{status:503,value:{}});await assert.rejects(receive(c,()=>{handled=true;}),{code:'website_queue_bridge_ack_unavailable'});assert.equal(handled,true);
});
test('a duplicate claim follows the original once and acknowledges only the canonical ID',async()=>{
 const original='opaque-original',actions=[];
 const c=client(async(base,route,o)=>{
  assert.equal(base,config.websiteOrigin);actions.push({...o.body});
  if(actions.length===1)return {status:409,value:{error:'duplicate_message',originalMessageId:original}};
  if(actions.length===2)return {status:200,value:{...leased(),messageId:original}};
  return {status:204,value:null};
 });
 assert.deepEqual(await receive(c,(_job,meta)=>assert.equal(meta.messageId,original)),{ok:true});
 assert.deepEqual(actions.map(({action,messageId})=>[action,messageId]),[
  ['claim',messageId],['claim',original],['ack',original],
 ]);
 assert.equal(actions[2].receiptHandle,leased().receiptHandle);
 assert.equal(actions.every(body=>body.submissionId===submissionId),true);
});
test('duplicate redirects fail closed for an invalid ID, a second hop or a changed lease',async()=>{
 const duplicate=originalMessageId=>({status:409,value:{error:'duplicate_message',originalMessageId}});
 for(const [responses,code] of [
  [[duplicate(messageId)],'website_queue_bridge_invalid_duplicate'],
  [[duplicate('..')],'website_queue_bridge_invalid_duplicate'],
  [[duplicate('original'),duplicate('third')],'website_queue_bridge_duplicate_chain'],
  [[duplicate('original'),{status:200,value:{...leased(),messageId:'original',metadata:{...metadata(),deploymentId:'dpl_other'}}}],'website_queue_bridge_metadata_mismatch'],
  [[duplicate('original'),{status:200,value:{...leased(),messageId:'original',submissionId:'acd3d48b-56be-4549-a1cc-0cf563db7c70'}}],'website_queue_bridge_invalid_lease'],
 ]){
  let calls=0;
  const c=client(async(_base,_route,o)=>{assert.equal(o.body.action,'claim');return responses[calls++];});
  await assert.rejects(receive(c,()=>assert.fail('unexpected Matrix handler')),{code});
  assert.equal(calls,responses.length);
 }
});
test('a disabled bridge is distinct from a missing provider message',async()=>{
 const disabled=client(async()=>({status:404,value:{error:'not_found'}}));
 await assert.rejects(receive(disabled,()=>assert.fail()),{code:'website_queue_bridge_unavailable'});
 const missing=client(async()=>({status:404,value:{error:'message_not_found'}}));
 assert.deepEqual(await receive(missing,()=>assert.fail()),{ok:false,reason:'not_found'});
});
async function transitionFixture(t){const d=await directory(t),fromOrigin='https://previous-preview.vercel.app',toOrigin='https://next-preview.vercel.app',toQueue={...profile,deploymentId:'dpl_next'};
 const fromConfig={...config,websiteOrigin:fromOrigin},binding={websiteOrigin:fromOrigin,matrixOrigin:config.matrixOrigin,roomId:config.roomId,senderUserId:config.senderUserId,deviceId:config.deviceId,matrixTokenSha256:createHash('sha256').update(credentials.matrixAccessToken).digest('hex')};
 await write(d,'config.json',fromConfig);await write(d,'credentials.json',credentials);await write(d,'binding.json',binding);await write(d,'queue-binding.json',{schema:'zenith.website-requests-queue-binding.v1',websiteOrigin:fromOrigin,queue:profile});await write(d,'matrix/identity.json',{preserve:'original-device'});await write(d,'receipts/old.json',{preserve:'original-receipt'});
 return{d,options:{directory:d,fromOrigin,toOrigin,fromQueue:profile,toQueue,relayToken:credentials.relayToken,env:{...process.env,ZENITH_SETUP_PYTHON:process.env.ZENITH_SETUP_PYTHON||'python3.12'}}};}
test('unused source transition preserves original bindings, Matrix identity, credentials and receipts',async t=>{
 const{d,options}=await transitionFixture(t);await transitionUnusedWebsiteQueueSource(options);const j=JSON.parse(await fs.readFile(path.join(d,'queue-source-transition.json'),'utf8'));assert.equal(j.state,'complete');assert.equal(j.before.websiteOrigin,options.fromOrigin);assert.equal(j.after.queue.deploymentId,'dpl_next');assert.deepEqual(JSON.parse(await fs.readFile(path.join(d,'credentials.json'),'utf8')),credentials);assert.deepEqual(JSON.parse(await fs.readFile(path.join(d,'matrix/identity.json'),'utf8')),{preserve:'original-device'});assert.deepEqual(JSON.parse(await fs.readFile(path.join(d,'receipts/old.json'),'utf8')),{preserve:'original-receipt'});
});
test('unused source transition refuses any pending or processed Queue job',async t=>{
 for(const file of ['pending.json','queue-jobs/retained.json']){const{d,options}=await transitionFixture(t);await write(d,file,{retained:true});await assert.rejects(transitionUnusedWebsiteQueueSource(options));assert.equal(JSON.parse(await fs.readFile(path.join(d,'config.json'),'utf8')).websiteOrigin,options.fromOrigin);}
});
test('a crash between origin and queue-binding commits is fenced and can resume the exact transition',async t=>{
 const{d,options}=await transitionFixture(t);await assert.rejects(transitionUnusedWebsiteQueueSource({...options,checkpoint:async name=>{if(name==='origin')throw Error('simulated crash');}}));assert.equal(JSON.parse(await fs.readFile(path.join(d,'queue-source-transition.json'),'utf8')).state,'prepared');await transitionUnusedWebsiteQueueSource(options);assert.equal(JSON.parse(await fs.readFile(path.join(d,'queue-source-transition.json'),'utf8')).state,'complete');
});
