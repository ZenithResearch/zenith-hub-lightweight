/** Bind browser-admitted Cases to explicitly provisioned local Runtime read authority. */
import path from 'node:path';
import {createHash} from 'node:crypto';
import {lstat} from 'node:fs/promises';
import {executeOwned} from '../owned-process.mjs';
import {checkWitness,metadataWitness} from '../objects/file-witness.mjs';
import {bytes,safeDirectory} from '../requests/cutover-backup.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {createRuntimeObservationSdkPort,runtimeObservationBridge,RuntimeObservationError} from './runtime-observation-reader.mjs';
import {caseViewScope} from './view-cache.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const absolute=value=>typeof value==='string'&&path.isAbsolute(value)&&path.normalize(value)===value&&!value.includes('\0');
const closed=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const deny=()=>{throw new RuntimeObservationError('forbidden');};

function bindingKey(binding){
 const keys=['scope','runtimeStore','endpoint','issuer','bridgeSha256'];
 if(!closed(binding,keys)||!closed(binding.runtimeStore,['store_id','dataset_epoch','activation_id'])||!Object.values(binding.runtimeStore).every(uuid))deny();
 const {issuer,endpoint}=binding;
 if(!digest(binding.bridgeSha256))deny();
 if(!closed(issuer,['executable','executableSha256','configuration','configurationSha256'])||!absolute(issuer.executable)||!absolute(issuer.configuration)||!digest(issuer.executableSha256)||!digest(issuer.configurationSha256))deny();
 const origin=new URL(endpoint);
 if(endpoint!==origin.origin||origin.protocol!=='http:'||origin.hostname!=='127.0.0.1'||!origin.port)deny();
 return caseViewScope(binding.scope);
}

async function issuerWitness(issuer){
 const {executable,executableSha256,configuration,configurationSha256}=issuer;
 await safeDirectory(path.dirname(configuration));
 const files=await Promise.all([executable,configuration].map(file=>metadataWitness(file)));
 const [binary,config,mode]=await Promise.all([bytes(executable,{privateFile:false}),bytes(configuration,{limit:65536}),lstat(executable)]);
 if(sha(binary)!==executableSha256||sha(config)!==configurationSha256||!(mode.mode&0o100))deny();
 const witness={files};
 await checkWitness(witness);
 return witness;
}

export function createRuntimeObservationAccess({root,env=process.env,resolveSdk}={}){
 const directory=path.join(root,'case-readers');
 const config=path.join(directory,'runtime-observation-bindings.json');
 let active;

 async function selection(){
  try{
   await safeDirectory(directory);
   const witness={files:[await metadataWitness(directory,{directory:true}),await metadataWitness(config)]};
   const raw=await bytes(config,{limit:65536});
   await checkWitness(witness);
   const value=JSON.parse(raw);
   if(!closed(value,['schema','bindings'])||value.schema!=='zenith.hub-runtime-observation-bindings.v1'||!Array.isArray(value.bindings)||value.bindings.length>32)deny();
   const bindings=new Map(value.bindings.map(binding=>[bindingKey(binding),binding]));
   if(bindings.size!==value.bindings.length)deny();
   return {digest:sha(raw),witness,bindings};
  }catch(error){if(error?.code==='ENOENT')return null;deny();}
 }

 async function prepare(binding){
  const {issuer,scope,endpoint}=binding;
  const sdk=await resolveSdk(scope);
  if(!sdk)throw new RuntimeObservationError('unsupported');
  const witness=await issuerWitness(issuer);
  const bridge=await metadataWitness(runtimeObservationBridge);
  if(sha(await bytes(runtimeObservationBridge,{privateFile:false}))!==binding.bridgeSha256)deny();
  const softwareWitness={...sdk.softwareWitness,files:[...sdk.softwareWitness.files,bridge]};
  const sdkQuery=createRuntimeObservationSdkPort({
   python:sdk.python,endpoint,softwareWitness,env,
   async evidenceFor(query){
    try{
     await checkWitness(witness);
     const {stdout}=await executeOwned(issuer.executable,['query','--config',issuer.configuration,'--config-sha256',issuer.configurationSha256],{
      cwd:path.dirname(issuer.configuration),env:{},input:stableJSON(query),timeout:5000,maxBuffer:4_400_000,
     });
     await checkWitness(witness);
     const proof=JSON.parse(stdout);
     if(!closed(proof,['schema','packet_hex','signed_context_hex'])||proof.schema!=='runtime.secs-envelope.v1'||![proof.packet_hex,proof.signed_context_hex].every(value=>typeof value==='string'&&/^(?:[a-f0-9]{2})+$/.test(value)))deny();
     // The native Runtime receiver validates this proof against the exact owner query.
     return Buffer.from(stdout,'utf8');
    }catch{deny();}
   },
  });
  return async envelope=>{
   try{return await sdkQuery(envelope);}
   finally{try{await checkWitness(witness);}catch{deny();}}
  };
 }

 return async function resolveRuntimeAccess(request){
  const current=await selection();
  if(!current){active=undefined;return null;}
  const key=caseViewScope(request.scope);
  const binding=current.bindings.get(key);
  if(!binding)return null;
  if(active?.digest!==current.digest)active={digest:current.digest,ports:new Map()};
  const ports=active.ports;
  if(!ports.has(key))ports.set(key,prepare(binding).catch(error=>{ports.delete(key);throw error;}));
  const query=await ports.get(key);
  return {store:binding.runtimeStore,async ownerQuery(envelope){
   try{await checkWitness(current.witness);}catch{deny();}
   try{return await query(envelope);}
   finally{try{await checkWitness(current.witness);}catch{deny();}}
  }};
 };
}
