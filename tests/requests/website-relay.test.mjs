import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {runWebsiteRelayOnce,parseWebsiteLease,relayConfiguration,relayCredentials,transitionWebsiteRelayOrigin} from '../../src/lib/requests/website-relay.mjs';
const fixture=JSON.parse(await fs.readFile(new URL('./fixtures/website-relay.v1.json',import.meta.url),'utf8'));
const config={schema:'zenith.hub-website-requests-relay.v1',websiteOrigin:'https://zenith-research.ca',matrixOrigin:fixture.lease.matrix.homeserverOrigin,roomId:fixture.lease.matrix.roomId,senderUserId:fixture.lease.matrix.senderUserId,deviceId:'WEBSITETEST',allowPrivateMatrixHost:false};
const credentials={relayToken:'a'.repeat(43),matrixAccessToken:'fixture-matrix-token-never-live'};
const hash=v=>createHash('sha256').update(v).digest('hex');
const now=()=>Date.parse('2030-02-01T17:00:30.000Z');
const encrypted={algorithm:'m.megolm.v1.aes-sha2',ciphertext:'fixture-not-plaintext',session_id:'fixture-session',sender_key:'fixture-key',device_id:config.deviceId};
async function setup(t){
 const directory=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'website-relay-')));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 const stats={claims:[],sends:[],acks:[],encrypts:0,who:0};
 let accepted=false;
 const request=async(base,route,options)=>{
  if(base===config.websiteOrigin){
   assert.equal(route,'/api/requests/relay/v1');assert.equal(options.token,credentials.relayToken);
   if(options.body.action==='claim'){stats.claims.push(options.body);return {status:200,value:accepted?fixture.receipt:structuredClone(fixture.lease)};}
   assert.deepEqual(options.body,fixture.ack);stats.acks.push(options.body);accepted=true;return {status:200,value:fixture.receipt};
  }
  assert.equal(base,config.matrixOrigin);assert.equal(options.token,credentials.matrixAccessToken);
  if(route.endsWith('/whoami')){stats.who++;return {status:200,value:{user_id:config.senderUserId,device_id:config.deviceId}};}
  assert.match(route,/\/send\/m.room.encrypted\//);
  const pending=JSON.parse(await fs.readFile(path.join(directory,'pending.json'),'utf8'));assert.deepEqual(pending.content,options.body);assert.equal(pending.eventId,null);
  stats.sends.push({route,content:structuredClone(options.body)});return {status:200,value:{event_id:fixture.receipt.eventId}};
 };
 const engineFactory=async args=>{assert.equal(args.session.deviceId,config.deviceId);return {sync:async()=>{},encrypt:async(roomId,body)=>{stats.encrypts++;assert.equal(roomId,config.roomId);assert.equal(hash(body),fixture.lease.message.bodySha256);return structuredClone(encrypted);},close:async()=>{}};};
 const options={directory,config,credentials,clock:now,request,engineFactory,env:{...process.env,ZENITH_SETUP_PYTHON:process.env.ZENITH_SETUP_PYTHON||'python3.12'}};
 return {directory,stats,request,engineFactory,options};
}
test('consumer accepts the exact producer fixture with a verified UTF-8 message digest',()=>{
 assert.equal(parseWebsiteLease(fixture.lease,config,now()).submission.submissionId,fixture.claim.submissionId);
 assert.deepEqual(relayConfiguration(config),config);
 assert.deepEqual(relayCredentials(credentials),credentials);
});
test('configuration is closed and HTTPS; explicit loopback preview never permits remote HTTP',()=>{
 for(const change of [{extra:true},{websiteOrigin:'http://example.com'},{matrixOrigin:'http://127.0.0.1:8008'},{deviceId:'bad device'}])assert.throws(()=>relayConfiguration({...config,...change}));
 assert.throws(()=>relayConfiguration({...config,websiteOrigin:'http://127.0.0.1:4329'}));
 assert.equal(relayConfiguration({...config,websiteOrigin:'http://127.0.0.1:4329'},{allowLoopbackWebsite:true}).websiteOrigin,'http://127.0.0.1:4329');
});
test('rejects changed destinations, transactions, digests, versions, expiry, oversized UTF-8 and extra fields',()=>{
 const edits=[
  v=>{v.matrix.roomId='!other:example.com';},v=>{v.matrix.homeserverOrigin='https://untrusted.example.com';},v=>{v.matrix.senderUserId='@other:example.com';},
  v=>{v.matrix.transactionId+='changed';},v=>{v.message.body+='changed';},v=>{v.submission.schemaVersion+='changed';},v=>{v.extra=true;},
  v=>{v.leaseExpiresAt='2020-01-01T00:00:00Z';},v=>{v.message.body='é'.repeat(5000);v.message.bodySha256=hash(v.message.body);},v=>{v.message.body='\ud800';v.message.bodySha256=hash(v.message.body);}
 ];
 for(const edit of edits){const v=structuredClone(fixture.lease);edit(v);assert.throws(()=>parseWebsiteLease(v,config,now()));}
});
test('encrypts and fsyncs before sending; stores receipt without claiming Hub admission',async t=>{
 const f=await setup(t),r=await runWebsiteRelayOnce(f.options);
 assert.equal(r.state,'matrix_accepted');assert.equal(r.hubAdmission,'not-checked');assert.equal(f.stats.encrypts,1);assert.equal(f.stats.sends.length,1);assert.equal(f.stats.acks.length,1);
 assert.doesNotMatch(JSON.stringify(f.stats.sends),/Example Studio|deployment-map/);
 assert.equal((await fs.stat(path.join(f.directory,'receipts',fixture.claim.submissionId+'.json'))).mode&0o777,0o600);
 await assert.rejects(fs.stat(path.join(f.directory,'pending.json')),{code:'ENOENT'});
});
test('lost Matrix reply resumes exactly the same ciphertext and transaction, not another submission',async t=>{
 const f=await setup(t);let lost=true;
 const request=async(...args)=>{const r=await f.request(...args);if(args[1].includes('/send/')&&lost){lost=false;throw Error('lost');}return r;};
 await assert.rejects(runWebsiteRelayOnce({...f.options,request}),/lost/);
 await runWebsiteRelayOnce({...f.options,request});
 assert.equal(f.stats.encrypts,1);assert.equal(f.stats.sends.length,2);assert.deepEqual(f.stats.sends[0],f.stats.sends[1]);
 assert.deepEqual(f.stats.claims[1],fixture.claim);
});
test('lost ack reply recovers recorded Matrix acceptance without sending again',async t=>{
 const f=await setup(t);let lost=true;
 const request=async(...args)=>{const r=await f.request(...args);if(args[2].body?.action==='ack'&&lost){lost=false;throw Error('lost');}return r;};
 await assert.rejects(runWebsiteRelayOnce({...f.options,request}),/lost/);
 const r=await runWebsiteRelayOnce({...f.options,request});assert.equal(r.eventId,fixture.receipt.eventId);assert.equal(f.stats.sends.length,1);assert.equal(f.stats.encrypts,1);
});
test('expired pending lease cannot send, and recovery never advances to another row',async t=>{
 const f=await setup(t),request=async(...args)=>{const r=await f.request(...args);if(args[2].body?.action==='claim')r.status=204;return r;};
 await assert.rejects(runWebsiteRelayOnce({...f.options,request:async(...args)=>{const r=await f.request(...args);if(args[1].includes('/send/'))throw Error('lost');return r;}}));
 const r=await runWebsiteRelayOnce({...f.options,request});assert.equal(r.state,'waiting_for_lease');assert.deepEqual(f.stats.claims.at(-1),fixture.claim);assert.equal(f.stats.sends.length,1);
});
test('wrong Matrix device is rejected before crypto or sending',async t=>{
 const f=await setup(t),request=async(...args)=>{const r=await f.request(...args);if(args[1].endsWith('/whoami'))r.value.device_id='OTHER';return r;};
 await assert.rejects(runWebsiteRelayOnce({...f.options,request}),{code:'website_relay_matrix_identity_mismatch'});assert.equal(f.stats.encrypts,0);assert.equal(f.stats.sends.length,0);
});
test('credential/device changes cannot reinterpret an unresolved send',async t=>{
 const f=await setup(t);
 await assert.rejects(runWebsiteRelayOnce({...f.options,request:async(...args)=>{const r=await f.request(...args);if(args[1].includes('/send/'))throw Error('lost');return r;}}));
 const count=f.stats.claims.length;
 await assert.rejects(runWebsiteRelayOnce({...f.options,credentials:{...credentials,matrixAccessToken:'changed-fixture-matrix-token'}}),{code:'website_relay_identity_changed'});
 await assert.rejects(runWebsiteRelayOnce({...f.options,config:{...config,deviceId:'NEWDEVICE'}}),{code:'website_relay_identity_changed'});
 assert.equal(f.stats.claims.length,count);
});
test('changed submission text on reclaim is rejected before a duplicate send',async t=>{
 const f=await setup(t);await assert.rejects(runWebsiteRelayOnce({...f.options,request:async(...args)=>{const r=await f.request(...args);if(args[1].includes('/send/'))throw Error('lost');return r;}}));
 const request=async(...args)=>{const r=await f.request(...args);if(r.value?.status==='leased'){r.value.message.body+=' changed';r.value.message.bodySha256=hash(r.value.message.body);}return r;};
 await assert.rejects(runWebsiteRelayOnce({...f.options,request}),{code:'website_relay_submission_changed'});assert.equal(f.stats.sends.length,1);
});
test('concurrent processes cannot claim/send from the same bot store',async t=>{
 const f=await setup(t);let unlock,entered;const inside=new Promise(r=>{entered=r;}),wait=new Promise(r=>{unlock=r;});
 const first=runWebsiteRelayOnce({...f.options,request:async(...args)=>{if(args[2].body?.action==='claim'){entered();await wait;}return f.request(...args);}});
 await inside;
 try{await assert.rejects(runWebsiteRelayOnce(f.options),{code:'intake_busy'});}finally{unlock();}
 await first;assert.equal(f.stats.sends.length,1);
});

