/** Compose the selected Case owner's guarded command and original-result SDK ports. */
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {executeOwned} from '../owned-process.mjs';
import {checkWitness,metadataWitness} from '../objects/file-witness.mjs';
import {bytes,safeDirectory} from '../requests/cutover-backup.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {caseViewScope} from './view-cache.mjs';

const bridge=path.resolve('profiles/cases/guarded_service.py');
const dispositions=['case.plan.replacement.reauthorize','case.plan.replacement.abandon'];
const commands=['case.plan.approve-and-release','case.plan.replacement.prepare',...dispositions];
const sha=value=>createHash('sha256').update(value).digest('hex');
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const id=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const absolute=file=>typeof file==='string'&&path.isAbsolute(file)&&path.normalize(file)===file&&!file.includes('\0');
const closed=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const denied=()=>{throw Object.assign(Error('release_authority_changed'),{code:'release_authority_changed',status:409});};
const bindingKey=(scope,caseId)=>JSON.stringify([caseViewScope(scope),caseId]);
const originalDigest=command=>sha('service.command.v2\0'+stableJSON(command));
const carryFields=['run_id','step_id','attempt_id','fence','output_id','receipt_id','output_name','target_input','expected_output_digest','output_type'];
const carryIds=carryFields.filter(field=>!['fence','expected_output_digest','output_type'].includes(field));
const runtimeId=value=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value);
function approvedCarry(binding,proposalRef){
  return (binding.carryForward??[]).filter(row=>row.proposalSha256===proposalRef?.sha256).map(row=>row.selection);
}
function profileOperations(configuration,binding,scope){
  const issuer=JSON.parse(configuration),profile=issuer.service_v2,resource='cases/'+binding.caseId;
  if(issuer.schema!=='castalia.wallet-service-command.service-v2.v1'||issuer.application!=='service'
    ||issuer.store_binding?.application!=='service'||issuer.store_binding?.subject_id!==binding.subject
    ||!equal(profile?.expected_store,{store_id:scope.storeId,dataset_epoch:scope.datasetEpoch,activation_id:binding.activationId})
    ||!Array.isArray(profile.grants))denied();
  const has=operation=>profile.grants.some(grant=>equal(grant,{operation:`service.${operation}.v2`,resource}));
  const canRecover=has('command.result.get');
  return {canRecover,operations:canRecover?commands.filter(has):[]};
}

function validate(binding){
  const fields=['scope','caseId','activationId','subject','expiresAt','endpoint','issuer','reviewRefs','bridgeSha256'];
  if(!closed(binding,Object.hasOwn(binding??{},'carryForward')?[...fields,'carryForward']:fields)
    ||!id(binding.caseId)||!id(binding.subject)||!uuid(binding.activationId)||!Number.isSafeInteger(binding.expiresAt)
    ||!digest(binding.bridgeSha256)||!Array.isArray(binding.reviewRefs)||binding.reviewRefs.length>16)denied();
  if(Object.hasOwn(binding,'carryForward')){
    const carry=binding.carryForward;
    if(!Array.isArray(carry)||carry.length>128||carry.some(row=>!closed(row,['proposalSha256','selection'])
      ||!digest(row.proposalSha256)||!closed(row.selection,carryFields)||!carryIds.every(field=>runtimeId(row.selection[field]))
      ||!Number.isSafeInteger(row.selection.fence)||row.selection.fence<1||!digest(row.selection.expected_output_digest)
      ||!row.selection.output_type||typeof row.selection.output_type!=='object'||Array.isArray(row.selection.output_type))
      ||new Set(carry.map(row=>JSON.stringify([row.proposalSha256,row.selection.target_input]))).size!==carry.length)denied();
  }
  const {issuer,scope}=binding, endpoint=new URL(binding.endpoint);
  if(binding.endpoint!==endpoint.origin||endpoint.protocol!=='http:'||endpoint.hostname!=='127.0.0.1'||!endpoint.port
    ||!uuid(scope.storeId)||!uuid(scope.datasetEpoch)||!closed(issuer,['executable','executableSha256','configuration','configurationSha256'])
    ||!absolute(issuer.executable)||!absolute(issuer.configuration)||!digest(issuer.executableSha256)||!digest(issuer.configurationSha256))denied();
  return bindingKey(scope,binding.caseId);
}

