import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {createMatrixAdminController} from '../../src/lib/matrix/admin-controller.mjs';
import {adminBrokerClient,supportsRecovery} from '../../src/lib/matrix/admin-client.mjs';
import {requestJSON} from '../../src/lib/setup/network.mjs';
const features=['create_only_users','durable_reset_issuance','idempotent_mutations','operation_receipts','operation_reconciliation','typed_errors','password_reset_preserve_sessions','administrator_password_recovery'];
const origin='http://127.0.0.1:4318',operatorSecret='fixture-administration-secret-'.repeat(2),newPassword='fixture replacement password',token='fixtureBrokerToken'.repeat(3),id='matrix-test',account='@member:example.org';
function fixture(){
 let now=100000,csrf,cookie='',keychainReads=0,submissions=0,authorityChecks=0,unknown=false,verified=true;
 const setup={instances:[{instanceId:id,componentId:'matrix',mode:'connect',config:{endpoint:'http://127.0.0.1:8008'},enabled:true}]},reviews=new Map(),records=new Map(),sent=[];
 const env={ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin,ZENITH_HUB_SETUP_DIR:'/synthetic/'+randomUUID(),ZENITH_MATRIX_ADMIN_BROKERS:JSON.stringify({[id]:{matrixEndpoint:'http://127.0.0.1:8008',brokerEndpoint:'http://127.0.0.1:18080',serverName:'example.org',useLocalKeychain:true,keychainAuthority:{executable:'/synthetic/python',script:'/synthetic/server.py',scriptSha256:'a'.repeat(64)}}})};
 const users=[{userId:account,administrator:false,deactivated:false,guest:false}],requests=[{userId:account,requestId:randomUUID(),requestedAt:1,status:'pending'}],capabilities={contract_version:1,features:[...features]};
 const store={read:async()=>structuredClone(setup),saveReview:async p=>reviews.set(p.id,structuredClone(p)),getReview:async key=>structuredClone(reviews.get(key)),retireReview:async key=>reviews.delete(key)};
 const operations={list:async instanceId=>[...records.values()].filter(r=>r.instanceId===instanceId).map(v=>structuredClone(v)),save:async o=>records.set(o.id,structuredClone(o))};
 const api={authenticate:async s=>{assert.equal(s,operatorSecret);return {token,expiresIn:300,idleTimeout:120};},capabilities:async()=>structuredClone(capabilities),snapshot:async()=>({users:structuredClone(users),roomCount:2}),resetRequests:async()=>structuredClone(requests),recover:async(t,p,password)=>{assert.equal(t,token);assert.equal(password,newPassword);submissions++;sent.push(structuredClone(p));if(unknown)throw Object.assign(Error('uncertain'),{code:'matrix_admin_outcome_unknown'});return {operationId:p.id,state:'applied',preserveSessions:true};},operation:async(t,p)=>({operationId:p.id,state:'applied',preserveSessions:true}),logout:async()=>{}};
 const options={env,root:env.ZENITH_HUB_SETUP_DIR,store,operations,clock:()=>now,clientFactory:()=>api,platform:'darwin',keychainReader:async()=>{keychainReads++;return operatorSecret;},verifyAuthority:async()=>{authorityChecks++;if(!verified)throw Object.assign(Error('changed'),{code:'matrix_admin_keychain_authority_changed'});return 'same-process';}};
 let c=createMatrixAdminController(options);
 const request=(headers={})=>new Request(origin+'/api/matrix/admin?instanceId='+id,{headers:{host:'127.0.0.1:4318',origin,'content-type':'application/json',...(csrf?{'x-zenith-csrf':csrf}:{}),...(cookie?{cookie}:{}),...headers}});
 async function get(){const v=await c.get(request());csrf=v.body.csrf;return v.body;}
 async function post(fields){const v=await c.post(request(),{schema:'zenith.hub-matrix-admin-action.v1',instanceId:id,...fields});if(v.cookie)cookie=v.cookie.split(';')[0];return v.body;}
 async function authenticate(saved=false){await get();return post({operation:saved?'authenticate-saved':'authenticate',...(saved?{}:{secret:operatorSecret})});}
 async function review(mode='request'){return (await post({operation:'review-recovery',userId:account,mode,confirmed:true,...(mode==='request'?{requestId:requests[0].requestId}:{reason:'Owner forgot their password.'})})).plan;}
 return {get,post,authenticate,review,setup,env,users,requests,capabilities,reviews,records,sent,options,request,api,setUnknown:v=>unknown=v,setVerified:v=>verified=v,advance:v=>now+=v,restart:()=>{c=createMatrixAdminController({...options,env:{...env,ZENITH_HUB_SERVER_INSTANCE:randomUUID()}});},get submissions(){return submissions;},get keychainReads(){return keychainReads;},get authorityChecks(){return authorityChecks;}};
}
test('admin authority is separate from Matrix sessions, transient and secret-free in public/persisted data',async()=>{
 const f=fixture(),initial=await f.get();assert.equal(initial.authenticated,false);assert.equal(initial.users,undefined);
 const value=await f.authenticate(true);assert.equal(value.authenticated,true);assert.equal(value.busy,false);assert.equal(f.keychainReads,1);assert.equal(f.authorityChecks,2);
 assert.equal(value.capabilities.requestRecovery,true);assert.equal(value.users[0].userId,account);
 const plan=await f.review();assert.equal(plan.preserveSessions,true);
 assert.doesNotMatch(JSON.stringify({value,plan,reviews:[...f.reviews.values()],records:[...f.records.values()]}),new RegExp(operatorSecret+'|'+token));
 assert.equal(f.setup.instances[0].matrix,undefined);
});
test('unverified local authority cannot read Keychain and browser-supplied broker bindings are rejected',async()=>{
 const f=fixture();await f.get();f.setVerified(false);
 await assert.rejects(f.post({operation:'authenticate-saved'}),{code:'matrix_admin_keychain_authority_changed'});assert.equal(f.keychainReads,0);
 await assert.rejects(f.post({operation:'authenticate',secret:operatorSecret,brokerEndpoint:'https://attacker.invalid'}),{code:'matrix_admin_invalid_action'});
});
test('same-origin and CSRF checks precede any secret lookup or administration call',async()=>{
 const f=fixture();await f.get();const c=createMatrixAdminController(f.options),body={schema:'zenith.hub-matrix-admin-action.v1',instanceId:id,operation:'authenticate-saved'};
 for(const headers of [{origin:'https://other.invalid'},{'x-zenith-csrf':'wrong'},{'sec-fetch-site':'cross-site'}])await assert.rejects(c.post(f.request(headers),body));
 assert.equal(f.keychainReads,0);
});
test('recovery commits its ID before submission, preserves sessions, and repeat clicks do not resubmit',async()=>{
 const f=fixture();await f.authenticate();const plan=await f.review();
 const original=f.api.recover;f.api.recover=async(...args)=>{assert.equal(f.records.get(plan.id).state,'submitted');return original(...args);};
 const result=await f.post({operation:'apply-recovery',planId:plan.id,secret:newPassword});
 assert.equal(result.result.state,'applied');assert.equal(result.result.preserveSessions,true);
 const duplicate=await f.post({operation:'apply-recovery',planId:plan.id,secret:newPassword});assert.equal(duplicate.result.id,plan.id);assert.equal(f.submissions,1);
 assert.equal(JSON.stringify([...f.records.values()]).includes(newPassword),false);assert.equal(f.reviews.size,0);
});
test('unknown outcomes survive controller restart and require receipt reconciliation rather than another reset',async()=>{
 const f=fixture();await f.authenticate();const plan=await f.review();f.setUnknown(true);
 assert.equal((await f.post({operation:'apply-recovery',planId:plan.id,secret:newPassword})).result.state,'outcome_unknown');
 await assert.rejects(f.review(),{code:'matrix_admin_reconciliation_required'});
 f.restart();assert.equal((await f.get()).authenticated,false);await f.authenticate();
 assert.equal((await f.get()).operations[0].state,'outcome_unknown');await assert.rejects(f.review(),{code:'matrix_admin_reconciliation_required'});
 assert.equal((await f.post({operation:'reconcile',planId:plan.id})).result.state,'applied');assert.equal(f.submissions,1);
});
test('expiry, target changes, stale pending requests, and unsupported preservation block before mutation',async()=>{
 for(const change of ['expiry','role','request','capability']){
  const f=fixture();await f.authenticate();const p=await f.review();
  if(change==='expiry')f.advance(121000);
  if(change==='role')f.users[0].administrator=true;
  if(change==='request')f.requests[0].status='issued';
  if(change==='capability')f.capabilities.features.splice(f.capabilities.features.indexOf('password_reset_preserve_sessions'),1);
  // Capabilities are negotiated into the session: construct an unsupported session explicitly.
  if(change==='capability'){await f.authenticate();await assert.rejects(f.review(),{code:'matrix_admin_preservation_unavailable'});continue;}
  await assert.rejects(f.post({operation:'apply-recovery',planId:p.id,secret:newPassword}));assert.equal(f.submissions,0);
 }
});
test('administrator recovery is explicit, capability-gated, and does not fabricate reset request data',async()=>{
 const f=fixture();f.requests.length=0;await f.authenticate();
 await assert.rejects(f.post({operation:'review-recovery',userId:account,mode:'administrator',confirmed:false,reason:'Owner request to recover.'}),{code:'matrix_admin_invalid_recovery'});
 const p=await f.review('administrator');assert.equal(p.requestId,undefined);assert.equal(p.mode,'administrator');
 await f.post({operation:'apply-recovery',planId:p.id,secret:newPassword});assert.equal(f.sent[0].operationType,'administrator_password_recovery');assert.equal(f.requests.length,0);
});
test('ending an admin session and restarting Hub do not touch Matrix login/rooms or retain authority',async()=>{
 const f=fixture();await f.authenticate();const before=structuredClone(f.setup);await f.post({operation:'logout'});assert.equal((await f.get()).authenticated,false);assert.deepEqual(f.setup,before);
 await f.authenticate();f.restart();assert.equal((await f.get()).authenticated,false);assert.deepEqual(f.setup,before);
});
test('broker client sends exact preserved-session payloads, validates receipt identity and never follows redirects',async t=>{
 const calls=[],operationId=randomUUID();
 const client=adminBrokerClient('http://127.0.0.1:18080',{request:async(base,route,options)=>{calls.push({base,route,options});return {status:204,value:null,operationId};}});
 await client.recover(token,{id:operationId,mode:'request',requestId:'known-request',userId:account},newPassword);
 assert.equal(calls[0].options.body.logout_devices,false);assert.equal(calls[0].options.body.request_id,'known-request');assert.equal(calls[0].options.operationId,operationId);
 await client.recover(token,{id:operationId,mode:'administrator',userId:account,reason:'Explicit owner recovery'},newPassword);assert.equal(calls[1].options.body.confirm_account_recovery,true);assert.equal(calls[1].options.body.request_id,undefined);
 const wrong=adminBrokerClient('http://127.0.0.1:18080',{request:async()=>({status:204,value:null,operationId:randomUUID()})});await assert.rejects(wrong.recover(token,{id:operationId,mode:'administrator',userId:account,reason:'Explicit recovery'},newPassword),{code:'matrix_admin_outcome_unknown'});
 const server=createServer((req,res)=>{res.statusCode=302;res.setHeader('Location','http://127.0.0.1:1/');res.end('{}');});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const redirect=adminBrokerClient('http://127.0.0.1:'+server.address().port);await assert.rejects(redirect.authenticate(operatorSecret));
});
test('transport adds only the operation header and accepts an empty success body when explicitly requested',async t=>{
 const operationId=randomUUID();let header;
 const server=createServer((req,res)=>{header=req.headers['idempotency-key'];req.resume();res.statusCode=204;res.setHeader('Hypha-Operation-ID',operationId);res.end();});await new Promise(r=>server.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>server.close(r)));
 const result=await requestJSON('http://127.0.0.1:'+server.address().port,'/reset',{method:'PUT',body:{temporary_password:'fixture'},operationId,emptyStatuses:[204],deadline:1000});
 assert.equal(result.status,204);assert.equal(result.value,null);assert.equal(result.operationId,operationId);assert.equal(header,operationId);
 await assert.rejects(requestJSON('http://127.0.0.1:1','/reset',{operationId:'bad\r\nHost: evil'}));
 assert.equal(supportsRecovery({contract_version:1,features:[]},'administrator'),false);
});

