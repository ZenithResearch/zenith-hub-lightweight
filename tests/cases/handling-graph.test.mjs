import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCaseHandlingGraphReader} from '../../src/lib/cases/handling-graph.mjs';

const fixture=JSON.parse(readFileSync(new URL('./fixtures/handling-graph-owner.v1.json',import.meta.url),'utf8'));
const clone=()=>structuredClone(fixture);
const opts=f=>({scope:f.scope,caseId:'case-1'});
function port(f=clone(),mutate){
 const actions=[];
 const read=async action=>{
  actions.push(structuredClone(action));
  const key={'case.handling.inspect':'handling','case.plan.inspect':'plan','case.object.read':'object'}[action.operation];
  assert.ok(key,'Only explicit read operations are composed');
  const result=structuredClone(f.observations[key]);
  if(mutate)mutate(result,action);
  return result;
 };
 return {reader:createCaseHandlingGraphReader({read}),actions,f};
}
const content=f=>f.observations.object.result.data.document.record.content.value;
const retained=f=>f.observations.plan.result.data.plan_ref;

test('owner-produced full plan preserves stable Case, immutable version and Entity-compatible pinned Matrix routes',async()=>{
 const {reader,actions,f}=port(),result=await reader.read(opts(f)),model=result.model;
 assert.equal(f.provenance.kind,'synthetic-disposable-owner-fixture');
 assert.equal(model.handling.state,'available');assert.equal(model.casePlanId,'plan-one');
 assert.deepEqual(result.retained.planRef,retained(f));
 assert.deepEqual(result.retained.caseRef,content(f).case_ref);
 assert.notEqual(result.retained.caseRef.canonical_version,f.observations.handling.result.data.case_ref.canonical_version);
 assert.equal(model.handling.graph.nodes.find(n=>n.id==='design').responsibility.entity.type,'zn:Person');
 assert.equal(model.handling.graph.nodes.find(n=>n.id==='review').responsibility.entity.type,'zn:Agent');
 const design=model.handling.graph.nodes.find(n=>n.id==='design');
 assert.ok(design.responsibility.routeRef.includes('matrix · design-room'));
 assert.ok(design.responsibility.routeRef.includes(content(f).handling_graph.nodes[0].responsibility.route.source_ref.sha256));
 assert.ok(!JSON.stringify(model).includes('!synthetic-design:example.test'));
 assert.deepEqual(actions.map(a=>a.operation),['case.handling.inspect','case.plan.inspect','case.object.read']);
 assert.deepEqual(actions[2].payload,{ref:retained(f)});
 assert.equal(model.mapping.state,'unavailable');assert.equal(model.execution.state,'unavailable');
 assert.equal(model.execution.runtimePin.versionId,content(f).runtime.pin.process_version);
});

test('genuine pre-release review evidence, mechanical success and arbitrary observations cannot invent node fulfillment',async()=>{
 const f=clone();
 assert.ok(f.observations.object.result.data.document.record.sourceEvidence.some(iri=>iri.includes('fixture-release-review')));
 const {reader}=port(f),result=await reader.read({...opts(f),runtime:{state:'succeeded'},mapping:{state:'matching'},review:{outcome:'accepted'}});
 const review=result.model.handling.graph.nodes.find(n=>n.id==='review');
 assert.deepEqual(review.review,{state:'not-observed'});assert.equal(review.execution,undefined);
 assert.equal(review.dispatch,undefined);assert.equal(review.response,undefined);assert.equal(review.delivery,undefined);
 assert.equal(result.model.mapping.state,'unavailable');assert.equal(result.model.execution.graph,undefined);
});

test('unplanned Case uses one read; a legacy native pin is not promoted into complete content or nodes',async()=>{
 const f=clone(),header=f.observations.handling.result.data;
 header.case.current_plan_revision_id=null;header.selected_plan_ref=null;
 const first=port(f),result=await first.reader.read(opts(f));
 assert.equal(first.actions.length,1);assert.equal(result.model.handling.state,'none');assert.equal(result.model.casePlanId,null);
 assert.equal(result.model.handling.graph,undefined);assert.equal(result.retained,null);
 const old=clone();old.observations.plan.result.data.plan_ref=null;old.observations.plan.result.data.legacy_projection_only=true;
 old.observations.handling.result.data.selected_plan_ref=null;old.observations.handling.result.data.legacy_plan=true;
 const second=port(old),legacy=await second.reader.read(opts(old));
 assert.equal(second.actions.length,2);assert.equal(legacy.model.handling.state,'unsupported');assert.equal(legacy.model.handling.graph,undefined);
});

test('validated typed text stays readable without a graph and is never parsed into a DAG',async()=>{
 const f=clone();content(f).handling_graph=null;content(f).review_requirements=[];
 const result=await port(f).reader.read(opts(f));
 assert.equal(result.model.handling.state,'text-only');assert.equal(result.model.handling.graph,undefined);
 assert.equal(result.model.handling.retainedText,content(f).instructions);
 assert.equal(result.retained.hasGraph,false);
});

