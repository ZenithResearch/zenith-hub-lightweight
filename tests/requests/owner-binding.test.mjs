import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import {stableJSON} from '../../src/lib/objects/bundle.mjs';
import {validateReceiverCutoverPlan,requireReceiverCutoverQuiescence} from '../../src/lib/requests/receiver-cutover.mjs';
import {emptySetup} from '../../src/lib/application/model.mjs';
import {receiverKey} from '../../src/lib/requests/operations.mjs';
const hash=v=>createHash('sha256').update(v).digest('hex'),hex='0'.repeat(64),uuid='11111111-1111-4111-8111-111111111111',id='a'.repeat(20),root='/private/example/hub';
const metadata={schema:'owner.store-metadata.v1',service:'service-management',store_id:uuid,dataset_epoch:uuid,activation_id:uuid,created_at:'2030-01-01T00:00:00Z',iri_namespace:'urn:example:service:'};
const selection={kind:'case_reader',root:'/private/example/software',receiptSha256:hex,packageSha256:hex};
const admission={namespace:id,subject:'hub-matrix-'+id,storeId:'urn:zenith:hub:service-store:'+hex,keyId:hex,policyId:'policies/'+id+'.json',requestIriBase:'urn:zenith:hub:receiver:'+id+':requests:'};
const binding={schema:'zenith.hub-receiver-owner-binding.v1',id:uuid,receiverId:id,admission,database:root+'/request-intake/service.sqlite',metadata,semanticRoot:null,softwareSelection:selection,adapter:{bridgeSha256:hex,bindingModuleSha256:hex,softwareModuleSha256:hex}};
const software={schema:'zenith.hub-service-software.v2',root:selection.root,python:selection.root+'/venv/bin/python',selection,ownerBinding:{id:uuid,sha256:hash(stableJSON(binding)+'\n')}};
const command={schema:'service.command.v1',request_id:'synthetic',operation:'request.create',resource:{kind:'ServiceRequest',id:'matrix-'+id+'-'+'b'.repeat(40)},expected_version:null,payload:{summary:'Illustrative request'}};
const proof={schema:'zenith.hub-receiver-proof.v2',ownerBindingId:uuid,ownerBindingSha256:software.ownerBinding.sha256,softwareSelectionSha256:hash(stableJSON(selection)),action:Buffer.from(JSON.stringify(command)).toString('base64'),scope:{receiverId:id,operation:command.operation,resourceId:command.resource.id,policyId:admission.policyId,activationId:'illustrative-activation',keyId:hex,storeId:admission.storeId},policySha256:hex,expiresAt:2000000000};
test('private software/binding/proof contract is closed and keeps the legacy alias independent of physical metadata',async()=>{
 const schema=JSON.parse(await fs.readFile('profiles/request-intake/owner-binding.schema.json')),ajv=addFormats(new Ajv2020({strict:true}));ajv.addSchema(schema);
 const registry={schema:'zenith.hub-receiver-owner-registry.v1',cutoverId:uuid,metadata,semanticRoot:null,softwareSelection:selection,software:{root:selection.root,python:software.python},storeAlias:admission.storeId,retainedAliases:[admission.storeId],adapter:binding.adapter},template={schema:'zenith.hub-owner-service-software.v1',...registry.software,selection,ownerRegistry:{sha256:hash(JSON.stringify(registry,null,2)+'\n')}};
 for(const [name,value]of [['Binding',binding],['Software',software],['Proof',proof],['Registry',registry],['SoftwareTemplate',template]]){const valid=ajv.compile({$ref:schema.$id+'#/$defs/'+name});assert.ok(valid(value),JSON.stringify(valid.errors));assert.equal(valid({...value,unexpected:true}),false);}
 assert.notEqual(binding.admission.storeId,binding.metadata.store_id);
});
function plan(){const before={policyVersion:2,id,inboxId:'urn:example:inbox',enabled:false,activationId:'old',admission,cursor:'retained'},after={...before,activationId:'22222222-2222-4222-8222-222222222222',software};const body={schema:'zenith.hub-receiver-cutover-plan.v1',id:uuid,root,definitionSetId:'fixture',afterRequestsSha256:hex,preparedAt:'2030-01-01T00:00:00Z',source:{repositoryId:'fixture',requestsSha256:hex},keySha256:hex,ownerInventory:{},metadata,semanticRoot:null,identityPlan:null,selection,software:{software:{python:software.python}},adapter:binding.adapter,driverSha256:hex,backup:{path:root+'/request-intake/software-cutovers/'+uuid+'/manifest.json',sha256:hex},targets:[{key:receiverKey(before.inboxId),revision:1,before,after,binding}],actions:[],excluded:[],registry:{schema:'zenith.hub-receiver-owner-registry.v1',cutoverId:uuid,metadata,semanticRoot:null,softwareSelection:selection,software:{root:selection.root,python:software.python},storeAlias:admission.storeId,retainedAliases:[admission.storeId],adapter:binding.adapter},ownerRegistryBeforeSha256:null};return {...body,reviewId:hash(stableJSON(body))};}
const seal=p=>{const {reviewId,...body}=p;return {...body,reviewId:hash(stableJSON(body))};};
test('cutover review rejects path traversal, changed cursor, duplicate targets and unbound software before any filesystem access',()=>{
 const good=plan();assert.deepEqual(validateReceiverCutoverPlan(good,root),good);
 for(const mutate of [p=>p.id='../../escape',p=>p.targets[0].after.cursor='rewritten',p=>p.targets.push(structuredClone(p.targets[0])),p=>p.targets[0].after.software.ownerBinding.sha256='f'.repeat(64),p=>p.metadata.service='another-owner']){const bad=structuredClone(good);mutate(bad);assert.throws(()=>validateReceiverCutoverPlan(seal(bad),root),{code:'intake_cutover_review_changed'});}
});

test('quiescence accepts an explicitly recovered room without rewriting its original unknown result',()=>{
 const original={id:'original',kind:'room',state:'unknown'},recovery={id:'recovery',kind:'room',state:'complete',recoveryOperationId:'original'};
 const read={state:{documents:[{key:'setup',value:emptySetup()},{key:'requests:receiver-v2:fixture',value:{policyVersion:2,enabled:false}},{key:'requests:operation:original',value:original},{key:'requests:operation:recovery',value:recovery}]},snapshot:{hub:{}}};
 requireReceiverCutoverQuiescence(read);assert.equal(original.state,'unknown');
 read.state.documents.pop();assert.throws(()=>requireReceiverCutoverQuiescence(read),{code:'intake_cutover_pending_reconciliation_required'});
 original.state='failed';original.error='matrix_permission_denied';requireReceiverCutoverQuiescence(read);
 original.error='unclassified_failure';assert.throws(()=>requireReceiverCutoverQuiescence(read),{code:'intake_cutover_pending_reconciliation_required'});
});
