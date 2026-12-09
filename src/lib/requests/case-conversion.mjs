/** Reviewed Service lifecycle intents. No SOP, plan, execution or Matrix effect. */
import {randomUUID} from 'node:crypto';
import {reject,sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {identity} from '../application/compiler.mjs';
import {inspectUnit} from '../objects/rdf-unit.mjs';
const Z='https://zenith-research.ca/ontology/terms/',RDF='http://www.w3.org/1999/02/22-rdf-syntax-ns#',LABEL='http://www.w3.org/2000/01/rdf-schema#label',SOURCE='http://purl.org/dc/terms/source';
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const require=(v)=>{if(!v)reject('intake_case_contract',422);};
const text=v=>typeof v==='string'&&v.trim().length>0&&Array.from(v).length<=4096&&v.isWellFormed()&&!v.includes('\0');
export const caseOperationKey=id=>'requests:case-operation:'+id;
export const receiverBinding=r=>sha256(stableJSON({id:r.id,admission:r.admission,activationId:r.activationId,binding:r.binding,software:r.software}));
export function caseCommands(op){
 let version=op.initial.version;
 const steps=[];
 if(op.initial.state==='intake')steps.push(['request.qualify',{qualification:op.qualification}]);
 if(['intake','qualified'].includes(op.initial.state))steps.push(['request.accept',{acceptance:op.acceptance}]);
 steps.push(['request.convert',{case_id:op.caseId,obligation:op.obligation}]);
 return steps.map(([operation,payload],i)=>({schema:'service.command.v1',operation,request_id:'hub-case-'+op.id+'-'+i,resource:{kind:'ServiceRequest',id:op.recordId},expected_version:version++,payload}));
}
export function newCaseOperation({record,receiver,inboxId,status,qualification,acceptance,obligation,now}){
 if(status.case_id||!['intake','qualified','accepted'].includes(status.request_state))reject('intake_case_not_convertible',409);
 if(![qualification,acceptance,obligation].every(text))reject('intake_case_evidence_required',400);
 const id=randomUUID(),op={schema:'zenith.hub-case-conversion.v1',id,recordId:record.id,inboxId,requestRef:record.objectVersion,receiverBinding:receiverBinding(receiver),initial:{state:status.request_state,version:status.request_version},caseId:'case-'+id,qualification,acceptance,obligation,createdAt:new Date(now).toISOString(),state:'prepared',receipts:[]};
 op.commands=caseCommands(op);return op;
}
export function validateCaseOperation(op,record){
 require(op&&op.schema==='zenith.hub-case-conversion.v1'&&/^[a-f0-9-]{36}$/.test(op.id)&&op.caseId==='case-'+op.id);
 require(Object.keys(op).every(k=>['schema','id','recordId','inboxId','requestRef','receiverBinding','initial','caseId','qualification','acceptance','obligation','createdAt','state','receipts','commands','objectVersion','error'].includes(k)));
 require(record?.state==='received'&&record.id===op.recordId&&same(record.objectVersion,op.requestRef));
 require(!Object.hasOwn(op,'error')||typeof op.error==='string'&&op.error.length<=120);
 require(Object.keys(op.initial||{}).sort().join(',')==='state,version');
 require(typeof op.inboxId==='string'&&/^[a-f0-9]{64}$/.test(op.receiverBinding)&&['intake','qualified','accepted'].includes(op.initial?.state)&&Number.isSafeInteger(op.initial.version)&&op.initial.version>0&&op.initial.version<=Number.MAX_SAFE_INTEGER-3);
 require([op.qualification,op.acceptance,op.obligation].every(text)&&Number.isFinite(Date.parse(op.createdAt)));
 require(same(op.commands,caseCommands(op))&&['prepared','applying','unknown','complete'].includes(op.state)&&Array.isArray(op.receipts)&&op.receipts.length<=op.commands.length);
 for(const [i,result]of op.receipts.entries()){
  const command=op.commands[i],r=result?.service_request,conversion=command.operation==='request.convert';
  require(result?.schema==='service.result.v1'&&result.request_id===command.request_id&&result.operation===command.operation&&result.authority?.subject==='hub-case-'+record.id.split('-')[1]&&result.authority.mode==='verified_call');
  require(r?.id===op.recordId&&r.version===command.expected_version+1&&r.state===(command.operation==='request.qualify'?'qualified':'accepted')&&r.summary===record.receipt.service_request.summary&&r.details===record.receipt.service_request.details&&r.case_id===(conversion?op.caseId:null));
  if(command.operation==='request.qualify')require(r.qualification===op.qualification);
  if(command.operation==='request.accept')require(r.acceptance===op.acceptance);
  if(conversion){const c=result.case;require(c?.id===op.caseId&&c.service_request_id===op.recordId&&c.obligation===op.obligation&&c.state==='open'&&c.version===1&&c.plan_scope===null&&c.closure_resolution===null);}else require(result.case===null);
 }
 require(op.state!=='prepared'||!op.receipts.length);
 require(op.state!=='complete'||op.receipts.length===op.commands.length&&op.objectVersion?.objectRevision===1);
 require(op.state==='complete'||!op.objectVersion);
 return op;
}
export function validateCaseDocuments(state,validation){
 const selected=state.documents.filter(d=>d.key.startsWith('requests:case-operation:'));if(!selected.length)return;
 const records=new Map(state.documents.filter(d=>d.key.startsWith('requests:record:')).map(d=>[d.value.id,d.value]));
 const ops=selected,histories=new Map(),owners=new Map();
 for(const commit of state.commits||[])for(const d of commit.result?.manifest?.documents||[]){
  if(!d.key.startsWith('requests:case-operation:'))continue;
  const op=validateCaseOperation(d.value,records.get(d.value.recordId)),before=histories.get(d.key);
  if(before){
   const immutable=['schema','id','recordId','inboxId','requestRef','receiverBinding','initial','caseId','qualification','acceptance','obligation','createdAt','commands'];
   require(immutable.every(k=>same(before[k],op[k]))&&before.receipts.every((r,i)=>same(r,op.receipts[i])));
   require(before.state!=='complete'||same(before,op));
   require(before.state==='prepared'||op.state!=='prepared');
  }
  histories.set(d.key,op);
 }
 for(const d of ops){
  const op=validateCaseOperation(d.value,records.get(d.value.recordId));require(d.kind==='application'&&d.key===caseOperationKey(op.id));
  if(histories.has(d.key))require(same(histories.get(d.key),op));
  const claim=state.documents.find(d=>d.key.startsWith('requests:source:')&&d.value.recordId===op.recordId)?.value;
  require(claim?.inboxRef.objectId===op.inboxId);
  if(op.state!=='prepared'){require(!owners.has(op.recordId));owners.set(op.recordId,op.id);}
  if(op.state==='complete'){
   const ref=op.objectVersion,entry=validation.entries.get(ref.objectId+'|'+ref.objectRevision),record=records.get(op.recordId);
   require(ref.objectId===caseObjectId(op,claim)&&entry?.object.types.length===1&&entry.object.types[0]===Z+'Case'&&entry.node['@id']===ref.objectId);
   const expected=caseDocument(op,record,ref.objectId);
   require(same(entry.node,expected)&&entry.members.length===1&&entry.members[0]===ref.objectId);
  }
 }
}
const caseObjectId=(op,claim)=>claim.admission.storeId+':cases:'+op.caseId;
function caseDocument(op,record,id){return {'@id':id,'@type':[Z+'Case'],[LABEL]:[{'@value':op.obligation}],[SOURCE]:[{'@id':record.objectVersion.objectId}],[RDF+'value']:[{'@value':stableJSON({schema:'zenith.hub-service-case-receipt.v1',requestRef:op.requestRef,receipt:op.receipts.at(-1)})}]};}
export async function publishCase(compiler,op,record,claim){
 const id=caseObjectId(op,claim),atomicUnit={id:identity('case-receipt-unit',id),revision:1},document=[caseDocument(op,record,id)],info=await inspectUnit(document,compiler.repository.registry);
 compiler.batch.unitWrites.push({...atomicUnit,expectedRevision:0,members:info.members,document});
 compiler.batch.objectWrites.push({id,expectedRevision:0,objectRevision:1,atomicUnit,types:[Z+'Case'],admission:'observation',definitionSetId:compiler.repository.definitionSetId,bindings:{schema:compiler.repository.definitions.schema.$defs.ProfileBindingsFile.properties.schema.const,objectId:id,objectRevision:1,atomicUnit,bindings:[]}});
 return {...op,state:'complete',objectVersion:{objectId:id,objectRevision:1}};
}
