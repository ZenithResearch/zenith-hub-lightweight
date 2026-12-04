/** Owner-private, SHA-pinned selection for one existing Case and Matrix receiver. */
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {executeOwned} from '../owned-process.mjs';
import {checkWitness,metadataWitness} from '../objects/file-witness.mjs';
import {sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {caseViewScope} from '../cases/view-cache.mjs';
import {ownerStoreTuple} from '../cases/owner-protocol.mjs';
import {bytes,safeDirectory} from './cutover-backup.mjs';
import {run} from './service.mjs';

export const caseMatrixBridge=fileURLToPath(new URL('../../../profiles/request-intake/case_matrix_service.py',import.meta.url));
const lookup='case.matrix.delivery.lookup',response='case.matrix.response.record',recovery='command.result.get';
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const id=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const text=value=>typeof value==='string'&&value.length>0&&value.length<=4096&&!/[\s\x00-\x1f\x7f]/.test(value);
const abs=value=>typeof value==='string'&&path.isAbsolute(value)&&path.normalize(value)===value&&!value.includes('\0');
const closed=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const fail=(code='case_matrix_review_unavailable')=>{throw Object.assign(Error(code),{code,status:409});};

function validateReview(value) {
 const fields=['schema','reviewId','receiver','caseId','routeId','subject','expiresAt','activationId','expectedStore',
  'senderBindingRef','scope','endpoint','issuer','bridgeSha256','pendingIntent'];
 if(!closed(value,fields)||value.schema!=='zenith.hub-case-matrix-response-binding.v1'
  ||![value.reviewId,value.caseId,value.routeId,value.subject].every(id)||!uuid(value.activationId)
  ||!Number.isSafeInteger(value.expiresAt)||!hex(value.bridgeSha256))fail();
 const {receiver,issuer,scope,senderBindingRef}=value;
 if(!closed(receiver,['id','inboxId','activationId','homeserverId','roomId','instanceId','binding','accountKey','userId','deviceId','admission'])
  ||![receiver.id,receiver.inboxId,receiver.instanceId,receiver.homeserverId,receiver.userId,receiver.deviceId,receiver.roomId].every(text)
  ||!uuid(receiver.activationId)||!hex(receiver.binding)||!hex(receiver.accountKey)||!receiver.roomId.startsWith('!')
  ||!receiver.userId.startsWith('@')||!receiver.admission||typeof receiver.admission!=='object')fail();
 if(!closed(issuer,['executable','executableSha256','configuration','configurationSha256'])
  ||![issuer.executable,issuer.configuration].every(abs)||![issuer.executableSha256,issuer.configurationSha256].every(hex))fail();
 const endpoint=new URL(value.endpoint),store=ownerStoreTuple(value.expectedStore);
 if(value.endpoint!==endpoint.origin||endpoint.protocol!=='http:'||endpoint.hostname!=='127.0.0.1'||!endpoint.port
  ||scope.storeId!==store.store_id||scope.datasetEpoch!==store.dataset_epoch
  ||senderBindingRef?.schema!=='service.object-ref.v1'||senderBindingRef.store_id!==store.store_id||!hex(senderBindingRef.sha256))fail();
 caseViewScope(scope);
 if(value.pendingIntent!==null&&(typeof value.pendingIntent!=='object'||Array.isArray(value.pendingIntent)))fail();
 return value;
}

function checkIssuer(config,binding) {
 const target='cases/'+binding.caseId;
 const operations=[lookup,response,recovery].map(operation=>({operation:`service.${operation}.v2`,resource:target}));
 const profile=config.service_v2;
 if(config.schema!=='castalia.wallet-service-command.service-v2.v1'||config.application!=='service'
  ||config.store_binding?.application!=='service'||config.store_binding.subject_id!==binding.subject
  ||!equal(profile?.expected_store,{...binding.expectedStore,activation_id:binding.activationId})
  ||!Array.isArray(profile?.grants)||profile.grants.length!==operations.length
  ||!operations.every(expected=>profile.grants.some(actual=>equal(actual,expected)))
  ||!equal(profile.matrix_recovery,[{operation:`service.${response}.v2`,resource:target}]))fail();
}

function checkAction(binding,action,mode) {
 const operation=action?.operation;
 if(!equal(action?.resource,{kind:'Case',id:binding.caseId})||!equal(action.expected_store,binding.expectedStore))fail();
 if(mode==='issue'){
  if(action.schema!=='service.command.v2'||operation!==response
   ||action.payload?.source_event?.homeserver_id!==binding.receiver.homeserverId
   ||action.payload?.source_event?.room_id!==binding.receiver.roomId)fail();
 }else if(action.schema!=='service.query.v2'||![lookup,recovery].includes(operation))fail();
 else if(operation===recovery)checkAction(binding,action.payload?.command,'issue');
 else if(action.payload?.ack_source?.homeserver_id!==binding.receiver.homeserverId
  ||action.payload?.ack_source?.room_id!==binding.receiver.roomId)fail();
}

export function createReviewedCaseMatrixAccess({root,reviewSha256,resolveSdk,clock=Date.now,env=process.env,
 ownedProcess=executeOwned,sdkRun=run,bridge=caseMatrixBridge}){
 const directory=path.join(root,'case-readers'),file=path.join(directory,'case-matrix-response-binding.json');

 async function load(){
  if(!hex(reviewSha256))fail();
  try{
   await safeDirectory(directory);
   const witness={files:[await metadataWitness(directory,{directory:true}),await metadataWitness(file)]};
   const raw=await bytes(file,{limit:65536});
   await checkWitness(witness);
   if(sha256(raw)!==reviewSha256)fail('case_matrix_review_changed');
   return validateReview(JSON.parse(raw));
  }catch(error){if(error?.code==='ENOENT')return null;throw error?.code?.startsWith('case_matrix_')?error:Object.assign(Error('case_matrix_review_unavailable'),{code:'case_matrix_review_unavailable'});}
 }

 return async function resolveBinding(receiver){
  const selected=await load();
  if(!selected||selected.expiresAt<=clock()||!equal(selected.receiver,receiver))return null;

  async function stillReviewed(){
   if(!equal(await load(),selected)||selected.expiresAt<=clock())fail('case_matrix_review_changed');
  }

  async function pipe(value,sdk,witness){
   await checkWitness(witness);
   const cache=path.join(path.dirname(sdk.python),'unused-case-matrix-cache-'+randomUUID());
   try{
    const result=await sdkRun(sdk.python,['-I','-B','-X','pycache_prefix='+cache,bridge],value,env,15000,{maxOutputBytes:2*1024**2});
    if(equal(result,{notFound:true})&&value.mode==='query')fail('not_found');
    if(!closed(result,['result']))fail('case_matrix_owner_unavailable');
    return result.result;
   }finally{await checkWitness(witness);await stillReviewed();}
  }

  async function ready(){
   await stillReviewed();
   const sdk=await resolveSdk(selected.scope);
   if(!abs(sdk?.python)||!Array.isArray(sdk?.softwareWitness?.files)||!sdk.softwareWitness.files.length)fail();
   const bridgeFile=await metadataWitness(bridge);
   if(sha256(await bytes(bridge,{privateFile:false}))!==selected.bridgeSha256)fail();
   const witness={...sdk.softwareWitness,files:[...sdk.softwareWitness.files,bridgeFile]};
   await checkWitness(witness);
   return {sdk,witness};
  }

  async function call(mode,request){
   checkAction(selected,request,mode);
   const {sdk,witness}=await ready(),{issuer}=selected;
   await safeDirectory(path.dirname(issuer.configuration));
   witness.files.push(await metadataWitness(issuer.executable),await metadataWitness(issuer.configuration));
   const executableBytes=await bytes(issuer.executable,{privateFile:false}),configuration=await bytes(issuer.configuration,{limit:65536});
   if(sha256(executableBytes)!==issuer.executableSha256||sha256(configuration)!==issuer.configurationSha256)fail();
   checkIssuer(JSON.parse(configuration),selected);
   await checkWitness(witness);await stillReviewed();
   const proof=await ownedProcess(issuer.executable,[mode,'--config',issuer.configuration,'--config-sha256',issuer.configurationSha256],{
    cwd:path.dirname(issuer.configuration),env:{},input:stableJSON(request),timeout:5000,maxBuffer:4_400_000,
   });
   const envelope=JSON.parse(proof.stdout);
   if(!closed(envelope,['schema','packet_hex','signed_context_hex'])||envelope.schema!=='service.secs-envelope.v1'
    ||![envelope.packet_hex,envelope.signed_context_hex].every(value=>typeof value==='string'&&/^(?:[a-f0-9]{2})+$/.test(value)))fail();
   await stillReviewed();
   return pipe({mode,request,endpoint:selected.endpoint,authorityBase64:Buffer.from(proof.stdout).toString('base64')},sdk,witness);
  }

  return {...selected,sdk:{query:request=>call('query',request),execute:request=>call('issue',request)},async validateResult(pin,result){
   const {sdk,witness}=await ready();
   return pipe({mode:'validate',pin,result},sdk,witness);
  }};
 };
}
