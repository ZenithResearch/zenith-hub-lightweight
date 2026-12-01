import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {websiteQueueConfiguration,checkWebsiteQueueToken,createWebsiteQueueClient,parseWebsiteQueueJob,runWebsiteQueueOnce} from '../../src/lib/requests/website-queue.mjs';
const fixture=JSON.parse(await fs.readFile(new URL('./fixtures/website-queue.v1.json',import.meta.url),'utf8'));
const config={schema:'zenith.hub-website-requests-relay.v1',websiteOrigin:fixture.websiteOrigin,matrixOrigin:fixture.matrix.homeserverOrigin,roomId:fixture.matrix.roomId,senderUserId:fixture.matrix.senderUserId,deviceId:'PREVIEWDEVICE',allowPrivateMatrixHost:false};
const queue={schema:'zenith.hub-website-requests-queue.v1',teamId:'team_fixture',projectId:'prj_fixture',environment:'preview',region:'iad1',topic:'zenith-website-preview-fixture',consumerGroup:'hub-preview-fixture',deploymentId:'dpl_fixture'};
const credentials={relayToken:'a'.repeat(43),matrixAccessToken:'fixture-matrix-token-never-live'},submissionId=fixture.submission.submissionId,messageId='opaque-queue-message';
const now=()=>Date.parse('2030-02-01T17:00:30Z');
const encrypted={algorithm:'m.megolm.v1.aes-sha2',ciphertext:'fixture-encrypted-text',session_id:'fixture-session'};
const hash=v=>createHash('sha256').update(v).digest('hex');
const metadata=()=>({messageId,deliveryCount:1,createdAt:new Date('2030-02-01T17:00:00Z'),expiresAt:new Date('2030-02-02T17:00:00Z'),topicName:queue.topic,consumerGroup:queue.consumerGroup,region:queue.region});
const token=change=>'eyJhbGciOiJGaXh0dXJlIn0.'+Buffer.from(JSON.stringify({owner_id:queue.teamId,project_id:queue.projectId,environment:'preview',exp:Math.floor(now()/1000)+3600,...change})).toString('base64url')+'.Zml4dHVyZQ';
async function setup(t){
 const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'website-queue-')));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const stats={polls:0,acknowledged:0,sends:0,encryptions:0,network:[]};
 const request=async(base,route,options)=>{
  stats.network.push(base);assert.equal(base,config.matrixOrigin);assert.equal(options.token,credentials.matrixAccessToken);
  if(route.endsWith('/whoami'))return {status:200,value:{user_id:config.senderUserId,device_id:config.deviceId}};
  assert.match(route,/send\/m.room.encrypted/);const p=JSON.parse(await fs.readFile(path.join(directory,'queue-pending',submissionId+'.json'),'utf8'));assert.deepEqual(p.content,options.body);stats.sends++;return {status:200,value:{event_id:'$QueueFixtureEvent'}};
 };
 const engineFactory=async()=>({sync:async()=>{},encrypt:async(room,body)=>{stats.encryptions++;assert.equal(room,config.roomId);assert.equal(body,fixture.message.body);return structuredClone(encrypted);},close:async()=>{}});
 const client={receive:async(topic,group,handler,options)=>{
  stats.polls++;assert.equal(topic,queue.topic);assert.equal(group,queue.consumerGroup);assert.deepEqual(options,{messageId,visibilityTimeoutSeconds:300});
  await handler(structuredClone(fixture),metadata());
  const receipt=JSON.parse(await fs.readFile(path.join(directory,'receipts',submissionId+'.json'),'utf8'));assert.equal(receipt.eventId,'$QueueFixtureEvent');await assert.rejects(fs.stat(path.join(directory,'queue-pending',submissionId+'.json')),{code:'ENOENT'});
  stats.acknowledged++;return {ok:true};
 }};
 return {directory,stats,request,client,options:{directory,config,credentials,queue,client,submissionId,messageId,request,engineFactory,clock:now,env:{...process.env,ZENITH_SETUP_PYTHON:process.env.ZENITH_SETUP_PYTHON||'python3.12'}}};
}
test('accepts the producer Queue fixture without changing the SQL lease contract',()=>{
 assert.deepEqual(parseWebsiteQueueJob(fixture,config,now()),fixture);
 assert.equal(hash(fixture.message.body),fixture.message.bodySha256);assert.deepEqual(websiteQueueConfiguration(queue),queue);
});
test('local token binding rejects wrong project/team, production and expired credentials before networking',()=>{
 assert.equal(checkWebsiteQueueToken(token({}),queue,now()),token({}));
 for(const edit of [{owner_id:'team_other'},{project_id:'prj_other'},{environment:'production'},{environment:'development'},{exp:Math.floor(now()/1000)}])assert.throws(()=>checkWebsiteQueueToken(token(edit),queue,now()),{code:'website_queue_token_binding_mismatch'});
 assert.throws(()=>checkWebsiteQueueToken('not-a-jwt',queue,now()));
});
test('requires a preview-specific topic/group and an exact deployment pin',()=>{
 for(const edit of [{environment:'production'},{topic:'zenith-intake-v1'},{consumerGroup:'old-anima-worker'},{deploymentId:null},{deploymentId:'ALL_DEPLOYMENTS'},{extra:true}])assert.throws(()=>websiteQueueConfiguration({...queue,...edit}));
});
test('acknowledges Queue only after encrypted Matrix acceptance is durably recorded',async t=>{
 const f=await setup(t);const result=await runWebsiteQueueOnce(f.options);
 assert.deepEqual(result,{state:'matrix_accepted',submissionId,eventId:'$QueueFixtureEvent',hubAdmission:'not-checked',queueAcknowledged:true});
 assert.equal(f.stats.sends,1);assert.equal(f.stats.encryptions,1);assert.equal(f.stats.acknowledged,1);
 const stored=JSON.parse(await fs.readFile(path.join(f.directory,'queue-jobs',submissionId+'.json'),'utf8'));assert.deepEqual(stored.job,fixture);assert.equal((await fs.stat(path.join(f.directory,'queue-jobs',submissionId+'.json'))).mode&0o777,0o600);
});
test('a lost Matrix reply leaves Queue unacknowledged and retries the same ciphertext',async t=>{
 const f=await setup(t);let lost=true;
 const request=async(...args)=>{const reply=await f.request(...args);if(args[1].includes('/send/')&&lost){lost=false;throw Error('lost Matrix reply');}return reply;};
 await assert.rejects(runWebsiteQueueOnce({...f.options,request}),/lost Matrix reply/);assert.equal(f.stats.acknowledged,0);
 const pending=await fs.readFile(path.join(f.directory,'queue-pending',submissionId+'.json'),'utf8');await runWebsiteQueueOnce({...f.options,request});
 assert.equal(f.stats.sends,2);assert.equal(f.stats.encryptions,1);assert.equal(JSON.parse(pending).transactionId,fixture.matrix.transactionId);assert.equal(f.stats.acknowledged,1);
});
test('an expired pending job keeps its ciphertext and lets a different submission complete',async t=>{
 const f=await setup(t);
 const lost=async(...args)=>{
  const reply=await f.request(...args);
  if(args[1].includes('/send/'))throw Error('lost Matrix reply');
  return reply;
 };
 await assert.rejects(runWebsiteQueueOnce({...f.options,request:lost}),/lost Matrix reply/);
 const scoped=path.join(f.directory,'queue-pending',submissionId+'.json');
 const pending=await fs.readFile(scoped,'utf8');
 assert.deepEqual(JSON.parse(pending).content,encrypted);
 // Reproduce a saved journal from the previous release.
 const legacy=path.join(f.directory,'pending.json');
 await fs.rename(scoped,legacy);
 const expired=await runWebsiteQueueOnce({...f.options,client:{receive:async()=>({ok:false,reason:'not_found'})}});
 assert.deepEqual(expired,{state:'queue_reconciliation_required',submissionId,hubAdmission:'not-checked'});
 assert.equal(await fs.readFile(scoped,'utf8'),pending);
 await assert.rejects(fs.stat(legacy),{code:'ENOENT'});

 const nextId='acd3d48b-56be-4549-a1cc-0cf563db7c70',nextMessage='next-fixture-message',value=structuredClone(fixture);
 value.submission.submissionId=nextId;
 value.matrix.transactionId='zenith-website-intake-v1-'+nextId;
 value.message.body=value.message.body.replaceAll(submissionId,nextId);
 value.message.bodySha256=hash(value.message.body);
 const next=await runWebsiteQueueOnce({
  ...f.options,submissionId:nextId,messageId:nextMessage,
  client:{receive:async(_topic,_group,handler)=>{
   await handler(value,{...metadata(),messageId:nextMessage});
   return {ok:true};
  }},
  request:async(_origin,route,options)=>{
   if(route.endsWith('/whoami'))return {status:200,value:{user_id:config.senderUserId,device_id:config.deviceId}};
   assert.ok(route.endsWith(value.matrix.transactionId));
   assert.deepEqual(options.body,encrypted);
   return {status:200,value:{event_id:'$NextQueueFixtureEvent'}};
  },
  engineFactory:async()=>({sync:async()=>{},encrypt:async()=>encrypted,close:async()=>{}}),
 });
 assert.equal(next.queueAcknowledged,true);
 assert.equal(await fs.readFile(scoped,'utf8'),pending);
 const failures=path.join(f.directory,'queue-failures');
 const entries=await Promise.all((await fs.readdir(failures)).map(async name=>{
  const file=path.join(failures,name);
  assert.equal((await fs.stat(file)).mode&0o777,0o600);
  return JSON.parse(await fs.readFile(file,'utf8'));
 }));
 assert.deepEqual(entries.map(entry=>[entry.stage,entry.code]).sort(),[
  ['claim','queue_reconciliation_required'],['matrix','website_queue_unavailable'],
 ]);
 assert.equal(entries.every(entry=>entry.submissionId===submissionId&&entry.messageIdSha256===hash(messageId)),true);
 assert.ok(entries.every(entry=>!('job' in entry)&&!('content' in entry)));
});
test('a failure to persist the Queue record reports both failure codes',async t=>{
 const f=await setup(t);
 await fs.writeFile(path.join(f.directory,'queue-failures'),'fixture-file',{mode:0o600});
 await assert.rejects(runWebsiteQueueOnce({...f.options,client:{receive:async()=>({ok:false,reason:'not_found'})}}),{
  code:'website_queue_failure_record_unavailable',failureCode:'queue_not_found',
 });
});
test('a lost Queue acknowledgement reuses the existing Matrix receipt without sending again',async t=>{
 const f=await setup(t);let lost=true;const client={receive:async(...args)=>{const result=await f.client.receive(...args);if(lost){lost=false;throw Error('lost Queue ack');}return result;}};
 await assert.rejects(runWebsiteQueueOnce({...f.options,client}),/lost Queue ack/);await runWebsiteQueueOnce({...f.options,client});assert.equal(f.stats.sends,1);assert.equal(f.stats.encryptions,1);
});
test('changed body or source digest cannot reinterpret a previously delivered submission',async t=>{
 const f=await setup(t);await runWebsiteQueueOnce(f.options);const original=await fs.readFile(path.join(f.directory,'receipts',submissionId+'.json'));
 for(const change of [v=>{v.submission.payloadSha256='f'.repeat(64);},v=>{v.message.body+=' different';v.message.bodySha256=hash(v.message.body);}]){
  const value=structuredClone(fixture);change(value);const client={receive:async(_t,_g,handler)=>{await handler(value,metadata());throw Error('must not acknowledge');}};
  await assert.rejects(runWebsiteQueueOnce({...f.options,client}),{code:'website_queue_submission_changed'});
 }
 assert.equal(f.stats.sends,1);assert.equal((await fs.readFile(path.join(f.directory,'receipts',submissionId+'.json'))).equals(original),true);
});
test('rejects wrong preview origin, room, unsupported schema and invalid message digest',async t=>{
 const f=await setup(t);
 for(const change of [v=>{v.websiteOrigin='https://other.example.com';},v=>{v.matrix.roomId='!other:example.com';},v=>{v.schemaVersion='unreviewed';},v=>{v.message.body+='modified';},v=>{v.submission.extra='unknown';}]){
  const value=structuredClone(fixture);change(value);let ack=false;const client={receive:async(_t,_g,handler)=>{await handler(value,metadata());ack=true;return {ok:true};}};
  await assert.rejects(runWebsiteQueueOnce({...f.options,client}));assert.equal(ack,false);
 }
 assert.equal(f.stats.sends,0);
});
test('expired Queue deliveries and wrong metadata are not sent or acknowledged',async t=>{
 const f=await setup(t);
 for(const change of [v=>{v.expiresAt=new Date(now()-1);},v=>{v.region='sfo1';},v=>{v.consumerGroup='other';},v=>{v.deliveryCount=0;}]){
  const value=metadata();change(value);const client={receive:async(_t,_g,handler)=>{await handler(fixture,value);throw Error('must not acknowledge');}};
  await assert.rejects(runWebsiteQueueOnce({...f.options,client}));
 }
 assert.equal(f.stats.sends,0);
});
test('changed queue bindings and another pending submission fail before polling',async t=>{
 const f=await setup(t);await runWebsiteQueueOnce(f.options);const count=f.stats.polls;
 await assert.rejects(runWebsiteQueueOnce({...f.options,queue:{...queue,deploymentId:'dpl_other'}}),{code:'website_queue_source_changed'});assert.equal(f.stats.polls,count);
 await fs.writeFile(path.join(f.directory,'pending.json'),JSON.stringify({submissionId:'2e3fc054-e4f0-4aee-b2e3-604bb9f86c02'}),{mode:0o600});
 await assert.rejects(runWebsiteQueueOnce(f.options),{code:'website_queue_pending_other_submission'});assert.equal(f.stats.polls,count);
});
test('Queue state alone never claims Matrix delivery or Hub admission',async t=>{
 const f=await setup(t);
 for(const reason of ['empty','already_processed','not_found','not_available']){
  const result=await runWebsiteQueueOnce({...f.options,client:{receive:async()=>({ok:false,reason})}});
  assert.equal(result.state,'queue_'+reason);assert.equal(result.hubAdmission,'not-checked');assert.equal(result.eventId,undefined);
 }
 assert.equal(f.stats.sends,0);
});
test('a different Matrix credential cannot poll on behalf of the existing bot binding',async t=>{
 const f=await setup(t);await runWebsiteQueueOnce(f.options);const polls=f.stats.polls;
 await assert.rejects(runWebsiteQueueOnce({...f.options,credentials:{...credentials,matrixAccessToken:'other-fixture-matrix-token'}}),{code:'website_queue_bot_binding_changed'});assert.equal(f.stats.polls,polls);
});

