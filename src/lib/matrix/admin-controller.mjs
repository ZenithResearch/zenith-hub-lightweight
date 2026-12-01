/** Separate, short-lived administrator authority for the selected Matrix connection. */
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {operatorCsrf} from '../operator-session.mjs';
import {stateStore} from '../setup/state.mjs';
import {check,digest} from '../setup/catalog.mjs';
import {endpoint} from '../setup/network.mjs';
import {serviceEndpoint} from '../setup/connections.mjs';
import {applicationForRoot} from '../application/owner.mjs';
import {adminBrokerClient,supportsRecovery,userId,uuid} from './admin-client.mjs';
import {verifyKeychainAuthority} from './admin-keychain.mjs';
import {adminOperationStore} from './admin-store.mjs';
const closed=(v,required,optional=[])=>check(v,v&&typeof v==='object'&&!Array.isArray(v)&&required.every(k=>Object.hasOwn(v,k))&&Object.keys(v).every(k=>[...required,...optional].includes(k)),'matrix_admin_invalid_action',400);
const hash=v=>createHash('sha256').update(v).digest('hex');
const safeId=v=>typeof v==='string'&&/^[a-z][a-z0-9-]{0,47}$/.test(v);
const unresolved=o=>['submitted','pending','outcome_unknown'].includes(o.state);
const keychainService='ca.zenith.matrix.hypha-admin-broker.operator';
async function savedSecret(){
 try{const {stdout}=await promisify(execFile)('/usr/bin/security',['find-generic-password','-s',keychainService,'-a','matrix-home','-w'],{timeout:30000,maxBuffer:2048,encoding:'utf8'});return stdout.replace(/\r?\n$/,'');}
 catch{check(null,false,'matrix_admin_keychain_unavailable',409);}
}
export function createMatrixAdminController({env=process.env,root=env.ZENITH_HUB_SETUP_DIR,store=stateStore(root),clientFactory=adminBrokerClient,clock=Date.now,operations,keychainReader=savedSecret,verifyAuthority=verifyKeychainAuthority,platform=process.platform}={}){
 const origin=env.ZENITH_OPERATOR_ORIGIN||'http://127.0.0.1:4208',ui=endpoint(origin),csrf=operatorCsrf('matrix-admin',env),sessions=new Map();
 const cookieName='zenith-matrix-admin-'+hash(origin).slice(0,12);
 let busy=false;
 async function opStore(){return operations||adminOperationStore(await applicationForRoot(root));}
 function admit(r,write=false){
  check(env,env.ZENITH_LOCAL_OPERATOR==='1'&&env.ZENITH_GUIDED_SETUP==='1','matrix_admin_disabled',403);
  check(r,ui.protocol==='http:'&&ui.hostname==='127.0.0.1'&&new URL(r.url).origin===origin&&r.headers.get('host')===ui.host&&(!r.headers.get('origin')||r.headers.get('origin')===origin)&&(!r.headers.get('sec-fetch-site')||['same-origin','none'].includes(r.headers.get('sec-fetch-site'))),'wrong_origin',403);
  if(write)check(r,r.headers.get('origin')===origin&&r.headers.get('content-type')==='application/json'&&r.headers.get('x-zenith-csrf')===csrf,'cross_site_action',403);
 }
 function browserKey(r){const row=(r.headers.get('cookie')||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(cookieName+'='));const value=row?.slice(cookieName.length+1);return typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value)?value:null;}
 async function configuration(instanceId){
  check(instanceId,safeId(instanceId),'matrix_admin_invalid_instance',400);
  const setup=await store.read(),i=setup.instances.find(i=>i.instanceId===instanceId&&i.componentId==='matrix'&&i.enabled!==false);
  check(i,!!i,'matrix_admin_instance_unavailable',404);
  const matrixEndpoint=endpoint(serviceEndpoint(i)).origin;
  let bindings;try{bindings=JSON.parse(env.ZENITH_MATRIX_ADMIN_BROKERS||'{}');}catch{check(null,false,'matrix_admin_invalid_binding',503);}
  check(bindings,bindings&&typeof bindings==='object'&&!Array.isArray(bindings),'matrix_admin_invalid_binding',503);
  const override=Object.hasOwn(bindings,instanceId)?bindings[instanceId]:null;let brokerEndpoint=matrixEndpoint,serverName=i.config?.serverName||null,keychain=false,keychainProof=null;
  if(override){
   closed(override,['matrixEndpoint','brokerEndpoint','serverName'],['useLocalKeychain','keychainAuthority']);
   check(override,override.matrixEndpoint===matrixEndpoint&&typeof override.serverName==='string'&&/^[a-zA-Z0-9.-]+(?::[0-9]+)?$/.test(override.serverName),'matrix_admin_binding_changed',409);
   brokerEndpoint=endpoint(override.brokerEndpoint).origin;serverName=override.serverName;
   // A distinct broker origin is an explicit operator-owned loopback binding only.
   check(override,brokerEndpoint===matrixEndpoint||[matrixEndpoint,brokerEndpoint].every(v=>{const u=new URL(v);return u.protocol==='http:'&&u.hostname==='127.0.0.1';}),'matrix_admin_binding_untrusted',403);
   if(override.useLocalKeychain===true){check(override,new URL(brokerEndpoint).hostname==='127.0.0.1'&&brokerEndpoint!==matrixEndpoint&&platform==='darwin','matrix_admin_keychain_unavailable',403);check(override,override.keychainAuthority&&/^[a-f0-9]{64}$/.test(override.keychainAuthority.scriptSha256),'matrix_admin_keychain_authority_changed',403);keychain=true;keychainProof=override.keychainAuthority;}
  }
  return {instanceId,matrixEndpoint,brokerEndpoint,serverName,keychain,keychainProof,binding:digest({instanceId,matrixEndpoint,brokerEndpoint,serverName,mode:i.mode,enabled:i.enabled!==false})};
 }
 const client=c=>clientFactory(c.brokerEndpoint,{allowPrivateHosts:(env.ZENITH_SETUP_PRIVATE_HOSTS||'').split(',').filter(Boolean)});
 function active(r,c,required=true){
  const id=browserKey(r),s=id&&sessions.get(id);
  const valid=s&&s.binding===c.binding&&clock()<s.expiresAt&&clock()-s.lastUsed<s.idleTimeout*1000;
  if(s&&!valid)sessions.delete(id);
  if(required)check(s,!!valid,'matrix_admin_session_expired',401);
  return valid?s:null;
 }
 async function refresh(s,c){
  try{const api=client(c);const [snapshot,requests]=await Promise.all([api.snapshot(s.token,c.serverName),api.resetRequests(s.token)]);s.snapshot=snapshot;s.requests=requests;s.lastUsed=clock();return s;}
  catch(e){if(e.code==='matrix_admin_session_expired'){for(const [id,row]of sessions)if(row===s)sessions.delete(id);}throw e;}
 }
 async function view(r,c,busyState=false){
  const s=active(r,c,false);
  return {schema:'zenith.hub-matrix-admin.v1',csrf,busy:busyState,instanceId:c.instanceId,matrixEndpoint:c.matrixEndpoint,brokerEndpoint:c.brokerEndpoint,keychainAvailable:c.keychain,authenticated:!!s,...(s?{expiresAt:s.expiresAt,capabilities:{requestRecovery:supportsRecovery(s.capabilities,'request'),administratorRecovery:supportsRecovery(s.capabilities,'administrator')},users:s.snapshot.users,roomCount:s.snapshot.roomCount,requests:s.requests,operations:await (await opStore()).list(c.instanceId)}:{})};
 }
 const publicPlan=p=>Object.fromEntries(['id','instanceId','userId','mode','requestId','reason','expiresAt','preserveSessions'].filter(k=>p[k]!==undefined).map(k=>[k,p[k]]));
 function target(s,id){const u=s.snapshot.users.find(u=>u.userId===id&&!u.deactivated&&!u.guest);check(u,!!u&&!id.startsWith('@_hypha_admin_broker:'),'matrix_admin_target_unavailable',409);return u;}
 return {admit,
  async get(r){admit(r);const c=await configuration(new URL(r.url).searchParams.get('instanceId'));return {body:await view(r,c,busy)};},
  async post(r,body){
   admit(r,true);closed(body,['schema','operation','instanceId'],['secret','planId','userId','mode','requestId','reason','confirmed']);
   check(body,body.schema==='zenith.hub-matrix-admin-action.v1','matrix_admin_invalid_action',400);
   check(null,!busy,'matrix_admin_busy',409);busy=true;
   try{
    const c=await configuration(body.instanceId);
    if(['authenticate','authenticate-saved'].includes(body.operation)){
     closed(body,['schema','operation','instanceId'],body.operation==='authenticate'?['secret']:[]);
     if(body.operation==='authenticate-saved')check(c,c.keychain,'matrix_admin_keychain_unavailable',403);
     for(const [id,row]of sessions)if(clock()>=row.expiresAt||clock()-row.lastUsed>=row.idleTimeout*1000)sessions.delete(id);
     check(sessions,sessions.size<16,'matrix_admin_session_capacity',429);
     const authority=body.operation==='authenticate-saved'?await verifyAuthority(c.keychainProof,c.brokerEndpoint):null;
     const secret=body.operation==='authenticate-saved'?await keychainReader():body.secret;
     if(authority)check(authority,authority===await verifyAuthority(c.keychainProof,c.brokerEndpoint),'matrix_admin_keychain_authority_changed',403);
     const api=client(c),grant=await api.authenticate(secret);
     const s={binding:c.binding,token:grant.token,expiresAt:clock()+grant.expiresIn*1000,idleTimeout:grant.idleTimeout,lastUsed:clock()};
     try{s.capabilities=await api.capabilities(s.token);await refresh(s,c);}catch(e){await api.logout(s.token).catch(()=>{});throw e;}
     for(const [id,row]of sessions)if(clock()>=row.expiresAt||clock()-row.lastUsed>=row.idleTimeout*1000)sessions.delete(id);
     check(s,sessions.size<16,'matrix_admin_session_capacity',429);
     const old=browserKey(r);if(old&&sessions.has(old)){await api.logout(sessions.get(old).token).catch(()=>{});sessions.delete(old);}
     const id=randomBytes(32).toString('base64url');sessions.set(id,s);
     const authed={...r,headers:new Headers(r.headers)};authed.headers.set('cookie',cookieName+'='+id);
     return {body:await view(authed,c),cookie:cookieName+'='+id+'; HttpOnly; SameSite=Strict; Path=/api/matrix/admin; Max-Age='+grant.expiresIn};
    }
    const s=active(r,c);
    if(body.operation==='logout'){
     closed(body,['schema','operation','instanceId']);sessions.delete(browserKey(r));await client(c).logout(s.token).catch(()=>{});
     return {body:await view(r,c),cookie:cookieName+'=; HttpOnly; SameSite=Strict; Path=/api/matrix/admin; Max-Age=0'};
    }
    if(body.operation==='refresh'){closed(body,['schema','operation','instanceId']);await refresh(s,c);return {body:await view(r,c)};}
    const records=await opStore();
    if(body.operation==='review-recovery'){
     closed(body,['schema','operation','instanceId','userId','mode','confirmed'],['requestId','reason']);
     check(body,userId(body.userId)&&['request','administrator'].includes(body.mode)&&body.confirmed===true,'matrix_admin_invalid_recovery',400);
     check(s,supportsRecovery(s.capabilities,body.mode),'matrix_admin_preservation_unavailable',409);
     check(null,!(await records.list(c.instanceId)).some(unresolved),'matrix_admin_reconciliation_required',409);
     await refresh(s,c);const u=target(s,body.userId);
     if(body.mode==='request')check(body,uuid(body.requestId)&&s.requests.some(q=>q.userId===body.userId&&q.requestId===body.requestId&&q.status==='pending'),'matrix_admin_reset_not_pending',409);
     else check(body,typeof body.reason==='string'&&body.reason.trim().length>=12&&body.reason.length<=512&&!/[\x00-\x1f\x7f]/.test(body.reason),'matrix_admin_reason_required',400);
     const plan={schema:'zenith.hub-matrix-admin-review.v1',id:randomUUID(),action:'matrix-password-recovery',instanceId:c.instanceId,userId:body.userId,mode:body.mode,operationType:body.mode==='request'?'reset_password':'administrator_password_recovery',...(body.mode==='request'?{requestId:body.requestId}:{reason:body.reason.trim()}),binding:c.binding,targetDigest:digest(u),authorityHash:hash(browserKey(r)),expiresAt:clock()+120000,preserveSessions:true};
     await store.saveReview(plan);return {body:{schema:'zenith.hub-matrix-admin-review.v1',plan:publicPlan(plan)}};
    }
    if(['apply-recovery','cancel-review'].includes(body.operation)){
     closed(body,['schema','operation','instanceId','planId'],body.operation==='apply-recovery'?['secret']:[]);
     const prior=body.operation==='apply-recovery'&&(await records.list(c.instanceId)).find(o=>o.id===body.planId&&o.binding===c.binding);if(prior)return {body:{...await view(r,c),result:prior}};
     const plan=await store.getReview(body.planId);check(plan,plan?.schema==='zenith.hub-matrix-admin-review.v1'&&plan.instanceId===c.instanceId&&plan.binding===c.binding&&plan.authorityHash===hash(browserKey(r)),'matrix_admin_review_changed',409);
     if(body.operation==='cancel-review'){await store.retireReview(plan.id);return {body:await view(r,c)};}
     check(plan,clock()<plan.expiresAt,'matrix_admin_review_expired',409);
     check(body,typeof body.secret==='string'&&body.secret.length>=12&&body.secret.length<=512&&!/[\x00-\x1f\x7f]/.test(body.secret),'matrix_admin_password_invalid',400);
     check(null,!(await records.list(c.instanceId)).some(unresolved),'matrix_admin_reconciliation_required',409);
     check(s,supportsRecovery(s.capabilities,plan.mode),'matrix_admin_preservation_unavailable',409);
     await refresh(s,c);check(plan,digest(target(s,plan.userId))===plan.targetDigest,'matrix_admin_review_changed',409);
     if(plan.mode==='request')check(plan,s.requests.some(q=>q.userId===plan.userId&&q.requestId===plan.requestId&&q.status==='pending'),'matrix_admin_reset_not_pending',409);
     const operation={id:plan.id,instanceId:c.instanceId,userId:plan.userId,mode:plan.mode,operationType:plan.operationType,binding:c.binding,matrixEndpoint:c.matrixEndpoint,brokerEndpoint:c.brokerEndpoint,preserveSessions:true,...(plan.requestId?{requestId:plan.requestId}:{reason:plan.reason}),createdAt:clock(),state:'submitted'};
     await records.save(operation); // Durable before the only mutation submission. Never retain the password.
     let result;try{result=await client(c).recover(s.token,plan,body.secret);}catch(e){result={state:e.code==='matrix_admin_session_expired'||e.safelyRejected?'rejected':'outcome_unknown',error:e.code?.startsWith('matrix_admin_')?e.code:'matrix_admin_outcome_unknown'};}
     if(result.error==='matrix_admin_session_expired')sessions.delete(browserKey(r));
     Object.assign(operation,result,{updatedAt:clock()});await records.save(operation);await store.retireReview(plan.id);
     return {body:{...await view(r,c),result:operation}};
    }
    if(body.operation==='reconcile'){
     closed(body,['schema','operation','instanceId','planId']);const o=(await records.list(c.instanceId)).find(o=>o.id===body.planId);
     check(o,o&&o.binding===c.binding,'matrix_admin_operation_changed',409);
     const result=await client(c).operation(s.token,{...o,id:o.id});Object.assign(o,result,{updatedAt:clock()});await records.save(o);s.lastUsed=clock();
     return {body:{...await view(r,c),result:o}};
    }
    check(null,false,'matrix_admin_invalid_action',400);
   }finally{busy=false;}
  }
 };
}
