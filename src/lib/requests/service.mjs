/** Private pipe adapter; no public endpoint accepts Service authority evidence. */
import {receiverOwnerBinding,receiverOwnerProof,receiverOwnerRegistry,OWNER_TEMPLATE} from './owner-binding.mjs';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {randomBytes,randomUUID,createHmac,createHash} from 'node:crypto';
import {privateDirectory,readPrivate,atomic} from '../setup/state.mjs';
import {open,lstat,unlink} from 'node:fs/promises';
export function run(python,args,input,env=process.env,timeout=30000,{maxOutputBytes=2*1024**2}={}){
 if(!Number.isSafeInteger(maxOutputBytes)||maxOutputBytes<1||maxOutputBytes>8*1024**2)throw new RangeError('service_intake_output_limit');
 return new Promise((resolve,reject)=>{
  const child=spawn(python,args,{shell:false,env:{PATH:env.PATH,HOME:env.HOME,LANG:'en_US.UTF-8',PIP_CONFIG_FILE:'/dev/null',...(env.ZENITH_PROCESS_EXISTING_ROOTS?{ZENITH_PROCESS_EXISTING_ROOTS:env.ZENITH_PROCESS_EXISTING_ROOTS}:{}),...(env.ZENITH_PROCESS_BUNDLE?{ZENITH_PROCESS_BUNDLE:env.ZENITH_PROCESS_BUNDLE}:{})},stdio:['pipe','pipe','pipe']});
  let out='',err='',settled=false,outputBytes=0;
  const fail=e=>{if(!settled){settled=true;clearTimeout(timer);reject(e);}};
  const timer=setTimeout(()=>{child.kill('SIGKILL');fail(Object.assign(Error('service_intake_timeout'),{code:'service_intake_timeout'}));},timeout);
  child.on('error',fail);
  child.stdout.setEncoding('utf8');
  child.stdout.on('data',b=>{outputBytes+=Buffer.byteLength(b);if(outputBytes>maxOutputBytes){child.kill();fail(Error('service_intake_output_limit'));return;}out+=b;});
  child.stderr.on('data',b=>{err=(err+b).slice(-3000);});
  child.on('close',code=>{if(settled)return;clearTimeout(timer);settled=true;let value;try{value=JSON.parse(out);}catch{}if(code!==0||!value)reject(Object.assign(Error(value?.error||err.trim().split('\n').at(-1)?.slice(0,300)||'Service software unavailable'),{code:value?.error||'service_software_unavailable',status:409}));else resolve(value);});
  child.stdin.on('error',()=>{});child.stdin.end(input===undefined?'':JSON.stringify(input));
 });
}
const keyCheck=value=>{if(!/^[a-f0-9]{64}$/.test(value))throw Object.assign(Error('unsafe_receiver_key'),{code:'unsafe_receiver_key'});return value;};
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
const sha=value=>createHash('sha256').update(value).digest('hex');
const namespace=value=>{if(typeof value!=='string'||!/^[a-f0-9]{20}$/.test(value))fail('intake_invalid_receiver_namespace');return value;};
export function createServiceReceiver({root,env=process.env,execute=run}){
 const directory=path.join(root,'request-intake'),manager=path.resolve('profiles/request-intake/software.py');
 const python=env.ZENITH_SETUP_PYTHON||env.ZENITH_PROCESS_PYTHON||'python3.12';
 async function software(operation,input){return execute(python,['-I','-B',manager,directory,operation,...(operation==='review'&&input?['--existing']:[])],input,env,240000);}
 async function admission(id,{legacy=false,software:selected}={}){
  namespace(id);await privateDirectory(directory);
  if(selected?.schema===OWNER_TEMPLATE){const {value:registry}=await receiverOwnerRegistry(directory,selected),secret=keyCheck(await readPrivate(path.join(directory,'receiver.key')));return {namespace:id,subject:'hub-matrix-'+id,storeId:registry.storeAlias,keyId:sha(secret),policyId:'policies/'+id+'.json',requestIriBase:'urn:zenith:hub:receiver:'+id+':requests:'};}
  const owner=await receiverOwnerBinding(directory,selected);
  if(owner){if(owner.receiverId!==id)fail('intake_owner_binding_changed');const secret=keyCheck(await readPrivate(path.join(directory,'receiver.key')));if(owner.admission.keyId!==sha(secret))fail('intake_admission_identity_changed');return structuredClone(owner.admission);}
  const secret=keyCheck(await readPrivate(path.join(directory,'receiver.key')));
  // Store identity is a private implementation binding, not an ontology object or a claim of software presence.
  const store=path.join(directory,'service.sqlite');
  try{const info=await lstat(store);if(!info.isFile()||info.isSymbolicLink()||info.uid!==process.getuid()||info.nlink!==1||(info.mode&0o077)!==0)fail('unsafe_receiver_store');}catch(error){if(error.code!=='ENOENT')throw error;}
  return {namespace:id,subject:'hub-matrix-'+id,storeId:'urn:zenith:hub:service-store:'+sha(store),keyId:sha(secret),policyId:legacy?'receiver-policy.json':'policies/'+id+'.json',requestIriBase:'urn:zenith:hub:receiver:'+id+':requests:'};
 }
 async function policyFile(config){
  if(config.policyVersion!==2)return path.join(directory,'receiver-policy.json');
  namespace(config.id);
  const expected=await admission(config.id,{legacy:config.admission?.policyId==='receiver-policy.json',software:config.software});
  if(!config.admission||Object.keys(config.admission).length!==Object.keys(expected).length||Object.entries(expected).some(([key,value])=>config.admission[key]!==value))fail('intake_admission_identity_changed');
  if(typeof config.activationId!=='string'||!config.activationId.length||config.activationId.length>128||typeof config.binding!=='string'||!config.binding.length)fail('intake_invalid_activation');
  if(expected.policyId.startsWith('policies/'))await privateDirectory(path.join(directory,'policies'));
  return path.join(directory,expected.policyId);
 }
 const expectedPolicy=config=>config.policyVersion===2?
  {schema:'zenith.hub-local-receiver-policy.v2',receiverId:config.id,binding:config.binding,activationId:config.activationId,admission:config.admission,allowCreate:config.enabled===true,allowRead:true}:
  {schema:'zenith.hub-local-receiver-policy.v1',receiverId:config.id,binding:config.binding,allowCreate:config.enabled===true,allowRead:true};
 async function policyFor(config){
  await privateDirectory(directory);const file=await policyFile(config);
  let bytes;try{bytes=await readPrivate(file);}catch{fail('intake_policy_reconciliation_required');}
  if(config.policyVersion===2?!isDeepStrictEqual(JSON.parse(bytes),expectedPolicy(config)):JSON.stringify(JSON.parse(bytes))!==JSON.stringify(expectedPolicy(config)))fail('intake_policy_reconciliation_required');
  return {bytes,value:JSON.parse(bytes)};
 }
 return {
  admission,
  inspectSoftware:selected=>software('inspect',selected),
  async policy(config){await privateDirectory(directory);if(config.enabled)keyCheck(await readPrivate(path.join(directory,'receiver.key')));const file=await policyFile(config);await atomic(file,expectedPolicy(config));},
  verifyPolicy:policyFor,
  async review(existing,target){const plan=await software('review',existing?.schema==='zenith.hub-service-software.v2'?existing:undefined);if(plan.software?.schema!==OWNER_TEMPLATE||!target)return plan;namespace(target.receiverId);const {value:context}=await receiverOwnerRegistry(directory,plan.software),captured=target.admission||await admission(target.receiverId,{software:plan.software});if(captured.namespace!==target.receiverId||!context.retainedAliases.includes(captured.storeId)||captured.keyId!==sha(keyCheck(await readPrivate(path.join(directory,'receiver.key')))))fail('intake_admission_identity_changed');const ownerBindingPlan={schema:'zenith.hub-receiver-owner-binding.v1',id:randomUUID(),receiverId:target.receiverId,admission:captured,database:path.join(directory,'service.sqlite'),metadata:context.metadata,semanticRoot:context.semanticRoot,softwareSelection:context.softwareSelection,adapter:context.adapter};return {...plan,ownerBindingPlan};},
  async install(plan){const {ownerBindingPlan,...installation}=plan;let selected=await software('install',installation);if(selected?.schema===OWNER_TEMPLATE){if(!ownerBindingPlan)fail('intake_owner_receiver_review_required');selected=await software('bind-receiver',{software:selected,binding:ownerBindingPlan});}await privateDirectory(directory);try{keyCheck(await readPrivate(path.join(directory,'receiver.key')));}catch(e){if(e.code!=='ENOENT')throw e;const file=await open(path.join(directory,'receiver.key'),'wx',0o600);try{await file.writeFile(randomBytes(32).toString('hex'));await file.sync();}finally{await file.close();}}return selected;},
  async grantCase(config,operation,expiresAt){
   const policy=await policyFor(config);
   if(config.policyVersion!==2||!/^[a-f0-9-]{36}$/.test(operation.id)||!Number.isFinite(expiresAt)||expiresAt<=Date.now()||expiresAt>Date.now()+300000)fail('intake_case_review_expired');
   await privateDirectory(path.join(directory,'case-policies'));
   await atomic(path.join(directory,'case-policies',operation.id+'.json'),{schema:'zenith.hub-case-permission.v1',operationId:operation.id,receiverId:config.id,resourceId:operation.recordId,receiverPolicySha256:sha(policy.bytes),expiresAt:expiresAt/1000,commands:operation.commands.map(command=>Buffer.from(JSON.stringify(command)).toString('base64'))});
  },
  async revokeCase(operationId){
   if(!/^[a-f0-9-]{36}$/.test(operationId))fail('intake_case_contract');
   await privateDirectory(path.join(directory,'case-policies'));
   try{await unlink(path.join(directory,'case-policies',operationId+'.json'));}catch(e){if(e.code!=='ENOENT')throw e;}
  },
  async caseCall(config,operation,action){
   await software('inspect',config.software);
   const policy=await policyFor(config),secret=keyCheck(await readPrivate(path.join(directory,'receiver.key')));
   if(config.policyVersion!==2||!/^[a-f0-9-]{36}$/.test(operation.id))fail('intake_case_contract');
   const scope={receiverId:config.id,operation:action.operation,resourceId:action.resource.id,policyId:config.admission.policyId,activationId:config.activationId,keyId:config.admission.keyId,storeId:config.admission.storeId,caseOperationId:operation.id};
   const proof=Buffer.from(JSON.stringify({...await receiverOwnerProof(directory,config),action:Buffer.from(JSON.stringify(action)).toString('base64'),scope,policySha256:sha(policy.bytes),expiresAt:Date.now()/1000+60})),mac=createHmac('sha256',secret).update(proof).digest('hex');
   return execute(config.software.python,['-I','-B',path.resolve('profiles/request-intake/bridge.py'),directory],{proof:proof.toString('base64'),mac},env,30000);
  },
  async call(config,action){
   await privateDirectory(directory);await software('inspect',config.software);
   const policy=await policyFor(config);if(action.operation==='request.create'&&!policy.value.allowCreate)fail('intake_paused');
   const secret=keyCheck(await readPrivate(path.join(directory,'receiver.key'))),scope={receiverId:config.id,operation:action.operation,resourceId:action.resource.id,
    ...(config.policyVersion===2?{policyId:config.admission.policyId,activationId:config.activationId,keyId:config.admission.keyId,storeId:config.admission.storeId}:{})};
   const proof=Buffer.from(JSON.stringify({...await receiverOwnerProof(directory,config),action:Buffer.from(JSON.stringify(action)).toString('base64'),scope,policySha256:sha(policy.bytes),expiresAt:Date.now()/1000+60})),mac=createHmac('sha256',secret).update(proof).digest('hex');
   return execute(config.software.python,['-I','-B','-X','pycache_prefix='+path.join(directory,'unused-bytecode'),path.resolve('profiles/request-intake/bridge.py'),directory],{proof:proof.toString('base64'),mac},env,30000);
  }
 };
}
