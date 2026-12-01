import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash,createHmac} from 'node:crypto';
import {createServiceReceiver} from '../../src/lib/requests/service.mjs';
const sha=value=>createHash('sha256').update(value).digest('hex');
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-policy-v2-'))),directory=path.join(root,'request-intake'),secret='1'.repeat(64),calls=[];
 await fs.mkdir(directory,{mode:0o700});await fs.writeFile(path.join(directory,'receiver.key'),secret,{mode:0o600});
 const receiver=createServiceReceiver({root,execute:async(python,args,input)=>{calls.push({python,args,input});return {result:{}};}});
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const id='a'.repeat(20),admission=await receiver.admission(id),config={policyVersion:2,id,binding:'bound-account-device-room',activationId:'activation-1',enabled:true,admission,software:{root:'/fixture/service',python:'/fixture/python'}};
 return {root,directory,secret,receiver,calls,config};
}
const action=id=>({schema:'service.command.v1',operation:'request.create',resource:{kind:'ServiceRequest',id:'matrix-'+id+'-one'},payload:{}});
test('v2 admission names the actual private credential and store path without creating a store or replacing keys',async t=>{
 const f=await fixture(t),a=f.config.admission;
 assert.equal(a.storeId,'urn:zenith:hub:service-store:'+sha(path.join(f.directory,'service.sqlite')));
 assert.equal(a.keyId,sha(f.secret));assert.equal(a.policyId,'policies/'+f.config.id+'.json');
 assert.equal(await fs.readFile(path.join(f.directory,'receiver.key'),'utf8'),f.secret);
 await assert.rejects(fs.stat(path.join(f.directory,'service.sqlite')),{code:'ENOENT'});
 assert.equal((await f.receiver.admission(f.config.id,{legacy:true})).policyId,'receiver-policy.json');
 await assert.rejects(f.receiver.admission('../escape'),{code:'intake_invalid_receiver_namespace'});
});
test('v2 policies isolate inboxes, sign activation scope, revoke creation and keep explicitly allowed reads',async t=>{
 const f=await fixture(t),one=f.config,two={...one,id:'b'.repeat(20),admission:await f.receiver.admission('b'.repeat(20))};
 await f.receiver.policy(one);await f.receiver.policy(two);
 // Repository canonical serialization can reorder nested fields without changing the binding.
 await f.receiver.verifyPolicy({...one,admission:Object.fromEntries(Object.entries(one.admission).sort(([a],[b])=>a.localeCompare(b)))});
 await f.receiver.call(one,action(one.id));
 const envelope=f.calls.at(-1).input,raw=Buffer.from(envelope.proof,'base64'),proof=JSON.parse(raw);
 assert.equal(envelope.mac,createHmac('sha256',f.secret).update(raw).digest('hex'));
 assert.equal(proof.scope.activationId,one.activationId);assert.equal(proof.scope.policyId,one.admission.policyId);assert.equal(proof.scope.keyId,one.admission.keyId);assert.equal(proof.scope.storeId,one.admission.storeId);
 await f.receiver.policy({...one,enabled:false});
 await assert.rejects(f.receiver.call(one,action(one.id)),{code:'intake_policy_reconciliation_required'});
 await assert.rejects(f.receiver.call({...one,enabled:false},action(one.id)),{code:'intake_paused'});
 await f.receiver.call({...one,enabled:false},{...action(one.id),operation:'request.execution'});
 await f.receiver.verifyPolicy(two);
});
test('retained admission cannot be silently rebound to a new key, store or policy path',async t=>{
 const f=await fixture(t);await f.receiver.policy(f.config);
 for(const patch of [{keyId:'0'.repeat(64)},{storeId:'urn:another-store'},{policyId:'../receiver-policy.json'},{namespace:'b'.repeat(20)}]){
  await assert.rejects(f.receiver.policy({...f.config,admission:{...f.config.admission,...patch}}),{code:'intake_admission_identity_changed'});
 }
 await fs.writeFile(path.join(f.directory,'receiver.key'),'2'.repeat(64));
 await assert.rejects(f.receiver.verifyPolicy(f.config),{code:'intake_admission_identity_changed'});
});
test('legacy v1 policy and proof remain unchanged; explicit v2 migration uses the original policy filename',async t=>{
 const f=await fixture(t),one={id:'fixture',binding:'binding',enabled:true,software:f.config.software};
 await f.receiver.policy(one);await f.receiver.call(one,action(one.id));
 const policy=JSON.parse(await fs.readFile(path.join(f.directory,'receiver-policy.json'),'utf8'));
 assert.deepEqual(policy,{schema:'zenith.hub-local-receiver-policy.v1',receiverId:'fixture',binding:'binding',allowCreate:true,allowRead:true});
 const proof=JSON.parse(Buffer.from(f.calls.at(-1).input.proof,'base64'));assert.deepEqual(proof.scope,{receiverId:'fixture',operation:'request.create',resourceId:'matrix-fixture-one'});
 const migrated={...f.config,admission:await f.receiver.admission(f.config.id,{legacy:true})};
 await f.receiver.policy(migrated);assert.equal(JSON.parse(await fs.readFile(path.join(f.directory,'receiver-policy.json'),'utf8')).schema,'zenith.hub-local-receiver-policy.v2');
 await assert.rejects(f.receiver.verifyPolicy(one),{code:'intake_policy_reconciliation_required'});
});
test('unsafe policies parent and credential or store permissions fail closed',async t=>{
 const f=await fixture(t);
 await fs.mkdir(path.join(f.directory,'policies'),{mode:0o755});
 await assert.rejects(f.receiver.policy(f.config),{code:'setup_directory_not_private'});
 await fs.chmod(path.join(f.directory,'policies'),0o700);await fs.writeFile(path.join(f.directory,'service.sqlite'),'data',{mode:0o644});
 await assert.rejects(f.receiver.admission(f.config.id),{code:'unsafe_receiver_store'});
});