export function createGuardedServiceAccess({root,resolveSdk,clock=Date.now}){
  const directory=path.join(root,'case-readers'), config=path.join(directory,'guarded-service-bindings.json');

  async function selected(selection){
    try{
      await safeDirectory(directory);
      const witness={files:[await metadataWitness(directory,{directory:true}),await metadataWitness(config)]};
      const raw=await bytes(config,{limit:65536});
      await checkWitness(witness);
      const settings=JSON.parse(raw);
      if(!closed(settings,['schema','bindings'])||settings.schema!=='zenith.hub-guarded-service-bindings.v1'
        ||!Array.isArray(settings.bindings)||settings.bindings.length>64)denied();
      const bindings=new Map(settings.bindings.map(value=>[validate(value),value]));
      if(bindings.size!==settings.bindings.length)denied();
      const binding=bindings.get(bindingKey(selection.scope,selection.caseId));
      if(!binding||binding.expiresAt<=clock())return null;
      return {binding,witness,configurationDigest:sha(raw)};
    }catch(error){if(error?.code==='ENOENT')return null;denied();}
  }

  async function authorize(action){
    const {selection,command,subject,activationId,commandDigest,purpose}=action;
    const current=await selected(selection);
    const disposition=dispositions.includes(command?.operation);
    const selectionMatches=disposition
      ?command.operation==='case.plan.replacement.'+selection.action
        &&command.payload?.intent_id===selection.intentId&&command.payload?.intent_version===selection.intentVersion
      :equal(command?.payload?.proposal_ref,selection.proposalRef);
    if(!current||current.binding.activationId!==activationId||current.binding.subject!==subject
      ||!['review','apply','recover'].includes(purpose)||command?.schema!=='service.command.v2'||!commands.includes(command.operation)
      ||!equal(command.resource,{kind:'Case',id:selection.caseId})||!selectionMatches
      ||!equal(command.expected_store,{store_id:selection.scope.storeId,dataset_epoch:selection.scope.datasetEpoch})
      ||purpose!=='recover'&&command.operation!=='case.plan.replacement.abandon'&&!equal(command.payload.review_refs,current.binding.reviewRefs)
      ||commandDigest!==originalDigest(command))denied();
    if(purpose!=='recover'&&command.operation==='case.plan.replacement.prepare'){
      const permitted=approvedCarry(current.binding,selection.proposalRef);
      if(!Array.isArray(command.payload.carry_forward)||command.payload.carry_forward.some(item=>!permitted.some(row=>equal(row,item))))denied();
    }
    const {issuer}=current.binding, configuration=await bytes(issuer.configuration,{limit:65536});
    if(sha(configuration)!==issuer.configurationSha256)denied();
    const available=profileOperations(configuration,current.binding,selection.scope);
    if(purpose==='recover'?!available.canRecover:!available.operations.includes(command.operation))denied();
    return {selection,command,subject,activationId,commandDigest,purpose,configurationDigest:current.configurationDigest};
  }

  async function call(command,approval,mode){
    const {selection,purpose}=approval;
    if(!equal(command,approval.command)||purpose!==(mode==='issue'?'apply':'recover'))denied();
    const current=await selected(selection);
    if(!current||current.configurationDigest!==approval.configurationDigest||!equal(await authorize(approval),approval))denied();
    const {binding}=current,{issuer}=binding,sdk=await resolveSdk(selection.scope);
    if(!sdk)denied();
    await safeDirectory(path.dirname(issuer.configuration));
    const files=await Promise.all([issuer.executable,issuer.configuration,bridge].map(file=>metadataWitness(file)));
    const pins=await Promise.all([bytes(issuer.executable,{privateFile:false}),bytes(issuer.configuration,{limit:65536}),bytes(bridge,{privateFile:false})]);
    if(![issuer.executableSha256,issuer.configurationSha256,binding.bridgeSha256].every((expected,index)=>expected===sha(pins[index])))denied();
    const available=profileOperations(pins[1],binding,selection.scope);
    if(mode==='query'?!available.canRecover:!available.operations.includes(command.operation))denied();
    const witness={files:[...files,...sdk.softwareWitness.files,...current.witness.files]};
    await checkWitness(witness);
    if(binding.expiresAt<=clock())denied();
    const request=mode==='issue'?command:{schema:'service.query.v2',request_id:randomUUID(),operation:'command.result.get',
      resource:command.resource,expected_store:command.expected_store,payload:{command}};
    const proof=await executeOwned(issuer.executable,[mode,'--config',issuer.configuration,'--config-sha256',issuer.configurationSha256],{
      cwd:path.dirname(issuer.configuration),env:{},input:stableJSON(request),timeout:5000,maxBuffer:4_400_000,
    });
    await checkWitness(witness);
    const envelope=JSON.parse(proof.stdout);
    if(!closed(envelope,['schema','packet_hex','signed_context_hex'])||envelope.schema!=='service.secs-envelope.v1'
      ||![envelope.packet_hex,envelope.signed_context_hex].every(value=>typeof value==='string'&&/^(?:[a-f0-9]{2})+$/.test(value))
      ||binding.expiresAt<=clock())denied();
    try{
      const input=JSON.stringify({endpoint:binding.endpoint,mode,request,authorityBase64:Buffer.from(proof.stdout).toString('base64')});
      const response=await executeOwned(sdk.python,['-I',bridge],{cwd:directory,env:{},input,timeout:12000,maxBuffer:2_100_000});
      const value=JSON.parse(response.stdout);
      if(!closed(value,['result']))denied();
      return value.result;
    }finally{
      await checkWitness(witness);
      if((await selected(selection))?.configurationDigest!==approval.configurationDigest||binding.expiresAt<=clock())denied();
    }
  }

  return {async resolveSelection({selection,handling}){
    const current=await selected(selection);
    if(!current||current.binding.activationId!==handling.owner_observation?.activation_id)return null;
    const {issuer}=current.binding;
    const configuration=await bytes(issuer.configuration,{limit:65536});
    if(sha(configuration)!==issuer.configurationSha256)denied();
    return {selection,subject:current.binding.subject,reviewRefs:current.binding.reviewRefs,
      carryForward:approvedCarry(current.binding,selection.proposalRef),
      ...profileOperations(configuration,current.binding,selection.scope)};
  },authorize,execute:(command,approval)=>call(command,approval,'issue'),recover:(command,approval)=>call(command,approval,'query')};
}
