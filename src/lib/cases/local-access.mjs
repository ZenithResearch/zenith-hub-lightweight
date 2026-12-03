/** Private, separately admitted local Case reader. GET never issues a permission. */
import path from 'node:path';
import {lstat} from 'node:fs/promises';
import {createHash,createHmac} from 'node:crypto';
import {readPrivate} from '../setup/state.mjs';
import {checkWitness} from '../objects/file-witness.mjs';
import {run} from '../requests/service.mjs';
import {reject} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {ownerIdentityQuery,validateOwnerInfo} from './owner-protocol.mjs';
import {serviceReadQuery,validateServiceReadResult} from './service-protocol.mjs';
const sha=v=>createHash('sha256').update(v).digest('hex');
const id=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v);
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const ops=['store.describe','case.list','case.inspect','case.activity','request.inspect','case.handling.inspect','case.object.read','case.plan.inspect','case.release.inspect','case.replacement.inspect','case.execution-map.inspect','case.execution-map.list','case.plan.proposal.list'];
const fields=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function createLocalCaseAccess({root,env=process.env,execute=run,clock=Date.now}={}){
 const directory=path.join(root,'case-readers');
 async function privateRead(file){
  for(let p=path.dirname(file);;p=path.dirname(p)){
   const s=await lstat(p);if(!s.isDirectory()||s.isSymbolicLink()||(p===root||p===directory||path.dirname(p)===directory)&&(s.uid!==process.getuid()||s.mode&0o077))reject('case_read_forbidden',403);
   if(path.dirname(p)===p)break;
  }
  return readPrivate(file,4*1024**2);
 }
 async function resolveReader(readerId,source){
  if(source.adapter!=='service-local-v2'||!id(readerId)||!id(source.bindingRef))return null;
  let policyBytes,bindingBytes,key;
  try{[policyBytes,bindingBytes,key]=await Promise.all([privateRead(path.join(directory,'readers',readerId+'.json')),privateRead(path.join(directory,'bindings',source.bindingRef+'.json')),privateRead(path.join(directory,'reader.key'))]);}catch(e){if(e.code==='ENOENT')return null;reject('case_read_forbidden',403);}
  let policy,binding;try{policy=JSON.parse(policyBytes);binding=JSON.parse(bindingBytes);}catch{reject('case_read_forbidden',403);}
  const store={store_id:source.store.storeId,dataset_epoch:source.store.datasetEpoch};
  if(!fields(policy,['schema','id','subject','sourceKey','workspaceId','store','activationId','authorityEpoch','bindingSha256','allowRead','expiresAt','namespaceIds','storeWide','operations'])||policy.schema!=='zenith.hub-case-read-permission.v1'||policy.id!==readerId||!id(policy.subject)||policy.sourceKey!==source.sourceKey||policy.workspaceId!==source.workspaceId||!same(policy.store,store)||policy.activationId!==source.activationId||!id(policy.authorityEpoch)||policy.bindingSha256!==sha(bindingBytes)||policy.allowRead!==true||(policy.expiresAt!==null&&(!Number.isFinite(policy.expiresAt)||policy.expiresAt<=clock()))||!Array.isArray(policy.namespaceIds)||policy.namespaceIds.length>64||new Set(policy.namespaceIds).size!==policy.namespaceIds.length||!policy.namespaceIds.every(id)||typeof policy.storeWide!=='boolean'||policy.storeWide&&policy.namespaceIds.length||!Array.isArray(policy.operations)||new Set(policy.operations).size!==policy.operations.length||!policy.operations.every(op=>ops.includes(op))||!policy.operations.includes('store.describe'))reject('case_read_forbidden',403);
  const semantic=binding?.schema==='zenith.hub-case-adapter-binding.v2';
  if(!fields(binding,['schema','id','sourceKey','workspaceId','store','activationId','database','software','softwareWitness',...(semantic?['semanticRoot']:[])])||!['zenith.hub-case-adapter-binding.v1','zenith.hub-case-adapter-binding.v2'].includes(binding.schema)||semantic&&(typeof binding.semanticRoot!=='string'||!path.isAbsolute(binding.semanticRoot)||binding.semanticRoot.includes('\0'))||binding.id!==source.bindingRef||binding.sourceKey!==source.sourceKey||binding.workspaceId!==source.workspaceId||!same(binding.store,store)||binding.activationId!==source.activationId||typeof binding.database!=='string'||!path.isAbsolute(binding.database)||binding.database.includes('\0')||!binding.software||typeof binding.software.python!=='string'||!path.isAbsolute(binding.software.python)||!Array.isArray(binding.softwareWitness?.files)||!binding.softwareWitness.files.length||binding.softwareWitness.files.length>10000||!/^[a-f0-9]{64}$/.test(key))reject('case_read_forbidden',403);
  const bindingDigest=sha(policyBytes+'\0'+bindingBytes+'\0'+sha(key));
  // The effective policy, not an editable label alone, scopes browser data.
  // Reducing namespaces or readable fields invalidates previously broader views.
  return {viewerId:sha(policy.subject),authorityEpoch:sha(policy.authorityEpoch+'\0'+bindingDigest),expiresAt:Math.min(policy.expiresAt??Infinity,clock()+60000),bindingDigest,policy,binding,policyBytes,bindingBytes,key};
 }
 async function call(source,reader,action){
  // This witness is captured only by reviewed software binding preparation after
  // byte verification. It is a read fence, never a new installation claim.
  try{await checkWitness(reader.binding.softwareWitness);}catch{reject('case_read_forbidden',403);}
  const proof=Buffer.from(JSON.stringify({schema:'zenith.hub-case-read-proof.v1',readerId:source.readerRef,bindingId:source.bindingRef,action:Buffer.from(JSON.stringify(action)).toString('base64'),policySha256:sha(reader.policyBytes),bindingSha256:sha(reader.bindingBytes),keyId:sha(reader.key),expiresAt:Math.min(reader.expiresAt/1000,clock()/1000+60)}));
  const value=await execute(reader.binding.software.python,['-I','-B','-X','pycache_prefix='+path.join(directory,'unused-bytecode'),path.resolve('profiles/cases/bridge.py'),directory],{proof:proof.toString('base64'),mac:createHmac('sha256',reader.key).update(proof).digest('hex')},env,15000,{maxOutputBytes:8*1024**2});
  try{await checkWitness(reader.binding.softwareWitness);}catch{reject('case_read_forbidden',403);}return value.result;
 }
 return {resolveReader,async resolveAdapter(bindingRef,adapter){
  if(adapter!=='service-local-v2'||!id(bindingRef))return null;
  return {operations:ops.slice(1),async identity({source,reader}){
   const query=ownerIdentityQuery({store_id:source.store.storeId,dataset_epoch:source.store.datasetEpoch}),result=await call(source,reader,query);
   return validateOwnerInfo(result,{service:'service-management',query,activationId:source.activationId,requiredCapabilities:['service.query.v2']});
  },async read({source,reader,action}){const query=serviceReadQuery(source,action);return validateServiceReadResult(await call(source,reader,query),query);}};
 }};
}
