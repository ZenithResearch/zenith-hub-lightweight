/** Pinned consuming contracts; loading these does not activate intake or migrate data. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import rdf from 'rdf-canonize';
import {absoluteIRI,reject,sha256} from '../objects/registry.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {INBOX_MANIFEST_SHA256} from './inbox-pin.mjs';
export const ZN='https://zenith-research.ca/ontology/terms/';
export const INBOX_SCHEMA='urn:zenith:hub:request-inboxes:v2';
export const INBOX_PROFILE=INBOX_SCHEMA+'#/$defs/InboxProjection';
export const REQUEST_SCHEMA='https://zenith-research.ca/ontology/normalized/v0.1.0/schemas/request.schema.json#/$defs/RequestCore';
const RDF='http://www.w3.org/1999/02/22-rdf-syntax-ns#',LABEL='http://www.w3.org/2000/01/rdf-schema#label',SOURCE='http://purl.org/dc/terms/source',XSD='http://www.w3.org/2001/XMLSchema#string';
const same=(a,b)=>stableJSON(a)===stableJSON(b);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&same(Object.keys(v).sort(),[...keys].sort());
let loaded;
async function bounded(file){
 for(let p=path.resolve(file);;p=path.dirname(p)){if((await fs.lstat(p)).isSymbolicLink())reject('unsafe_inbox_definition',503);if(path.dirname(p)===p)break;}
 const stat=await fs.stat(file);if(!stat.isFile()||stat.size>1024**2)reject('invalid_inbox_definition',503);
 return fs.readFile(file);
}
export async function loadInboxDefinitions(){
 if(!loaded)loaded=(async()=>{
  const directory=path.resolve('profiles/request-intake'),manifestBytes=await bounded(path.join(directory,'inboxes.manifest.json'));
  if(sha256(manifestBytes)!==INBOX_MANIFEST_SHA256)reject('inbox_definitions_untrusted',503);
  const manifest=JSON.parse(manifestBytes),assets=new Map();
  for(const f of manifest.files){if(path.basename(f.path)!==f.path)reject('unsafe_inbox_definition',503);const b=await bounded(path.join(directory,f.path));if(sha256(b)!==f.sha256)reject('inbox_definitions_untrusted',503);assets.set(f.path,b);}
  const schema=JSON.parse(assets.get('inboxes.schema.json')),ownership=JSON.parse(assets.get('inboxes.field-ownership.json'));
  const ajv=addFormats(new Ajv2020({strict:true}));ajv.addSchema(schema);
  const validators=Object.fromEntries(['InboxProjection','InboxReference','MemberSelector','SourceIdentity','InboxView','AdmissionBinding','SourceClaim','LegacyMigration'].map(name=>[name,ajv.compile({$ref:schema.$id+'#/$defs/'+name})]));
  const resources=new Map(),add=(kind,id,bytes)=>resources.set(kind+'|'+id,{kind,id,bytes});
  add('json-schema',schema.$id,assets.get('inboxes.schema.json'));add('json-schema',INBOX_PROFILE,assets.get('inboxes.schema.json'));
  add('json-schema','urn:zenith:hub:request-inbox-operations:v2',assets.get('operations.schema.json'));
  add('json-schema','urn:zenith:hub:request-intake-rejections:v2',assets.get('rejections.schema.json'));
  add('json-schema','urn:zenith:hub:encrypted-intake:v2',assets.get('encrypted-pending.schema.json'));
  add('field-mapping',ownership.id,assets.get('inboxes.field-ownership.json'));add('package-manifest',manifest.id,manifestBytes);
  return {schema,ownership,validators,resources,manifest,manifestBytes,assets};
 })().catch(e=>{loaded=null;throw e;});
 return loaded;
}
export function validateInboxShape(value,definitions){
 if(!definitions.validators.InboxProjection(value)||value.memberRefs&&!same(value.memberRefs,[...value.memberRefs].sort()))reject('invalid_inbox_projection',422);
 return value;
}
export function canonicalSourceIdentity(value,d){
 if(!d.validators.SourceIdentity(value)||Object.values(value).some(v=>!v.isWellFormed()||/[\x00-\x20\x7f]/.test(v)))reject('invalid_intake_source',422);
 const tuple=[value.homeserverId,value.roomId,value.eventId],canonical=stableJSON(tuple);
 return {tuple,canonical,sha256:createHash('sha256').update(canonical).digest('hex'),key:'requests:source:'+sha256(canonical)};
}
export async function sourceIdentity(value){return canonicalSourceIdentity(value,await loadInboxDefinitions());}
export function validateLegacyRequestContent(value,registry){
 const r=value.receipt?.service_request,core=value.requestCore,c=value.command;
 if(!exact(core,['id','type','label','requestedOutcome'])||value.receipt?.schema!=='service.result.v1'||value.receipt.operation!=='request.create'||value.receipt.request_id!==c?.request_id||r?.id!==value.id||c?.resource?.id!==value.id||c.resource.kind!=='ServiceRequest'||c.schema!=='service.command.v1'||c.operation!=='request.create'||c.expected_version!==null||value.receipt.authority?.subject!=='hub-matrix-'+value.id.split('-')[1]||r.summary!==c.payload?.summary||r.details!==c.payload?.details||r.state!=='intake'||r.version!==1||core?.id!==value.objectVersion?.objectId||core.type!==ZN+'Request'||core.label!==r.summary||core.requestedOutcome!==r.summary)reject('request_receipt_invalid',503);
 if(value.source.uri!=='https://matrix.to/#/'+encodeURIComponent(value.source.roomId)+'/'+encodeURIComponent(value.source.eventId))reject('request_source_mismatch',503);
 registry.validateDefinition(REQUEST_SCHEMA,core);
 return core;
}
const literal=(values)=>{
 if(!Array.isArray(values)||values.length!==1)return undefined;const v=values[0];
 if(!v||typeof v['@value']!=='string'||Object.keys(v).some(k=>!['@value','@type'].includes(k))||v['@type']&&v['@type']!==XSD)return undefined;
 return v['@value'];
};
export function validateLegacyRequestProjection(value,entry,registry){
 if(!value.requestCore||!value.receipt)reject('request_receipt_invalid',503);
 const node=entry?.node,ref=value.objectVersion;
 let quads;try{quads=rdf.NQuads.parse(entry.canonical);}catch{reject('request_projection_mismatch',503);}
 if(ref?.objectRevision!==1||entry?.file?.bindings?.length!==0||!same(entry.members,[ref.objectId])||entry.nodes?.length!==1||quads.length!==4||quads.some(q=>q.graph.termType!=='DefaultGraph'||q.subject.termType!=='NamedNode'||q.subject.value!==ref.objectId))reject('request_projection_mismatch',503);
 if(!entry||entry.object?.id!==ref.objectId||entry.object.objectRevision!==ref.objectRevision||!same(entry.object.types,[ZN+'Request']))reject('request_object_revision_missing',503);
 if(!exact(node,['@id','@type',LABEL,RDF+'value',SOURCE])||node['@id']!==ref.objectId||!same(node['@type'],[ZN+'Request'])||literal(node[LABEL])!==value.requestCore.label||!Array.isArray(node[SOURCE])||node[SOURCE].length!==1||!exact(node[SOURCE][0],['@id'])||node[SOURCE][0]['@id']!==value.source.uri)reject('request_projection_mismatch',503);
 let payload;try{payload=JSON.parse(literal(node[RDF+'value']));}catch{reject('request_projection_mismatch',503);}
 if(literal(node[RDF+'value'])!==stableJSON({requestCore:value.requestCore,receipt:value.receipt})||!same(payload,{requestCore:value.requestCore,receipt:value.receipt}))reject('request_projection_mismatch',503);
 return validateLegacyRequestContent(value,registry);
}
export function validateInboxProjection(value,entry,definitions){
 validateInboxShape(value,definitions);
 let quads;try{quads=rdf.NQuads.parse(entry.canonical);}catch{reject('inbox_projection_mismatch',422);}
 if(quads.length!==1+(value.label!==undefined?1:0)+(value.memberRefs?.length||0)||quads.some(q=>q.graph.termType!=='DefaultGraph'||q.subject.termType!=='NamedNode'||q.subject.value!==value.id))reject('inbox_projection_mismatch',422);
 if(!entry?.object||entry.object.id!==value.id||!same(entry.object.types,value.types)||!same(entry.members,[value.id])||entry.nodes.length!==1)reject('inbox_projection_mismatch',422);
 const node=entry.node||entry.nodes[0],keys=['@id','@type',...(value.label!==undefined?[LABEL]:[]),...(value.memberRefs?[ZN+'HAS_ARTIFACT']:[])];
 if(!exact(node,keys)||node['@id']!==value.id||!same(node['@type'],value.types)||value.label!==undefined&&literal(node[LABEL])!==value.label)reject('inbox_projection_mismatch',422);
 const members=node[ZN+'HAS_ARTIFACT']?.map(v=>{if(!exact(v,['@id']))reject('inbox_projection_mismatch',422);return v['@id'];}).sort();
 if(!same(members,value.memberRefs))reject('inbox_projection_mismatch',422);
 return value;
}
export function validateInboxMemberSelectors(value,revision,selectors,{definitions,entries,records,registry}){
 validateInboxShape(value,definitions);
 if(!Number.isSafeInteger(revision)||revision<1||!Array.isArray(selectors)||selectors.length!==(value.memberRefs||[]).length)reject('inbox_member_selector_mismatch',422);
 const seen=new Set();
 for(const s of selectors){
  if(!definitions.validators.MemberSelector(s)||s.ownerRef!==value.id||s.ownerRevision!==revision||seen.has(s.targetRef)||!value.memberRefs?.includes(s.targetRef))reject('inbox_member_selector_mismatch',422);
  seen.add(s.targetRef);const key=s.targetRef+'|'+s.objectRevision,entry=entries.get(key),record=records.get(key);
  if(!entry||!record)reject('inbox_member_revision_missing',422);
  validateLegacyRequestProjection(record,entry,registry);
 }
 return true;
}

export function assertInboxDependency(registry,definitions){
 const selected=registry.packages.find(p=>p.ontologyId==='https://zenith-research.ca/ontology/normalized');
 if(selected?.manifestSha256!==definitions.manifest.normalizedManifestSha256)reject('inbox_dependency_mismatch',503);
}
