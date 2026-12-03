import test from 'node:test';
import assert from 'node:assert/strict';
import {createCaseReader} from '../../src/lib/cases/reader.mjs';
const grant=()=>({viewerId:'viewer',authorityEpoch:'authority',expiresAt:1000,bindingDigest:'a'.repeat(64),privateEvidence:'never public'});
const source=(sourceKey='intake',storeId='store-one',kind='local_intake')=>({revision:1,value:{schema:'zenith.hub-case-source.v1',sourceKey,workspaceId:'workspace',kind,label:sourceKey,store:{storeId,datasetEpoch:'dataset'},activationId:'activation-'+sourceKey,adapter:'service-local-v2',bindingRef:'binding-'+sourceKey,readerRef:'reader-'+sourceKey,registeredAt:'2026-12-02T10:00:00.000Z',retired:false}});
const action={sourceKey:'intake',operation:'case.inspect',resourceId:'equal-id',payload:{}};
function fixture(){
 const sources=[source(),source('other','store-two','configured_service')],readers=new Map(sources.map(e=>[e.value.readerRef,grant()]));let calls=0,barrier;
 const value=createCaseReader({sourceRepository:{read:async()=>structuredClone({workspaceId:'workspace',sources})},clock:()=>100,resolveReader:async ref=>readers.get(ref),resolveAdapter:async binding=>({identity:async()=>{calls++;if(barrier)await barrier;},operations:['case.list','case.inspect','case.activity','request.inspect'],read:async({source,action})=>{calls++;if(barrier)await barrier;return {store:source.store,operation:action.operation,data:{id:action.resourceId,binding}};}}),validateResult:(v,{source,action})=>v?.store.storeId===source.store.storeId&&v.store.datasetEpoch===source.store.datasetEpoch&&v.operation===action.operation});
 return {value,sources,readers,calls:()=>calls,pause(){let resume;barrier=new Promise(r=>resume=r);return resume;}};
}
test('directory preserves intake as default without invoking any owner, authority or installation adapter',async()=>{
 const f=fixture();f.sources.reverse();const directory=await f.value.directory();assert.equal(directory.defaultSourceKey,'intake');assert.equal(f.calls(),0);
 assert.ok(!JSON.stringify(directory).includes('binding-'));assert.ok(!JSON.stringify(directory).includes('reader-'));
});
test('equal Case ids are read only in their selected source and observations contain no private evidence',async()=>{
 const f=fixture(),one=await f.value.read(action),two=await f.value.read({...action,sourceKey:'other'});
 assert.equal(one.scope.storeId,'store-one');assert.equal(two.scope.storeId,'store-two');assert.equal(f.calls(),2);
 assert.ok(!JSON.stringify(one).includes('never public'));assert.equal(one.result.data.id,two.result.data.id);
});
test('no-access and unsupported sources do not become successful empty results',async()=>{
 const f=fixture();f.sources[0].value.readerRef=null;
 await assert.rejects(f.value.read(action),{code:'case_read_access_required'});assert.equal(f.calls(),0);
 f.sources[0].value.readerRef='reader-intake';f.readers.delete('reader-intake');
 await assert.rejects(f.value.read(action),{code:'case_read_forbidden'});assert.equal(f.calls(),0);
 await assert.rejects(f.value.read({...action,sourceKey:'missing'}),{code:'case_source_not_found'});
});
test('revocation while an owner response is in flight prevents private content from returning',async()=>{
 const f=fixture(),resume=f.pause(),pending=f.value.read(action);
 while(f.calls()===0)await new Promise(r=>setImmediate(r));
 f.readers.delete('reader-intake');resume();await assert.rejects(pending,{code:'case_read_forbidden'});
});
test('authority replacement, source reconfiguration and restore reject late results before hydration',async()=>{
 for(const change of [f=>{f.readers.get('reader-intake').authorityEpoch='new';},f=>{f.readers.get('reader-intake').bindingDigest='b'.repeat(64);},f=>{f.sources[0].revision++;},f=>{f.sources[0].value.store.datasetEpoch='restored';}]){
  const f=fixture(),resume=f.pause(),pending=f.value.read(action);while(f.calls()===0)await new Promise(r=>setImmediate(r));change(f);resume();await assert.rejects(pending,{code:'case_read_scope_changed'});
 }
});
test('caller paths, namespaces, actor overrides and commands are rejected before any adapter is invoked',async()=>{
 const f=fixture();
 for(const change of [{path:'/private/store'},{prefixes:['*']},{viewerId:'owner'},{operation:'case.close'},{resourceId:'../equal-id'},{payload:{actor:'owner'}}])await assert.rejects(f.value.read({...action,...change}),{code:'invalid_case_read'});
 assert.equal(f.calls(),0);
});
test('scope hydration consults the exact owner identity and rechecks authorization after that response',async()=>{
 const f=fixture(),scope=await f.value.scope('intake');assert.equal(scope.scope.storeId,'store-one');assert.equal(scope.admittedUntil,1000);assert.equal(f.calls(),1);
 const resume=f.pause(),pending=f.value.scope('intake');while(f.calls()<2)await new Promise(r=>setImmediate(r));f.readers.delete('reader-intake');resume();await assert.rejects(pending,{code:'case_read_forbidden'});
});
test('Runtime borrows only the current scoped local SDK witness',async()=>{
 const f=fixture(),authority=f.readers.get('reader-intake'),{scope}=await f.value.scope('intake');
 assert.equal(await f.value.runtimeSdk(scope),null);
 const software={python:'/private/installed/python'},softwareWitness={files:[{path:software.python,identity:'exact'}]};
 authority.binding={software,softwareWitness,privateEvidence:'never forward'};
 const sdk=await f.value.runtimeSdk(scope);
 assert.deepEqual(sdk,{python:software.python,softwareWitness});
 sdk.softwareWitness.files[0].identity='changed';
 assert.equal(authority.binding.softwareWitness.files[0].identity,'exact');
 await assert.rejects(f.value.runtimeSdk({...scope,viewerId:'another-viewer'}),{code:'case_read_scope_changed'});
 f.readers.delete('reader-intake');
 await assert.rejects(f.value.runtimeSdk(scope),{code:'case_read_forbidden'});
});
