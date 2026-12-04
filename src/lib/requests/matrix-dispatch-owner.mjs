/** Connect the exact Service-owned pre-send intent to Hub's managed crypto. */
import {createConnection,createServer} from 'node:net';
import {timingSafeEqual} from 'node:crypto';
import {chmod,lstat} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {createCaseMatrixEncryptionProvider} from '../matrix/case-dispatch-encryption.mjs';
import {sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {bytes,safeDirectory} from './cutover-backup.mjs';

const REQUEST='zenith.hub-case-matrix-dispatch-encrypt.v1';
const RESULT='zenith.hub-case-matrix-dispatch-encryption-result.v1';
const ADMISSION='service.case-matrix-dispatch-admission.read.v1';
const ADMITTED='service.case-matrix-dispatch-admission.result.v1';
const LIMIT=262144;
const hex=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const id=value=>typeof value==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(value);
const absolute=value=>typeof value==='string'&&path.isAbsolute(value)&&path.normalize(value)===value&&!value.includes('\0');
const closed=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const deny=()=>{throw Object.assign(Error('matrix_chat_case_encryption_unreviewed'),{code:'matrix_chat_case_encryption_unreviewed',status:409});};

async function socketFacts(file){
 await safeDirectory(path.dirname(file));
 const info=await lstat(file,{bigint:true});
 if(!info.isSocket()||info.uid!==BigInt(process.getuid())||(info.mode&0o777n)!==0o600n)deny();
 return [info.dev,info.ino];
}

async function capability(port){
 if(!closed(port,['socket','capabilityFile','capabilitySha256'])||!absolute(port.socket)||Buffer.byteLength(port.socket)>100
    ||!absolute(port.capabilityFile)||port.socket===port.capabilityFile||path.dirname(port.socket)!==path.dirname(port.capabilityFile)
    ||!hex(port.capabilitySha256))deny();
 await safeDirectory(path.dirname(port.socket));
 const mode=await lstat(port.capabilityFile);
 if(!mode.isFile()||(mode.mode&0o777)!==0o600)deny();
 const raw=await bytes(port.capabilityFile,{limit:64});
 if(!hex(raw.toString('utf8'))||sha256(raw)!==port.capabilitySha256)deny();
 return raw.toString('ascii');
}

function exchange(socket,request){
 return new Promise((resolve,reject)=>{
  const connection=createConnection(socket),chunks=[];let size=0;
  const deadline=setTimeout(()=>connection.destroy(Error('matrix_case_admission_timeout')),8000);
  connection.once('close',()=>clearTimeout(deadline));
  connection.once('error',reject);
  connection.once('connect',()=>connection.end(stableJSON(request)));
  connection.on('data',chunk=>{size+=chunk.length;if(size>LIMIT)connection.destroy(Error('matrix_case_admission_bound'));else chunks.push(chunk);});
  connection.once('end',()=>{
   try{resolve(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))));}catch(error){reject(error);}
  });
 });
}

export function createCaseMatrixDispatchOwner({root,reviewSha256,matrix,clock=Date.now}){
 const directory=path.join(root,'case-readers'),file=path.join(directory,'case-matrix-dispatch-owner.json');
 let server,starting;
 const clients=new Set();

 async function review(){
  await safeDirectory(directory);
  const raw=await bytes(file,{limit:65536});
  if(!hex(reviewSha256)||sha256(raw)!==reviewSha256)deny();
  const value=JSON.parse(raw);
  if(!closed(value,['schema','reviewId','expiresAt','transactionId','intentSha256','connection','encryption','admission'])
     ||value.schema!=='zenith.hub-case-matrix-dispatch-owner.v1'||!id(value.reviewId)
     ||!Number.isSafeInteger(value.expiresAt)||clock()>=value.expiresAt||!hex(value.intentSha256)
     ||typeof value.transactionId!=='string'||!/^case-delivery-[a-f0-9]{64}$/.test(value.transactionId)
     ||!closed(value.connection,['instanceId','binding','accountKey','userId','deviceId','homeserverId','roomId'])
     ||value.encryption?.socket===value.admission?.socket||value.encryption?.capabilityFile===value.admission?.capabilityFile)deny();
  return value;
 }

 const provider=createCaseMatrixEncryptionProvider({matrix,clock,async resolveReviewedIntent({transaction_id,intent_sha256}){
  const selected=await review();
  if(transaction_id!==selected.transactionId||intent_sha256!==selected.intentSha256)deny();
  const secret=await capability(selected.admission), identity=await socketFacts(selected.admission.socket);
  const result=await exchange(selected.admission.socket,{schema:ADMISSION,review_id:selected.reviewId,capability:secret,transaction_id,intent_sha256});
  if(!equal(identity,await socketFacts(selected.admission.socket))||secret!==await capability(selected.admission)||!equal(selected,await review())
     ||!closed(result,['schema','review_id','intent','intent_sha256','mode'])||result.schema!==ADMITTED||result.review_id!==selected.reviewId
     ||result.mode!=='megolm'||result.intent_sha256!==intent_sha256||sha256(stableJSON(result.intent))!==intent_sha256
     ||result.intent.delivery_id!==transaction_id)deny();
  return {connection:selected.connection,selection:{account:result.intent.account,route:result.intent.owner_scope.route,transaction_id,intent_sha256,
   content:JSON.parse(result.intent.message_bytes)}};
 }});

 async function encrypt(raw,initial,socket){
  try{
   const value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw)),selected=await review();
   const secret=await capability(selected.encryption);
   if(!equal(initial,selected)||!closed(value,['schema','review_id','capability','selection'])||value.schema!==REQUEST
      ||value.review_id!==selected.reviewId||!hex(value.capability)
      ||!timingSafeEqual(Buffer.from(value.capability,'hex'),Buffer.from(secret,'hex')))deny();
   if(socket.destroyed)return;
   const result=await provider.encrypt(value.selection);
   if(!equal(selected,await review())||secret!==await capability(selected.encryption))deny();
   socket.end(JSON.stringify({schema:RESULT,result}));
  }catch{
   if(!socket.destroyed)socket.end(JSON.stringify({schema:RESULT,error:'forbidden'}));
  }
 }

 async function open(){
  const selected=await review();
  await capability(selected.encryption);
  const endpoint=selected.encryption.socket;
  try{await lstat(endpoint);deny();}catch(error){if(error?.code!=='ENOENT')throw error;}
  const listener=createServer({allowHalfOpen:true},socket=>{
   clients.add(socket);let size=0;const chunks=[];
   const deadline=setTimeout(()=>socket.destroy(),60000);deadline.unref();
   socket.on('error',()=>{});
   socket.once('close',()=>{clearTimeout(deadline);clients.delete(socket);});
   socket.on('data',chunk=>{size+=chunk.length;if(size>LIMIT)socket.destroy();else chunks.push(chunk);});
   socket.once('end',()=>void encrypt(Buffer.concat(chunks),selected,socket));
  });
  listener.maxConnections=4;
  await new Promise((resolve,reject)=>{listener.once('error',reject);listener.listen(endpoint,8,resolve);});
  try{
   const info=await lstat(endpoint);
   if(!info.isSocket()||info.uid!==process.getuid())deny();
   await chmod(endpoint,0o600);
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
