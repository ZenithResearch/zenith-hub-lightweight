/** Server-only read composition over the owner's validated, Case-scoped reader.
 * No commands, schema fetches, destination resolution or prose-to-graph inference.
 * `read` MUST be createCaseReader().read (or the equivalent owner-validated port),
 * never a raw fetch/JSON parser. The owner retains semantic/authority validation.
 */
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {caseViewScope} from './view-cache.mjs';

const ZN='https://zenith-research.ca/ontology/terms/';
const HANDLING='urn:service-management:case-handling-plan:v1';
const id=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v);
const copy=v=>structuredClone(v);
const digest=v=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const error=(code,status=502)=>Object.assign(Error(code),{code,status});
const invalid=()=>{throw error('case_read_invalid_result');};
const scopeChanged=()=>{throw error('case_read_scope_changed',409);};
const safe=(value,max)=>{
 const text=value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu,'�').toWellFormed();
 if(text.length<=max)return text;
 let end=max-1;if(/[\uD800-\uDBFF]/u.test(text[end-1]||''))end--;
 return text.slice(0,end)+'…';
};
const exactRef=(actual,expected)=>{if(!isDeepStrictEqual(actual,expected))invalid();};
function target(ref,scope,kind,canonicalId){
 // An owner-admitted immutable ref may retain a previous dataset epoch after a
 // restore. Current scope belongs to the observation; never rewrite old refs.
 if(!ref||ref.store_id!==scope.storeId||ref.object_type!==ZN+kind||ref.canonical_id!==canonicalId)invalid();
}
function options(value){
 if(!value||!id(value.caseId))throw error('invalid_case_read',400);
 caseViewScope(value.scope);
 if(value.casePlanId!==undefined&&value.casePlanId!==null&&!id(value.casePlanId))throw error('invalid_case_read',400);
 return copy(value);
}
function limit(value,fallback,max){
 if(value===undefined)return fallback;
 if(!Number.isSafeInteger(value)||value<1||value>max)throw error('invalid_case_read',400);
 return value;
}
function continuation(binding,position){return Buffer.from(JSON.stringify({schema:'hub-case-graph-cursor.v1',binding,position})).toString('base64url');}
function position(cursor,binding,keys){
 if(cursor===null||cursor===undefined)return keys.map(()=>0);
 try{
  if(typeof cursor!=='string'||cursor.length>2048||!/^[A-Za-z0-9_-]+$/.test(cursor))throw Error();
  const value=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
  if(value.schema!=='hub-case-graph-cursor.v1'||value.binding!==binding||Object.keys(value).sort().join()!=='binding,position,schema'
    ||!Array.isArray(value.position)||value.position.length!==keys.length||!value.position.every(n=>Number.isSafeInteger(n)&&n>=0))throw Error();
  return value.position;
 }catch{throw error('cursor_stale',409);}
}
/** Exact source identity remains available as `retained.planRef`; no closure is invented. */
export function caseGraphEvidenceRef(ref){
 const pins=[{id:ref.context_id,sha256:ref.context_sha256},{id:ref.profile_id,sha256:ref.profile_sha256}];
 return {storeId:ref.store_id,datasetEpoch:ref.dataset_epoch,objectId:ref.object_id,objectRevision:ref.object_revision,sha256:ref.sha256,
  schema:{id:ref.schema_id,sha256:ref.schema_sha256},definitions:pins.filter((pin,index)=>pins.findIndex(p=>p.id===pin.id)===index)};
}
function refLabel(ref){return `${ref.object_id} · revision ${ref.object_revision} · SHA-256 ${ref.sha256}`;}
function nodeSummary(node){
 const value={id:node.id,label:safe(node.label,256),kind:node.kind,instructions:safe(node.instructions,8192),
  evidenceRequirements:node.evidence_requirements.slice(0,32).map(v=>safe(v,2048))};
 const r=node.responsibility;
 if(r){
  value.responsibility={};
  if(r.entity&&r.entity.iri.length<=2048)value.responsibility.entity=copy(r.entity);
  if(r.role_id)value.responsibility.roleLabel=r.role_id;
  // These are references to the exact SOP/KB directory; never a current room lookup.
  const source=refLabel(r.source_ref);
  if(source.length<=2048)value.responsibility.sopRef=source;
  if(r.route){const route=`${r.route.transport} · ${r.route.route_id} · ${refLabel(r.route.source_ref)}`;if(route.length<=2048)value.responsibility.routeRef=route;}
 }
 if(node.kind==='review')value.review={state:'not-observed'};
 return value;
}
/** Every declared node and edge has a continuation path, including cross-page edges.
 * Endpoint nodes may repeat on edge pages. Complete means the entire graph is in
 * THIS page; a terminal bounded page can be incomplete with nextCursor=null.
 */
