/** Server-only R5 consumer. Both injected ports must perform the owner's schema,
 * native authority, exact transport and private binding validation before return.
 * This module composes records; it never grants authority or executes a graph.
 */
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {createCaseHandlingGraphReader,caseGraphEvidenceRef,boundedCaseGraphPage} from './handling-graph.mjs';
import {caseViewScope} from './view-cache.mjs';
import {RuntimeObservationError} from './runtime-observation-reader.mjs';

const MAP='urn:service-management:case-execution-map:v1',SOURCE='urn:service-management:source-evidence:v1';
const HANDLING='urn:service-management:case-handling-plan:v1',ZN='https://zenith-research.ca/ontology/terms/';
const copy=v=>structuredClone(v);
const error=(code,status=502)=>Object.assign(Error(code),{code,status});
const invalid=()=>{throw error('case_read_invalid_result');};
const same=(a,b)=>{if(!equal(a,b))invalid();};
const id=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v);
const runtimeId=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v);
const canonical=v=>JSON.stringify(v,(_,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value);
const hash=v=>createHash('sha256').update(canonical(v)).digest('hex');
const pair=v=>({store_id:v.store_id,dataset_epoch:v.dataset_epoch});
function bound(value,fallback,max){if(value===undefined)return fallback;if(!Number.isSafeInteger(value)||value<1||value>max)throw error('invalid_case_read',400);return value;}
function failure(e){
 if(['case_read_scope_changed','case_source_identity_mismatch','store_identity_mismatch'].includes(e?.code))throw e;
 if(['unsupported_capability','case_read_unsupported','invalid_case_read'].includes(e?.code))return 'unsupported';
 if(['forbidden','expired','unauthenticated','case_read_forbidden','case_read_access_required'].includes(e?.code))return 'forbidden';
 if(['case_read_invalid_result','incompatible_version','runtime_contract','invalid_execution_map'].includes(e?.code))return 'invalid';
 return 'unavailable';
}
function runtimeFailure(error,label){
 const state=error instanceof RuntimeObservationError?error.state:failure(error);
 const observedAt=error instanceof RuntimeObservationError?error.observedAt:undefined;
 const message=state==='wrong-store'?`${label} refers to a different Runtime store or activation.`:`${label} is ${state}${observedAt?` as of ${observedAt}`:''}.`;
 return {state,message,...(observedAt?{observedAt}:{})};
}
function scopedPort(read,scope,caseId,observation){return async(operation,payload)=>{
 const v=await read({sourceKey:scope.sourceKey,operation,resourceId:caseId,payload});
 if(v?.schema!=='zenith.hub-cases-observation.v1'||v.operation!==operation||v.result?.schema!=='service.query-result.v2'||v.result.operation!==operation||v.result.data?.case_id!==caseId)invalid();
 if(caseViewScope(v.scope)!==caseViewScope(scope)||!equal(v.result.store,{store_id:scope.storeId,dataset_epoch:scope.datasetEpoch})||!equal(v.result.data.owner_observation,observation))throw error('case_read_scope_changed',409);
 return v.result.data;
};}
function target(ref,scope,schema){if(!ref||ref.object_type!==ZN+'Artifact'||ref.store_id!==scope.storeId||schema&&ref.schema_id!==schema)invalid();}
function provenance(dto){return {storeId:dto.data.store.store_id,datasetEpoch:dto.data.store.dataset_epoch,activationId:dto.data.store.activation_id,
 observedAt:new Date(dto.data.observed_at_ms).toISOString(),sourceRevision:dto.data.source_revision,graphSha256:dto.data.graph_sha256};}
function runtimePin(runtime,runId){return {runtimeStoreId:runtime.runtime_store.store_id,datasetEpoch:runtime.runtime_store.dataset_epoch,
 processId:runtime.pin.process_id,versionId:runtime.pin.process_version,compilationHash:runtime.pin.compilation_hash,...(runId?{runId}:{})};}
function graphDTO(dto,runtime){
 if(dto?.schema!=='owner.runtime-query-result.v1'||dto.operation!=='version.graph'||!dto.data)invalid();
 same(pair(dto.data.store),pair(runtime.runtime_store));same(dto.data.pin,runtime.pin);
 const graph=dto.data.graph;
 if(graph?.schema!=='runtime.execution-graph.v1'||!Array.isArray(graph.nodes)||!Array.isArray(graph.topological_order)||!Array.isArray(graph.roots))invalid();
 const ids=graph.nodes.map(n=>n.step_id),byId=new Map(graph.nodes.map(n=>[n.step_id,n]));
 if(ids.length!==byId.size||!ids.every(runtimeId)||!equal(ids,[...ids].sort())||graph.topological_order.length!==ids.length||new Set(graph.topological_order).size!==ids.length)invalid();
 const seen=new Set();
 for(const key of graph.topological_order){const node=byId.get(key);if(!node||!Array.isArray(node.depends_on)||!equal(node.depends_on,[...new Set(node.depends_on)].sort())||!node.depends_on.every(dep=>seen.has(dep)))invalid();seen.add(key);}
 same(graph.roots,graph.nodes.filter(n=>!n.depends_on.length).map(n=>n.step_id).sort());
 if(hash(graph)!==dto.data.graph_sha256||!Number.isSafeInteger(dto.data.source_revision)||dto.data.source_revision<1||!Number.isSafeInteger(dto.data.observed_at_ms)||dto.data.observed_at_ms<0)invalid();
 return graph;
}
function projectRuntimeGraph(graph){return {
 nodes:graph.nodes.map(n=>({id:n.step_id,label:n.step_id,kind:'runtime-step',instructions:'Executable Runtime step. Mechanical observation only.',evidence_requirements:[],responsibility:null})),
 edges:graph.nodes.flatMap(n=>n.depends_on.map(dep=>({id:'runtime-dependency-'+hash([n.step_id,dep]),from:n.step_id,to:dep,kind:'depends_on'})))
};}
function graphPage(graph,dto,options,ref){
 const nodeLimit=bound(options.nodeLimit,500,500),edgeLimit=bound(options.edgeLimit,2000,2000);
 if(nodeLimit<2)throw error('invalid_case_read',400);
 const binding=hash([caseViewScope(options.scope),options.caseId,ref||null,dto.data.pin,dto.data.graph_sha256,nodeLimit,edgeLimit,'execution']);
 return boundedCaseGraphPage(projectRuntimeGraph(graph),{cursor:options.executionCursor,binding,nodeLimit,edgeLimit});
}
function observedState(value){return {waiting:'pending',ready:'pending',running:'active',succeeded:'succeeded',failed:'failed',blocked:'blocked',cancelled:'cancelled'}[value]||'unknown';}
function aggregate(states,aggregation){
 if(aggregation==='observe-only')return 'unknown';
 if(aggregation==='any-success'&&states.includes('succeeded'))return 'succeeded';
 if(aggregation==='all-success'&&states.every(s=>s==='succeeded'))return 'succeeded';
 if(states.includes('active'))return 'active';
 if(states.includes('unknown'))return 'unknown';
 if(states.includes('pending'))return 'pending';
 if(states.includes('failed'))return 'failed';
 if(states.includes('blocked'))return 'blocked';
 if(states.includes('cancelled'))return 'cancelled';
 return 'unknown';
}
function runDTO(dto,runtime,runId,expectedRunVersion,graph){
 if(dto?.schema!=='owner.runtime-query-result.v1'||dto.operation!=='run.observation'||!dto.data)invalid();
 same(pair(dto.data.store),pair(runtime.runtime_store));same(dto.data.pin,runtime.pin);
 if(dto.data.run?.run_id!==runId||expectedRunVersion!==null&&dto.data.run.version!==expectedRunVersion||!Number.isSafeInteger(dto.data.observed_at_ms)||dto.data.observed_at_ms<0)invalid();
 if(!Array.isArray(dto.data.steps))invalid();
 const ids=dto.data.steps.map(s=>s.step_id);same(ids,graph.nodes.map(n=>n.step_id));
 if(new Set(ids).size!==ids.length)invalid();
 const states=new Set(['waiting','ready','running','succeeded','failed','blocked','cancelled']);
 if(dto.data.steps.some(s=>!states.has(s.state)))invalid();
 return new Map(dto.data.steps.map(s=>[s.step_id,{state:observedState(s.state),freshness:'fresh',observedAt:new Date(dto.data.observed_at_ms).toISOString()}]));
}

export function createCaseExecutionOverlayReader({read,readRuntime,clock=Date.now,maxObservationAgeMs=30000}={}){
 if(typeof read!=='function'||readRuntime!==undefined&&typeof readRuntime!=='function'||typeof clock!=='function'||!Number.isSafeInteger(maxObservationAgeMs)||maxObservationAgeMs<0)throw Error('invalid_case_execution_reader');
 const base=createCaseHandlingGraphReader({read});
 return {
  readNode:options=>base.readNode(options),
  readContent:options=>base.readContent(options),
  async read(raw){
   if(!raw||!id(raw.caseId))throw error('invalid_case_read',400);
   const options=copy(raw),mapLimit=bound(options.mapLimit,25,100);
   if(options.releaseId!==undefined&&!id(options.releaseId)||options.runId!==undefined&&!runtimeId(options.runId)
    ||options.expectedRunVersion!==undefined&&options.expectedRunVersion!==null&&(!Number.isSafeInteger(options.expectedRunVersion)||options.expectedRunVersion<1))throw error('invalid_case_read',400);
   const captured=new Map();
   const handling=createCaseHandlingGraphReader({read:async action=>{const v=await read(action);captured.set(action.operation,v);return v;}});
   const response=await handling.read(options),{model}=response;
   response.mapSelection={state:'unavailable',mapRefs:[],selectedMapRef:null,coverage:null};
   response.runtimeObservation={state:'unavailable',message:'No authorized Runtime observation port is connected.'};
   response.executionSupport=[];
   if(!response.retained)return response;
   const scope=options.scope,planRef=response.retained.planRef,planDoc=captured.get('case.object.read').result.data.document,content=planDoc.record.content.value;
   const readScoped=scopedPort(read,scope,options.caseId,response.ownerObservation),runtime=content.runtime;
   const object=async ref=>{target(ref,scope);const d=await readScoped('case.object.read',{ref});same(d.object_ref,ref);return d.document;};
   let mapping=null,mapRef=null,saved=null,graph=null;
   try{
    const listed=await readScoped('case.execution-map.list',{plan_ref:planRef,limit:mapLimit,cursor:options.mapCursor??null});
    same(listed.plan_ref,planRef);
    if(!Array.isArray(listed.map_refs)||listed.map_refs.length>mapLimit||new Set(listed.map_refs.map(r=>canonical(r))).size!==listed.map_refs.length||listed.coverage!=='case_plan'||listed.complete!==(listed.next_cursor===null))invalid();
    for(const ref of listed.map_refs)target(ref,scope,MAP);
    const selection=response.mapSelection={state:'absent',mapRefs:copy(listed.map_refs),selectedMapRef:null,
     coverage:{complete:listed.complete,nextCursor:listed.next_cursor,visibilityRevision:listed.visibility_revision}};
    if(options.mapRef){target(options.mapRef,scope,MAP);mapRef=options.mapRef;}
    else if(listed.complete&&listed.map_refs.length===1&&options.mapCursor==null)mapRef=listed.map_refs[0];
    else if(!listed.complete||options.mapCursor!=null)selection.state='partial';
    else if(listed.map_refs.length>1)selection.state='ambiguous';
    if(mapRef){
     const selected=await readScoped('case.execution-map.inspect',{map_ref:mapRef});same(selected.map_ref,mapRef);
     const doc=selected.document;mapping=doc.record;
     if(doc.recordSchema!==MAP||doc.type!==ZN+'Artifact'||doc.id!==mapRef.object_id||mapping.schema!=='case-execution-map.v1'||mapping.map_id!==mapRef.canonical_id||mapping.completion_semantics!=='runtime-support-only')invalid();
     same(mapping.plan_ref,planRef);same(mapping.case_ref,content.case_ref);
     if(!runtime)invalid();
     same(mapping.runtime_store,runtime.runtime_store);same(mapping.pin,runtime.pin);same(mapping.manifest_ref,runtime.manifest_ref);same(mapping.source_refs,content.source_refs);
     target(mapping.content_ref,scope,HANDLING);target(mapping.manifest_ref,scope,SOURCE);target(mapping.runtime_graph_ref,scope,SOURCE);
     if(!planDoc.record.sourceEvidence.includes(mapping.content_ref.object_id))invalid();
     const proposal=await object(mapping.content_ref);if(proposal.recordSchema!==HANDLING)invalid();same(proposal.record,content);
     const manifest=await object(mapping.manifest_ref),body=manifest.record.body;
     if(manifest.recordSchema!==SOURCE||manifest.record.kind!=='manifest')invalid();
     same(body.runtime_store,mapping.runtime_store);same(body.pin,mapping.pin);
     const retained=await object(mapping.runtime_graph_ref);
     if(retained.recordSchema!==SOURCE||retained.record.kind!=='manifest'||retained.record.body?.schema!=='service.runtime-graph-observation.v1')invalid();
     same(retained.record.source_refs,[mapping.manifest_ref]);
     saved=retained.record.body.observation;graph=graphDTO(saved,runtime);
     const expected={schema:'runtime.execution-graph.v1',nodes:body.compiled.steps.map(s=>({step_id:s.step_id,depends_on:s.depends_on})),roots:body.compiled.roots,topological_order:body.compiled.topological_order};
     // Python's owner sorts identifiers by Unicode code point, not locale.
     expected.nodes.sort((a,b)=>a.step_id<b.step_id?-1:a.step_id>b.step_id?1:0);
     same(graph,expected);if(saved.data.source_revision!==body.source_revision)invalid();
     const nodeIds=new Set(content.handling_graph?.nodes.map(n=>n.id)),stepIds=new Set(graph.nodes.map(n=>n.step_id)),mapped=new Set();
     for(const entry of mapping.nodes){
      if(!nodeIds.has(entry.node_id)||mapped.has(entry.node_id)||!['all-success','any-success','observe-only'].includes(entry.aggregation)||!entry.step_ids.length||new Set(entry.step_ids).size!==entry.step_ids.length||entry.step_ids.some(key=>!stepIds.has(key)))invalid();
      mapped.add(entry.node_id);
     }
     same(selected.unmapped_node_ids,[...nodeIds].filter(key=>!mapped.has(key)).sort());
     selection.state='selected';selection.selectedMapRef=copy(mapRef);
     response.retained.executionMapRef=copy(mapRef);response.retained.runtimeGraphRef=copy(mapping.runtime_graph_ref);
     model.mapping={state:'matching',reference:caseGraphEvidenceRef(mapRef),message:'Exact retained mapping. Runtime support is mechanical evidence; recipient response and review acceptance remain separate.'};
    }else model.mapping={state:selection.state==='absent'?'absent':'unavailable',message:selection.state==='ambiguous'?'Multiple retained maps exist; select an exact map.':selection.state==='partial'?'Map discovery is partial; no map was selected.':'No retained map was found in this complete authorized collection.'};
   }catch(e){
    // An owner continuation can expire or become stale after another map is
    // published. Preserve a resettable transport failure; an unavailable DTO
    // would leave the browser repeatedly restoring that unusable cursor.
    if(options.mapCursor&&['cursor_stale','invalid_cursor'].includes(e?.code))throw error('cursor_stale',409);
    const state=failure(e);response.mapSelection.state=state;response.mapSelection.selectedMapRef=null;
    model.mapping={state:state==='invalid'?'invalid':'unavailable',message:`Execution-map reads are ${state}; this is not an empty successful discovery.`};
    mapping=null;mapRef=null;saved=null;graph=null;
   }
   if(!runtime)return response;
   const binding={scope:copy(scope),caseId:options.caseId,planRef:copy(planRef),runtimeStore:copy(runtime.runtime_store),pin:copy(runtime.pin)};
   let liveGraph=null;
   if(readRuntime){
    try{
     liveGraph=await readRuntime('version.graph',{pin:copy(runtime.pin)},copy(binding));
     const current=graphDTO(liveGraph,runtime);
     if(saved){same(current,graph);if(liveGraph.data.source_revision!==saved.data.source_revision)invalid();}
     else graph=current;
     response.runtimeObservation={state:'available',message:'Exact authorized Runtime version observation.',graph:provenance(liveGraph)};
    }catch(e){response.runtimeObservation=runtimeFailure(e,'Runtime graph observation');liveGraph=null;}
   }
   const dto=saved||liveGraph;
   if(!dto||!graph){model.execution={state:response.runtimeObservation.state==='forbidden'?'forbidden':response.runtimeObservation.state==='unsupported'?'unsupported':response.runtimeObservation.state==='invalid'?'invalid':'unavailable',
    message:response.runtimeObservation.message,...(response.runtimeObservation.state==='forbidden'?{}:{runtimePin:runtimePin(runtime)})};return response;}
   const page=graphPage(graph,dto,options,mapping?.runtime_graph_ref);
   model.execution={state:page.coverage.complete?'available':'limited',graph:page,runtimePin:runtimePin(runtime),
    ...(saved?{reference:caseGraphEvidenceRef(mapping.runtime_graph_ref),referenceRole:'retained-runtime-graph'}:{referenceRole:'runtime-graph-observation'}),
    runtimeObservation:provenance(dto),message:saved?'Saved executable subgraph retained by Service. Runtime observation availability is separate.':'Exact Runtime executable subgraph; no complete handling-plan mapping was inferred.'};
   if(!mapping||!readRuntime||!liveGraph)return response;
   // An arbitrary same-pin Run cannot stand in for a Case delivery. The owner
   // must bind the exact plan to its release/delivery before a status overlay.
   let runId=null;
   try{
    const header=captured.get('case.handling.inspect').result.data,releaseId=options.releaseId??(header.case.current_plan_revision_id===planRef.canonical_id?header.selected_release_id:null);
    if(!releaseId){response.runtimeObservation.run={state:'unavailable',message:'No authorized Case release-to-run association was supplied.'};return response;}
    const release=await readScoped('case.release.inspect',{release_id:releaseId}),r=release.release,delivery=release.delivery;
    if(r.case_id!==options.caseId||r.plan_id!==planRef.canonical_id||r.release_id!==releaseId||delivery.revision_id!==r.plan_id||delivery.event_id!==r.event_id)invalid();
    same(r.plan_ref,planRef);
    if(r.runtime_store)same(pair(r.runtime_store),pair(runtime.runtime_store));
    if(r.pin)same(r.pin,runtime.pin);
    runId=delivery.run_id;
    if(options.runId!==undefined&&options.runId!==runId)invalid();
    if(!runId){response.runtimeObservation.run={state:'not-observed',message:'This retained release has no admitted run observation.'};return response;}
    const expected=options.expectedRunVersion??null;
    const observed=await readRuntime('run.observation',{run_id:runId,expected_run_version:expected,pin:copy(runtime.pin)},copy(binding));
    const steps=runDTO(observed,runtime,runId,expected,graph);
    // A single coherent live observation uses the current private activation.
    if(observed.data.store.activation_id!==liveGraph.data.store.activation_id)invalid();
    const age=clock()-observed.data.observed_at_ms,freshness=age<0||age>maxObservationAgeMs?'stale':'fresh';
    for(const step of steps.values())step.freshness=freshness;
    response.runtimeObservation.run={state:'available',runId,runVersion:observed.data.run.version,observedAt:new Date(observed.data.observed_at_ms).toISOString(),mechanicalState:observed.data.run.state,freshness};
    model.execution.runtimePin=runtimePin(runtime,runId);
    for(const node of model.execution.graph.nodes)node.execution=copy(steps.get(node.id));
    response.executionSupport=mapping.nodes.map(entry=>({nodeId:entry.node_id,stepIds:copy(entry.step_ids),aggregation:entry.aggregation,
     state:aggregate(entry.step_ids.map(key=>steps.get(key).state),entry.aggregation),freshness,observedAt:new Date(observed.data.observed_at_ms).toISOString()}));
    const support=new Map(response.executionSupport.map(entry=>[entry.nodeId,entry]));
    for(const node of model.handling.graph?.nodes||[]){const observed=support.get(node.id);if(observed)node.execution={state:observed.state,freshness:observed.freshness,observedAt:observed.observedAt};}
   }catch(e){response.runtimeObservation.run=runtimeFailure(e,'Correlated Runtime run observation');}
   return response;
  }
 };
}
