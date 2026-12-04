import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdir,mkdtemp,realpath,rm,unlink,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import os from 'node:os';
import path from 'node:path';
import {createCaseExecutionOverlayReader} from '../../src/lib/cases/execution-overlay.mjs';
import {createCasesRuntime} from '../../src/lib/cases/runtime.mjs';
import {metadataWitness} from '../../src/lib/objects/file-witness.mjs';
const fixture=JSON.parse(readFileSync(new URL('./fixtures/execution-overlay-owner.v1.json',import.meta.url),'utf8'));
const runtimeFixture=JSON.parse(readFileSync(new URL('./fixtures/runtime-graph-owner.v1.json',import.meta.url),'utf8'));
const clone=()=>structuredClone(fixture);
const options=f=>({scope:f.scope,caseId:'case-1'});
const map=f=>f.observations.map.result.data.document.record;
const plan=f=>f.objects.find(o=>o.ref.object_type.endsWith('/CasePlan')).observation.result.data.document;
const graph=f=>f.objects.find(o=>o.ref.object_id===map(f).runtime_graph_ref.object_id).observation.result.data.document.record.body.observation;
function port(f=clone(),{change,readRuntime,clock=()=>1000}={}){
 const actions=[];
 const read=async action=>{
  actions.push(structuredClone(action));let result;
  if(action.operation==='case.object.read')result=structuredClone(f.objects.find(o=>o.ref.object_id===action.payload.ref.object_id)?.observation);
  else result=structuredClone(f.observations[{'case.handling.inspect':'handling','case.plan.inspect':'plan','case.execution-map.list':'maps','case.execution-map.inspect':'map','case.release.inspect':'release'}[action.operation]]);
  if(!result)throw Error('unexpected read '+action.operation);
  if(change)await change(result,action);
  return result;
 };
 return {f,actions,read,reader:createCaseExecutionOverlayReader({read,readRuntime,clock})};
}
function correlatedRun(f,state='succeeded'){
 const r=f.observations.release.result.data;r.delivery.run_id='run-fixture';r.delivery.state='started';
 const dto={schema:'owner.runtime-query-result.v1',request_id:'synthetic-run','operation':'run.observation',data:{
  store:structuredClone(map(f).runtime_store),observed_at_ms:1000,pin:structuredClone(map(f).pin),run:{run_id:'run-fixture',version:2,state},
  steps:[{step_id:'compute',version:2,state,attempt_id:'attempt-fixture',attempt_count:1,fence:1}]}};
 return dto;
}
test('owner DTO retains exact Service-owned executable artifact while Runtime is offline',async()=>{
 const {f,reader,actions}=port(),result=await reader.read(options(f));
 assert.equal(result.mapSelection.state,'selected');assert.equal(result.model.mapping.state,'matching');
 assert.equal(result.model.execution.state,'available');assert.equal(result.model.execution.referenceRole,'retained-runtime-graph');
 assert.equal(result.model.execution.reference.storeId,f.scope.storeId);
 assert.notEqual(result.model.execution.reference.storeId,result.model.execution.runtimePin.runtimeStoreId);
 assert.deepEqual(result.retained.runtimeGraphRef,map(f).runtime_graph_ref);
 assert.equal(result.runtimeObservation.state,'unavailable');
 assert.deepEqual(result.model.handling.graph.nodes.map(n=>n.id),['design','review','unmapped']);
 assert.equal(result.model.handling.graph.nodes[0].responsibility.entity.type,'zn:Person');
 assert.equal(result.model.handling.graph.nodes[1].responsibility.entity.type,'zn:Agent');
 assert.ok(result.model.handling.graph.nodes.every(n=>n.execution===undefined));
 assert.equal(result.model.execution.graph.nodes[0].id,'compute');
 assert.equal(actions.filter(a=>a.operation==='case.execution-map.list').length,1);
 assert.ok(actions.every(a=>a.operation!=='case.release.inspect'),'Unavailable Runtime needs no release/result probing');
});