function graphPage(graph,{cursor,binding,nodeLimit,edgeLimit}){
 let [nodeOffset,edgeOffset]=position(cursor,binding,['node','edge']);
 if(nodeOffset>graph.nodes.length||edgeOffset>graph.edges.length)throw error('cursor_stale',409);
 const byId=new Map(graph.nodes.map(n=>[n.id,n])),nodes=new Map(),edges=[];
 while(nodeOffset<graph.nodes.length&&nodes.size<nodeLimit){const node=graph.nodes[nodeOffset++];nodes.set(node.id,node);}
 while(edgeOffset<graph.edges.length&&edges.length<edgeLimit){
  const edge=graph.edges[edgeOffset],needed=new Set([edge.from,edge.to].filter(key=>!nodes.has(key)));
  if(nodes.size+needed.size>nodeLimit)break;
  for(const key of needed){const node=byId.get(key);if(!node)invalid();nodes.set(key,node);}
  edges.push(copy(edge));edgeOffset++;
 }
 if(!nodes.size&&edgeOffset<graph.edges.length)throw error('invalid_case_read',400);
 const more=nodeOffset<graph.nodes.length||edgeOffset<graph.edges.length;
 return {nodes:[...nodes.values()].map(nodeSummary),edges,coverage:{complete:nodes.size===graph.nodes.length&&edges.length===graph.edges.length,
  totalNodes:graph.nodes.length,totalEdges:graph.edges.length,nextCursor:more?continuation(binding,[nodeOffset,edgeOffset]):null}};
}
// Shared server-side page policy; this helper conveys no read authority.
export {graphPage as boundedCaseGraphPage};
function runtimePin(runtime){return {runtimeStoreId:runtime.runtime_store.store_id,datasetEpoch:runtime.runtime_store.dataset_epoch,
 processId:runtime.pin.process_id,versionId:runtime.pin.process_version,compilationHash:runtime.pin.compilation_hash};}
function baseModel(scope,caseId,casePlanId){return {scope:copy(scope),caseId,casePlanId,
 handling:{state:'unavailable',message:'Retained handling content has not been read.'},
 execution:{state:'unavailable',message:'An exact authorized Runtime executable-graph read is not connected.'},
 mapping:{state:'unavailable',message:'The owner does not expose a validated execution map. No execution, recipient or review state is inferred.'}};}