test('a lease expiring during encryption saves ciphertext but cannot send until reclaimed',async t=>{
 const f=await setup(t);let current=now();
 const engineFactory=async args=>{const e=await f.engineFactory(args);return {...e,encrypt:async(...args)=>{const c=await e.encrypt(...args);current+=180000;return c;}};};
 await assert.rejects(runWebsiteRelayOnce({...f.options,clock:()=>current,engineFactory}),{code:'website_relay_lease_expired'});
 assert.equal(f.stats.sends.length,0);
 const request=async(...args)=>{const r=await f.request(...args);if(r.value?.status==='leased'){r.value.leaseExpiresAt=new Date(current+120000).toISOString();}return r;};
 await runWebsiteRelayOnce({...f.options,clock:()=>current,request});
 assert.equal(f.stats.encrypts,1);assert.equal(f.stats.sends.length,1);assert.deepEqual(f.stats.claims.at(-1),fixture.claim);
});
test('a conflicting acknowledgement remains pending and cannot silently advance the queue',async t=>{
 const f=await setup(t);
 const request=async(...args)=>{const r=await f.request(...args);if(args[2].body?.action==='ack')r.value={...fixture.receipt,eventId:'$DifferentEvent'};return r;};
 await assert.rejects(runWebsiteRelayOnce({...f.options,request}),{code:'website_relay_invalid_receipt'});
 const pending=JSON.parse(await fs.readFile(path.join(f.directory,'pending.json'),'utf8'));assert.equal(pending.eventId,fixture.receipt.eventId);
 await runWebsiteRelayOnce(f.options);assert.equal(f.stats.sends.length,1);assert.deepEqual(f.stats.claims.at(-1),fixture.claim);
});