test('complete empty discovery, unsupported and denied reads remain distinct; none fabricates empty success',async()=>{
 for(const code of ['unsupported_capability','case_read_unsupported','invalid_case_read','forbidden','case_read_invalid_result','transport_unavailable']){
  const {f,reader}=port(clone(),{change:(v,a)=>{if(a.operation==='case.execution-map.list')throw Object.assign(Error(code),{code});}});
  const result=await reader.read(options(f));
  assert.notEqual(result.mapSelection.state,'absent');assert.equal(result.mapSelection.coverage,null);
  assert.equal(result.model.handling.state,'available');assert.equal(result.model.execution.graph,undefined);
 }
 const f=clone();f.observations.maps.result.data.map_refs=[];
 const result=await port(f).reader.read(options(f));assert.equal(result.mapSelection.state,'absent');assert.equal(result.model.mapping.state,'absent');
 assert.equal(result.mapSelection.coverage.complete,true);
});

test('multiple and partial map pages require explicit selection; later pages are never treated as unique complete collections',async()=>{
 const f=clone(),second={...structuredClone(f.observations.maps.result.data.map_refs[0]),canonical_id:'second-map',object_id:'urn:synthetic:second-map'};
 f.observations.maps.result.data.map_refs.push(second);
 const first=await port(f).reader.read(options(f));assert.equal(first.mapSelection.state,'ambiguous');assert.equal(first.model.execution.graph,undefined);
 f.observations.maps.result.data.map_refs.pop();f.observations.maps.result.data.complete=false;f.observations.maps.result.data.next_cursor='owner-only-cursor.signature';
 const partial=await port(f).reader.read(options(f));assert.equal(partial.mapSelection.state,'partial');assert.equal(partial.model.mapping.state,'unavailable');
 const explicit=await port(f).reader.read({...options(f),mapRef:f.observations.map.result.data.map_ref});assert.equal(explicit.mapSelection.state,'selected');
 f.observations.maps.result.data.complete=true;f.observations.maps.result.data.next_cursor=null;
 const end=await port(f).reader.read({...options(f),mapCursor:'owner-only-cursor.signature'});assert.equal(end.mapSelection.state,'partial');
});

test('changed or expired map continuations reset through transport, then the first page remains readable',async()=>{
 for(const code of ['cursor_stale','invalid_cursor']){
  const {f,reader,actions}=port(clone(),{change:(value,action)=>{
   if(action.operation==='case.execution-map.list'&&action.payload.cursor)throw Object.assign(Error(code),{code});
  }});
  await assert.rejects(reader.read({...options(f),mapCursor:'expired-owner-cursor.signature'}),{code:'cursor_stale',status:409});
  const recovered=await reader.read(options(f));
  assert.equal(recovered.mapSelection.state,'selected');
  assert.equal(recovered.mapSelection.coverage.complete,true);
  assert.equal(actions.filter(a=>a.operation==='case.execution-map.list').length,2);
 }
});

test('cross-record map, content, manifest, graph, node and step mismatches block overlay while keeping handling content',async()=>{
 const mutations=[
  v=>v.observations.map.result.data.document.record.plan_ref.sha256='0'.repeat(64),
  v=>v.observations.map.result.data.document.record.case_ref.object_revision=99,
  v=>v.observations.map.result.data.document.record.source_refs=[],
  v=>v.observations.map.result.data.document.record.runtime_store.dataset_epoch='11111111-1111-4111-8111-111111111111',
  v=>v.observations.map.result.data.document.record.pin.process_version='current-version-instead',
  v=>v.observations.map.result.data.document.record.nodes[0].node_id='unknown-node',
  v=>v.observations.map.result.data.document.record.nodes[0].step_ids=['unknown-step'],
  v=>v.observations.map.result.data.document.record.nodes[0].aggregation='label-guess',
  v=>v.observations.map.result.data.document.record.nodes.push(structuredClone(map(v).nodes[0])),
  v=>v.observations.map.result.data.document.record.completion_semantics='review-acceptance',
  v=>v.objects.find(o=>o.ref.object_id===map(v).content_ref.object_id).observation.result.data.document.record.instructions='changed proposal',
  v=>v.objects.find(o=>o.ref.object_id===map(v).manifest_ref.object_id).observation.result.data.document.record.body.source_revision=99,
  v=>graph(v).data.graph_sha256='a'.repeat(64),
  v=>graph(v).data.store.store_id='22222222-2222-4222-8222-222222222222',
  v=>graph(v).data.pin.process_id='wrong-process',
  v=>v.observations.map.result.data.unmapped_node_ids=[],
 ];
 for(const mutate of mutations){const f=clone();mutate(f);const result=await port(f).reader.read(options(f));
  assert.equal(result.mapSelection.state,'invalid');assert.equal(result.model.mapping.state,'invalid');assert.equal(result.model.handling.state,'available');
  assert.ok(result.model.handling.graph.nodes.every(n=>n.execution===undefined));
 }
});