export function createCaseHandlingGraphReader({read}={}){
 if(typeof read!=='function')throw Error('invalid_case_graph_reader');
 async function load(raw){
  const value=options(raw),{scope,caseId}=value;let observation=null;
  const scopedRead=async(operation,payload)=>{
   const envelope=await read({sourceKey:scope.sourceKey,operation,resourceId:caseId,payload});
   if(envelope?.schema!=='zenith.hub-cases-observation.v1'||envelope.operation!==operation)invalid();
   if(caseViewScope(envelope.scope)!==caseViewScope(scope))scopeChanged();
   const result=envelope.result,data=result?.data;
   if(result?.operation!==operation||result.schema!=='service.query-result.v2'||data?.case_id!==caseId)invalid();
   if(result.store.store_id!==scope.storeId||result.store.dataset_epoch!==scope.datasetEpoch)scopeChanged();
   if(data.owner_observation.store_id!==scope.storeId||data.owner_observation.dataset_epoch!==scope.datasetEpoch)scopeChanged();
   if(observation&&!isDeepStrictEqual(observation,data.owner_observation))scopeChanged();
   observation=copy(data.owner_observation);return data;
  };
  const header=await scopedRead('case.handling.inspect',{});
  if(header.case.id!==caseId||header.source_request.id!==header.case.service_request_id)invalid();
  target(header.case_ref,scope,'Case',caseId);target(header.source_request_ref,scope,'Request',header.source_request.id);
  const selectedId=header.case.current_plan_revision_id,planId=value.casePlanId===undefined?selectedId:value.casePlanId;
  if(planId===null){if(selectedId!==null)scopeChanged();if(header.selected_plan_ref!==null)invalid();return {value,header,planId,observation};}
  const plan=await scopedRead('case.plan.inspect',{plan_id:planId});
  if(plan.native_revision.id!==planId||plan.native_revision.case_id!==caseId)invalid();
  if(plan.legacy_projection_only){if(plan.plan_ref!==null)invalid();return {value,header,planId,plan,observation};}
  const ref=plan.plan_ref;target(ref,scope,'CasePlan',planId);
  if(ref.canonical_version!==plan.native_revision.revision_number)invalid();
  if(planId===selectedId){if(header.legacy_plan)invalid();exactRef(ref,header.selected_plan_ref);}
  const stored=await scopedRead('case.object.read',{ref});exactRef(stored.object_ref,ref);
  const doc=stored.document,record=doc.record;
  // Full shape, bytes, pins and reference-target semantics are validated by the
  // owner reader before this point. These are cross-read composition checks.
  if(doc.type!==ZN+'CasePlan'||doc.id!==ref.object_id||record.id!==ref.object_id||record.type!=='zn:CasePlan'
    ||record.case!==header.case_ref.object_id||record.revision.revisionNumber!==ref.canonical_version)invalid();
  if(record.content.schema!==HANDLING||record.content.value.schema!=='case-handling-plan.v1')throw error('case_graph_unsupported',409);
  const content=record.content.value;
  target(content.case_ref,scope,'Case',caseId);target(content.request_ref,scope,'Request',header.source_request.id);
  // Historical snapshots stay historical: compare stable subjects, not the
  // current canonical version or today's active process/version.
  if(content.case_ref.object_id!==record.case||content.request_ref.object_id!==header.source_request_ref.object_id)invalid();
  return {value,header,planId,plan,ref,doc,content,observation};
 }
 return {
  async read(raw){
   const value=options(raw),nodeLimit=limit(value.nodeLimit,500,500),edgeLimit=limit(value.edgeLimit,2000,2000);
   if(nodeLimit<2)throw error('invalid_case_read',400);
   const loaded=await load(value),{scope,caseId}=value,model=baseModel(scope,caseId,loaded.planId);
   const response={schema:'zenith.hub-case-graph.v1',model,ownerObservation:loaded.observation,retained:null};
   if(loaded.planId===null){
    if(value.cursor)throw error('cursor_stale',409);
    model.handling={state:'none',message:'No retained plan is selected. No nodes or ordering were inferred.'};model.mapping={state:'absent'};return response;
   }
   if(!loaded.content){
    if(value.cursor)throw error('cursor_stale',409);
    model.handling={state:'unsupported',message:'Legacy native execution pin only; a complete retained CasePlan or handling graph cannot be recovered from it.'};
    model.mapping={state:'absent',message:'Legacy native pins do not establish a complete handling plan or execution mapping.'};return response;
   }
   const {content,ref}=loaded;
   response.retained={planRef:copy(ref),caseRef:copy(content.case_ref),requestRef:copy(content.request_ref),contentSchema:HANDLING,
    hasGraph:content.handling_graph!==null,contentReader:'retained-typed-content',summaryOnly:true};
   const reference=caseGraphEvidenceRef(ref);
   model.handling={state:'text-only',reference,retainedText:safe(content.instructions,65536),
    message:'Retained instructions. Complete typed content, constraints, inputs and exact references are available from the content reader.'};
   if(content.handling_graph!==null){
    const binding=digest([caseViewScope(scope),caseId,ref,nodeLimit,edgeLimit,'handling']);
    const graph=graphPage(content.handling_graph,{cursor:value.cursor,binding,nodeLimit,edgeLimit});
    model.handling={...model.handling,state:graph.coverage.complete?'available':'limited',graph,
     message:'Declared handling graph; node labels and instructions are bounded summaries. The complete retained typed content remains separately readable.'};
   }else if(value.cursor)throw error('cursor_stale',409);
   if(content.runtime!==null)model.execution.runtimePin=runtimePin(content.runtime);
   return response;
  },
  async readContent(raw){
   const value=options(raw),maxChars=limit(value.maxChars,32768,65536),loaded=await load(value);
   if(!loaded.content)throw error('case_graph_content_unavailable',404);
   const binding=digest([caseViewScope(value.scope),value.caseId,loaded.ref,maxChars,'typed-content']),[offset]=position(value.cursor,binding,['character']);
   // This is the retained typed content projection, not a claim to reproduce the
   // original JSON-LD bytes. The exact original document Ref is returned unchanged.
   const text=JSON.stringify(loaded.content,null,2);
   if(offset>text.length||offset>0&&/[\uD800-\uDBFF]/u.test(text[offset-1]))throw error('cursor_stale',409);
   let end=Math.min(text.length,offset+maxChars);
   if(end<text.length&&/[\uD800-\uDBFF]/u.test(text[end-1]))end--;
   if(end===offset&&end<text.length)throw error('invalid_case_read',400);
   return {schema:'zenith.hub-case-content.v1',scope:copy(value.scope),caseId:value.caseId,casePlanId:loaded.planId,reference:copy(loaded.ref),
    representation:'retained-typed-content-json',text:text.slice(offset,end),coverage:{complete:offset===0&&end===text.length,totalCharacters:text.length,offset,
     nextCursor:end<text.length?continuation(binding,[end]):null}};
  },
  async readNode(raw){
   const value=options(raw),edgeLimit=limit(value.edgeLimit,100,500);
   if(!id(value.nodeId))throw error('invalid_case_read',400);
   const loaded=await load(value),graph=loaded.content?.handling_graph;
   if(!graph)throw error('case_graph_content_unavailable',404);
   const node=graph.nodes.find(n=>n.id===value.nodeId);
   if(!node)throw error('not_found',404);
   const binding=digest([caseViewScope(value.scope),value.caseId,loaded.ref,value.nodeId,edgeLimit,'node']),[offset]=position(value.cursor,binding,['edge']);
   const edges=graph.edges.filter(e=>e.from===node.id||e.to===node.id);
   if(offset>edges.length)throw error('cursor_stale',409);
   const end=Math.min(edges.length,offset+edgeLimit),requirements=new Set(node.review_requirement_ids);
   return {schema:'zenith.hub-case-node.v1',scope:copy(value.scope),caseId:value.caseId,casePlanId:loaded.planId,reference:copy(loaded.ref),
    node:copy(node),reviewRequirements:copy(loaded.content.review_requirements.filter(r=>requirements.has(r.requirement_id)||r.node_ids.includes(node.id))),
    // No node result observation port exists yet. A retained release review is
    // not evidence that a subsequently dispatched node fulfilled its contract.
    observations:{execution:'unavailable',dispatch:'unavailable',delivery:'unavailable',response:'unavailable',review:'not-observed'},
    edges:copy(edges.slice(offset,end)),coverage:{complete:offset===0&&end===edges.length,totalEdges:edges.length,offset,
     nextCursor:end<edges.length?continuation(binding,[end]):null}};
  }
 };
}