test('composition fails closed on raw JSON, wrong scope/Case/plan/ref/source associations and mid-read activation change',async()=>{
 for(const mutate of [
  v=>v.schema='raw-json',
  v=>v.scope.viewerId='another-viewer',
  v=>v.result.data.case_id='other-case',
  v=>v.result.store.dataset_epoch='44444444-4444-4444-8444-444444444444',
  (v,a)=>{if(a.operation==='case.plan.inspect')v.result.data.owner_observation.activation_id='55555555-5555-4555-8555-555555555555';},
  (v,a)=>{if(a.operation==='case.plan.inspect')v.result.data.native_revision.case_id='other-case';},
  (v,a)=>{if(a.operation==='case.plan.inspect')v.result.data.plan_ref={...v.result.data.plan_ref,sha256:'0'.repeat(64)};},
  (v,a)=>{if(a.operation==='case.object.read')v.result.data.object_ref={...v.result.data.object_ref,object_revision:99};},
  (v,a)=>{if(a.operation==='case.object.read')v.result.data.document.record.case='urn:other:case';},
  (v,a)=>{if(a.operation==='case.object.read')v.result.data.document.record.content.value.request_ref.canonical_id='unrelated-request';},
  (v,a)=>{if(a.operation==='case.object.read')v.result.data.document.record.content.value.case_ref.store_id='foreign-store';}
 ]){
  const {reader,f}=port(clone(),mutate);
  await assert.rejects(reader.read(opts(f)),e=>['case_read_invalid_result','case_read_scope_changed'].includes(e.code));
 }
 const f=clone();await assert.rejects(port(f).reader.read({...opts(f),casePlanId:null}),{code:'case_read_scope_changed'});
});

test('owner denial/schema rejection propagates without retained content or fallback probes',async()=>{
 const f=clone(),actions=[];
 const reader=createCaseHandlingGraphReader({read:async action=>{actions.push(action);throw Object.assign(Error('forbidden'),{code:'forbidden'});}});
 await assert.rejects(reader.read(opts(f)),{code:'forbidden'});assert.equal(actions.length,1);
 const rejected=createCaseHandlingGraphReader({read:async()=>{throw Object.assign(Error('invalid owner schema'),{code:'case_read_invalid_result'});}});
 await assert.rejects(rejected.read(opts(f)),{code:'case_read_invalid_result'});
});

function largeGraph(f){
 const graph=content(f).handling_graph,template=graph.nodes[0];
 graph.nodes=Array.from({length:1001},(_,i)=>({...structuredClone(template),id:'node-'+i,label:'Duplicate label',responsibility:null}));
 graph.edges=Array.from({length:3001},(_,i)=>({id:'edge-'+i,from:'node-'+(i%1001),to:'node-'+((i*31+1)%1001),kind:'references'}));
 return graph;
}
test('large graph pages cover every node and edge with bounded self-contained endpoints and terminal limited coverage',async()=>{
 const f=clone(),source=largeGraph(f),{reader,actions}=port(f),nodes=new Set(),edges=new Set();let cursor=null,pages=0,terminal;
 do{
  const page=await reader.read({...opts(f),cursor});pages++;const graph=page.model.handling.graph;
  assert.equal(page.model.handling.state,'limited');assert.equal(graph.coverage.complete,false);
  assert.equal(graph.coverage.totalNodes,1001);assert.equal(graph.coverage.totalEdges,3001);
  assert.ok(graph.nodes.length<=500);assert.ok(graph.edges.length<=2000);
  const local=new Set(graph.nodes.map(n=>n.id));
  for(const node of graph.nodes)nodes.add(node.id);
  for(const edge of graph.edges){assert.ok(local.has(edge.from)&&local.has(edge.to));edges.add(edge.id);}
  cursor=graph.coverage.nextCursor;terminal=graph;assert.ok(pages<30);
 }while(cursor);
 assert.ok(pages>2);assert.equal(nodes.size,source.nodes.length);assert.equal(edges.size,source.edges.length);
 assert.equal(terminal.coverage.nextCursor,null);assert.equal(terminal.coverage.complete,false);
 assert.ok(actions.every(a=>!Object.hasOwn(a.payload,'cursor')),'View continuation never enters an owner authority payload');
});