async function seedTransition(t){
 const f=await setup(t);await runWebsiteRelayOnce(f.options);
 await fs.writeFile(path.join(f.directory,'config.json'),JSON.stringify(config),{mode:0o600});
 await fs.writeFile(path.join(f.directory,'credentials.json'),JSON.stringify(credentials),{mode:0o600});
 await fs.mkdir(path.join(f.directory,'matrix'),{mode:0o700});await fs.writeFile(path.join(f.directory,'matrix','keys.fixture'),'do-not-replace-this-store',{mode:0o600});
 return {...f,transitionOptions:{directory:f.directory,fromOrigin:config.websiteOrigin,toOrigin:'https://protected-preview.example.com',relayToken:'b'.repeat(43),env:f.options.env}};
}
test('explicit origin transition preserves the bot token, native keys and original receipt bytes',async t=>{
 const f=await seedTransition(t),file=path.join(f.directory,'receipts',fixture.claim.submissionId+'.json'),before=await fs.readFile(file);
 const result=await transitionWebsiteRelayOrigin(f.transitionOptions);assert.equal(result.state,'complete');assert.equal(result.replayed,false);
 assert.equal((await fs.readFile(file)).equals(before),true);assert.equal(await fs.readFile(path.join(f.directory,'matrix','keys.fixture'),'utf8'),'do-not-replace-this-store');
 const saved=JSON.parse(await fs.readFile(path.join(f.directory,'credentials.json'),'utf8'));assert.equal(saved.matrixAccessToken,credentials.matrixAccessToken);assert.equal(saved.relayToken,'b'.repeat(43));
 assert.equal((await transitionWebsiteRelayOrigin(f.transitionOptions)).replayed,true);assert.equal(f.stats.sends.length,1);
});
for(const phase of ['prepared','config','binding','credentials']){
 test('origin transition recovers after '+phase+' without permitting a mixed-origin send',async t=>{
  const f=await seedTransition(t);await assert.rejects(transitionWebsiteRelayOrigin({...f.transitionOptions,checkpoint:async stage=>{if(stage===phase)throw Error('interrupted');}}),/interrupted/);
  const c=JSON.parse(await fs.readFile(path.join(f.directory,'config.json'),'utf8')),s=JSON.parse(await fs.readFile(path.join(f.directory,'credentials.json'),'utf8')),claims=f.stats.claims.length;
  await assert.rejects(runWebsiteRelayOnce({...f.options,config:c,credentials:s}),{code:'website_relay_transition_incomplete'});assert.equal(f.stats.claims.length,claims);
  assert.equal((await transitionWebsiteRelayOrigin(f.transitionOptions)).state,'complete');assert.equal(await fs.readFile(path.join(f.directory,'matrix','keys.fixture'),'utf8'),'do-not-replace-this-store');
 });
}
test('an unresolved Matrix send prevents an origin transition before changing files',async t=>{
 const f=await setup(t);await fs.writeFile(path.join(f.directory,'config.json'),JSON.stringify(config),{mode:0o600});await fs.writeFile(path.join(f.directory,'credentials.json'),JSON.stringify(credentials),{mode:0o600});
 await assert.rejects(runWebsiteRelayOnce({...f.options,request:async(...args)=>{const r=await f.request(...args);if(args[1].includes('/send/'))throw Error('lost');return r;}}));
 const before=await fs.readFile(path.join(f.directory,'binding.json'));
 await assert.rejects(transitionWebsiteRelayOrigin({directory:f.directory,fromOrigin:config.websiteOrigin,toOrigin:'https://preview.example.com',relayToken:'b'.repeat(43),env:f.options.env}),{code:'website_relay_pending_transition_denied'});
 assert.equal((await fs.readFile(path.join(f.directory,'binding.json'))).equals(before),true);
});
test('origin transition cannot change bot identity or destination through its recovery journal',async t=>{
 const f=await seedTransition(t);await assert.rejects(transitionWebsiteRelayOrigin({...f.transitionOptions,checkpoint:async stage=>{if(stage==='prepared')throw Error('interrupted');}}));
 const p=path.join(f.directory,'origin-transition.json'),v=JSON.parse(await fs.readFile(p,'utf8'));v.toConfig.roomId='!foreign:example.com';await fs.writeFile(p,JSON.stringify(v));
 await assert.rejects(transitionWebsiteRelayOrigin(f.transitionOptions),{code:'website_relay_transition_changed'});
});
test('subsequent explicit origin transitions retain completed transition history',async t=>{
 const f=await seedTransition(t);const first=await transitionWebsiteRelayOrigin(f.transitionOptions);
 await transitionWebsiteRelayOrigin({...f.transitionOptions,fromOrigin:f.transitionOptions.toOrigin,toOrigin:'https://another-preview.example.com',relayToken:'c'.repeat(43)});
 const prior=JSON.parse(await fs.readFile(path.join(f.directory,'origin-transitions',first.transitionId+'.json'),'utf8'));assert.equal(prior.state,'complete');assert.equal(f.stats.sends.length,1);
});
test('transition rejects HTTP targets and an incorrect expected origin',async t=>{
 const f=await seedTransition(t);
 await assert.rejects(transitionWebsiteRelayOrigin({...f.transitionOptions,toOrigin:'http://127.0.0.1:9999'}),{code:'website_relay_https_required'});
 await assert.rejects(transitionWebsiteRelayOrigin({...f.transitionOptions,fromOrigin:'https://other.example.com'}),{code:'website_relay_transition_changed'});
});