test('current scope and activation changes abort composition, while admitted historical map refs keep their epoch',async()=>{
 const {f,reader}=port(clone(),{change:(v,a)=>{if(a.operation==='case.execution-map.list')v.result.data.owner_observation.activation_id='33333333-3333-4333-8333-333333333333';}});
 await assert.rejects(reader.read(options(f)),{code:'case_read_scope_changed'});
 const old=clone(),oldEpoch=map(old).plan_ref.dataset_epoch,newEpoch='44444444-4444-4444-8444-444444444444';old.scope.datasetEpoch=newEpoch;
 for(const v of [...Object.values(old.observations),...old.objects.map(o=>o.observation)]){v.scope=old.scope;v.result.store.dataset_epoch=newEpoch;v.result.data.owner_observation.dataset_epoch=newEpoch;}
 const result=await port(old).reader.read(options(old));assert.equal(result.model.scope.datasetEpoch,newEpoch);
 assert.equal(result.retained.executionMapRef.dataset_epoch,oldEpoch);assert.equal(result.model.execution.reference.datasetEpoch,oldEpoch);
});

test('correlated live run maps mechanical support and leaves unmapped recipients and review decisions untouched',async()=>{
 const f=clone(),run=correlatedRun(f),calls=[];
 const {reader}=port(f,{readRuntime:async(op,payload,binding)=>{calls.push({op,payload,binding});return structuredClone(op==='version.graph'?graph(f):run);}});
 const result=await reader.read(options(f));
 assert.equal(result.runtimeObservation.run.state,'available');assert.equal(result.model.execution.runtimePin.runId,'run-fixture');
 assert.equal(result.model.execution.graph.nodes[0].execution.state,'succeeded');
 const nodes=new Map(result.model.handling.graph.nodes.map(n=>[n.id,n]));
 assert.equal(nodes.get('design').execution.state,'succeeded');assert.equal(nodes.get('review').execution.state,'unknown');
 assert.equal(nodes.get('unmapped').execution,undefined);assert.equal(nodes.get('review').review,undefined);
 assert.ok([...nodes.values()].every(n=>n.dispatch===undefined&&n.response===undefined&&n.delivery===undefined));
 assert.deepEqual(calls.map(c=>c.op),['version.graph','run.observation']);assert.equal(calls[1].payload.run_id,'run-fixture');
 assert.deepEqual(calls[1].binding.planRef,map(f).plan_ref);
});

test('another same-pin run, wrong run version, missing steps or active-binding change cannot supply mechanical state',async()=>{
 const mutations=[v=>v.data.run.run_id='unrelated-run',v=>v.data.run.version=99,v=>v.data.steps=[],v=>v.data.steps[0].step_id='other-step',
  v=>v.data.pin.compilation_hash='a'.repeat(64),v=>v.data.store.activation_id='55555555-5555-4555-8555-555555555555'];
 for(const mutate of mutations){const f=clone(),run=correlatedRun(f);mutate(run);
  const result=await port(f,{readRuntime:async op=>structuredClone(op==='version.graph'?graph(f):run)}).reader.read({...options(f),expectedRunVersion:2});
  assert.equal(result.runtimeObservation.run.state,'invalid');assert.equal(result.model.execution.state,'available');
  assert.ok(result.model.handling.graph.nodes.every(n=>n.execution===undefined));assert.equal(result.executionSupport.length,0);
 }
 const f=clone();correlatedRun(f);
 const result=await port(f,{readRuntime:async()=>structuredClone(graph(f))}).reader.read({...options(f),runId:'uncorrelated-same-pin-run'});
 assert.equal(result.runtimeObservation.run.state,'invalid');assert.equal(result.executionSupport.length,0);
});

test('Runtime unavailable/denied/invalid preserves saved topology without a live overlay or silent current-version substitution',async()=>{
 for(const code of ['transport_unavailable','forbidden','unsupported_capability']){
  const f=clone(),calls=[];
  const result=await port(f,{readRuntime:async(op,payload)=>{calls.push({op,payload});throw Object.assign(Error(code),{code});}}).reader.read(options(f));
  assert.equal(result.model.execution.state,'available');assert.equal(result.model.execution.referenceRole,'retained-runtime-graph');
  assert.ok(result.model.handling.graph.nodes.every(n=>!n.execution));assert.deepEqual(calls[0].payload.pin,map(f).pin);
 }
 const f=clone();const result=await port(f,{readRuntime:async()=>structuredClone(runtimeFixture.graph.result)}).reader.read(options(f));
 assert.equal(result.runtimeObservation.state,'invalid');assert.equal(result.model.execution.state,'available');assert.equal(result.executionSupport.length,0);
});

