import test from 'node:test';
import assert from 'node:assert/strict';
import {serviceReadQuery,validateServiceReadResult} from '../../src/lib/cases/service-protocol.mjs';
const store={storeId:'a1111111-1111-4111-8111-111111111111',datasetEpoch:'b2222222-2222-4222-8222-222222222222'},source={store};
const action={operation:'case.list',resourceId:null,payload:{limit:25,cursor:null,state:null}},query=serviceReadQuery(source,action,'cases-one');
const row={id:'case-one',service_request_id:'request-one',obligation:'Prepare a quote',state:'open',version:1,created_at:'2026-12-02T10:00:00Z',updated_at:'2026-12-02T10:00:00Z',current_plan_revision_id:null,case_ref:{kind:'Case',id:'case-one',iri:'urn:legacy:cases:case-one'},source_request_ref:{kind:'ServiceRequest',id:'request-one',iri:'urn:legacy:requests:request-one'}};
const result=(q=query,data={rows:[structuredClone(row)],next_cursor:null,visibility_revision:'a'.repeat(64),coverage:'authorized_scope',complete:true})=>({schema:'service.query-result.v2',request_id:q.request_id,operation:q.operation,store:q.expected_store,observed_at:'2026-12-02T10:00:00Z',data});
test('owner list query/result use pinned schemas and retain exact historical IRIs',()=>{
 assert.deepEqual(query.resource,{kind:'CaseCollection',id:'cases'});assert.equal(validateServiceReadResult(result(),query).data.rows[0].case_ref.iri,row.case_ref.iri);
});
test('valid envelope and hashes cannot conceal wrong target types/IDs, duplicate rows or another dataset',()=>{
 for(const change of [v=>v.data.rows[0].case_ref.kind='ServiceRequest',v=>v.data.rows[0].case_ref.id='other',v=>v.data.rows[0].source_request_ref.id='other',v=>v.data.rows.push(structuredClone(row)),v=>v.store={...v.store,dataset_epoch:store.storeId},v=>v.data.extra='unsupported']){
  const v=result();change(v);assert.throws(()=>validateServiceReadResult(v,query),{code:'case_read_invalid_result'});
 }
});
test('case detail must be the queried aggregate, with separate source Request identity',()=>{
 const q=serviceReadQuery(source,{operation:'case.inspect',resourceId:'case-one',payload:{}},'case-detail'),{case_ref,source_request_ref,...c}=row;
 const v=result(q,{case:{...c,plan_scope:null,closure_resolution:null},case_ref,source_request_ref,redaction:{source_details_omitted:true,historical_reference_unknown:false}});
 assert.equal(validateServiceReadResult(v,q).data.case.id,'case-one');v.data.case.id='another';assert.throws(()=>validateServiceReadResult(v,q),{code:'case_read_invalid_result'});
});
test('activity uses only bounded per-Case sequence continuation and rejects non-monotonic responses',()=>{
 const q=serviceReadQuery(source,{operation:'case.activity',resourceId:'case-one',payload:{limit:25,cursor:'2'}},'case-activity');assert.deepEqual(q.payload,{limit:25,after_sequence:2});
 const v=result(q,{events:[{sequence:3,event_id:'event-three',operation:'case.plan',occurred_at:'2026-12-02T10:00:00Z',previous_version:1,version:2}],next_sequence:3,complete:true});validateServiceReadResult(v,q);
 v.data.events[0].sequence=2;assert.throws(()=>validateServiceReadResult(v,q),{code:'case_read_invalid_result'});
 assert.throws(()=>serviceReadQuery(source,{operation:'case.activity',resourceId:'case-one',payload:{limit:25,cursor:'../path'}}),{code:'invalid_case_read'});
});