test('view cursors are scoped to exact historical plan, current viewer/dataset and display limits',async()=>{
 const f=clone();largeGraph(f);const {reader}=port(f),first=await reader.read(opts(f)),cursor=first.model.handling.graph.coverage.nextCursor;
 for(const change of [v=>v.scope.authorityEpoch='new-authority',v=>v.scope.datasetEpoch='66666666-6666-4666-8666-666666666666',v=>v.scope.viewerId='new-viewer']){
  const other=structuredClone(f);change(other);
  for(const obs of Object.values(other.observations)){obs.scope=other.scope;obs.result.store.dataset_epoch=other.scope.datasetEpoch;obs.result.data.owner_observation.dataset_epoch=other.scope.datasetEpoch;}
  await assert.rejects(port(other).reader.read({...opts(other),cursor}),{code:'cursor_stale'});
 }
 await assert.rejects(reader.read({...opts(f),cursor,nodeLimit:250}),{code:'cursor_stale'});
 const changed=structuredClone(f),ref=retained(changed);ref.sha256='b'.repeat(64);
 changed.observations.handling.result.data.selected_plan_ref=structuredClone(ref);changed.observations.object.result.data.object_ref=structuredClone(ref);
 await assert.rejects(port(changed).reader.read({...opts(changed),cursor}),{code:'cursor_stale'});
 for(const value of ['../source','e30',cursor+'!'])await assert.rejects(reader.read({...opts(f),cursor:value}),{code:'cursor_stale'});
});

test('restored owner observation keeps current epoch separate from exact admitted old-epoch refs',async()=>{
 const f=clone(),priorEpoch=retained(f).dataset_epoch,currentEpoch='77777777-7777-4777-8777-777777777777';
 f.scope.datasetEpoch=currentEpoch;
 for(const obs of Object.values(f.observations)){
  obs.scope=f.scope;obs.result.store.dataset_epoch=currentEpoch;obs.result.data.owner_observation.dataset_epoch=currentEpoch;
  obs.result.data.owner_observation.activation_id='88888888-8888-4888-8888-888888888888';
 }
 const result=await port(f).reader.read(opts(f));
 assert.equal(result.model.scope.datasetEpoch,currentEpoch);assert.equal(result.retained.planRef.dataset_epoch,priorEpoch);
 assert.equal(result.model.handling.reference.datasetEpoch,priorEpoch);assert.deepEqual(result.retained.planRef,retained(f));
 const wrong=structuredClone(f);wrong.observations.plan.result.data.plan_ref.store_id='99999999-9999-4999-8999-999999999999';
 await assert.rejects(port(wrong).reader.read(opts(wrong)),{code:'case_read_invalid_result'});
});

test('bounded summaries retain access to complete typed node detail and every content character',async()=>{
 const f=clone(),plan=content(f),design=plan.handling_graph.nodes[0];
 design.label='L'.repeat(4096);design.instructions='📚'.repeat(24000);design.evidence_requirements=Array(64).fill('e'.repeat(4096));
 plan.instructions='Complete instructions';plan.constraints.push('Preserve code, poetry and <script> text as inert content.');
 const {reader}=port(f),result=await reader.read(opts(f)),summary=result.model.handling.graph.nodes[0];
 assert.ok(summary.label.length<=256);assert.ok(summary.instructions.length<=8192);assert.equal(summary.evidenceRequirements.length,32);
 const node=await reader.readNode({...opts(f),nodeId:'design',edgeLimit:1});
 assert.deepEqual(node.node,design);assert.equal(node.observations.review,'not-observed');assert.equal(node.edges.length,1);
 assert.ok(node.coverage.nextCursor);assert.equal(node.coverage.totalEdges,2);
 const next=await reader.readNode({...opts(f),nodeId:'design',edgeLimit:1,cursor:node.coverage.nextCursor});
 assert.equal(next.coverage.nextCursor,null);assert.equal(next.coverage.complete,false);
 let cursor=null,text='',pages=0;
 do{const page=await reader.readContent({...opts(f),cursor,maxChars:4096});assert.ok(page.text.length<=4096&&page.text.isWellFormed());text+=page.text;cursor=page.coverage.nextCursor;pages++;assert.ok(pages<200);}while(cursor);
 assert.deepEqual(JSON.parse(text),plan);assert.ok(pages>1);
 assert.ok(text.includes('<script>'));assert.deepEqual(node.reference,retained(f));
});

test('typed content and node cursors cannot be reused for another mode, node or plan',async()=>{
 const f=clone(),{reader}=port(f),first=await reader.readContent({...opts(f),maxChars:1024}),cursor=first.coverage.nextCursor;
 await assert.rejects(reader.read({...opts(f),cursor}),{code:'cursor_stale'});
 await assert.rejects(reader.readNode({...opts(f),nodeId:'design',cursor}),{code:'cursor_stale'});
 await assert.rejects(reader.readNode({...opts(f),nodeId:'unknown'}),{code:'not_found'});
 await assert.rejects(reader.read({...opts(f),nodeLimit:501}),{code:'invalid_case_read'});
 await assert.rejects(reader.read({...opts(f),nodeLimit:1}),{code:'invalid_case_read'});
});
