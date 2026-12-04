/** Private, one-request Unix socket for the Service owner's original-event reader. */
import {createServer} from 'node:net';
import {timingSafeEqual} from 'node:crypto';
import {chmod,lstat} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {caseResponseType} from '../matrix/case-matrix-evidence.mjs';
import {sha256} from '../objects/registry.mjs';
import {bytes,safeDirectory} from './cutover-backup.mjs';

const schema='zenith.hub-case-matrix-evidence-server.v1';
const requestSchema='zenith.hub-case-matrix-event-read.v1';
const responseSchema='zenith.hub-case-matrix-event-result.v1';
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const text=value=>typeof value==='string'&&value.length>0&&value.length<=512&&!/[\s\x00-\x1f\x7f]/.test(value);
const absolute=value=>typeof value==='string'&&path.isAbsolute(value)&&path.normalize(value)===value&&!value.includes('\0');
const closed=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
const deny=()=>fail('case_matrix_evidence_forbidden');

export function createCaseMatrixEvidenceServer({root,reviewSha256,readAuthenticatedEvent,clock=Date.now}){
 const directory=path.join(root,'case-readers'),file=path.join(directory,'case-matrix-evidence-server.json');
 let server,starting;
 const clients=new Set();

 async function load(){
  if(!hex(reviewSha256))deny();
  await safeDirectory(directory);
  const raw=await bytes(file,{limit:65536});
  if(sha256(raw)!==reviewSha256)deny();
  const config=JSON.parse(raw);
  if(!closed(config,['schema','receiver','subject','caseRef','expiresAt','socket','capabilityFile','capabilitySha256'])
   ||config.schema!==schema||!text(config.subject)||!Number.isSafeInteger(config.expiresAt)||config.expiresAt<=clock()
   ||!absolute(config.socket)||Buffer.byteLength(config.socket)>100||!absolute(config.capabilityFile)
   ||path.dirname(config.socket)!==path.dirname(config.capabilityFile)||config.socket===config.capabilityFile||!hex(config.capabilitySha256)
   ||config.caseRef?.schema!=='service.object-ref.v1'||config.caseRef.object_type!=='https://zenith-research.ca/ontology/terms/Case'
   ||!text(config.caseRef.canonical_id)||!hex(config.caseRef.sha256)
   ||!text(config.receiver?.homeserverId)||!text(config.receiver?.roomId)||!config.receiver.roomId.startsWith('!'))deny();
  await safeDirectory(path.dirname(config.socket));
  const capabilityMode=await lstat(config.capabilityFile);
  if(!capabilityMode.isFile()||(capabilityMode.mode&0o777)!==0o600)deny();
  const capability=await bytes(config.capabilityFile,{limit:64});
  if(!hex(capability.toString('utf8'))||sha256(capability)!==config.capabilitySha256)deny();
  return {config,capability:Buffer.from(capability.toString('ascii'),'hex')};
 }

 async function read(buffer,initial,socket){
  let allowed=false;
  try{
   const request=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buffer));
   const {config,capability}=await load();
   const source=request?.source_event;
   if(!equal(initial,config)||!closed(request,['schema','capability','subject','case_ref','source_event'])
    ||request.schema!==requestSchema||!hex(request.capability)||!timingSafeEqual(Buffer.from(request.capability,'hex'),capability)
    ||request.subject!==config.subject||!equal(request.case_ref,config.caseRef)
    ||!closed(source,['homeserver_id','room_id','event_id'])||source.homeserver_id!==config.receiver.homeserverId
    ||source.room_id!==config.receiver.roomId||!text(source.event_id)||!source.event_id.startsWith('$'))deny();
   if(socket.destroyed)return;
   allowed=true;
   const observation=await readAuthenticatedEvent(config.receiver,source);
   const current=await load();
   if(!equal(current.config,config)||!timingSafeEqual(current.capability,capability))deny();
   if(observation?.homeserver_id!==source.homeserver_id||observation.room_id!==source.room_id
    ||observation.event?.event_id!==source.event_id||observation.event.room_id!==source.room_id
    ||observation.event.content?.[caseResponseType]?.case_id!==config.caseRef.canonical_id)deny();
   const output=Buffer.from(JSON.stringify({schema:responseSchema,observation}));
   if(output.length>65536)deny();
   socket.end(output);
  }catch(error){
   if(!socket.destroyed)socket.end(JSON.stringify({schema:responseSchema,
    error:!allowed||error?.code==='case_matrix_evidence_forbidden'?'forbidden':'unavailable'}));
  }
 }

 async function open(){
  const {config}=await load();
  // Never replace a pre-existing listener, even if its pathname looks right.
  try{await lstat(config.socket);deny();}catch(error){if(error?.code!=='ENOENT')throw error;}
  const listener=createServer({allowHalfOpen:true},socket=>{
   clients.add(socket);let size=0;const chunks=[];
   const deadline=setTimeout(()=>socket.destroy(),10000);deadline.unref();
   socket.on('error',()=>{});
   socket.on('close',()=>{clearTimeout(deadline);clients.delete(socket);});
   socket.on('data',chunk=>{size+=chunk.length;if(size>32768){socket.destroy();return;}chunks.push(chunk);});
   socket.once('end',()=>void read(Buffer.concat(chunks),config,socket));
  });
  listener.maxConnections=4;
  await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(config.socket,8,resolve);});
  try{
   const info=await lstat(config.socket);
   if(!info.isSocket()||info.uid!==process.getuid())deny();
   await chmod(config.socket,0o600);
   listener.unref();server=listener;
  }catch(error){await new Promise(resolve=>listener.close(resolve));throw error;}
 }

 return {async start(){
  if(server)return;
  if(!starting)starting=open().finally(()=>starting=undefined);
  return starting;
 },async close(){
  await starting?.catch(()=>{});
  if(!server)return;
  const listener=server;server=undefined;
  for(const socket of clients)socket.destroy();
  await new Promise(resolve=>listener.close(resolve));
 }};
}
