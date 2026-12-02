/** Explicit operator review over the existing Service lifecycle owner. */
import {randomUUID} from 'node:crypto';
import {closed,reject} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {caseOperationKey,newCaseOperation,receiverBinding,validateCaseOperation,publishCase} from './case-conversion.mjs';
import {receiverKey,roomKey} from './operations.mjs';
const val=(read,key)=>read.state.documents.find(d=>d.key===key)?.value;
const ops=read=>read.state.documents.filter(d=>d.key.startsWith('requests:case-operation:')).map(d=>d.value);
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const check=(value,code)=>{if(!value)reject(code,409);};
function context(read,id){
 const record=val(read,'requests:record:'+id),claim=read.state.documents.find(d=>d.key.startsWith('requests:source:')&&d.value.recordId===id)?.value,receiver=claim&&val(read,receiverKey(claim.inboxRef.objectId));
 check(record?.state==='received'&&record.objectVersion&&claim?.state==='received'&&receiver?.policyVersion===2,'intake_request_not_found');
 return {record,claim,receiver,room:val(read,roomKey(claim.inboxRef.objectId))};
}
export function casePublicRow(read,record){
 const op=ops(read).find(op=>op.recordId===record.id&&op.state!=='prepared');
 return op?{...record,caseAction:{id:op.id,state:op.state,caseId:op.caseId,obligation:op.obligation,completedSteps:op.receipts.length,totalSteps:op.commands.length,...(op.objectVersion?{objectVersion:op.objectVersion}:{})}}:record;
}
export function createCaseActions({repository,service,clock,saveReview,leaseCheck}){
 return {
  async review(body,retry=false){
   closed(body,retry?['schema','operation','id']:['schema','operation','id','qualification','acceptance','obligation']);
   const repo=await repository(),read=await repo.read(),{record,claim,receiver,room}=context(read,body.id);
   const prior=ops(read).find(op=>op.recordId===record.id&&op.state!=='prepared');
   check(!prior||retry&&['unknown','applying'].includes(prior.state),'intake_case_recovery_required');
   let op;
   if(prior){op=prior;check(op.receiverBinding===receiverBinding(receiver),'intake_case_binding_changed');}
   else{
    check(!retry,'intake_case_recovery_missing');
    const response=await service.call(receiver,{schema:'service.query.v1',operation:'request.execution',request_id:'case-query-'+randomUUID(),resource:{kind:'ServiceRequest',id:record.id},payload:{}}),status=response.result?.data;
    check(response.result?.schema==='service.query-result.v1'&&status?.request_id===record.id,'intake_invalid_service_query');
    op=newCaseOperation({record,receiver,inboxId:claim.inboxRef.objectId,status,qualification:body.qualification,acceptance:body.acceptance,obligation:body.obligation,now:clock()});
    validateCaseOperation(op,record);
    await repo.update((read,c)=>{leaseCheck();const current=context(read,record.id);check(same(current.record.objectVersion,op.requestRef)&&receiverBinding(current.receiver)===op.receiverBinding,'intake_case_binding_changed');check(!ops(read).some(o=>o.recordId===record.id&&o.state!=='prepared'),'intake_case_recovery_required');c.document(caseOperationKey(op.id),'application',op);});
   }
   return saveReview({id:randomUUID(),kind:'case',title:retry?'Review original Case conversion':'Review Case creation',operationId:op.id,recordId:record.id,roomName:room.roomName,endpoint:room.endpoint,userId:receiver.userId,deviceId:receiver.deviceId,inboxId:op.inboxId,expiresAt:clock()+300000,permissions:['Request '+record.id+' · '+record.command.payload.summary,...op.commands.map(command=>command.operation==='request.qualify'?'Qualify this Request: '+op.qualification:command.operation==='request.accept'?'Accept this Request: '+op.acceptance:'Create open Case '+op.caseId+': '+op.obligation)],excluded:['Other Requests or Cases','SOPs, plans, Runtime or Frank execution','Case closure, replies or Matrix writes','Any ongoing lifecycle permission'],authority:'Explicit local operator decision; separate from the receipt-only inbox permission.',applyLabel:retry?'Continue original conversion':'Accept and create Case'});
  },
  async apply(plan){
   const repo=await repository();let read=await repo.read(),op=val(read,caseOperationKey(plan.operationId));
   check(op&&op.recordId===plan.recordId,'intake_case_review_changed');
   if(op.state==='complete')return;
   check(plan.expiresAt>clock(),'intake_case_review_expired');
   let ctx=context(read,op.recordId);
   check(receiverBinding(ctx.receiver)===op.receiverBinding,'intake_case_binding_changed');
   await repo.update((read,c)=>{
    leaseCheck();check(val(read,'requests:inbox-review')?.id===plan.id,'intake_case_review_changed');
    check(!ops(read).some(other=>other.id!==op.id&&other.recordId===op.recordId&&other.state!=='prepared'),'intake_case_recovery_required');
    const current=val(read,caseOperationKey(op.id));check(current&&same(current.commands,op.commands)&&receiverBinding(context(read,op.recordId).receiver)===op.receiverBinding,'intake_case_binding_changed');
    c.document(caseOperationKey(op.id),'application',{...current,state:'applying'});
   });
   try{
    leaseCheck();await service.grantCase(ctx.receiver,op,plan.expiresAt);
    // Replay original bytes and IDs, even after an acknowledgement was lost.
    // Service idempotency returns the original receipt before today's version check.
    const receipts=[];
    for(const command of op.commands){
     leaseCheck();read=await repo.read();ctx=context(read,op.recordId);check(receiverBinding(ctx.receiver)===op.receiverBinding,'intake_case_binding_changed');
     const response=await service.caseCall(ctx.receiver,op,command);receipts.push(response.result);
     const next={...op,state:'applying',receipts:[...receipts]};validateCaseOperation(next,ctx.record);
     await repo.update((read,c)=>{leaseCheck();const current=val(read,caseOperationKey(op.id));check(current?.state==='applying','intake_case_review_changed');check(current.receipts.every((r,i)=>same(r,next.receipts[i]))||next.receipts.length<current.receipts.length&&next.receipts.every((r,i)=>same(r,current.receipts[i])),'intake_case_contract');if(next.receipts.length>=current.receipts.length)c.document(caseOperationKey(op.id),'application',next);});
    }
    await repo.update(async(read,c)=>{leaseCheck();const current=val(read,caseOperationKey(op.id)),ctx=context(read,op.recordId);check(current?.state==='applying'&&receiverBinding(ctx.receiver)===op.receiverBinding,'intake_case_binding_changed');const complete=await publishCase(c,current,ctx.record,ctx.claim);c.document(caseOperationKey(op.id),'application',complete);const observed=current.receipts.at(-1).service_request;c.document('requests:record:'+op.recordId,'application',{...ctx.record,status:{request_id:op.recordId,request_state:observed.state,request_version:observed.version,case_id:observed.case_id,checkedAt:new Date(clock()).toISOString()}});if(val(read,'requests:inbox-review')?.id===plan.id)c.document('requests:inbox-review','application',{retired:true});});
   }catch(error){
    await repo.update((read,c)=>{leaseCheck();const current=val(read,caseOperationKey(op.id));if(current&&current.state!=='complete')c.document(caseOperationKey(op.id),'application',{...current,state:'unknown',error:typeof error.code==='string'?error.code.slice(0,120):'intake_case_outcome_unknown'});});
    throw error;
   }finally{await service.revokeCase(op.id).catch(()=>{});}
  }
 };
}
