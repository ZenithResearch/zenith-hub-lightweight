/** Local read-only transport. Public callers never choose a store path or proof. */
import {reject} from '../objects/registry.mjs';
const allowed=new Set(['source','operation','id','limit','cursor','state','plan','node','map','mapCursor','executionCursor','proposal']);
const single=(params,key)=>{if(params.getAll(key).length>1)reject('invalid_case_read',400);return params.get(key);};
const only=(params,keys)=>{if([...params.keys()].some(key=>!keys.includes(key)))reject('invalid_case_read',400);};
const limit=value=>{if(value===null)return 25;if(!/^[1-9][0-9]{0,2}$/.test(value)||Number(value)>100)reject('invalid_case_read',400);return Number(value);};
const id=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
function encodedReference(value){
 if(typeof value!=='string'||value.length>8192||!/^[A-Za-z0-9_-]+$/.test(value))reject('invalid_case_read',400);
 try{return JSON.parse(Buffer.from(value,'base64url').toString('utf8'));}catch{reject('invalid_case_read',400);}
}
const commandDigest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const closed=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
export function admitCaseReadRequest(request,env=process.env){
 const origin=env.ZENITH_OPERATOR_ORIGIN||'http://127.0.0.1:4208';
 if(env.ZENITH_LOCAL_OPERATOR!=='1'||env.ZENITH_GUIDED_SETUP!=='1'||new URL(request.url).origin!==origin||request.headers.get('host')!==new URL(origin).host||request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('origin')&&request.headers.get('origin')!==origin)reject('case_read_wrong_origin',403);
}
export function createCasesController({reader,graphs,readProposal,readReplacement,initialRelease,replacement,replacementDisposition,env=process.env}){
 const admit=request=>admitCaseReadRequest(request,env);
 async function caseSelection(sourceKey,caseId){
  if(typeof sourceKey!=='string'||!/^[a-z][a-z0-9-]{0,63}$/.test(sourceKey)||!id(caseId))reject('invalid_case_read',400);
  const {scope}=await reader.scope(sourceKey);
  return {scope,caseId};
 }
 async function selectedProposal(sourceKey,caseId,encoded){
  const proposalRef=encodedReference(encoded),{scope}=await caseSelection(sourceKey,caseId);
  const {serviceReadQuery}=await import('./service-protocol.mjs');
  serviceReadQuery({store:{storeId:scope.storeId,datasetEpoch:scope.datasetEpoch}},{operation:'case.object.read',resourceId:caseId,payload:{ref:proposalRef}});
  return {scope,caseId,proposalRef};
 }
 async function dispositionReview(action){
  if(!replacementDisposition)reject('case_read_unsupported',409);
  const phase=action.operation;
  const fields=phase==='prepare-disposition'?['reason']:phase==='recover-disposition'?['original']:['reviewId'];
  if(!closed(action,['operation','source','caseId','intentId','intentVersion','decision',...fields])
   ||!id(action.intentId)||!Number.isSafeInteger(action.intentVersion)||action.intentVersion<1
   ||!['reauthorize','abandon'].includes(action.decision))reject('invalid_case_read',400);
  const selected={...await caseSelection(action.source,action.caseId),intentId:action.intentId,
   intentVersion:action.intentVersion,action:action.decision};
  if(phase==='prepare-disposition')return replacementDisposition.prepare(selected,action.reason);
  if(phase==='recover-disposition'){
   if(!closed(action.original,['requestId','commandDigest'])||!id(action.original.requestId)||!commandDigest(action.original.commandDigest))reject('invalid_case_read',400);
   return replacementDisposition.recover(selected,action.original);
  }
  if(!id(action.reviewId))reject('invalid_case_read',400);
  return phase==='apply-disposition'?replacementDisposition.apply(selected,action.reviewId):replacementDisposition.declineReview(selected,action.reviewId);
 }
 async function review(request,action,controller,isReplacement){
  admit(request);
  if(request.headers.get('origin')!==new URL(request.url).origin)reject('case_read_wrong_origin',403);
  if(isReplacement&&['prepare-disposition','apply-disposition','decline-disposition','recover-disposition'].includes(action?.operation)){
   return dispositionReview(action);
  }
  if(!controller)reject('case_read_unsupported',409);
  const common=['operation','source','caseId','proposal'];
  const fields=action?.operation==='prepare'?(isReplacement?['reason','disposition','carryTargets']:['reason']):action?.operation==='recover'?['original']:['reviewId'];
  if(!closed(action,[...common,...fields])||!['prepare','apply','decline','recover'].includes(action.operation))reject('invalid_case_read',400);
  const selected=await selectedProposal(action.source,action.caseId,action.proposal);
  if(action.operation==='prepare')return isReplacement?controller.prepare(selected,action.reason,
    {disposition:action.disposition,carryTargets:action.carryTargets}):controller.prepare(selected,action.reason);
  if(action.operation==='recover'){
   if(!closed(action.original,['requestId','commandDigest'])||!id(action.original.requestId)||!commandDigest(action.original.commandDigest))reject('invalid_case_read',400);
   return controller.recover(selected,action.original);
  }
  if(!id(action.reviewId))reject('invalid_case_read',400);
  return action.operation==='apply'?controller.apply(selected,action.reviewId):controller.declineReview(selected,action.reviewId);
 }
 return {admit,initialRelease:(request,action)=>review(request,action,initialRelease,false),
   replacement:(request,action)=>review(request,action,replacement,true),async get(request){
  admit(request);const params=new URL(request.url).searchParams;
  if([...params.keys()].some(key=>!allowed.has(key)))reject('invalid_case_read',400);
  const sourceKey=single(params,'source'),operation=single(params,'operation');
  if(!sourceKey){only(params,[]);return reader.directory();}
  if(!operation||operation==='scope'){only(params,['source','operation']);return reader.scope(sourceKey);}
  const resourceId=single(params,'id'),cursor=single(params,'cursor');let action;
  if(operation==='proposal'){
   only(params,['source','operation','id','proposal']);
   if(!readProposal)reject('case_read_unsupported',409);
   return readProposal(await selectedProposal(sourceKey,resourceId,single(params,'proposal')));
  }
  if(operation==='replacement'){
   only(params,['source','operation','id']);
   if(!id(resourceId))reject('invalid_case_read',400);
   if(!readReplacement)reject('case_read_unsupported',409);
   const {scope}=await reader.scope(sourceKey);
   return readReplacement({scope,caseId:resourceId});
  }
  if(['graph','content','node'].includes(operation)){
   only(params,['source','operation','id','plan','cursor',...(operation==='node'?['node']:[]),...(operation==='graph'?['map','mapCursor','executionCursor']:[])]);
   const plan=single(params,'plan'),node=single(params,'node');
   if(!id(resourceId)||plan!==null&&!id(plan)||operation==='node'&&!id(node)||cursor!==null&&(cursor.length>2048||!/^[A-Za-z0-9_-]+$/.test(cursor)))reject('invalid_case_read',400);
   if(!graphs)reject('case_read_unsupported',409);
   const admitted=await reader.scope(sourceKey),options={scope:admitted.scope,caseId:resourceId,...(plan?{casePlanId:plan}:{}),cursor};
   if(operation==='graph'){
    const map=single(params,'map'),mapCursor=single(params,'mapCursor'),executionCursor=single(params,'executionCursor');let mapRef;
    if(map!==null){
     mapRef=encodedReference(map);
     // Full reference validation occurs only after local admission, against the
     // selected source. No raw path, endpoint or caller authority is accepted.
     const {serviceReadQuery}=await import('./service-protocol.mjs');
     serviceReadQuery({store:{storeId:admitted.scope.storeId,datasetEpoch:admitted.scope.datasetEpoch}},{operation:'case.execution-map.inspect',resourceId,payload:{map_ref:mapRef}});
    }
    if(mapCursor!==null&&(mapCursor.length>8192||!mapCursor.length)||executionCursor!==null&&(executionCursor.length>2048||!/^[A-Za-z0-9_-]+$/.test(executionCursor)))reject('invalid_case_read',400);
    return graphs.read({...options,...(mapRef?{mapRef}:{}),...(mapCursor?{mapCursor}:{}),...(executionCursor?{executionCursor}:{})});
   }
   if(operation==='content')return graphs.readContent(options);
   return graphs.readNode({...options,nodeId:node});
  }
  if(operation==='list'){
   only(params,['source','operation','limit','cursor','state']);
   action={sourceKey,operation:'case.list',resourceId:null,payload:{limit:limit(single(params,'limit')),cursor,state:single(params,'state')}};
  }else if(operation==='activity'){
   only(params,['source','operation','id','limit','cursor']);
   action={sourceKey,operation:'case.activity',resourceId,payload:{limit:limit(single(params,'limit')),cursor}};
  }else if(operation==='proposals'){
   only(params,['source','operation','id','limit','cursor']);
   action={sourceKey,operation:'case.plan.proposal.list',resourceId,payload:{limit:limit(single(params,'limit')),cursor}};
  }else if(operation==='inspect'||operation==='request'){
   only(params,['source','operation','id']);
   action={sourceKey,operation:operation==='inspect'?'case.inspect':'request.inspect',resourceId,payload:{}};
  }else reject('invalid_case_read',400);
  return reader.read(action);
 }};
}
export function caseReadFailure(error){
 if(error?.code==='invalid_request')return {status:400,body:{error:'invalid_case_read'}};
 if(error?.code==='request_too_large'||error?.code==='request_timeout')return {status:error.code==='request_too_large'?413:408,body:{error:error.code}};
 if(['release_authority_changed','release_journal_changed','release_review_changed','release_review_expired','release_review_pending','release_review_unavailable','release_original_required','release_result_unavailable'].includes(error?.code))return {status:409,body:{error:error.code}};
 if(['release_selection_changed','release_provenance_unavailable'].includes(error?.code))return {status:409,body:{error:'case_proposal_unavailable'}};
 if(error?.code==='invalid_owner_identity_result')return {status:502,body:{error:'case_read_invalid_result'}};
 if(error?.code==='unsupported_capability')return {status:409,body:{error:'case_read_unsupported'}};
 if(error?.code==='invalid_cursor')return {status:400,body:{error:'invalid_case_read'}};
 const known={invalid_case_read:[400,'invalid_case_read'],case_read_wrong_origin:[403,'case_read_wrong_origin'],case_read_access_required:[403,'case_read_access_required'],case_read_forbidden:[403,'case_read_forbidden'],forbidden:[403,'case_read_forbidden'],expired:[403,'case_read_forbidden'],case_source_not_found:[404,'case_not_available'],not_found:[404,'case_not_available'],case_source_identity_mismatch:[409,'case_source_identity_mismatch'],store_identity_mismatch:[409,'case_source_identity_mismatch'],case_read_scope_changed:[409,'case_read_scope_changed'],case_read_unsupported:[409,'case_read_unsupported'],case_read_invalid_result:[502,'case_read_invalid_result'],cursor_stale:[409,'cursor_stale'],store_identity_migration_required:[409,'case_source_migration_required'],store_activation_required:[409,'case_source_migration_required']};
 const [status,code]=known[error?.code]||[503,'case_read_unavailable'];return {status,body:{error:code}};
}
