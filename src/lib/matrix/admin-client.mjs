/** Typed client for the existing administration broker. No raw Synapse authority. */
import {requestJSON,endpoint} from '../setup/network.mjs';
import {check} from '../setup/catalog.mjs';
export const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
export const userId=v=>typeof v==='string'&&v.length<=512&&/^@[^\s:]+:[^\s]+$/.test(v);
const required=['create_only_users','durable_reset_issuance','idempotent_mutations','operation_receipts','operation_reconciliation','typed_errors'];
export const supportsRecovery=(c,mode)=>c?.contract_version===1&&Array.isArray(c.features)&&required.every(k=>c.features.includes(k))&&c.features.includes('password_reset_preserve_sessions')&&(mode!=='administrator'||c.features.includes('administrator_password_recovery'));
const fail=(code,status=409)=>check(null,false,'matrix_admin_'+code,status);
const prefix='/_hypha/admin/v1';
const knownErrors=new Set(['authentication_rejected','rate_limited','session_expired','protected_account','last_recovery_admin','reset_not_pending','idempotency_conflict','upstream_failure','upstream_invalid','upstream_unavailable','invalid_request']);
export function adminBrokerClient(base,{request=requestJSON,allowPrivateHosts=[]}={}){
 base=endpoint(base).origin;
 async function call(route,{token,method='GET',body,operationId,empty=false}={}){
  let r;try{r=await request(base,prefix+route,{token,method,body,operationId,allowPrivateHosts,timeout:15000,deadline:20000,emptyStatuses:empty?[204]:[]});}
  catch{fail(operationId?'outcome_unknown':'unavailable',503);}
  if(r.status<200||r.status>=300){
   const code=r.value?.code;
   if([401,403].includes(r.status))fail(code==='authentication_rejected'?'authentication_rejected':'session_expired',401);
   if(operationId&&r.operationId!==operationId)fail('outcome_unknown');
   if(r.status>=500&&operationId)fail('outcome_unknown');
   if(operationId&&knownErrors.has(code)){const error=Object.assign(new Error('matrix_admin_'+code),{code:'matrix_admin_'+code,status:409,safelyRejected:true});throw error;}
   fail(knownErrors.has(code)?code:'invalid_response',r.status===429?429:409);
  }
  if(operationId&&r.operationId!==operationId)fail('outcome_unknown');
  return r;
 }
 function capabilities(v){check(v,v?.contract_version===1&&Array.isArray(v.features)&&v.features.length<=64&&v.features.every(f=>typeof f==='string'&&/^[a-z0-9_]{1,80}$/.test(f))&&new Set(v.features).size===v.features.length,'matrix_admin_incompatible',502);return {contract_version:v.contract_version,features:v.features};}
 function receipt(v,id,type,target){
  const date=x=>typeof x==='string'&&Number.isFinite(Date.parse(x));
  check(v,uuid(v?.operation_id)&&v.operation_id===id&&v.operation_type===type&&v.target_id===target&&['pending','applied','rejected','outcome_unknown'].includes(v.state)&&date(v.created_at)&&date(v.updated_at)&&(v.completed_at===null||date(v.completed_at)),'matrix_admin_invalid_receipt',502);
  if(v.state==='applied')check(v,v.result?.user_id===target&&v.result.logout_devices===false,'matrix_admin_preservation_unconfirmed',409);
  return {operationId:id,state:v.state,...(knownErrors.has(v.error_code)?{error:'matrix_admin_'+v.error_code}:{}),preserveSessions:v.state==='applied'};
 }
 return {
  async authenticate(secret){
   check(secret,typeof secret==='string'&&secret.length>=32&&secret.length<=512&&!/[\x00-\x20\x7f]/.test(secret),'matrix_admin_secret_required',400);
   // An absent broker must not receive an administration secret at its login route.
   const health=await call('/health');check(health,health.value?.status==='ok','matrix_admin_incompatible',502);
   const r=await call('/session',{method:'POST',body:{secret}}),v=r.value;
   check(v,r.status===201&&typeof v?.session_token==='string'&&/^[A-Za-z0-9_-]{32,128}$/.test(v.session_token)&&Number.isInteger(v.expires_in_seconds)&&v.expires_in_seconds>0&&v.expires_in_seconds<=900&&Number.isInteger(v.idle_timeout_seconds)&&v.idle_timeout_seconds>0&&v.idle_timeout_seconds<=v.expires_in_seconds,'matrix_admin_invalid_session',502);
   return {token:v.session_token,expiresIn:v.expires_in_seconds,idleTimeout:v.idle_timeout_seconds};
  },
  async capabilities(token){return capabilities((await call('/capabilities',{token})).value);},
  async snapshot(token,serverName){
   const v=(await call('/snapshot',{token})).value;
   check(v,Array.isArray(v?.users)&&v.users.length<=10000&&Array.isArray(v.rooms)&&v.rooms.length<=10000,'matrix_admin_invalid_snapshot',502);
   const users=v.users.map(u=>{check(u,userId(u.user_id)&&(!serverName||u.user_id.endsWith(':'+serverName))&&['is_administrator','is_deactivated','is_guest'].every(k=>typeof u[k]==='boolean'),'matrix_admin_identity_mismatch',502);return {userId:u.user_id,administrator:u.is_administrator,deactivated:u.is_deactivated,guest:u.is_guest};});
   return {users,roomCount:v.rooms.length};
  },
  async resetRequests(token){
   const v=(await call('/password-reset-requests',{token})).value;
   check(v,Array.isArray(v)&&v.length<=10000,'matrix_admin_invalid_requests',502);
   return v.map(r=>{check(r,userId(r.user_id)&&uuid(r.request_id)&&Number.isSafeInteger(r.requested_at_ms)&&r.requested_at_ms>0&&['pending','issued','completed'].includes(r.status||'pending'),'matrix_admin_invalid_requests',502);return {userId:r.user_id,requestId:r.request_id,status:r.status||'pending',requestedAt:r.requested_at_ms};});
  },
  async recover(token,plan,password){
   const body={user_id:plan.userId,temporary_password:password,logout_devices:false,...(plan.mode==='request'?{request_id:plan.requestId}:{confirm_account_recovery:true,reason:plan.reason})};
   const r=await call(plan.mode==='request'?'/users/password':'/users/password/recovery',{token,method:'PUT',body,operationId:plan.id,empty:true});
   if(r.status===204)return {operationId:plan.id,state:'applied',preserveSessions:true};
   check(r,r.status===202,'matrix_admin_outcome_unknown');return receipt(r.value,plan.id,plan.operationType,plan.userId);
  },
  async operation(token,plan){const r=await call('/operations/'+plan.id,{token});check(r,r.operationId===plan.id,'matrix_admin_invalid_receipt',502);return receipt(r.value,plan.id,plan.operationType,plan.userId);},
  async logout(token){await call('/session',{token,method:'DELETE',empty:true});}
 };
}