test('an applied receipt must name the exact account, operation type and retained-session effect',async()=>{
 const id=randomUUID(),plan={id,operationType:'administrator_password_recovery',userId:account};
 const receipt={operation_id:id,operation_type:plan.operationType,target_id:account,state:'applied',error_code:null,result:{user_id:account,logout_devices:false},created_at:new Date(1000).toISOString(),updated_at:new Date(2000).toISOString(),completed_at:new Date(2000).toISOString()};
 for(const change of [{target_id:'@other:example.org'},{operation_type:'reset_password'},{result:{user_id:account,logout_devices:true}}]){
  const api=adminBrokerClient('http://127.0.0.1:18080',{request:async()=>({status:200,value:{...receipt,...change},operationId:id})});await assert.rejects(api.operation(token,plan));
 }
});

test('a tampered or unsafe authority pin fails before inspecting processes or reading a Keychain secret',async t=>{
 const fs=await import('node:fs/promises'),path=await import('node:path'),os=await import('node:os'),{verifyKeychainAuthority}=await import('../../src/lib/matrix/admin-keychain.mjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'admin-authority-')),script=path.join(root,'server.py');t.after(()=>fs.rm(root,{recursive:true,force:true}));await fs.writeFile(script,'fixture',{mode:0o600});
 await assert.rejects(verifyKeychainAuthority({script,executable:'/synthetic/python',scriptSha256:'0'.repeat(64)},'http://127.0.0.1:18080'),{code:'matrix_admin_keychain_authority_changed'});
 await assert.rejects(verifyKeychainAuthority({script,executable:'/synthetic/python'},'https://other.invalid'),{code:'matrix_admin_keychain_authority_changed'});
});