const ownerFixture=JSON.parse((await import('node:fs')).readFileSync(new URL('./fixtures/handling-graph-owner.v1.json',import.meta.url),'utf8'));
function guardedFixture(name){
 const v=structuredClone(ownerFixture.observations[name].result),d=v.data;
 const payload=v.operation==='case.handling.inspect'?{}:v.operation==='case.plan.inspect'?{plan_id:d.native_revision.id}:{ref:d.object_ref};
 const q=serviceReadQuery({store:{storeId:v.store.store_id,datasetEpoch:v.store.dataset_epoch}},{operation:v.operation,resourceId:d.case_id,payload},v.request_id);
 return {v,q};
}
test('guarded owner fixture is decoded under the same pinned closed schemas as collection reads',()=>{
 for(const name of Object.keys(ownerFixture.observations)){const {v,q}=guardedFixture(name);assert.deepEqual(validateServiceReadResult(v,q),v);}
});
test('handling and exact plan associations reject foreign ids, versions, roles and owner observations',()=>{
 for(const change of [v=>v.data.case.id='other',v=>v.data.source_request.case_id='other',v=>v.data.case_ref.canonical_version++,v=>v.data.case_ref.object_type='https://zenith-research.ca/ontology/terms/Artifact',v=>v.data.owner_observation.store_id='11111111-1111-4111-8111-111111111111',v=>v.data.extra='unknown']){
  const {v,q}=guardedFixture('handling');change(v);assert.throws(()=>validateServiceReadResult(v,q),{code:'case_read_invalid_result'});
 }
 const {v,q}=guardedFixture('plan');v.data.plan_ref.canonical_version++;assert.throws(()=>validateServiceReadResult(v,q),{code:'case_read_invalid_result'});
});
test('object reads preserve exact historical reference epochs but reject substitution and invalid IRI formats',()=>{
 const {v,q}=guardedFixture('object');v.data.document.binding.canonical_id='other';assert.throws(()=>validateServiceReadResult(v,q),{code:'case_read_invalid_result'});
 const good=guardedFixture('handling');good.v.data.case_ref.dataset_epoch='11111111-1111-4111-8111-111111111111';assert.doesNotThrow(()=>validateServiceReadResult(good.v,good.q));
 const bad=guardedFixture('object');bad.q.payload.ref.object_id='bad value';assert.throws(()=>serviceReadQuery({store},{operation:'case.object.read',resourceId:'case-1',payload:bad.q.payload}),{code:'invalid_case_read'});
});

test('proposal discovery validates the exact Case, generated association, and paging bounds',()=>{
 const {v:observed}=guardedFixture('object');
 const q=serviceReadQuery(source,{operation:'case.plan.proposal.list',resourceId:'case-one',payload:{limit:1,cursor:null}},'proposal-page');
 const digest='2'.repeat(64);
 const artifact={...observed.data.object_ref,...q.expected_store,object_type:'https://zenith-research.ca/ontology/terms/Artifact',canonical_version:1};
 const valid=result(q,{case_id:'case-one',owner_observation:{...q.expected_store,activation_id:'11111111-1111-4111-8111-111111111111'},
  rows:[{proposal_ref:{...artifact,canonical_id:'artifact-'+digest.slice(0,48),schema_id:'urn:service-management:case-handling-plan:v1'},
   origin_ref:{...artifact,canonical_id:'procedure-origin-'+digest.slice(0,48),schema_id:'urn:service-management:source-evidence:v1'},
   procedure_id:'reviewed',process_version:'review-v1',initial_release_candidate:true}],next_cursor:null,visibility_revision:digest,complete:true});
 assert.deepEqual(validateServiceReadResult(valid,q),valid);
 for(const change of [v=>v.data.case_id='another',v=>v.data.rows[0].origin_ref.canonical_id='unrelated',
  v=>v.data.rows[0].origin_ref.dataset_epoch=store.storeId,v=>v.data.rows[0].proposal_ref.schema_id='urn:other',
  v=>v.data.rows.push(structuredClone(v.data.rows[0])),v=>v.data.next_cursor='unexpected']){
  const forged=structuredClone(valid);change(forged);
  assert.throws(()=>validateServiceReadResult(forged,q),{code:'case_read_invalid_result'});
 }
});