test('the pinned SDK uses the exact regional endpoint and deployment on receive and acknowledgement',async t=>{
 const f=await setup(t),original=globalThis.fetch,calls=[];t.after(()=>{globalThis.fetch=original;});
 const sdk=await createWebsiteQueueClient(queue,token({}),now());
 globalThis.fetch=async(url,init)=>{
  calls.push({url:String(url),method:init.method});const address=new URL(url),headers=new Headers(init.headers);
  assert.equal(address.origin,'https://iad1.vercel-queue.com');assert.equal(headers.get('authorization'),'Bearer '+token({}));assert.equal(headers.get('vqs-deployment-id'),queue.deploymentId);
  if(init.method==='POST'){
   assert.equal(address.pathname,'/api/v3/topic/'+queue.topic+'/consumer/'+queue.consumerGroup+'/id/'+messageId);
   const parts=['--fixture-boundary','Content-Type: application/json','Vqs-Message-Id: '+messageId,'Vqs-Receipt-Handle: fixture-receipt','Vqs-Delivery-Count: 1','Vqs-Timestamp: 2030-02-01T17:00:00Z','Vqs-Expires-At: 2030-02-02T17:00:00Z','',''+JSON.stringify(fixture),'--fixture-boundary--',''];
   return new Response(parts.join('\r\n'),{status:200,headers:{'Content-Type':'multipart/mixed; boundary=fixture-boundary'}});
  }
  assert.equal(init.method,'DELETE');assert.equal(address.pathname,'/api/v3/topic/'+queue.topic+'/consumer/'+queue.consumerGroup+'/lease/fixture-receipt');
  const saved=JSON.parse(await fs.readFile(path.join(f.directory,'receipts',submissionId+'.json'),'utf8'));assert.equal(saved.eventId,'$QueueFixtureEvent');return new Response(null,{status:204});
 };
 const result=await runWebsiteQueueOnce({...f.options,client:sdk});assert.equal(result.queueAcknowledged,true);assert.equal(calls.length,2);assert.equal(f.stats.sends,1);
});
test('a matching non-Vercel source is still outside the preview producer contract',()=>{
 assert.throws(()=>parseWebsiteQueueJob({...fixture,websiteOrigin:'https://other.example.com'},{...config,websiteOrigin:'https://other.example.com'},now()),{code:'website_queue_preview_origin_required'});
});
