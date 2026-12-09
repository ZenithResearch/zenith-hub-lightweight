/** Closed identity side-channel shared by Service and Runtime, separate from v1. */
import {randomUUID} from 'node:crypto';
import {reject} from '../objects/registry.mjs';
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const id=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v);
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function ownerStoreTuple(value){
 if(!closed(value,['store_id','dataset_epoch'])||!uuid(value.store_id)||!uuid(value.dataset_epoch))reject('invalid_owner_store_tuple',422);
 return structuredClone(value);
}
export function ownerIdentityQuery(expectedStore=null,requestId='owner-'+randomUUID()){
 if(!id(requestId))reject('invalid_owner_identity_request',400);
 return {schema:'owner.store-query.v1',request_id:requestId,operation:'store.describe',expected_store:expectedStore===null?null:ownerStoreTuple(expectedStore)};
}
export function validateOwnerInfo(value,{service,query,activationId,requiredCapabilities=[]}={}){
 if(!['service-management','process-runtime'].includes(service)||!query||query.schema!=='owner.store-query.v1'||!closed(value,['schema','request_id','service','store_id','dataset_epoch','activation_id','capabilities'])||value.schema!=='owner.store-info.v1'||value.request_id!==query.request_id||value.service!==service||!uuid(value.store_id)||!uuid(value.dataset_epoch)||!uuid(value.activation_id)||!Array.isArray(value.capabilities)||value.capabilities.length>64||new Set(value.capabilities).size!==value.capabilities.length||!value.capabilities.every(id))reject('invalid_owner_identity_result',502);
 if(query.expected_store){const expected=ownerStoreTuple(query.expected_store);if(value.store_id!==expected.store_id||value.dataset_epoch!==expected.dataset_epoch)reject('case_source_identity_mismatch',409);}
 if(activationId!==undefined&&value.activation_id!==activationId)reject('case_source_identity_mismatch',409);
 if(!Array.isArray(requiredCapabilities)||!requiredCapabilities.every(v=>id(v)&&value.capabilities.includes(v)))reject('case_read_unsupported',409);
 return structuredClone(value);
}