test('saved graph activation is historical; explicitly pinned current same-dataset activation may differ',async()=>{
 const f=clone(),current=structuredClone(graph(f));current.data.store.activation_id='66666666-6666-4666-8666-666666666666';
 const result=await port(f,{readRuntime:async()=>current}).reader.read(options(f));
 assert.equal(result.runtimeObservation.state,'available');assert.equal(result.model.execution.runtimeObservation.activationId,graph(f).data.store.activation_id);
 assert.equal(result.runtimeObservation.graph.activationId,current.data.store.activation_id);
});

test('Cases HTTP composition validates Runtime identity and classifies observations without replacing the saved graph',async()=>{
 const f=clone(),run=correlatedRun(f),store=map(f).runtime_store,calls=[];
 const origin='http://127.0.0.1:4318';
 const env={ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin};
 const {read}=port(f);
 const request=new Request(origin+'/api/cases?source='+f.scope.sourceKey+'&operation=graph&id=case-1',{headers:{host:new URL(origin).host}});
 const cases=({resolveRuntimeAccess,scope=async()=>({scope:f.scope}),clock=()=>1000}={})=>createCasesRuntime({reader:{read,scope},env,resolveRuntimeAccess,clock});
 const access={store,async ownerQuery(query){
  calls.push(query.operation);
  if(query.operation==='store.describe')return {schema:'owner.store-info.v1',service:'process-runtime',request_id:query.request_id,...store,capabilities:['version.graph','run.observation']};
  const result=structuredClone(query.operation==='version.graph'?graph(f):run);
  return {...result,request_id:query.request_id};
 }};
 const result=await cases({resolveRuntimeAccess:async binding=>{assert.deepEqual(binding.planRef,map(f).plan_ref);return access;}}).get(request);
 assert.deepEqual(calls,['store.describe','version.graph','store.describe','run.observation']);
 assert.equal(result.runtimeObservation.run.state,'available');
 assert.equal(result.model.execution.graph.nodes[0].execution.state,'succeeded');
 assert.equal((await cases().get(request)).runtimeObservation.state,'unavailable');

 const scenarios=[
  ['unavailable',{resolveRuntimeAccess:async()=>null}],
  ['forbidden',{resolveRuntimeAccess:async()=>{throw Object.assign(Error('private denial'),{status:403});}}],
  ['wrong-store',{resolveRuntimeAccess:async()=>({...access,store:{...store,dataset_epoch:'44444444-4444-4444-8444-444444444444'}})}],
  ['stale',{resolveRuntimeAccess:async()=>access,clock:()=>100000}],
 ];
 for(const [state,ports] of scenarios){
  const result=await cases(ports).get(request);
  assert.equal(result.runtimeObservation.state,state);
  assert.equal(result.model.execution.referenceRole,'retained-runtime-graph');
  assert.equal(result.model.handling.state,'available');
  assert.deepEqual(result.executionSupport,[]);
  assert.equal(result.runtimeObservation.message.includes('private denial'),false);
  if(state==='stale')assert.equal(result.runtimeObservation.observedAt,new Date(1000).toISOString());
 }

 let revoked=false;
 const late=cases({
  scope:async()=>{if(revoked)throw Object.assign(Error('revoked'),{code:'case_read_forbidden'});return {scope:f.scope};},
  resolveRuntimeAccess:async()=>({...access,async ownerQuery(query){
   const result=await access.ownerQuery(query);
   if(query.operation==='version.graph')revoked=true;
   return result;
  }}),
 });
 await assert.rejects(late.get(request),{code:'case_read_scope_changed'});
});

