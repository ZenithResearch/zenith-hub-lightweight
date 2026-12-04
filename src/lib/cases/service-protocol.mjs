/** Offline owner schemas plus semantic query/result association. No network resolver. */
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import addInternationalFormats from 'ajv-formats-draft2019';
import {reject} from '../objects/registry.mjs';
import {ownerStoreTuple} from './owner-protocol.mjs';
import {isDeepStrictEqual} from 'node:util';
const load=name=>JSON.parse(readFileSync(path.resolve('profiles/cases',name),'utf8'));
// Conditional resource constraints inherit the outer object's type in the
// published owner schema. strictTypes is a schema-lint option, not validation.
const ajv=addFormats(new Ajv2020({strict:true,strictTypes:false}));
addInternationalFormats(ajv);
ajv.addSchema(load('service.command.v1.schema.json'),'service.command.v1.schema.json');
const querySchema=ajv.compile(load('service.query.v2.schema.json')),resultSchema=ajv.compile(load('service.query-result.v2.schema.json'));
const fail=()=>reject('case_read_invalid_result',502);
const identifier=v=>typeof v==='string'&&/^[a-z0-9][a-z0-9._-]{0,127}$/.test(v);
const guarded=new Set(['case.handling.inspect','case.object.read','case.plan.inspect','case.release.inspect','case.replacement.inspect','case.execution-map.inspect','case.execution-map.list','case.plan.proposal.list']);
const ZN='https://zenith-research.ca/ontology/terms/';
function ref(value,kind,id){if(value!==null&&(value.kind!==kind||value.id!==id))fail();}
function row(value){
 if(!identifier(value.id)||!identifier(value.service_request_id)||(value.current_plan_revision_id!==null&&!identifier(value.current_plan_revision_id)))fail();
 if(Object.hasOwn(value,'case_ref'))ref(value.case_ref,'Case',value.id);
 if(Object.hasOwn(value,'source_request_ref'))ref(value.source_request_ref,'ServiceRequest',value.service_request_id);
}
export function serviceReadQuery(source,action,requestId='cases-'+randomUUID()){
 const expected_store=ownerStoreTuple({store_id:source.store.storeId,dataset_epoch:source.store.datasetEpoch});
 let resource,payload=action.payload;
 if(action.operation==='case.list')resource={kind:'CaseCollection',id:'cases'};
 else if(action.operation==='case.activity'){
  resource={kind:'Case',id:action.resourceId};
  const cursor=payload.cursor;if(cursor!==null&&(typeof cursor!=='string'||!/^\d{1,15}$/.test(cursor)||!Number.isSafeInteger(Number(cursor))))reject('invalid_case_read',400);
  payload={limit:payload.limit,after_sequence:cursor===null?0:Number(cursor)};
 }else if(action.operation==='case.inspect')resource={kind:'Case',id:action.resourceId};
 else if(action.operation==='request.inspect')resource={kind:'ServiceRequest',id:action.resourceId};
 else if(guarded.has(action.operation))resource={kind:'Case',id:action.resourceId};
 else reject('invalid_case_read',400);
 const query={schema:'service.query.v2',request_id:requestId,operation:action.operation,resource,expected_store,payload};
 if(!querySchema(query))reject('invalid_case_read',400);return query;
}
export function validateServiceReadResult(value,query){
 if(!querySchema(query)||!resultSchema(value)||value.request_id!==query.request_id||value.operation!==query.operation||(query.expected_store&&(value.store.store_id!==query.expected_store.store_id||value.store.dataset_epoch!==query.expected_store.dataset_epoch)))fail();
 const d=value.data;
 if(query.operation==='case.list'){
  if(d.rows.length>query.payload.limit||new Set(d.rows.map(r=>r.id)).size!==d.rows.length||d.complete!==(d.next_cursor===null))fail();
  for(let i=0;i<d.rows.length;i++){
   const r=d.rows[i];row(r);if(query.payload.state!==null&&r.state!==query.payload.state)fail();
   const prev=d.rows[i-1];if(prev&&(prev.created_at<r.created_at||prev.created_at===r.created_at&&prev.id<=r.id))fail();
  }
 }else if(query.operation==='case.inspect'){
  row(d.case);if(d.case.id!==query.resource.id)fail();ref(d.case_ref,'Case',d.case.id);ref(d.source_request_ref,'ServiceRequest',d.case.service_request_id);
 }else if(query.operation==='request.inspect'){
  if(d.request.id!==query.resource.id)fail();ref(d.request_ref,'ServiceRequest',d.request.id);
 }else if(query.operation==='case.activity'){
  if(d.events.length>query.payload.limit||new Set(d.events.map(e=>e.event_id)).size!==d.events.length)fail();
  let previous=query.payload.after_sequence;for(const e of d.events){if(!Number.isSafeInteger(e.sequence)||e.sequence<=previous)fail();previous=e.sequence;}
  if(d.next_sequence!==previous)fail();
 }else if(guarded.has(query.operation))validateGuardedRead(value,query);
 else fail();
 return structuredClone(value);
}
function validateGuardedRead(value,query){
 const d=value.data,op=query.operation,store=value.store.store_id;
 if(d.case_id!==query.resource.id||d.owner_observation.store_id!==store||d.owner_observation.dataset_epoch!==value.store.dataset_epoch)fail();
 // These are wire association checks. The installed owner ReadClient also
 // validates exact document bytes and the packaged semantic definition pins.
 // Historical references keep their original epoch across a reviewed restore.
 const target=(r,kind,id,version)=>{
  if(r!==null&&(r.store_id!==store||kind&&r.object_type!==ZN+kind||id!==undefined&&r.canonical_id!==id||version!==undefined&&r.canonical_version!==version))fail();
 };
 if(op==='case.handling.inspect'){
  const c=d.case,r=d.source_request;
  if(c.id!==query.resource.id||c.service_request_id!==r.id||r.case_id!==c.id)fail();
  target(d.case_ref,'Case',c.id,c.version);target(d.source_request_ref,'Request',r.id,r.version);
  target(d.policy_ref,'Artifact');target(d.selected_plan_ref,'CasePlan',c.current_plan_revision_id);
  if(d.lane==='guarded_v2'&&(d.policy===null||d.policy_ref===null)||d.lane==='legacy_v1'&&(d.policy!==null||d.policy_ref!==null))fail();
 }else if(op==='case.plan.inspect'){
  const n=d.native_revision;
  if(n.id!==query.payload.plan_id||n.case_id!==query.resource.id||d.legacy_projection_only!==(d.plan_ref===null))fail();
  target(d.plan_ref,'CasePlan',n.id,n.revision_number);
 }else if(op==='case.object.read'){
  const r=d.object_ref,doc=d.document;target(r);
  if(!isDeepStrictEqual(r,query.payload.ref)||doc.id!==r.object_id||doc.type!==r.object_type||doc.recordSchema!==r.schema_id||doc.profile!==r.profile_id||doc.binding.store_id!==r.store_id||doc.binding.dataset_epoch!==r.dataset_epoch||doc.binding.canonical_id!==r.canonical_id||doc.binding.canonical_version!==r.canonical_version)fail();
 }else if(op==='case.release.inspect'){
  const r=d.release,h=d.delivery;
  if(r.release_id!==query.payload.release_id||r.case_id!==query.resource.id||r.event_id!==h.event_id||r.plan_id!==h.revision_id)fail();
  target(r.plan_ref,'CasePlan',r.plan_id,r.ordinal);
  for(const key of ['proposal_ref','policy_ref','decision_ref'])target(r[key],'Artifact');
 }else if(op==='case.plan.proposal.list'){
  if(d.rows.length>query.payload.limit||d.complete!==(d.next_cursor===null)||!d.rows.length&&!d.complete
     ||new Set(d.rows.map(row=>row.proposal_ref.object_id)).size!==d.rows.length)fail();
  for(const row of d.rows){
   const {proposal_ref:proposal,origin_ref:origin}=row;
   target(proposal,'Artifact');target(origin,'Artifact');
   if(proposal.schema_id!=='urn:service-management:case-handling-plan:v1'||origin.schema_id!=='urn:service-management:source-evidence:v1'
      ||proposal.canonical_version!==1||origin.canonical_version!==1||!/^artifact-[a-f0-9]{48}$/.test(proposal.canonical_id)
      ||origin.canonical_id!=='procedure-origin-'+proposal.canonical_id.slice('artifact-'.length)
      ||origin.dataset_epoch!==proposal.dataset_epoch||row.initial_release_candidate&&proposal.dataset_epoch!==value.store.dataset_epoch)fail();
  }
 }else if(op==='case.execution-map.list'){
  if(!isDeepStrictEqual(d.plan_ref,query.payload.plan_ref)||d.map_refs.length>query.payload.limit||d.complete!==(d.next_cursor===null)||new Set(d.map_refs.map(r=>r.object_id+'|'+r.object_revision)).size!==d.map_refs.length)fail();
  for(const r of d.map_refs){target(r,'Artifact');if(r.schema_id!=='urn:service-management:case-execution-map:v1')fail();}
 }else if(op==='case.execution-map.inspect'){
  const r=d.map_ref,doc=d.document;target(r,'Artifact');
  if(!isDeepStrictEqual(r,query.payload.map_ref)||r.schema_id!=='urn:service-management:case-execution-map:v1'||doc.id!==r.object_id||doc.recordSchema!==r.schema_id||doc.binding.canonical_id!==r.canonical_id||doc.record.map_id!==r.canonical_id||new Set(d.unmapped_node_ids).size!==d.unmapped_node_ids.length)fail();
 }else{
  if(d.intent.intent_id!==query.payload.intent_id||d.intent.case_id!==query.resource.id)fail();
  const p=d.pending_advance?.command;
  if(p&&(p.operation!=='case.plan.replacement.advance'||p.resource.id!==query.resource.id||p.payload.intent_id!==d.intent.intent_id||p.expected_store.store_id!==store))fail();
 }
}
