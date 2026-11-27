/** Persist the SDK's exact to-device transaction before HTTP; never log bodies. */
import path from 'node:path';
import {createHash} from 'node:crypto';
import {privateDirectory,readPrivate,atomic} from '../setup/state.mjs';
import {check} from '../setup/catalog.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
export function toDeviceJournal(directory,send){
 return async function deliver(request){
  check(request,typeof request.id==='string'&&request.id.length>0&&request.id.length<=512&&typeof request.eventType==='string'&&request.eventType.length<=128&&request.body?.messages,'matrix_chat_invalid_device_request');
  await privateDirectory(directory);const file=path.join(directory,hash(request.id)+'.json'),digest=hash(JSON.stringify(request));let record;
  try{record=JSON.parse(await readPrivate(file));check(record,record.digest===digest,'matrix_chat_device_transaction_changed');}catch(e){if(e.code!=='ENOENT')throw e;record={digest,request};await atomic(file,record);}
  if(record.complete)return record.result;
  const result=await send(record.request);await atomic(file,{digest,complete:true,result});return result;
 };
}
