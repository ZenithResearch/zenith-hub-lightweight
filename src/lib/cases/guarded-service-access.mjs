/** Compose the selected Case owner's guarded command and original-result SDK ports. */
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual as equal} from 'node:util';
import {executeOwned} from '../owned-process.mjs';
import {checkWitness,metadataWitness} from '../objects/file-witness.mjs';
import {bytes,safeDirectory} from '../requests/cutover-backup.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {caseViewScope} from './view-cache.mjs';

const bridge=fileURLToPath(new URL('../../../profiles/cases/guarded_service.py',import.meta.url));
const release='case.plan.approve-and-release';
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

function validate(binding){
  if(!closed(binding,['scope','caseId','activationId','subject','expiresAt','endpoint','issuer','reviewRefs','bridgeSha256'])
    ||!id(binding.caseId)||!id(binding.subject)||!uuid(binding.activationId)||!Number.isSafeInteger(binding.expiresAt)
    ||!digest(binding.bridgeSha256)||!Array.isArray(binding.reviewRefs)||binding.reviewRefs.length>16)denied();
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
    if(!current||current.binding.activationId!==activationId||current.binding.subject!==subject
      ||!['review','apply','recover'].includes(purpose)||command?.schema!=='service.command.v2'||command.operation!==release
      ||!equal(command.resource,{kind:'Case',id:selection.caseId})||!equal(command.payload?.proposal_ref,selection.proposalRef)
      ||!equal(command.expected_store,{store_id:selection.scope.storeId,dataset_epoch:selection.scope.datasetEpoch})
      ||!equal(command.payload.review_refs,current.binding.reviewRefs)||commandDigest!==originalDigest(command))denied();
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
    const issuerConfig=JSON.parse(pins[1]);
    const profile=issuerConfig.service_v2;
    const resource='cases/'+selection.caseId;
    const operation=mode==='issue'?'service.'+release+'.v2':'service.command.result.get.v2';
    if(issuerConfig.schema!=='castalia.wallet-service-command.service-v2.v1'||issuerConfig.application!=='service'
      ||issuerConfig.store_binding?.application!=='service'||issuerConfig.store_binding?.subject_id!==binding.subject
      ||!equal(profile?.expected_store,{...command.expected_store,activation_id:binding.activationId})
      ||!Array.isArray(profile.grants)||!profile.grants.some(grant=>equal(grant,{operation,resource})))denied();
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
    return {selection,subject:current.binding.subject,reviewRefs:current.binding.reviewRefs};
  },authorize,execute:(command,approval)=>call(command,approval,'issue'),recover:(command,approval)=>call(command,approval,'query')};
}
