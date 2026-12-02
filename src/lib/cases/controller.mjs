/** Local read-only transport. Public callers never choose a store path or proof. */
import {reject} from '../objects/registry.mjs';
const allowed=new Set(['source','operation','id','limit','cursor','state']);
const single=(params,key)=>{if(params.getAll(key).length>1)reject('invalid_case_read',400);return params.get(key);};
const only=(params,keys)=>{if([...params.keys()].some(key=>!keys.includes(key)))reject('invalid_case_read',400);};
const limit=value=>{if(value===null)return 25;if(!/^[1-9][0-9]{0,2}$/.test(value)||Number(value)>100)reject('invalid_case_read',400);return Number(value);};
export function createCasesController({reader,env=process.env}){
 const origin=env.ZENITH_OPERATOR_ORIGIN||'http://127.0.0.1:4208';
 function admit(request){
  if(env.ZENITH_LOCAL_OPERATOR!=='1'||env.ZENITH_GUIDED_SETUP!=='1'||new URL(request.url).origin!==origin||request.headers.get('host')!==new URL(origin).host||request.headers.get('sec-fetch-site')==='cross-site'||request.headers.get('origin')&&request.headers.get('origin')!==origin)reject('case_read_wrong_origin',403);
 }
 return {admit,async get(request){
  admit(request);const params=new URL(request.url).searchParams;
  if([...params.keys()].some(key=>!allowed.has(key)))reject('invalid_case_read',400);
  const sourceKey=single(params,'source'),operation=single(params,'operation');
  if(!sourceKey){only(params,[]);return reader.directory();}
  if(!operation||operation==='scope'){only(params,['source','operation']);return reader.scope(sourceKey);}
  const resourceId=single(params,'id'),cursor=single(params,'cursor');let action;
  if(operation==='list'){
   only(params,['source','operation','limit','cursor','state']);
   action={sourceKey,operation:'case.list',resourceId:null,payload:{limit:limit(single(params,'limit')),cursor,state:single(params,'state')}};
  }else if(operation==='activity'){
   only(params,['source','operation','id','limit','cursor']);
   action={sourceKey,operation:'case.activity',resourceId,payload:{limit:limit(single(params,'limit')),cursor}};
  }else if(operation==='inspect'||operation==='request'){
   only(params,['source','operation','id']);
   action={sourceKey,operation:operation==='inspect'?'case.inspect':'request.inspect',resourceId,payload:{}};
  }else reject('invalid_case_read',400);
  return reader.read(action);
 }};
}
export function caseReadFailure(error){
 if(error?.code==='invalid_owner_identity_result')return {status:502,body:{error:'case_read_invalid_result'}};
 const known={invalid_case_read:[400,'invalid_case_read'],case_read_wrong_origin:[403,'case_read_wrong_origin'],case_read_access_required:[403,'case_read_access_required'],case_read_forbidden:[403,'case_read_forbidden'],forbidden:[403,'case_read_forbidden'],expired:[403,'case_read_forbidden'],case_source_not_found:[404,'case_not_available'],not_found:[404,'case_not_available'],case_source_identity_mismatch:[409,'case_source_identity_mismatch'],store_identity_mismatch:[409,'case_source_identity_mismatch'],case_read_scope_changed:[409,'case_read_scope_changed'],case_read_unsupported:[409,'case_read_unsupported'],case_read_invalid_result:[502,'case_read_invalid_result'],cursor_stale:[409,'cursor_stale'],store_identity_migration_required:[409,'case_source_migration_required'],store_activation_required:[409,'case_source_migration_required']};
 const [status,code]=known[error?.code]||[503,'case_read_unavailable'];return {status,body:{error:code}};
}
