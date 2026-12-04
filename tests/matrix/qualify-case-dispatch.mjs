/** Same-host production dispatch entrypoints with disposable Service and Matrix data. */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createInterface} from 'node:readline';
import test from 'node:test';
import {promisify} from 'node:util';
import {createConversationController} from '../../src/lib/matrix/conversations.mjs';
import {createChatEngine} from '../../src/lib/matrix/engine.mjs';
import {createInboxRuntime} from '../../src/lib/requests/runtime.mjs';
import {saveMatrixSession} from '../../src/lib/setup/matrix-session.mjs';
import {atomic,privateDirectory} from '../../src/lib/setup/state.mjs';
import {digest} from '../../src/lib/setup/catalog.mjs';
import {requestJSON} from '../../src/lib/setup/network.mjs';
import {fixture} from './fixture.mjs';

const [service,frank,runtime,python]=process.argv.slice(2);
if(![service,frank,runtime,python].every(file=>file&&path.isAbsolute(file))) {
 throw Error('Use absolute Service, Frank, Runtime source roots and the Python executable');
}
const run=promisify(execFile),sha=value=>createHash('sha256').update(value).digest('hex');
const endpoint='https://matrix-d1.example.test', userId='@reviewer:example.test',roomId='!fixture:example.test';
const environment={...process.env,PYTHONDONTWRITEBYTECODE:'1',PYTHONPATH:[path.join(service,'src'),path.join(frank,'src'),path.join(runtime,'src')].join(path.delimiter)};

