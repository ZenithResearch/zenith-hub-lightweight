/** Operational inbox index over exact, immutable Service receipt object revisions. */
import {validateIntake} from './schema.mjs';
import {validateLegacyRequestContent,validateLegacyRequestProjection} from './contracts.mjs';
import {ApplicationCompiler,identity} from '../application/compiler.mjs';
import {inspectUnit} from '../objects/rdf-unit.mjs';
import {stableJSON} from '../objects/bundle.mjs';
import {reject} from '../objects/registry.mjs';
export const ZN='https://zenith-research.ca/ontology/terms/';
export const REQUEST_SCHEMA='https://zenith-research.ca/ontology/normalized/v0.1.0/schemas/request.schema.json#/$defs/RequestCore';
const RDF='http://www.w3.org/1999/02/22-rdf-syntax-ns#',LABEL='http://www.w3.org/2000/01/rdf-schema#label';
export const recordKey=id=>'requests:record:'+id;
export class RequestsStore {
 constructor(app){this.app=app;}
 async read(){
  const read=await this.app.repository.applicationState(),docs=read.state.documents;
  const config=docs.find(d=>d.key==='requests:receiver')?.value||null;
  if(config)validateIntake('receiver',config);
  const records=docs.filter(d=>d.key.startsWith('requests:record:')&&d.kind==='application').map(d=>{
   const value=validateIntake('receipt',d.value);
   if(value.objectVersion){
    const entry=read.validation.entries.get(value.objectVersion.objectId+'|'+value.objectVersion.objectRevision);
    if(!entry||!entry.object.types.includes(ZN+'Request'))reject('request_object_revision_missing',503);
    validateLegacyRequestProjection(value,entry,this.app.repository.registry);
   }else if(value.state==='received')reject('request_object_revision_missing',503);
   return value;
  });
  return {config,records,migration:docs.find(d=>d.key==='requests:legacy-migration')?.value||null,review:docs.find(d=>d.key==='requests:review')?.value||null,health:docs.find(d=>d.key==='requests:health')?.value||null};
 }
 validate(value){return validateLegacyRequestContent(value,this.app.repository.registry);}
 async update(fn){
  return this.app.serialize(async()=>{
   const read=await this.app.repository.applicationState(),compiler=new ApplicationCompiler(this.app.repository,read);
   const get=key=>structuredClone(read.state.documents.find(d=>d.key===key)?.value||null);
   const result=await fn({get,put:(key,kind,value)=>compiler.document(key,kind,value),compiler,read});
   const batch=await compiler.finish();if(batch.documentWrites.length||batch.objectWrites.length)await this.app.repository.commitBatch(batch);return result;
  });
 }
 async saveConfig(config,guard){validateIntake('receiver',config);return this.update(({put})=>{if(guard)guard();put('requests:receiver','application',config);});}
 async health(value){return this.update(({get,put})=>{if(stableJSON(get('requests:health'))!==stableJSON(value))put('requests:health','application',value);});}
 async pending(value){
  validateIntake('receipt',value);
  return this.update(({get,put})=>{if(get('requests:legacy-migration'))reject('intake_legacy_receiver_migrated',409);const old=get(recordKey(value.id));if(old){if(stableJSON(old.command)!==stableJSON(value.command))reject('request_source_identity_conflict',409);return old;}put(recordKey(value.id),'application',value);return value;});
 }
 async publish(value){
  return this.update(async({get,put,compiler})=>{
   if(get('requests:legacy-migration'))reject('intake_legacy_receiver_migrated',409);
   const prior=get(recordKey(value.id));if(prior?.objectVersion)return prior;
   value=await compileRequestPublication(compiler,value);
   put(recordKey(value.id),'application',value);return value;
  });
 }
 async checkpoint(id,cursor){return this.update(({get,put})=>{const config=get('requests:receiver');if(!config?.enabled||config.id!==id)reject('intake_configuration_changed',409);put('requests:receiver','application',{...config,cursor});});}
}

export async function compileRequestPublication(compiler,value){
   const repository=compiler.repository,objectId=value.requestCore.id,atomicUnit={id:identity('request-unit',objectId),revision:1};
   value={...value,state:'received',objectVersion:{objectId,objectRevision:1}};
   validateIntake('receipt',value);validateLegacyRequestContent(value,repository.registry);
   // rdf:value contains a validated RequestCore and the exact immutable Service receipt.
   // No unpublished zn: properties or ontology classes are introduced by this application mapping.
   const document=[{'@id':objectId,'@type':[ZN+'Request'],[LABEL]:[{'@value':value.requestCore.label}],
    [RDF+'value']:[{'@value':stableJSON({requestCore:value.requestCore,receipt:value.receipt})}],
    'http://purl.org/dc/terms/source':[{'@id':value.source.uri}]}];
   const info=await inspectUnit(document,repository.registry);
   compiler.batch.unitWrites.push({...atomicUnit,expectedRevision:0,members:info.members,document});
   compiler.batch.objectWrites.push({id:objectId,expectedRevision:0,objectRevision:1,atomicUnit,types:[ZN+'Request'],admission:'observation',definitionSetId:repository.definitionSetId,
    bindings:{schema:repository.definitions.schema.$defs.ProfileBindingsFile.properties.schema.const,objectId,objectRevision:1,atomicUnit,bindings:[]}});
 return value;
}
