import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash,createHmac} from 'node:crypto';
import {metadataWitness} from '../../src/lib/objects/file-witness.mjs';
import {createLocalCaseAccess} from '../../src/lib/cases/local-access.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex'),store={store_id:'a1111111-1111-4111-8111-111111111111',dataset_epoch:'b2222222-2222-4222-8222-222222222222'},activationId='c3333333-3333-4333-8333-333333333333';
async function fixture(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-case-access-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const directory=path.join(root,'case-readers');for(const dir of [directory,path.join(directory,'readers'),path.join(directory,'bindings')])await fs.mkdir(dir,{mode:0o700});
 const file=path.join(root,'sealed.py');await fs.writeFile(file,'synthetic, never executed',{mode:0o600});const key='a'.repeat(64);await fs.writeFile(path.join(directory,'reader.key'),key,{mode:0o600});
 const source={sourceKey:'intake',workspaceId:'workspace',adapter:'service-local-v2',bindingRef:'binding-one',readerRef:'reader-one',store:{storeId:store.store_id,datasetEpoch:store.dataset_epoch},activationId};
 const binding={schema:'zenith.hub-case-adapter-binding.v1',id:'binding-one',sourceKey:'intake',workspaceId:'workspace',store,activationId,database:path.join(root,'service.sqlite'),software:{python:file},softwareWitness:{files:[await metadataWitness(file)]}},bindingBytes=JSON.stringify(binding);
 await fs.writeFile(path.join(directory,'bindings/binding-one.json'),bindingBytes,{mode:0o600});
 const policy={schema:'zenith.hub-case-read-permission.v1',id:'reader-one',subject:'reader-one',sourceKey:'intake',workspaceId:'workspace',store,activationId,authorityEpoch:'epoch-one',bindingSha256:sha(bindingBytes),allowRead:true,expiresAt:null,namespaceIds:['visible'],storeWide:false,operations:['store.describe','case.list']};
 const policyFile=path.join(directory,'readers/reader-one.json');await fs.writeFile(policyFile,JSON.stringify(policy),{mode:0o600});let calls=0;
 const access=createLocalCaseAccess({root,execute:async(python,args,envelope,env,timeout,options)=>{
  calls++;assert.equal(python,file);assert.ok(args.includes('-I')&&args.includes('-B'));
  assert.equal(timeout,15000);assert.deepEqual(options,{maxOutputBytes:8*1024**2});
  const bytes=Buffer.from(envelope.proof,'base64');assert.equal(createHmac('sha256',key).update(bytes).digest('hex'),envelope.mac);
  const proof=JSON.parse(bytes),query=JSON.parse(Buffer.from(proof.action,'base64'));assert.equal(proof.readerId,'reader-one');assert.deepEqual(query.expected_store,store);
  return {result:{schema:'owner.store-info.v1',request_id:query.request_id,service:'service-management',...store,activation_id:activationId,capabilities:['owner.store-query.v1','service.query.v2']}};
 }});
 return {root,directory,file,source,policy,policyFile,access,calls:()=>calls};
}
test('private admission resolves an existing permission and validates package witness before identity read',async t=>{
 const f=await fixture(t),reader=await f.access.resolveReader('reader-one',f.source),adapter=await f.access.resolveAdapter('binding-one','service-local-v2');
 assert.equal(reader.viewerId,sha('reader-one'));await adapter.identity({source:f.source,reader});assert.equal(f.calls(),1);
 const bytes=await fs.readFile(f.policyFile,'utf8');assert.deepEqual(JSON.parse(bytes),f.policy);
});
test('missing access cannot create a permission, key, source or native call',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-case-no-access-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const access=createLocalCaseAccess({root});assert.equal(await access.resolveReader('reader-one',{adapter:'service-local-v2',bindingRef:'binding-one'}),null);assert.deepEqual(await fs.readdir(root),[]);
});
test('revoked, foreign source or unsafe policy cannot be used as Case authority',async t=>{
 const f=await fixture(t);for(const change of [{allowRead:false},{storeWide:true},{sourceKey:'other'},{operations:['request.create']}]){
  await fs.writeFile(f.policyFile,JSON.stringify({...f.policy,...change}));await assert.rejects(f.access.resolveReader('reader-one',f.source),{code:'case_read_forbidden'});
 }
 assert.equal(f.calls(),0);await fs.chmod(f.policyFile,0o644);await assert.rejects(f.access.resolveReader('reader-one',f.source),{code:'case_read_forbidden'});
});
test('changed software is blocked before execution and fabricated adapter IDs are unsupported',async t=>{
 const f=await fixture(t),reader=await f.access.resolveReader('reader-one',f.source),adapter=await f.access.resolveAdapter('binding-one','service-local-v2');
 await fs.writeFile(f.file,'changed');await assert.rejects(adapter.identity({source:f.source,reader}),{code:'case_read_forbidden'});assert.equal(f.calls(),0);
 assert.equal(await f.access.resolveAdapter('../path','service-local-v2'),null);assert.equal(await f.access.resolveAdapter('binding-one','unknown'),null);
});
test('a narrowed effective policy changes browser scope even when its manual epoch label is unchanged',async t=>{
 const f=await fixture(t),before=await f.access.resolveReader('reader-one',f.source);
 await fs.writeFile(f.policyFile,JSON.stringify({...f.policy,operations:['store.describe']}));
 const after=await f.access.resolveReader('reader-one',f.source);
 assert.notEqual(after.authorityEpoch,before.authorityEpoch);assert.notEqual(after.bindingDigest,before.bindingDigest);
});
