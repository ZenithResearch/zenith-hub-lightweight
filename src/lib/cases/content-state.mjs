import {caseViewScope} from './view-cache.mjs';

/** Bounded, in-memory assembly of the owner-admitted typed-content projection.
 * This projection is not the original CasePlan document bytes: its JSON text
 * cannot be hashed against reference.sha256. The server validates those bytes.
 */
export const CASE_CONTENT_MAX_CHARACTERS=16*1024**2;
export const CASE_CONTENT_MAX_CHUNKS=1024;
const REF_FIELDS=['schema','store_id','dataset_epoch','object_id','object_revision','sha256','byte_length','object_type','canonical_id','canonical_version','schema_id','schema_sha256','context_id','context_sha256','definition_set_digest','profile_id','profile_sha256'];
const HASH_FIELDS=['sha256','schema_sha256','context_sha256','definition_set_digest','profile_sha256'];
const NUMBER_FIELDS=['object_revision','byte_length','canonical_version'];
const object=v=>Boolean(v)&&typeof v==='object'&&!Array.isArray(v);
const text=(v,max=4096)=>typeof v==='string'&&v.length>0&&v.length<=max&&v.isWellFormed()&&!/[\u0000-\u001f\u007f]/u.test(v);
const whole=v=>Number.isSafeInteger(v)&&v>=0;
const error=code=>Object.assign(Error(code),{code});
const canonicalRef=ref=>JSON.stringify(Object.keys(ref).sort().map(key=>[key,ref[key]]));
function validRef(ref,binding){
 return object(ref)&&Object.keys(ref).length===REF_FIELDS.length&&REF_FIELDS.every(key=>Object.hasOwn(ref,key))
  &&REF_FIELDS.filter(key=>!NUMBER_FIELDS.includes(key)).every(key=>text(ref[key]))
  &&NUMBER_FIELDS.every(key=>Number.isSafeInteger(ref[key])&&ref[key]>0)
  &&HASH_FIELDS.every(key=>/^[a-f0-9]{64}$/.test(ref[key]))&&ref.schema==='service.object-ref.v1'
  &&ref.object_type==='https://zenith-research.ca/ontology/terms/CasePlan'&&ref.store_id===binding.scope.storeId&&ref.canonical_id===binding.casePlanId;
}
export function casePlanContentBindingKey(binding){
 if(!object(binding)||!text(binding.caseId,2048)||!text(binding.casePlanId,2048))throw error('case_content_invalid_binding');
 const scopeKey=caseViewScope(binding.scope);
 if(!validRef(binding.reference,binding))throw error('case_content_invalid_binding');
 // Current admission scope and an owner-admitted historical reference epoch are distinct.
 return JSON.stringify([scopeKey,binding.caseId,binding.casePlanId,canonicalRef(binding.reference)]);
}
/** Select only the exact readable plan already admitted by the graph host. */
export function admitCasePlanContentBinding(graph,expectedScope,caseId,casePlanId){
 try{
  const model=graph?.model,retained=graph?.retained,observation=model?.handling;
  if(graph?.schema!=='zenith.hub-case-graph.v1'||!expectedScope||caseViewScope(model?.scope)!==caseViewScope(expectedScope)||model.caseId!==caseId||model.casePlanId!==casePlanId
   ||!['available','limited','text-only'].includes(observation?.state)||retained?.contentReader!=='retained-typed-content'||retained.summaryOnly!==true)return null;
  const binding={scope:expectedScope,caseId,casePlanId,reference:retained.planRef};casePlanContentBindingKey(binding);
  const ref=binding.reference,visible=observation.reference,pins=[{id:ref.context_id,sha256:ref.context_sha256},{id:ref.profile_id,sha256:ref.profile_sha256}];
  const definitions=pins.filter((pin,index)=>pins.findIndex(p=>p.id===pin.id)===index);
  if(!visible||visible.storeId!==ref.store_id||visible.datasetEpoch!==ref.dataset_epoch||visible.objectId!==ref.object_id||visible.objectRevision!==ref.object_revision||visible.sha256!==ref.sha256
   ||visible.schema?.id!==ref.schema_id||visible.schema?.sha256!==ref.schema_sha256||visible.definitionSetDigest!==undefined&&visible.definitionSetDigest!==ref.definition_set_digest
   ||!Array.isArray(visible.definitions)||visible.definitions.length!==definitions.length||!definitions.every(pin=>visible.definitions.some(p=>p.id===pin.id&&p.sha256===pin.sha256)))return null;
  return structuredClone(binding);
 }catch{return null;}
}
function finiteJson(value){
 const pending=[value];
 while(pending.length){const item=pending.pop();if(typeof item==='number'&&!Number.isFinite(item))return false;if(item&&typeof item==='object')for(const child of Object.values(item))pending.push(child);}
 return true;
}
const messages={invalid:'Plan content could not be validated. Read it again to retry.',unavailable:'Plan content could not be read. Read it again to retry.',forbidden:'Plan content access is no longer available.'};
export function createCasePlanContentAccumulator(rawBinding,{maxCharacters=CASE_CONTENT_MAX_CHARACTERS,maxChunks=CASE_CONTENT_MAX_CHUNKS}={}){
 const binding=structuredClone(rawBinding),key=casePlanContentBindingKey(binding),refKey=canonicalRef(binding.reference),scopeKey=caseViewScope(binding.scope);
 if(!Number.isSafeInteger(maxCharacters)||maxCharacters<1||maxCharacters>CASE_CONTENT_MAX_CHARACTERS||!Number.isSafeInteger(maxChunks)||maxChunks<1||maxChunks>CASE_CONTENT_MAX_CHUNKS)throw error('case_content_invalid_limits');
 let state='idle',chunks=[],characters=0,bytes=0,total=null,count=0,nextCursor=null,pending=null,sequence=0,content,message;
 const cursors=new Set(),encoder=new TextEncoder();
 function discard(){chunks=[];characters=0;bytes=0;total=null;count=0;nextCursor=null;pending=null;content=undefined;message=undefined;cursors.clear();}
 function reset(){discard();state='idle';sequence++;}
 function fail(code){discard();state='invalid';message=code==='case_content_limit_exceeded'?'Plan content exceeds this view’s read limit.':messages.invalid;throw error(code);}
 function snapshot(){
  const base={scope:structuredClone(binding.scope),caseId:binding.caseId,casePlanId:binding.casePlanId,state};
  if(message)base.message=message;
  if(state==='available')return {...base,content};
  if(state==='loading'||state==='limited')return {...base,progress:{receivedBytes:bytes,receivedChunks:count},...(state==='limited'?{nextCursor}:{}),...(total!==null?{message:`${characters} of ${total} characters read.`}:{})};
  return base;
 }
 function begin(cursor=null){
  if(pending||state==='available'||state==='forbidden')return null;
  if(cursor===null){if(state==='limited')return null;discard();}
  else if(state!=='limited'||cursor!==nextCursor)return null;
  pending=Object.freeze({sequence:++sequence,cursor});state='loading';message=undefined;
  return pending;
 }
 function accept(ticket,page){
  if(!ticket||ticket!==pending)return false;
  if(!object(page)||page.schema!=='zenith.hub-case-content.v1'||page.representation!=='retained-typed-content-json'||!object(page.coverage)
   ||typeof page.text!=='string'||!page.text.length||!page.text.isWellFormed())fail('case_content_invalid_result');
  let observedScope;try{observedScope=caseViewScope(page.scope);}catch{fail('case_content_scope_changed');}
  if(observedScope!==scopeKey||page.caseId!==binding.caseId||page.casePlanId!==binding.casePlanId||!validRef(page.reference,binding)||canonicalRef(page.reference)!==refKey)fail('case_content_scope_changed');
  const coverage=page.coverage,end=characters+page.text.length;
  if(!whole(coverage.totalCharacters)||coverage.totalCharacters<1||coverage.totalCharacters>maxCharacters||count>=maxChunks||end>maxCharacters)fail('case_content_limit_exceeded');
  if(!whole(coverage.offset)||coverage.offset!==characters||total!==null&&total!==coverage.totalCharacters||end>coverage.totalCharacters
   ||typeof coverage.complete!=='boolean'||coverage.complete!==(characters===0&&end===coverage.totalCharacters))fail('case_content_invalid_result');
  const terminal=end===coverage.totalCharacters;
  if(terminal?coverage.nextCursor!==null:!text(coverage.nextCursor,2048)||!/^[A-Za-z0-9_-]+$/.test(coverage.nextCursor)||coverage.nextCursor===ticket.cursor||cursors.has(coverage.nextCursor))fail('case_content_invalid_result');
  if(!terminal&&count+1>=maxChunks)fail('case_content_limit_exceeded');
  chunks.push(page.text);characters=end;bytes+=encoder.encode(page.text).byteLength;count++;total=coverage.totalCharacters;nextCursor=coverage.nextCursor;pending=null;
  if(!terminal){cursors.add(nextCursor);state='limited';return true;}
  const completeText=chunks.join('');chunks=[];cursors.clear();
  try{content=JSON.parse(completeText);if(!finiteJson(content))throw Error();}catch{fail('case_content_invalid_json');}
  state='available';message=undefined;nextCursor=null;
  return true;
 }
 function reject(ticket,failure='unavailable'){
  if(!ticket||ticket!==pending)return false;
  if(!['invalid','unavailable','forbidden'].includes(failure))throw error('case_content_invalid_failure');
  discard();state=failure;message=messages[failure];return true;
 }
 return {key,snapshot,begin,accept,reject,reset};
}