test('owner Service and managed Hub seal the exact Frank CLI dispatch before its original recovery',async t=>{
 const f=await fixture(t,{encrypted:true,userId,roomId});
 const token='fixture-not-a-credential',session={...f.session,endpoint};
 const credentialRef=await saveMatrixSession(f.root,session),existing=await f.store.read();
 const instance=existing.instances[0];
 instance.config.endpoint=endpoint;
 Object.assign(instance.matrix.account,{endpoint,credentialRef,credentialDigest:digest(session)});
 await atomic(path.join(f.root,'setup.json'),existing);
 let engine;
 const matrix=createConversationController({root:f.root,store:f.store,
  request:async (base,route,options)=>{assert.equal(base,endpoint);return requestJSON(f.base,route,options);},
  engineFactory:async options=>(engine=await createChatEngine(options))});
 const inspected=await matrix.inspectIntake('matrix-test',roomId);
 const connection={instanceId:inspected.instanceId,binding:inspected.binding,accountKey:inspected.accountKey,userId,deviceId:session.deviceId,
  homeserverId:'urn:zenith:hub:homeserver:'+sha(endpoint),roomId};
 const owner=spawn(python,[path.join(service,'tests','qualify_matrix_dispatch_owner.py'),f.root,endpoint,userId,session.deviceId],
  {cwd:service,env:environment,stdio:['pipe','pipe','pipe']});
 let stderr='';owner.stderr.on('data',value=>stderr=(stderr+value).slice(-3500));
 const stdout=createInterface({input:owner.stdout});
 const childExit=once(owner,'exit');
 async function line(){
  const result=await Promise.race([once(stdout,'line').then(([value])=>value),childExit.then(()=>{throw Error(stderr||'Fixture Service exited');})]);
  return result;
 }
 let hub;
 t.after(async()=>{await hub?.close();await engine?.close();owner.stdin.end('stop\n');await childExit;});
 assert.equal(await line(),'ready');
 const selector=JSON.parse(await fs.readFile(path.join(f.root,'intent.json'),'utf8'));
 const capFile=path.join(f.root,'hub.cap'),secret='b'.repeat(64);
 await fs.writeFile(capFile,secret,{mode:0o600});
 const encryption={socket:path.join(f.root,'hub.sock'),capabilityFile:capFile,capabilitySha256:sha(secret)};
 const review=JSON.stringify({schema:'zenith.hub-case-matrix-dispatch-owner.v1',reviewId:selector.review_id,expiresAt:selector.expires_at_ms,
  transactionId:selector.transaction_id,intentSha256:selector.intent_sha256,connection,encryption,
  admission:{socket:selector.admission.socket,capabilityFile:selector.admission.capability_file,capabilitySha256:selector.admission.capability_sha256}});
 const dir=path.join(f.root,'case-readers');await privateDirectory(dir);
 await fs.writeFile(path.join(dir,'case-matrix-dispatch-owner.json'),review,{mode:0o600});
 const env={ZENITH_HUB_SETUP_DIR:f.root,ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:'http://127.0.0.1:4951'};
 const app={repository:{applicationState:async()=>({state:{documents:[]}})}};
 const defaultOwner=createInboxRuntime({env,app,matrix});
 await defaultOwner.start();
 await assert.rejects(fs.lstat(encryption.socket),{code:'ENOENT'});
 await defaultOwner.close();
 hub=createInboxRuntime({env:{...env,ZENITH_HUB_D1_MATRIX_DISPATCH_SHA256:sha(review)},app,matrix});
 await hub.start();

 const tokenPath=path.join(f.root,'frank.token'),selected=path.join(f.root,'frank-selection.json'),journal=path.join(f.root,'frank.db');
 await fs.writeFile(tokenPath,token,{mode:0o600});
 const runner=JSON.stringify({schema:'frank.case-matrix-dispatch-selection.v1',...selector,journal,token_file:tokenPath,token_sha256:sha(token),
  encryption:{socket:encryption.socket,capability_file:capFile,capability_sha256:encryption.capabilitySha256}});
 await fs.writeFile(selected,runner,{mode:0o600});
 const tracker=path.join(f.root,'tracker.json');
 await fs.writeFile(tracker,JSON.stringify({calls:[],puts:[],events:{},late_plain:false,lost:false}),{mode:0o600});
 const state=async()=>JSON.parse(await fs.readFile(tracker,'utf8'));
 const set=async changes=>fs.writeFile(tracker,JSON.stringify({...await state(),...changes}));
 const invoke=async action=>JSON.parse((await run(python,[path.join(frank,'tests','qualify_matrix_dispatch_cli.py'),action,selected,sha(runner),tracker],
  {cwd:frank,env:environment,timeout:25000})).stdout);

 assert.equal((await invoke('prepare')).delivery_id,selector.transaction_id);
 assert.deepEqual((await state()).calls,[]);
 await set({late_plain:true});
 assert.equal((await invoke('dispatch')).status,'denied');
 assert.deepEqual((await state()).puts,[]);
 await set({late_plain:false,lost:true});
 assert.equal((await invoke('dispatch')).status,'unknown');
 const [initial]=(await state()).puts;
 assert(initial.path.endsWith('/send/m.room.encrypted/'+selector.transaction_id));
 assert.doesNotMatch(initial.ciphertext,/Provide the reviewed information/);
 const content=JSON.parse(initial.ciphertext);
 const clear=await engine.decrypt({type:'m.room.encrypted',sender:userId,room_id:roomId,event_id:'$fixture-cipher',origin_server_ts:Date.now(),content},roomId);
 assert.equal(clear.content.body,'Provide the reviewed information.');
 assert.equal(clear.content['org.zenith.frank.case_dispatch.v1'].delivery_id,selector.transaction_id);
 await hub.close();

 assert.equal((await invoke('recover')).ack.event_id,'$fixture-outbound-ack');
 const after=await state();
 assert.deepEqual(after.puts,[initial,initial]);assert.equal(Object.keys(after.events).length,1);
 assert.equal((await invoke('recover')).status,'acknowledged');
 assert.deepEqual((await state()).calls,after.calls);
 assert.deepEqual(f.state.sends,[]);

 const revoked=line();owner.stdin.write('revoke\n');assert.equal(await revoked,'revoked');
 assert.equal((await invoke('recover')).status,'denied');
 assert.deepEqual((await state()).calls,after.calls);
});
