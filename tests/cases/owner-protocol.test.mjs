import test from 'node:test';
import assert from 'node:assert/strict';
import {ownerIdentityQuery,ownerStoreTuple,validateOwnerInfo} from '../../src/lib/cases/owner-protocol.mjs';
const store={store_id:'a1111111-1111-4111-8111-111111111111',dataset_epoch:'b2222222-2222-4222-8222-222222222222'},activationId='c3333333-3333-4333-8333-333333333333';
const query=ownerIdentityQuery(store,'identity-one');
const info={schema:'owner.store-info.v1',request_id:query.request_id,service:'service-management',...store,activation_id:activationId,capabilities:['owner.store-query.v1','service.query.v2']};
test('Service and Runtime use the same explicit identity envelope without expanding v1',()=>{
 assert.deepEqual(Object.keys(query).sort(),['schema','request_id','operation','expected_store'].sort());
 for(const service of ['service-management','process-runtime'])assert.equal(validateOwnerInfo({...info,service},{service,query,activationId,requiredCapabilities:['owner.store-query.v1']}).service,service);
 assert.equal(ownerIdentityQuery().expected_store,null);
});
test('equal logical ids cannot conceal a restored epoch, changed activation or wrong service',()=>{
 for(const [field,value]of [['dataset_epoch',activationId],['activation_id',store.store_id],['store_id',store.dataset_epoch]])assert.throws(()=>validateOwnerInfo({...info,[field]:value},{service:'service-management',query,activationId}),{code:'case_source_identity_mismatch'});
 assert.throws(()=>validateOwnerInfo(info,{service:'process-runtime',query}),{code:'invalid_owner_identity_result'});
});
test('closed identity parser rejects path-derived aliases, raw paths and unsupported capabilities',()=>{
 assert.throws(()=>ownerStoreTuple({...store,path:'/private/source'}),{code:'invalid_owner_store_tuple'});
 assert.throws(()=>ownerStoreTuple({...store,store_id:'urn:legacy:path-hash'}),{code:'invalid_owner_store_tuple'});
 assert.throws(()=>validateOwnerInfo({...info,database:'/private/source'},{service:'service-management',query}),{code:'invalid_owner_identity_result'});
 assert.throws(()=>validateOwnerInfo(info,{service:'service-management',query,requiredCapabilities:['case.graph.v9']}),{code:'case_read_unsupported'});
 assert.throws(()=>validateOwnerInfo({...info,request_id:'wrong'},{service:'service-management',query}),{code:'invalid_owner_identity_result'});
});
