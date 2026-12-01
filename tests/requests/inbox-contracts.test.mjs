import test from 'node:test';
import assert from 'node:assert/strict';
import rdf from 'rdf-canonize';
import {loadOntologyRegistry} from '../../src/lib/objects/registry.mjs';
import {inspectUnit} from '../../src/lib/objects/rdf-unit.mjs';
import {stableJSON} from '../../src/lib/objects/bundle.mjs';
import {validateIntake} from '../../src/lib/requests/schema.mjs';
import {loadInboxDefinitions,assertInboxDependency,INBOX_PROFILE,ZN,sourceIdentity,validateInboxShape,validateInboxProjection,validateInboxMemberSelectors,validateLegacyRequestProjection} from '../../src/lib/requests/contracts.mjs';

const LABEL='http://www.w3.org/2000/01/rdf-schema#label',VALUE='http://www.w3.org/1999/02/22-rdf-syntax-ns#value',SOURCE='http://purl.org/dc/terms/source';
const registryPromise=loadOntologyRegistry('profiles/object-store/registry.json');
function legacy(){
 const id='matrix-'+'a'.repeat(20)+'-'+'b'.repeat(40),objectId='urn:example:request:1';
 const source={instanceId:'matrix-existing',accountKey:'legacy-account',roomId:'!general:example.test',eventId:'$event',sender:'@requester:example.test',at:12345,uri:'https://matrix.to/#/'+encodeURIComponent('!general:example.test')+'/'+encodeURIComponent('$event')};
 const command={schema:'service.command.v1',operation:'request.create',request_id:id,resource:{kind:'ServiceRequest',id},expected_version:null,payload:{summary:'Please repair the window',details:'Please repair the window'}};
 const receipt={schema:'service.result.v1',operation:'request.create',request_id:id,authority:{subject:'hub-matrix-'+'a'.repeat(20),mode:'verified_call'},service_request:{id,summary:command.payload.summary,details:command.payload.details,state:'intake',version:1},case:null};
 const requestCore={id:objectId,type:ZN+'Request',label:command.payload.summary,requestedOutcome:command.payload.summary};
 const record={id,state:'received',source,receivedAt:'2026-11-30T00:00:00Z',command,receipt,requestCore,objectVersion:{objectId,objectRevision:1}};
 const node={'@id':objectId,'@type':[ZN+'Request'],[LABEL]:[{'@value':requestCore.label}],[VALUE]:[{'@value':stableJSON({requestCore,receipt})}],[SOURCE]:[{'@id':source.uri}]};
 const term=value=>({termType:'NamedNode',value}),lit=value=>({termType:'Literal',value,datatype:term('http://www.w3.org/2001/XMLSchema#string')});
 const quads=[[VALUE,lit(node[VALUE][0]['@value'])],[LABEL,lit(requestCore.label)],[SOURCE,term(source.uri)],['http://www.w3.org/1999/02/22-rdf-syntax-ns#type',term(ZN+'Request')]].map(([p,o])=>({subject:term(objectId),predicate:term(p),object:o,graph:{termType:'DefaultGraph',value:''}}));
 const canonical=rdf.NQuads.serialize(quads);
 const entry={canonical,object:{id:objectId,objectRevision:1,types:[ZN+'Request']},node,nodes:[node],members:[objectId],file:{bindings:[]}};
 return {record,entry};
}
test('closed consuming profile uses existing Inbox and forbids category fields and ambiguous empty arrays',async()=>{
 const d=await loadInboxDefinitions(),base={id:'urn:example:inbox:general',types:[ZN+'Inbox']};
 assert.equal(d.ownership.records.RequestInbox.projection,INBOX_PROFILE);
 assert.deepEqual(validateInboxShape(base,d),base);
 for(const bad of [{...base,memberRefs:[]},{...base,tag:'urgent'},{...base,type:ZN+'Inbox'},{...base,types:[ZN+'Collection']},{...base,memberRefs:['urn:z','urn:a']},{...base,memberRefs:['urn:a','urn:a']}])assert.throws(()=>validateInboxShape(bad,d),{code:'invalid_inbox_projection'});
});
test('empty and populated Inbox projections reconstruct real RDF without embedding Request subjects',async()=>{
 const d=await loadInboxDefinitions(),registry=await registryPromise;
 for(const value of [{id:'urn:example:inbox:empty',types:[ZN+'Inbox']},{id:'urn:example:inbox:general',types:[ZN+'Inbox'],label:'General',memberRefs:['urn:example:request:1']}]){
  const node={'@id':value.id,'@type':value.types,...(value.label?{[LABEL]:[{'@value':value.label}]}:{}),...(value.memberRefs?{[ZN+'HAS_ARTIFACT']:value.memberRefs.map(id=>({'@id':id}))}:{})};
  const info=await inspectUnit([node],registry),entry={...info,object:{id:value.id,types:value.types},node:info.nodes[0]};
  validateInboxProjection(value,entry,d);
  assert.deepEqual(info.members,[value.id]);
  const named=structuredClone(entry),quads=rdf.NQuads.parse(named.canonical);for(const q of quads)q.graph={termType:'NamedNode',value:'urn:hidden:inbox'};named.canonical=rdf.NQuads.serialize(quads);
  assert.throws(()=>validateInboxProjection(value,named,d),{code:'inbox_projection_mismatch'});
  assert.throws(()=>validateInboxProjection({...value,label:'Changed in DB'},entry,d),{code:'inbox_projection_mismatch'});
 }
});
test('exact member selectors preserve a binding-less legacy Request and reject drift, extra refs and wrong target types',async()=>{
 const d=await loadInboxDefinitions(),registry=await registryPromise,{record,entry}=legacy(),value={id:'urn:example:inbox:general',types:[ZN+'Inbox'],memberRefs:[record.objectVersion.objectId]};
 const selector={ownerKind:'object',ownerRef:value.id,ownerRevision:2,field:'/memberRefs',targetRef:record.objectVersion.objectId,mode:'object-version',objectRevision:1};
 const options={definitions:d,registry,entries:new Map([[selector.targetRef+'|1',entry]]),records:new Map([[selector.targetRef+'|1',record]])};
 validateInboxMemberSelectors(value,2,[selector],options);
 assert.deepEqual(record.objectVersion,{objectId:'urn:example:request:1',objectRevision:1});
 for(const refs of [[],[selector,selector],[{...selector,mode:'current'}],[{...selector,ownerRevision:1}],[{...selector,objectRevision:2}],[{...selector,targetRef:'urn:example:unrelated'}]])assert.throws(()=>validateInboxMemberSelectors(value,2,refs,options));
 const changed=structuredClone(entry);changed.object.types=[ZN+'Artifact'];options.entries.set(selector.targetRef+'|1',changed);
 assert.throws(()=>validateInboxMemberSelectors(value,2,[selector],options),{code:'request_object_revision_missing'});
});
test('legacy decoder rejects contradictory extra RDF values instead of accepting the first value',async()=>{
 const registry=await registryPromise,{record,entry}=legacy();
 validateIntake('receipt',record);validateLegacyRequestProjection(record,entry,registry);
 const mutations=[
  n=>n[LABEL].push({'@value':'Contradictory label'}),
  n=>n[SOURCE].push({'@id':'https://other.invalid/'}),
  n=>n[VALUE].push({'@value':'{}'}),
  n=>n[VALUE][0]['@value']=JSON.stringify(JSON.parse(n[VALUE][0]['@value']),null,2),
  n=>n[LABEL][0]['@language']='en',
  n=>n['@type'].push(ZN+'Artifact'),
  n=>n['urn:unreviewed:field']=[{'@value':'added'}]
 ];
 for(const mutate of mutations){const changed=structuredClone(entry);mutate(changed.node);assert.throws(()=>validateLegacyRequestProjection(record,changed,registry),{code:'request_projection_mismatch'});}
 assert.throws(()=>validateIntake('receipt',{...record,objectVersion:{...record.objectVersion,profileId:INBOX_PROFILE}}),{code:'invalid_intake_receipt'});
});
test('strict legacy receipt comparison rejects changed content and source without rewriting original bytes',async()=>{
 const registry=await registryPromise,{record,entry}=legacy(),before=stableJSON(record);
 const changed=structuredClone(record);changed.receipt.service_request.details='Different content';
 assert.throws(()=>validateLegacyRequestProjection(changed,entry,registry),{code:'request_projection_mismatch'});
 const forged=structuredClone(entry);forged.node[VALUE][0]['@value']=stableJSON({requestCore:changed.requestCore,receipt:changed.receipt});
 assert.throws(()=>validateLegacyRequestProjection(changed,forged,registry),{code:'request_receipt_invalid'});
 const source=structuredClone(record);source.source.uri='https://other.invalid/';
 const sourceEntry=structuredClone(entry);sourceEntry.node[SOURCE][0]['@id']=source.source.uri;
 assert.throws(()=>validateLegacyRequestProjection(source,sourceEntry,registry),{code:'request_source_mismatch'});
 assert.equal(stableJSON(record),before);assert.deepEqual(entry.file.bindings,[]);
});
test('canonical source identity is account-independent, unambiguous and closed',async()=>{
 const source={homeserverId:'urn:example:homeserver:1',roomId:'!general:example.test',eventId:'$event'};
 const a=await sourceIdentity(source),b=await sourceIdentity({...source});
 assert.equal(a.key,b.key);assert.equal(a.canonical,JSON.stringify([source.homeserverId,source.roomId,source.eventId]));
 assert.notEqual(a.key,(await sourceIdentity({...source,roomId:'!facilities:example.test'})).key);
 assert.notEqual(a.key,(await sourceIdentity({...source,eventId:'$different'})).key);
 await assert.rejects(sourceIdentity({...source,operator:'@other:example.test'}),{code:'invalid_intake_source'});
 await assert.rejects(sourceIdentity({...source,eventId:'$bad\u0000event'}),{code:'invalid_intake_source'});
});

