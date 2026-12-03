/** Narrow Case-read composition. No command, grant, scan or receipt-index fallback. */
import {reject} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {publicCaseSource,validateCaseSource} from './sources.mjs';
import {caseViewScope} from './view-cache.mjs';
const id=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v);
const closed=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const guardedPayloads={'case.handling.inspect':null,'case.object.read':'ref','case.plan.inspect':'plan_id','case.release.inspect':'release_id','case.replacement.inspect':'intent_id','case.execution-map.inspect':'map_ref','case.execution-map.list':'map_list','case.plan.proposal.list':'proposal_list'};
const operations=new Set(['case.list','case.inspect','case.activity','request.inspect',...Object.keys(guardedPayloads)]);
function query(value){
 if(!closed(value,['sourceKey','operation','resourceId','payload'])||typeof value.sourceKey!=='string'||!/^[a-z][a-z0-9-]{0,63}$/.test(value.sourceKey)||!operations.has(value.operation))reject('invalid_case_read',400);
 if(value.operation==='case.list'){
  if(value.resourceId!==null||!closed(value.payload,['limit','cursor','state'])||!Number.isSafeInteger(value.payload.limit)||value.payload.limit<1||value.payload.limit>100||(value.payload.cursor!==null&&(typeof value.payload.cursor!=='string'||!value.payload.cursor.length||value.payload.cursor.length>8192))||(value.payload.state!==null&&!['open','planned','closed'].includes(value.payload.state)))reject('invalid_case_read',400);
 }else if(Object.hasOwn(guardedPayloads,value.operation)){
  const key=guardedPayloads[value.operation];
  if(!id(value.resourceId))reject('invalid_case_read',400);
  if(key==='map_list'){
   if(!closed(value.payload,['plan_ref','limit','cursor'])||!Number.isSafeInteger(value.payload.limit)||value.payload.limit<1||value.payload.limit>100||value.payload.cursor!==null&&(typeof value.payload.cursor!=='string'||value.payload.cursor.length>8192)||!value.payload.plan_ref||typeof value.payload.plan_ref!=='object')reject('invalid_case_read',400);
  }else if(key==='proposal_list'){
   const {payload}=value;
   if(!closed(payload,['limit','cursor'])||!Number.isSafeInteger(payload.limit)||payload.limit<1||payload.limit>100
      ||payload.cursor!==null&&(typeof payload.cursor!=='string'||payload.cursor.length>8192||!/^[A-Za-z0-9_-]+\.[a-f0-9]{64}$/.test(payload.cursor)))reject('invalid_case_read',400);
  }else if(!closed(value.payload,key?[key]:[])||key&&!['ref','map_ref'].includes(key)&&!id(value.payload[key])||['ref','map_ref'].includes(key)&&(!value.payload[key]||typeof value.payload[key]!=='object'||Array.isArray(value.payload[key])))reject('invalid_case_read',400);
 }else if(!id(value.resourceId)||(value.operation==='case.activity'?!closed(value.payload,['limit','cursor'])||!Number.isSafeInteger(value.payload.limit)||value.payload.limit<1||value.payload.limit>100||(value.payload.cursor!==null&&(typeof value.payload.cursor!=='string'||!value.payload.cursor.length||value.payload.cursor.length>8192)):!closed(value.payload,[])))reject('invalid_case_read',400);
 return structuredClone(value);
}
export function createCaseReader({sourceRepository,resolveReader,resolveAdapter,validateResult,clock=Date.now}){
 if(!sourceRepository||![resolveReader,resolveAdapter,validateResult].every(v=>typeof v==='function'))throw Error('invalid_case_reader_options');
 async function sourceFor(sourceKey){
  if(typeof sourceKey!=='string'||!/^[a-z][a-z0-9-]{0,63}$/.test(sourceKey))reject('invalid_case_read',400);
  const directory=await sourceRepository.read(),entry=directory.sources.find(e=>e.value.sourceKey===sourceKey);
  if(!entry||entry.value.retired)reject('case_source_not_found',404);
  const source=validateCaseSource(entry.value);
  if(source.workspaceId!==directory.workspaceId)reject('case_source_identity_mismatch',409);
  return {directory,entry,source};
 }
 async function admitted(source){
  if(!source.readerRef)reject('case_read_access_required',403);
  // Resolver is the server's trusted private policy adapter, not a browser claim.
  const reader=await resolveReader(source.readerRef,source);
  if(!reader||!Number.isFinite(reader.expiresAt)||reader.expiresAt<=clock()||typeof reader.bindingDigest!=='string'||!/^[a-f0-9]{64}$/.test(reader.bindingDigest))reject('case_read_forbidden',403);
  const scope={workspaceId:source.workspaceId,sourceKey:source.sourceKey,storeId:source.store.storeId,datasetEpoch:source.store.datasetEpoch,viewerId:reader.viewerId,authorityEpoch:reader.authorityEpoch};
  try{caseViewScope(scope);}catch{reject('case_read_forbidden',403);}
  return {reader,scope,bindingDigest:reader.bindingDigest};
 }
 async function stillAdmitted(initial,before){
  const current=await sourceFor(initial.source.sourceKey);
  if(current.entry.revision!==initial.entry.revision||stableJSON(current.source)!==stableJSON(initial.source))reject('case_read_scope_changed',409);
  const after=await admitted(current.source);
  if(caseViewScope(before.scope)!==caseViewScope(after.scope)||before.bindingDigest!==after.bindingDigest)reject('case_read_scope_changed',403);
  return after;
 }
 return {
  async directory(){
   const directory=await sourceRepository.read(),sources=directory.sources.filter(e=>!e.value.retired).map(e=>publicCaseSource(e.value));
   sources.sort((a,b)=>(a.kind==='local_intake'?0:1)-(b.kind==='local_intake'?0:1)||a.label.localeCompare(b.label)||a.sourceKey.localeCompare(b.sourceKey));
   return {schema:'zenith.hub-cases-directory.v1',workspaceId:directory.workspaceId,sources,defaultSourceKey:sources[0]?.sourceKey||null};
  },
  async scope(sourceKey){
   const initial=await sourceFor(sourceKey),before=await admitted(initial.source),adapter=await resolveAdapter(initial.source.bindingRef,initial.source.adapter);
   if(!adapter||typeof adapter.identity!=='function')reject('case_read_unsupported',409);
   // The adapter validates the live exact owner identity before browser hydration.
   await adapter.identity({source:structuredClone(initial.source),reader:before.reader});
   const after=await stillAdmitted(initial,before);
   return {schema:'zenith.hub-cases-scope.v1',scope:after.scope,admittedUntil:Math.min(after.reader.expiresAt,clock()+60000)};
  },
  async runtimeSdk(scope){
   const {source}=await sourceFor(scope.sourceKey),current=await admitted(source);
   if(caseViewScope(current.scope)!==caseViewScope(scope))reject('case_read_scope_changed',409);
   const {software,softwareWitness}=current.reader.binding??{};
   return software&&softwareWitness?{python:software.python,softwareWitness:structuredClone(softwareWitness)}:null;
  },
  async read(raw){
   const action=query(raw),initial=await sourceFor(action.sourceKey),{source}=initial,before=await admitted(source);
   const adapter=await resolveAdapter(source.bindingRef,source.adapter);
   if(!adapter||typeof adapter.read!=='function'||!Array.isArray(adapter.operations)||!adapter.operations.includes(action.operation))reject('case_read_unsupported',409);
   let result,failure;
   try{result=await adapter.read({source:structuredClone(source),reader:before.reader,action});}catch(error){failure=error;}
   // A slow network read cannot revive an observation after source removal,
   // credential replacement, revocation or a restored dataset.
   const after=await stillAdmitted(initial,before);
   if(failure)throw failure;
   if(!validateResult(result,{source,action,scope:after.scope}))reject('case_read_invalid_result',502);
   return {schema:'zenith.hub-cases-observation.v1',scope:after.scope,operation:action.operation,result:structuredClone(result)};
  }
 };
}