const installedPython=process.env.HUB_RUNTIME_OBSERVATION_TEST_PYTHON;
test('Cases route reads only the provisioned local Runtime binding and fences a late response after revocation',{skip:!installedPython,timeout:90000},async t=>{
 const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'hub-case-runtime-binding-')));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const directory=path.join(root,'case-readers');await mkdir(directory,{mode:0o700});
 const config=path.join(directory,'runtime-observation-bindings.json');
 const f=clone(),run=correlatedRun(f),store=map(f).runtime_store;
 const mockProofSource=`#!${process.execPath}
 const fs = require('node:fs');
 const crypto = require('node:crypto');
 const [operation, option, file, hashOption, pin] = process.argv.slice(2);
 if(operation !== 'query' || option !== '--config' || hashOption !== '--config-sha256' || crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== pin) process.exit(1);
 const value = JSON.parse(fs.readFileSync(0, 'utf8'));
 const packet_hex=Buffer.from(JSON.stringify({operation:value.operation, request_id:value.request_id})).toString('hex');
 process.stdout.write(JSON.stringify({schema:'runtime.secs-envelope.v1',packet_hex,signed_context_hex:'00'}));
 `;
 const executable=path.join(directory,'fixture-wallet-query');await writeFile(executable,mockProofSource,{mode:0o700});
 const authorityConfiguration=path.join(directory,'fixture-wallet-config.json'),authorityBytes='{}\n';
 await writeFile(authorityConfiguration,authorityBytes,{mode:0o600});
 const digest=value=>createHash('sha256').update(value).digest('hex');
 let revoke=false;const operations=[];
 const owner=createServer(async(req,res)=>{
  try{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const payload=JSON.parse(Buffer.concat(chunks)),query=payload.request;
   const proof=JSON.parse(Buffer.from(payload.authority_base64,'base64').toString());
   assert.deepEqual(JSON.parse(Buffer.from(proof.packet_hex,'hex')),{operation:query.operation,request_id:query.request_id});
   operations.push(query.operation);
   let result;
   if(query.operation==='store.describe')result={schema:'owner.store-info.v1',service:'process-runtime',request_id:query.request_id,...store,capabilities:['version.graph','run.observation']};
   else result={...structuredClone(query.operation==='version.graph'?graph(f):run),request_id:query.request_id};
   if(revoke&&query.operation==='run.observation')await unlink(config);
   res.setHeader('content-type','application/json');res.end(JSON.stringify(result));
  }catch{res.writeHead(500).end();}
 });
 owner.listen(0,'127.0.0.1');await once(owner,'listening');
 t.after(()=>new Promise(resolve=>owner.close(resolve)));
 await writeFile(config,JSON.stringify({schema:'zenith.hub-runtime-observation-bindings.v1',bindings:[{
  scope:f.scope,runtimeStore:store,endpoint:'http://127.0.0.1:'+owner.address().port,bridgeSha256:digest(readFileSync('profiles/cases/runtime_observation.py')),
  issuer:{executable,executableSha256:digest(mockProofSource),configuration:authorityConfiguration,configurationSha256:digest(authorityBytes)},
 }]}),{mode:0o600});
 const {read}=port(f),origin='http://127.0.0.1:4318';
 const env={...process.env,ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin,ZENITH_SETUP_PYTHON:process.env.ZENITH_SETUP_PYTHON||'python3.12'};
 const sdk={python:installedPython,softwareWitness:{files:[await metadataWitness(installedPython)]}};
 const cases=createCasesRuntime({reader:{read,scope:async()=>({scope:f.scope}),runtimeSdk:async scope=>{assert.deepEqual(scope,f.scope);return sdk;}},root,env,clock:()=>1000});
 const request=new Request(origin+'/api/cases?source='+f.scope.sourceKey+'&operation=graph&id=case-1',{headers:{host:new URL(origin).host}});
 const admitted=await cases.get(request);
 assert.deepEqual(operations,['store.describe','version.graph','store.describe','run.observation']);
 assert.equal(admitted.runtimeObservation.run.state,'available');
 assert.equal(admitted.executionSupport[0].state,'succeeded');
 revoke=true;
 const revoked=await cases.get(request);
 assert.equal(revoked.runtimeObservation.run.state,'forbidden');
 assert.equal(revoked.model.execution.referenceRole,'retained-runtime-graph');
 assert.deepEqual(revoked.executionSupport,[]);
 const offline=await cases.get(request);
 assert.equal(offline.runtimeObservation.state,'unavailable');
 assert.equal(offline.model.execution.referenceRole,'retained-runtime-graph');
 assert.equal(operations.length,8);
});

test('stale canonical status remains visibly stale and cannot become recipient/review evidence',async()=>{
 const f=clone(),run=correlatedRun(f);
 const result=await port(f,{readRuntime:async op=>structuredClone(op==='version.graph'?graph(f):run),clock:()=>100000}).reader.read(options(f));
 assert.equal(result.model.handling.graph.nodes[0].execution.freshness,'stale');
 assert.equal(result.model.execution.graph.nodes[0].execution.freshness,'stale');assert.equal(result.model.handling.graph.nodes[1].review,undefined);
});