test('legacy decoder rejects named graphs, extra unit subjects, altered revision and new profile bindings',async()=>{
 const registry=await registryPromise,{record,entry}=legacy(),named=structuredClone(entry);
 const quads=rdf.NQuads.parse(named.canonical);for(const q of quads)q.graph={termType:'NamedNode',value:'urn:example:hidden-graph'};named.canonical=rdf.NQuads.serialize(quads);
 assert.throws(()=>validateLegacyRequestProjection(record,named,registry),{code:'request_projection_mismatch'});
 for(const alter of [
  e=>e.members.push('urn:example:other-subject'),
  e=>e.nodes.push({'@id':'urn:example:other-subject'}),
  e=>e.file.bindings.push({profile:INBOX_PROFILE,value:{}}),
  e=>e.canonical+='<urn:example:request:1> <urn:extra:predicate> "x" .\n'
 ]){const altered=structuredClone(entry);alter(altered);assert.throws(()=>validateLegacyRequestProjection(record,altered,registry),{code:'request_projection_mismatch'});}
 assert.throws(()=>validateLegacyRequestProjection({...record,objectVersion:{...record.objectVersion,objectRevision:2}},entry,registry),{code:'request_projection_mismatch'});
});

test('consuming profile requires the actual selected normalized manifest, not just its declared dependency',async()=>{
 const d=await loadInboxDefinitions(),registry=await registryPromise;
 assertInboxDependency(registry,d);
 assert.throws(()=>assertInboxDependency({packages:registry.packages.map(p=>({...p,manifestSha256:'0'.repeat(64)}))},d),{code:'inbox_dependency_mismatch'});
});