test('no map still permits an exact authorized Runtime pin-only graph without inventing an Artifact identity',async()=>{
 const f=clone();f.observations.maps.result.data.map_refs=[];
 const result=await port(f,{readRuntime:async()=>structuredClone(graph(f))}).reader.read(options(f));
 assert.equal(result.mapSelection.state,'absent');assert.equal(result.model.mapping.state,'absent');
 assert.equal(result.model.execution.state,'available');assert.equal(result.model.execution.referenceRole,'runtime-graph-observation');
 assert.equal(result.model.execution.reference,undefined);assert.equal(result.model.execution.runtimeObservation.graphSha256,graph(f).data.graph_sha256);
 assert.ok(result.model.handling.graph.nodes.every(n=>!n.execution));
});

test('unplanned and legacy Cases do not discover maps or query Runtime',async()=>{
 const f=clone();f.observations.handling.result.data.case.current_plan_revision_id=null;f.observations.handling.result.data.selected_plan_ref=null;
 const {reader,actions}=port(f,{readRuntime:async()=>{throw Error('must not query Runtime');}});const result=await reader.read(options(f));
 assert.equal(result.model.handling.state,'none');assert.equal(actions.length,1);
});

test('declared aggregation preserves active/failed/cancelled support and never promotes observe-only or a review decision',async()=>{
 for(const [aggregation,state,expected] of [['all-success','running','active'],['all-success','failed','failed'],['all-success','cancelled','cancelled'],
  ['any-success','succeeded','succeeded'],['any-success','failed','failed'],['observe-only','succeeded','unknown']]){
  const f=clone(),run=correlatedRun(f,state);map(f).nodes[0].aggregation=aggregation;
  // This is an explicit synthetic typed-port variant, not a rewritten owner record.
  const review=plan(f).record.content.value.handling_graph.nodes.find(n=>n.id==='review');review.kind='review';
  f.objects.find(o=>o.ref.object_id===map(f).content_ref.object_id).observation.result.data.document.record.handling_graph.nodes.find(n=>n.id==='review').kind='review';
  const result=await port(f,{readRuntime:async op=>structuredClone(op==='version.graph'?graph(f):run)}).reader.read(options(f));
  assert.equal(result.model.handling.graph.nodes[0].execution.state,expected);
  assert.deepEqual(result.model.handling.graph.nodes[1].review,{state:'not-observed'});
 }
});

test('execution graph continuations remain bounded/self-contained, cover cross-page dependencies and never enter owner payloads',async()=>{
 const f=clone();f.observations.maps.result.data.map_refs=[];
 const live=structuredClone(graph(f));
 const keys=Array.from({length:1000},(_,i)=>'Runtime:Step'+String(i).padStart(4,'0'));
 live.data.graph={schema:'runtime.execution-graph.v1',nodes:keys.map((key,i)=>({step_id:key,depends_on:i?[keys[i-1]]:[]})),roots:[keys[0]],topological_order:keys};
 const canonical=JSON.stringify(live.data.graph,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
 live.data.graph_sha256=createHash('sha256').update(canonical).digest('hex');
 const runtimeCalls=[],{reader,actions}=port(f,{readRuntime:async(op,payload)=>{runtimeCalls.push({op,payload});return structuredClone(live);}});
 const seen=new Set(),edges=new Set();let executionCursor=null,count=0;
 do{
  const result=await reader.read({...options(f),executionCursor}),page=result.model.execution.graph,local=new Set(page.nodes.map(n=>n.id));
  assert.equal(result.model.execution.state,'limited');assert.ok(page.nodes.length<=500&&page.edges.length<=2000);
  for(const key of local)seen.add(key);
  for(const edge of page.edges){assert.ok(local.has(edge.from)&&local.has(edge.to));edges.add(edge.id);}
  executionCursor=page.coverage.nextCursor;count++;assert.ok(count<10);
 }while(executionCursor);
 assert.equal(seen.size,1000);assert.equal(edges.size,999);assert.ok(count>1);
 assert.ok(actions.every(a=>a.operation!=='case.execution-map.list'||a.payload.cursor===null));
 assert.ok(runtimeCalls.every(a=>Object.keys(a.payload).join()==='pin'));
});
